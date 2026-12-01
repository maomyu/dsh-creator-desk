/**
 * 技能优先（插件规划/对话驱动重构/开发契约.md）：声音工作台的小功能，每个是一个对话工具，
 * 在任何对话里都能用（普通对话、自媒体工作台、视频工作台）。
 *
 *   voice_narrate   配旁白：报字数和音色 → 用户确认 → 配 → 合成一个 WAV（本机路径），可放回复刻项目
 *   voice_separate  本机分离人声和伴奏
 *   voice_clone     我的声音：选样本 → 记授权 → 建 Fish 私有音色 → 查状态 → A/B 对比
 *
 * 付费的事（配音、建音色）都要用户在对话里确认过，工具只认 confirmed=true；
 * 只有本机所有者发起的对话能用。
 */
import { createReadStream } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, realpath, stat, readdir, rm } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { splitScript } from "./engine.js";
import { atomicWrite, failure } from "./store.js";
import { mediaDeskHost, requireDeskHost } from "./hosts.js";
import * as media from "./media.js";
import { separationReceipt, withVoiceCard, stateText, publicVoiceText as receiptError } from "./voice-card.js";

export const VOICE_TOOL_NAMES = ["voice_narrate", "voice_separate", "voice_clone"];
export const VOICE_SKILLS = ["dshdesk-voice-narrate", "dshdesk-voice-separate", "dshdesk-voice-clone"];
const out = { schema: { type: "string" }, render: (_a, v) => [{ type: "text", text: String(v ?? "") }] };
const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const need = (ok, code, message) => { if (!ok) throw failure(message, code); };
const chars = (t) => [...String(t || "").replace(/\s/gu, "")].length;
const AUDIO = /\.(wav|mp3|m4a|aac|flac|ogg|mp4|mov|m4v|webm)$/iu;
const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const suppliedLines = (input) => Array.isArray(input.lines) && input.lines.length
  ? input.lines.map((line) => String(line).trim()).filter(Boolean)
  : String(input.text || "").split(/\n+/u).map((line) => line.trim()).filter(Boolean);
const VOICE = "声音工作台";
const SOURCE_LABELS = new Set(["自媒体工作台", "视频工作台", "生图工作台"]);
const RECORD_STAGES = { extracting: "提取音轨", background: "分离伴奏", vocals: "分离人声", validating: "校验音轨" };
const activeSpeech = new Set(["queued", "submitting", "pending", "downloading"]);

function voiceHandoff(provenance, linkedDraft, text, attachments) {
  const from = provenance?.kind === "standalone" ? VOICE
    : SOURCE_LABELS.has(provenance?.title) ? provenance.title
      : linkedDraft ? "自媒体工作台" : "当前对话";
  return { from, to: VOICE, text, ...(attachments?.length && { attachments }) };
}

async function localFile(file, what) {
  need(typeof file === "string" && isAbsolute(file) && !file.includes("\0"), "BAD_PATH", `${what}要给本机文件的完整路径。用户发到对话里的文件，用它在本机的路径。`);
  const info = await stat(file).catch(() => null);
  need(info?.isFile(), "NOT_FOUND", `找不到${what}：${file}`);
  need(AUDIO.test(file), "BAD_AUDIO", `${what}要是音频或视频文件（wav、mp3、m4a、mp4、mov）。`);
  need(info.size <= 2 * 1024 * 1024 * 1024, "TOO_LARGE", `${what}最大 2 GB。`);
  return info;
}

async function audioDigest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export async function sameBoundRecording(file, original) {
  if (file === original) return true;
  if (typeof file !== "string" || !isAbsolute(file) || file.includes("\0")) return false;
  const [left, right] = await Promise.all([stat(file).catch(() => null), stat(original).catch(() => null)]);
  if (!left?.isFile() || !right?.isFile() || !left.size || left.size !== right.size || left.size > 2 * 1024 ** 3) return false;
  if (left.dev === right.dev && left.ino === right.ino) return true;
  const [a, b] = await Promise.all([audioDigest(file), audioDigest(original)]);
  return a === b;
}

/** The lines of a desk draft to be read out: a remake's plan, else the talk script. */
export function linesOf(draft, platform) {
  const kind = draft?.kinds?.[platform];
  if (kind?.form && kind.form !== "video") return [];
  const plan = draft?.plans?.[platform];
  if (kind?.way !== "talk" && plan?.shots?.some((s) => s.line)) return plan.shots.map((s) => s.line).filter(Boolean);
  const keys = [platform === "xiaohongshu" ? "xiaohongshu:video" : platform];
  for (const key of keys) {
    const versions = draft?.versions?.[key] || [];
    const v = versions[draft.current?.[key] ?? versions.length - 1];
    const lines = (v?.body?.shots || []).map((s) => s.line).filter(Boolean);
    if (lines.length) return lines;
  }
  return [];
}

/** Small local records next to the paid-task index: samples, consents, separations. */
class CloneBook {
  constructor(directory) { this.directory = directory; this.file = join(directory, "clone.json"); this.data = null; this.loading = null; this.queue = Promise.resolve(); }
  async load() {
    if (this.data) return this.data;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      let data;
      try { data = JSON.parse(await readFile(this.file, "utf8")); }
      catch (e) { if (e.code !== "ENOENT") throw failure("声音任务记录无法读取，已停止以防重复计费。请保留 clone.json 并检查文件。", "RECORD_CORRUPT"); data = {}; }
      need(data && typeof data === "object" && !Array.isArray(data), "RECORD_CORRUPT", "声音任务记录格式错误，已停止以防重复计费。");
      for (const k of ["samples", "consents", "separations", "narrations", "previews"]) {
        need(data[k] === undefined || Array.isArray(data[k]), "RECORD_CORRUPT", "声音任务记录格式错误，已保留原文件。");
        data[k] ||= [];
      }
      for (const s of data.separations) if (s.status === "running") Object.assign(s, { status: "interrupted", error: "上次本机分离因宿主退出而中断，原文件保留，可以重新开始。" });
      this.data = data;
      return data;
    })();
    try { return await this.loading; } finally { this.loading = null; }
  }
  change(fn) {
    const run = this.queue.then(async () => { const d = structuredClone(await this.load()); const r = await fn(d); await atomicWrite(this.file, JSON.stringify(d, null, 1)); this.data = d; return r; });
    this.queue = run.catch(() => {});
    return run;
  }
}

/**
 * @param engine     VoiceEngine
 * @param canAccess  (exec) => boolean — only the owner's own turns
 * @param desk       () => the media desk host (to read a draft's lines and put narration back)
 * @param hub        () => the mediaProviders service (Fish voice models)
 */
export function createVoiceTools({ defineTool, engine, directory, canAccess = () => false, desk = () => mediaDeskHost(), hub = () => null, logger, bins = media, exposeSeparation, notify = async () => {}, onStarted = async () => {}, onSeparationStarted = async () => {}, projectForSession = () => '', separationForSession = () => '', sourceOfSession = () => null, attachmentPath, watchMs = 2000 }) {
  const book = new CloneBook(directory);
  const separating = new Map();
  // 要用自媒体工作台的地方都从这里拿：缺插件或版本旧时抛一句人话，不抛原始 TypeError。
  const deskChecked = (minVersion = 1) => requireDeskHost(minVersion, desk());
  const provenanceOf = async (exec) => {
    try { return await sourceOfSession(exec?.agent?.session); } catch { return null; }
  };
  const callerOf = async (exec, provenance) => {
    try {
      if (provenance?.kind === "standalone" || SOURCE_LABELS.has(provenance?.title)) return provenance;
      return await desk()?.bound?.(exec) ? { title: "自媒体工作台" } : provenance;
    } catch { return provenance; }
  };
  const resolveFile = (file, name) => {
    if (!/^sha256:[a-f0-9]{64}$/u.test(file || '')) return file;
    need(name && name === basename(name), 'ATTACHMENT_NAME', '请同时提供对话里显示的附件原始文件名。');
    const path = attachmentPath?.({ attachmentId: file, name });
    need(path, 'ATTACHMENT_GONE', '无法读取这条附件。请把文件重新发到当前对话。');
    return path;
  };
  const sameSource = (a, b) => Boolean(a && b && a.draftId === b.draftId && a.platform === b.platform && a.key === b.key);
  const projectSeparations = (rows, projectId, link) => projectId ? rows.filter((row) => row.projectId ? row.projectId === projectId : (
    link?.draftId && row.reference?.draftId === link.draftId && row.reference?.platform === link.platform)) : rows;
  const describeSeparation = async (s) => {
    const live = separating.get(s.id);
    const scope = s.reference || {};
    if (s.status === "running" && live) {
      return { ok: true, id: s.id, ...scope, status: live.controller.signal.aborted ? "cancelling" : "running", stage: live.stage };
    }
    if (s.status !== "done") return { ok: true, id: s.id, ...scope, status: s.status, error: s.error || "分离没有完成，请重新运行。" };
    const tracks = [s.vocals, s.background, s.mix].filter(Boolean);
    const present = await Promise.all(tracks.map(file => stat(file).then(info => info.isFile() && info.size > 0, () => false)));
    if (present.includes(false)) return { ok: true, id: s.id, ...scope, status: "failed", error: "分离文件已移走，请重新分离。" };
    return { ok: true, id: s.id, ...scope, status: "done", vocals: s.vocals, background: s.background, mix: s.mix, seconds: s.seconds, models: s.models, imported: s.imported };
  };
  const voiceProgress = async ({ jobId, sessionId } = {}) => {
    if (!jobId || !sessionId) return null;
    const data = await book.load();
    const separation = data.separations.find((row) => row.id === jobId && row.originSession === sessionId);
    if (separation) {
      const live = separating.get(jobId);
      const steps = [...new Set(live?.stages || separation.stages || [])]
        .filter((stage) => Object.hasOwn(RECORD_STAGES, stage)).map((stage) => ({ kind: "stage", text: RECORD_STAGES[stage] }));
      const stage = separation.status === "running" ? "running" : separation.status === "done" ? "done" : "failed";
      return { stage, steps, ...(stage === "failed" && { error: receiptError(separation.error, "分离没有完成。") }) };
    }
    const matches = (watch) => watch?.id === jobId && watch.sessionId === sessionId;
    const narration = data.narrations.find((row) => matches(row.watch) || matches(row.lastWatch) ||
      row.requestId === jobId && row.originSession === sessionId);
    if (!narration) return null;
    const statuses = await engine.requestStatuses(narration.projectId, jobId);
    if (!statuses.length) return null;
    const ready = statuses.filter((status) => status === "succeeded").length;
    const active = statuses.filter((status) => activeSpeech.has(status));
    const steps = [{ kind: "stage", text: `生成 ${ready} / ${statuses.length} 段` }];
    if (active.includes("submitting") || active.includes("pending")) steps.push({ kind: "stage", text: "正在配音" });
    if (active.includes("downloading")) steps.push({ kind: "stage", text: "正在下载音频" });
    const outcome = matches(narration.lastWatch) ? narration.lastWatch : null;
    if (outcome?.error) return { stage: "failed", steps, error: outcome.error };
    if (active.length) return { stage: active.every((status) => status === "queued") && !ready ? "queued" : "running", steps };
    if (ready !== statuses.length) return { stage: "failed", steps, error: "这次配音有片段未完成。" };
    if (matches(narration.watch)) return { stage: "running", steps: [...steps, { kind: "stage", text: "正在整理音频成果" }] };
    return { stage: "done", steps };
  };
  const separationSource = row => {
    const draftId = row.reference?.draftId;
    const origin = row.provenance;
    if (!draftId) return origin;
    if (origin?.kind === 'dsh' && (!row.originSession || desk()?.bound?.({ agent: { session: { id: row.originSession } } }) !== draftId)) return origin;
    if (origin?.kind === 'creator' && origin.id !== draftId) return origin;
    return { kind: 'creator', id: draftId, title: origin?.title, sessionId: row.originSession };
  };
  const separationObject = row => ({
    id: 'separation:' + row.id, kind: 'separation',
    title: row.source ? '分离 · ' + basename(row.source).replace(/\.[^.]+$/u, '') : '分离人声和伴奏',
    activityAt: Date.parse(row.finishedAt || row.at) || 0,
    ...(row.originSession ? { originSession: row.originSession } : {}),
    source: separationSource(row),
  });
  const separationView = async row => {
    let provenance = separationObject(row).source;
    if (provenance?.kind === 'creator') {
      try { if (!(await desk()?.summary?.(provenance.id))) provenance = undefined; }
      catch { provenance = undefined; }
    }
    return { ...(await describeSeparation(row)), source: basename(row.source || ''), at: row.at,
      provenance, canCancel: !row.projectId };
  };
  const sampleView = async row => {
    if (!row || !(await stat(row.file).then(i => i.isFile(), () => false))) return null;
    return { id: row.id, seconds: row.seconds, file: row.file, provenance: row.provenance };
  };
  const sampleTime = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const sampleTitle = row => Number.isFinite(row.start) && Number.isFinite(row.end)
    ? `声音样本 · ${sampleTime(Math.round(row.start))}–${sampleTime(Math.round(row.end))}`
    : '声音样本';
  // 对外宿主对象（host.js 挂到 globalThis.__dshVoiceSeparationHost）的接口版本。
  // 接口只增不改：已有字段和方法的形状变了就要升 version；调用方按 version 判断能力。
  exposeSeparation?.(Object.freeze({
    version: 1,
    voiceProgress,
    async forReference(reference) {
      const row = (await book.load()).separations.findLast(s => sameSource(s.reference, reference));
      return row ? describeSeparation(row) : null;
    },
    async identify(file) {
      const path = await realpath(file).catch(() => "");
      const rows = (await book.load()).separations;
      for (const row of rows.toReversed()) {
        for (const role of ["background", "vocals", "mix"]) {
          if (path && path === row[role]) return { id: row.id, role, reference: row.reference };
        }
      }
      return null;
    },
    async close() {
      const active = [...separating.values()];
      for (const item of active) item.controller.abort();
      await Promise.allSettled(active.map(item => item.job));
    },
  }));
  const make = (name, description, parameters, fn) => {
    try {
      return defineTool({
        name, description, parameters, output: out,
        async execute(args, exec) {
          try {
            need(canAccess(exec), "OWNER_REQUIRED", "只有本机所有者发起的对话能用声音工作台配音、建音色。请由所有者新发一条消息。");
            await engine.ready;
            return JSON.stringify(withVoiceCard(name, args || {}, await fn(args || {}, exec)));
          } catch (e) { return JSON.stringify({ error: { code: e.code || "FAILED", message: e.message || "没有完成。" } }); }
        },
      });
    } catch (error) { logger?.warn?.("voice-workbench: tool %s not defined (%s)", name, error?.message ?? error); throw error; }
  };

  async function refreshVoice(saved) {
    need(typeof hub()?.getVoiceModel === "function", "PROVIDER_OLD", "请把「接口与密钥」更新到支持 Fish Audio 的版本。");
    const model = await hub().getVoiceModel({ id: saved.voiceId });
    const changed = saved.accountScope && saved.accountScope !== model.accountScope;
    await engine.store.transaction((state) => {
      const v = state.voices.find((x) => x.voiceId === saved.voiceId);
      if (v) Object.assign(v, { state: changed ? "account-changed" : model.private ? model.state : "invalid", visibility: model.visibility, ...(changed ? {} : { accountScope: model.accountScope || "" }) });
    });
    need(!changed, "ACCOUNT_CHANGED", "Fish Audio 凭据已变更。请用 voice_clone op=import 重新核对该账号的私有音色。");
    need(model.private, "NOT_PRIVATE", "这个音色不是私有的，已停用。请到 Fish Audio 核对。");
    return { ...saved, state: model.state, visibility: model.visibility, accountScope: model.accountScope || "" };
  }

  /** Voice by id, by a saved label, or "mine" = the newest voice of one's own. */
  async function voiceFor(voice) {
    const saved = (await engine.snapshot()).voices;
    if (!voice) return { voiceId: "", label: "" };
    if (voice === "mine" || voice === "我的声音") {
      const own = saved.filter((v) => v.provider === "fish");
      need(own.length, "NO_OWN_VOICE", "还没有「我的声音」。要先用 voice_clone 建一个（要一段 10 秒以上、只有本人说话的干净录音，并记下授权）。建好后配音走 Fish Audio，不需要 fal.ai。");
      voice = own.filter((v) => v.state === "trained").at(-1)?.voiceId || own.at(-1).voiceId;
    }
    const found = saved.find((v) => v.voiceId === voice || v.label === voice);
    if (found?.provider === "fish") {
      const current = await refreshVoice(found);
      need(current.state === "trained", "VOICE_NOT_READY", `「${current.label}」尚未训练完成，请稍后查状态。`);
      return current;
    }
    need(!/^[a-f0-9]{24,64}$/iu.test(found?.voiceId || voice), "IMPORT_VOICE", "这个音色 ID 尚未关联服务。Fish 私有音色请用 voice_clone op=import 验证状态并记录授权后使用。");
    if (found) return found;
    // A public voice by id or by its shown name: use the name people see (沉稳男声, not Deep_Voice_Man).
    const listed = ((await engine.capabilities()).voices || []).find((v) => v.id === voice || v.label === voice);
    return listed ? { voiceId: listed.id, label: listed.label || listed.id } : { voiceId: voice, label: voice };
  }
  /** The name people see for a voice id. */
  async function voiceLabel(voiceId) {
    const saved = (await engine.snapshot()).voices.find((v) => v.voiceId === voiceId);
    if (saved) return saved.label;
    return ((await engine.capabilities()).voices || []).find((v) => v.id === voiceId)?.label || voiceId;
  }

  async function draftLines(a, exec) {
    const host = deskChecked();
    need(typeof host.find === "function", "DESK_OLD", "「自媒体工作台」还没有按稿子配旁白的接口。请到 DSH Deck 更新「自媒体工作台」后再试。");
    let id = a.draftId || (!a.title && await host.bound?.(exec));
    if (!id) {
      const list = await host.find(a.title || "");
      need(list.length, "NO_DRAFT", a.title ? `没找到标题里有「${a.title}」的稿子。` : "还没有稿子。");
      need(list.length === 1, "AMBIGUOUS_DRAFT", "匹配了多篇稿子，请先用 desk_draft find 选定 draftId。");
      id = list[0].draftId;
    }
    const draft = await host.draft(id);
    need(draft, "NO_DRAFT", "找不到这篇稿子。");
    const platform = a.platform || (draft.platform === "xiaohongshu" ? "xiaohongshu" : "douyin");
    const lines = linesOf(draft, platform);
    need(lines.length, "NO_LINES", `「${draft.title}」的${platform === "douyin" ? "抖音" : "小红书"}版还没有台词。先写口播稿或复刻方案。`);
    // 自媒体工作台新版给出台词指纹（和这里的 linesHash 同一个算法）。配音开始时记下它，
    // 采用时带回去，稿子的旁白就记住了它念的是哪一版台词；旧版没有这个方法就只记 linesHash。
    const script = await Promise.resolve(host.narrationBinding?.(draft.id, platform)).catch(() => null);
    return { draft, platform, lines, script };
  }

  async function finished(projectId) {
    const snap = await engine.snapshot();
    const p = snap.projects.find((x) => x.id === projectId);
    need(p, "NOT_FOUND", "找不到这份配音。");
    // A redo keeps the old take as 采用中 while the new one is on its way; the ones
    // still in flight are what this round is waiting for, not the old succeeded take.
    const inFlight = ["queued", "submitting", "pending", "downloading"];
    const rows = p.segments.map((s, i) => {
      const active = p.jobs.find((x) => x.id === s.activeJobId);
      const busy = active && inFlight.includes(active.status) ? active : null;
      const j = busy || p.jobs.find((x) => x.id === (s.selectedJobId || s.activeJobId));
      return { index: i + 1, text: s.text, status: j?.status || "none", jobId: j?.id || "", error: j?.error || "", current: !busy && j?.id === s.selectedJobId && !j?.outdated };
    });
    return { p, rows, done: rows.every((r) => r.current && r.status === "succeeded"), failed: rows.filter((r) => ["failed", "uncertain", "cancelled"].includes(r.status)) };
  }

  /**
   * The whole narration of a finished project: one WAV per set of segment takes. Every set is a
   * version, kept on disk and in the record; the newest becomes the one in use unless the user
   * picks another. A draft gets the version in use (its earlier ones stay in the record).
   */
  // One composition at a time per project: the background watcher and an explicit state call
  // must not both join and place the same version.
  const composing = new Map();
  function compose(projectId, forcePlacement = false, originSession = "") {
    const prior = composing.get(projectId) || Promise.resolve();
    const run = prior.catch(() => {}).then(() => composeNow(projectId, forcePlacement, originSession));
    composing.set(projectId, run);
    run.finally(() => { if (composing.get(projectId) === run) composing.delete(projectId); }).catch(() => {});
    return run;
  }
  async function composeNow(projectId, forcePlacement, originSession) {
    const { p, rows, done, failed } = await finished(projectId);
    if (!done) return { p, rows, done, failed };
    const files = [];
    for (const r of rows) files.push((await engine.audio(r.jobId)).path);
    await mkdir(join(directory, "narrations"), { recursive: true, mode: 0o700 });
    const file = join(directory, "narrations", `${p.id}-${createHash("sha256").update(rows.map((r) => r.jobId).join()).digest("hex").slice(0, 10)}.wav`);
    if (!(await stat(file).catch(() => null))) await bins.joinAudio(files, file);
    const seconds = await bins.audioSeconds(file);
    const record = await book.change((d) => {
      let link = d.narrations.find((n) => n.projectId === p.id);
      if (!link) { link = { projectId: p.id, at: new Date().toISOString() }; d.narrations.push(link); }
      link.versions ||= [];
      if (!link.versions.some((v) => v.file === file)) {
        const author = originSession || link.watch?.sessionId || link.originSession;
        link.versions.push({ file, seconds, at: new Date().toISOString(), ...(author && { originSession: author }) });
        link.adopted = file;
      }
      return structuredClone(link);
    });
    const version = record.versions.findIndex((v) => v.file === file) + 1;
    let placed = null;
    let stale = false;
    let placementError = "";
    if (record.draftId) {
      try {
        // 写回稿子要自媒体工作台 >= 1。缺插件、版本旧或写回失败时，音频本身照常保留，
        // 这里只记一句用户看得懂的提示，交给 state 和完成通知去说。
        const host = deskChecked();
        if (typeof host.draft !== "function" || typeof host.audio !== "function") throw failure("「自媒体工作台」还不能接收旁白。请到 DSH Deck 更新「自媒体工作台」后再试。", "DESK_OLD");
        const current = await host.draft(record.draftId);
        stale = !record.linesHash || fingerprint(linesOf(current, record.platform)) !== record.linesHash;
        if (!stale) {
          const use = record.adopted || file;
          const audio = current?.remake?.[record.platform]?.audio;
          const selected = audio?.narration?.file === use;
          const publish = !selected && (forcePlacement || (record.placedFile !== use && !audio?.noNarration));
          if (publish) {
            const v = record.versions.find((x) => x.file === use) || { seconds };
            await host.audio(record.draftId, record.platform, "narration", { label: `${await voiceLabel(p.settings.voiceId).catch(() => record.voiceLabel) || "旁白"} v${record.versions.findIndex((x) => x.file === use) + 1} · ${v.seconds.toFixed(1)} 秒`, file: use, seconds: v.seconds, by: "声音工作台", ...(record.script ? { script: record.script } : {}) });
            await book.change((d) => { d.narrations.find((n) => n.projectId === p.id).placedFile = use; });
            await host.show?.(record.draftId, "remake");
          }
          if (selected || publish || (!audio && record.placedFile === use)) placed = { draftId: record.draftId, platform: record.platform };
        }
      } catch (e) {
        placementError = e?.message || "没能把旁白放回稿子。";
        logger?.warn?.("voice-workbench: narration not placed (%s)", placementError);
      }
    }
    return { p, rows, done, failed, file, seconds, version, versions: record.versions.length, placed, stale, ...(placementError ? { placementError } : {}) };
  }

  /* ── 配音进行中：在自媒体稿子上挂一个标记（本周显示），完成或失败时清掉；完成后通知原会话。 ── */
  const watching = new Map();
  async function progress(link, value) {
    if (!link?.draftId) return;
    const host = desk();
    // 自媒体工作台 0.8.1 起提供 voiceProgress({draftId, platform, state, label})。旧版没有就不写，
    // 绝不借用别的字段，配音照常。
    if (typeof host?.voiceProgress !== "function") return;
    const state = ["running", "done", "failed"].includes(value?.state) ? value.state : "done";
    try { await host.voiceProgress({ draftId: link.draftId, platform: link.platform, state, requestId: link.watch?.id || link.requestId, ...(value?.label ? { label: value.label } : {}) }); } catch (e) { logger?.warn?.("voice-workbench: progress mark not written (%s)", e?.message ?? e); }
  }
  function watch(projectId) {
    if (watching.has(projectId) || !watchMs) return;
    const timer = setInterval(async () => {
      if (watching.get(projectId)?.busy) return;
      watching.get(projectId).busy = true;
      try {
        const link = (await book.load()).narrations.find((n) => n.projectId === projectId);
        if (!link?.watch) { stop(); return; }
        const { p, done } = await finished(projectId);
        const jobs = p.jobs.filter((job) => job.requestId === link.watch.id);
        if (!jobs.length) return;
        const ready = jobs.filter((job) => job.status === "succeeded").length;
        if (jobs.some((job) => activeSpeech.has(job.status))) {
          await progress(link, { state: "running", label: `${ready} / ${jobs.length} 段` });
          return;
        }
        let card, text;
        if (ready !== jobs.length) {
          const failed = jobs.filter((job) => job.status !== "succeeded");
          const segments = failed.map((job) => p.segments.findIndex(({ id }) => id === job.segmentId) + 1).filter(Boolean);
          const detail = receiptError(failed[0]?.error, "请查看声音工作台里的本次任务。");
          card = { title: "配音没有完成", summary: [segments.length ? `第 ${segments.join("、")} 段没有完成` : "", detail].filter(Boolean).join(" · "), by: VOICE, failed: true };
          text = `${card.summary}。结果不明的段可能已计费，请先核对本次任务。`;
        } else if (!done) {
          card = { title: "本次配音已完成", summary: `本次 ${ready} 段已生成，可以逐段试听。整段旁白尚未合成。`, by: VOICE };
          text = card.summary;
        } else {
          try {
            const r = await compose(projectId, false, link.watch.sessionId);
            card = withVoiceCard("voice_narrate", { op: "state" }, { done: true, seconds: r.seconds, segments: r.rows, version: r.version, placed: r.placed }).card;
            if (r.stale) card.summary = [card.summary, "稿子已改，没有覆盖"].filter(Boolean).join(" · ");
            if (r.placementError) card.summary = [card.summary, receiptError(r.placementError, "")].filter(Boolean).join(" · ");
            text = `旁白配好了（第 ${r.version} 版，${r.seconds.toFixed(1)} 秒）${r.placed ? "，已放回稿子" : ""}。可以试听。`;
          } catch (error) {
            card = { title: "整段旁白没有合成", summary: receiptError(error.message, "配音片段已生成，整段合成失败。"), by: VOICE, failed: true };
            text = card.summary;
          }
        }
        await progress(link, { state: card.failed ? "failed" : "done", label: text });
        await notify(link.watch, { id: link.watch.id, card, text });
        const cleared = await book.change((d) => {
          const live = d.narrations.find((row) => row.projectId === projectId);
          if (live?.watch?.id !== link.watch.id || live.watch.sessionId !== link.watch.sessionId) return false;
          live.lastWatch = { ...live.watch, ...(card.failed && { error: card.summary }) };
          delete live.watch;
          return true;
        });
        if (cleared) stop();
      } catch (e) { logger?.warn?.("voice-workbench: narration watch (%s)", e?.message ?? e); }
      finally { const w = watching.get(projectId); if (w) w.busy = false; }
    }, watchMs);
    timer.unref?.();
    const stop = () => { clearInterval(timer); watching.delete(projectId); };
    watching.set(projectId, { stop, busy: false });
  }

  /* ── 音色试听：每个音色一段几秒的音频。我的声音用授权样本的前 6 秒（不花钱）；别的音色配一句试听（按字数计费，要确认或在页面上点）。 ── */
  const PREVIEW_LINE = "你好，这是这个声音的试听。";
  async function previewFile(voice) {
    await mkdir(join(directory, "previews"), { recursive: true, mode: 0o700 });
    const out = join(directory, "previews", createHash("sha256").update(voice.voiceId).digest("hex").slice(0, 16) + ".wav");
    if (await stat(out).then((i) => i.size > 0, () => false)) return out;
    const d = await book.load();
    if (voice.provider === "fish") {
      const sample = d.samples.find((x) => x.id === voice.sample);
      if (sample && await stat(sample.file).then((i) => i.isFile(), () => false)) {
        await bins.cutSample(sample.file, 0, Math.min(6, sample.seconds || 6), out);
        return out;
      }
    }
    const made = d.previews.find((x) => x.voiceId === voice.voiceId);
    if (!made) return "";
    const { done, rows } = await finished(made.projectId).catch(() => ({ done: false, rows: [] }));
    if (!done) return "";
    await bins.joinAudio([(await engine.audio(rows[0].jobId)).path], out);
    return out;
  }
  async function candidates() {
    const [caps, snap] = await Promise.all([engine.capabilities(), engine.snapshot()]);
    const list = new Map();
    for (const v of snap.voices) list.set(v.voiceId, { voiceId: v.voiceId, label: v.label, mine: v.provider === "fish", provider: v.provider || "", sample: v.sample || "", state: v.provider === "fish" ? v.state || "unknown" : "", description: v.provider === "fish" ? ["Fish 私有音色", stateText(v.state), v.createdAt ? v.createdAt.slice(5, 10) + " 训练" : ""].filter(Boolean).join(" · ") : "收藏的音色" });
    for (const v of caps.voices || []) if (!list.has(v.id)) list.set(v.id, { voiceId: v.id, label: v.label || v.id, mine: false, provider: "", state: "", description: v.description || "公共音色" });
    const rows = [...list.values()].sort((a, b) => Number(b.mine && b.state === "trained") - Number(a.mine && a.state === "trained"));
    const pending = new Set((await book.load()).previews.map((x) => x.voiceId));
    for (const row of rows) {
      row.preview = await previewFile(row).catch(() => "");
      if (!row.preview && pending.has(row.voiceId)) row.previewing = true;
      delete row.sample;
    }
    return { caps, rows };
  }
  async function startPreview(voiceId) {
    const { rows, caps } = await candidates();
    const voice = rows.find((v) => v.voiceId === voiceId || v.label === voiceId);
    need(voice, "NOT_FOUND", "没有这个音色。");
    if (voice.preview) return { ok: true, voiceId: voice.voiceId, label: voice.label, preview: voice.preview };
    const existing = (await book.load()).previews.find((x) => x.voiceId === voice.voiceId);
    if (existing) return { ok: true, voiceId: voice.voiceId, label: voice.label, preview: "", next: "试听还在做，几秒后再看。" };
    const own = (await engine.snapshot()).voices.find((v) => v.voiceId === voice.voiceId && v.provider);
    const c = own ? await engine.capabilities(own.provider) : caps;
    need(c.configured === true, "VOICE_UNCONFIGURED", c.reason || "请先在「设置 → 接口与密钥」配置配音服务。");
    const projectId = await engine.create({ title: "试听 · " + voice.label, text: PREVIEW_LINE, settings: { voiceId: voice.voiceId } });
    await book.change((d) => { d.previews.push({ voiceId: voice.voiceId, projectId, at: new Date().toISOString() }); });
    await engine.enqueue({ projectId, requestId: "preview-" + projectId });
    return { ok: true, voiceId: voice.voiceId, label: voice.label, preview: "", projectId, next: "试听在做，几秒后用 op=voices 再看。" };
  }

  /** What the voice workbench page shows (全部声音、音色库、一段旁白). Reads only, plus free edits. */
  const library = {
    voiceProgress,
    narrationLinks: async () => (await book.load()).narrations,
    linkOf: (projectId) => book.data?.narrations.find((n) => n.projectId === projectId) || null,
    previewProjects: async () => new Set((await book.load()).previews.map((x) => x.projectId)),
    async separationObjects() {
      return (await book.load()).separations.filter(row => !row.projectId).toReversed().map(separationObject);
    },
    async separationProgress() {
      return (await book.load()).separations.map(row => ({
        projectId: row.projectId ? 'project:' + row.projectId : 'separation:' + row.id,
        sessionId: row.originSession,
        at: Date.parse(row.finishedAt || row.at) || 0,
      }));
    },
    async separation(id) {
      const row = (await book.load()).separations.find(item => item.id === id);
      need(row && !row.projectId, "NOT_FOUND", "找不到这次分离。");
      return { separations: [await separationView(row)] };
    },
    async cancelSeparation(id) {
      const row = (await book.load()).separations.find(item => item.id === id);
      need(row && !row.projectId, "NOT_FOUND", "找不到这次分离。");
      separating.get(id)?.controller.abort();
      return describeSeparation(row);
    },
    async legacySeparations() {
      return (await book.load()).separations.filter(row => !row.originSession).map(row => row.id);
    },
    async unscannedLegacySeparations() {
      return (await book.load()).separations.filter(row => !row.originSession && !row.sourceScanned).map(row => row.id);
    },
    async recoverSeparations(sources, scanned = []) {
      const checked = new Set(scanned);
      if (!sources.size && !checked.size) return;
      await book.change(d => {
        for (const row of d.separations) {
          if (row.originSession) continue;
          if (sources.has(row.id)) {
            delete row.sourceScanned;
            Object.assign(row, sources.get(row.id));
          } else if (checked.has(row.id)) {
            row.sourceScanned = true;
          }
        }
      });
    },
    async separationReceipts(sessionId) {
      if (!sessionId) return {};
      const rows = (await book.load()).separations.filter(row => row.originSession === sessionId && row.status !== 'running');
      const cards = await Promise.all(rows.map(async row => [row.id, separationReceipt(await describeSeparation(row))]));
      return Object.fromEntries(cards.filter(([, card]) => card));
    },
    async sampleObjects() {
      const rows = (await book.load()).samples;
      return (await Promise.all(rows.map(async row => (await sampleView(row)) && {
        id: 'sample:' + row.id, kind: 'sample',
        title: sampleTitle(row),
        originSession: row.originSession, activityAt: Date.parse(row.at) || 0,
      }))).filter(Boolean);
    },
    async sample(id) {
      return sampleView((await book.load()).samples.find(row => row.id === id));
    },
    async samples(sessionId) {
      const rows = (await book.load()).samples.filter(row => row.originSession === sessionId);
      return (await Promise.all(rows.map(sampleView))).filter(Boolean);
    },
    voices: async () => (await candidates()).rows,
    preview: startPreview,
    async counts() {
      const [sounds, voices] = await Promise.all([library.sounds(), library.voices()]);
      return { alist: sounds.length, voices: voices.length };
    },
    async sounds() {
      const [snap, d] = await Promise.all([engine.snapshot(), book.load()]);
      const hidden = new Set(d.previews.map((x) => x.projectId));
      const rows = [];
      for (const p of snap.projects) {
        if (hidden.has(p.id)) continue;
        const link = d.narrations.find((n) => n.projectId === p.id);
        const adopted = link?.versions?.find((v) => v.file === link.adopted) || link?.versions?.at(-1);
        const file = adopted && await stat(adopted.file).then((i) => i.isFile(), () => false) ? adopted.file : "";
        const voice = await voiceLabel(p.settings.voiceId);
        const running = p.jobs.some((j) => ["queued", "submitting", "pending", "downloading"].includes(j.status));
        rows.push({ id: "project:" + p.id, kind: link?.draftId ? "narration" : "audio", title: p.title,
          detail: [link?.draftId ? "挂在稿子上" : "独立音频 · " + p.segments.length + " 段", voice, running ? "配音中" : file ? "" : "还没配完"].filter(Boolean).join(" · "),
          seconds: adopted?.seconds || 0, file, object: "project:" + p.id, at: p.updatedAt });
      }
      for (const s of d.separations) {
        if (s.status !== "done") continue;
        const name = basename(String(s.source || "")).replace(/\.[^.]+$/u, "");
        const object = s.projectId ? 'project:' + s.projectId : 'separation:' + s.id;
        if (s.vocals && await stat(s.vocals).then((i) => i.isFile(), () => false)) rows.push({ id: s.id + ":vocals", kind: "separation", title: "人声 · " + name, detail: s.imported ? "导入的人声" : "从原片分离" + (s.reference?.sourceRole === "take" ? "（本人录制）" : ""), seconds: s.seconds || 0, file: s.vocals, at: s.at, object });
        if (s.background && await stat(s.background).then((i) => i.isFile(), () => false)) rows.push({ id: s.id + ":background", kind: "separation", title: "去人声 · " + name, detail: "可当伴奏", seconds: s.seconds || 0, file: s.background, at: s.at, object });
      }
      for (const s of d.samples) {
        if (await stat(s.file).then((i) => i.isFile(), () => false)) rows.push({ id: s.id, kind: "sample", title: "我的声音 · 训练样本", detail: "授权录音", seconds: s.seconds || 0, file: s.file, at: s.at });
      }
      return rows.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
    },
    /** 最近几次分离，给画布「分离」那页看：状态、两条轨、原片名字。只读。 */
    async separations(project) {
      const rows = (await book.load()).separations;
      const scope = project?.originSession ? rows.filter(row => row.originSession === project.originSession || (!row.originSession && project.legacyIds?.has(row.id)))
        : project?.session ? rows.filter(row => row.projectId === project.id
          && project.session.primary && !project.session.owns(row.originSession))
          : projectSeparations(rows, project?.id, project?.link);
      const picked = project?.all ? scope.toReversed() : scope.slice(-3).reverse();
      const out = await Promise.all(picked.map(async (row) => {
        return separationView(row).catch(() => null);
      }));
      return out.filter(Boolean);
    },
    async narration(projectId, session) {
      const snap = await engine.snapshot();
      const p = snap.projects.find((x) => x.id === projectId);
      need(p, "NOT_FOUND", "找不到这段声音。");
      const link = (await book.load()).narrations.find((n) => n.projectId === p.id);
      const voice = snap.voices.find((v) => v.voiceId === p.settings.voiceId);
      const belongs = author => !session || (session.owns(author) ? author === session.sessionId : session.primary);
      const currentAuthor = link?.watch?.sessionId || link?.versions?.at(-1)?.originSession;
      const segments = (belongs(currentAuthor) ? p.segments : []).map((s, i) => {
        const job = p.jobs.find((j) => j.id === s.selectedJobId) || null;
        const active = p.jobs.find((j) => j.id === s.activeJobId) || null;
        const takes = p.jobs.filter((j) => j.segmentId === s.id && j.status === "succeeded").length;
        return { index: i + 1, id: s.id, revision: s.revision, text: s.text,
          status: active && ["queued", "submitting", "pending", "downloading"].includes(active.status) ? "running" : job && !job.outdated ? "ready" : job ? "changed" : active?.status === "uncertain" ? "uncertain" : active?.status === "failed" ? "failed" : "pending",
          audio: job?.audioUrl || "", seconds: job?.durationMs ? job.durationMs / 1000 : 0, takes, error: active?.error || "" };
      });
      const versions = await Promise.all((link?.versions || []).flatMap((v, i) => belongs(v.originSession)
        ? [stat(v.file).then(x => x.isFile(), () => false).then(exists => ({
          n: i + 1, file: v.file, seconds: v.seconds, at: v.at, adopted: v.file === (link.adopted || link.versions.at(-1).file), exists,
        }))] : []));
      // 挂在稿子上时，连原帖一起带上：画布「原帖」那页只登记出处，不去抓正文。
      let draft = null;
      if (link?.draftId) {
        try {
          const x = await desk()?.summary?.(link.draftId);
          const origin = x?.source || null;
          draft = { draftId: link.draftId, platform: link.platform, title: x?.title || "", available: Boolean(x),
            source: origin ? { title: origin.title || "", url: (origin.sources || []).find((s) => s.url)?.url || origin.link || "" } : null };
        } catch { draft = { draftId: link.draftId, platform: link.platform, title: "", source: null }; }
      }
      return { project: { id: p.id, title: p.title, speed: p.settings.speed, voiceId: p.settings.voiceId }, voice: { label: voice?.label || await voiceLabel(p.settings.voiceId), mine: voice?.provider === "fish", state: voice?.state || "" }, segments, versions, draft,
        separations: await library.separations({ id: p.id, link, session, all: Boolean(session) }) };
    },
    async editSegment({ projectId, segmentId, revision, text }) {
      need(typeof text === "string" && text.trim(), "EMPTY", "这一段不能是空的。");
      await engine.edit({ projectId: String(projectId || ""), segmentId: String(segmentId || ""), revision: Number(revision), text });
      return library.narration(String(projectId));
    },
    async adopt(projectId, n) {
      const d = await book.load();
      const link = d.narrations.find((x) => x.projectId === projectId);
      const v = link?.versions?.[Number(n) - 1];
      need(v, "NOT_FOUND", "没有这一版。");
      need(await stat(v.file).then((x) => x.isFile(), () => false), "NOT_FOUND", "这一版的文件已经移走了。");
      await book.change((x) => {
        const row = x.narrations.find(y => y.projectId === projectId);
        if ((row.adopted || row.versions.at(-1)?.file) !== v.file) row.updatedAt = new Date().toISOString();
        row.adopted = v.file;
      });
      const r = await compose(projectId, true);
      return { ok: true, projectId, version: Number(n), label: `整段旁白 v${n}`, placed: r.placed, ...(r.placementError ? { placementError: r.placementError } : {}) };
    },
    /** Narrations still running when DSH stopped: keep watching them (called by the host once at start). */
    async resume() { for (const n of (await book.load()).narrations) if (n.watch) watch(n.projectId); },
    close() { for (const w of watching.values()) w.stop(); },
  };

  const tools = [
    make("voice_narrate", [
      "配旁白（文字 → 一个音频文件）。任何对话里都能用：给口播、复刻配旁白，或用户直接给一段字。",
      "voices：可选音色（candidates），每个带 preview（几秒的试听音频本机路径，没有时为空），不花钱。preview：给一个音色做试听片段（我的声音用授权样本，不花钱；别的音色配一句，按字数计费，要 confirmed=true）。",
      "quote：先报——几段、多少字、用哪个音色、走哪个通道，不花钱。text（直接给的字）、lines（一句一段），或 draftId/title + platform（读自媒体工作台稿子的台词），或 projectId + segments（重读这一段声音的第几段）。",
      "start：先用 ask_user_question 获得本次配音确认才调（confirmed=true，requestId 每次新意图用新的 UUID，重试用原来的）。已有项目时沿用它的文稿和音色；用户明确要另做一份独立配音，才用 newProject=true。配好后宿主会在这个对话里通知。",
      "redo：重读已有配音的某几段（projectId、segments 从 1 起、confirmed=true、新的 requestId）。旧音频都保留。",
      "edit：按用户明确要求修改当前项目的某一段文稿、音色或语速；不收费，不开始生成。然后需要重新配音时再报价。",
      "adopt：整段旁白改用第几版（projectId、version），不花钱。",
      "state：进度；全部配好后合成一个 48k 单声道 WAV，返回 file（本机路径）、seconds 和 version（第几版，每版都保留）。带 draftId 的会把采用中的那版放回稿子，旧版不删。",
      "voice：音色 ID、音色库里的名字，或 mine（我的声音）。",
    ].join(""), {
      op: str("操作", { required: true, enum: ["voices", "preview", "quote", "start", "redo", "edit", "adopt", "state"] }),
      text: str("quote/start：要念的字；edit：要修改的单段文稿"),
      lines: { type: "array", items: { type: "string" }, description: "quote/start：一句一段" },
      draftId: str("自媒体工作台的稿子 ID：读它的台词，配好放回它的复刻"),
      title: str("稿子标题里的字，用来找稿"),
      platform: str("稿子的平台，省略时使用稿件当前视频平台", { enum: ["douyin", "xiaohongshu"] }),
      voice: str("音色：ID、音色库名字，或 mine"),
      speed: { type: "number", description: "语速 0.5–2，默认 1" },
      confirmed: { type: "boolean", description: "start/redo/preview：用户已经确认字数和花费" },
      requestId: str("start/redo：这次配音意图的稳定 ID"),
      projectId: str("要使用的已有配音项目 ID，当前项目对话里可省略"),
      newProject: { type: "boolean", description: "用户明确要求另建独立配音项目时用于 quote/start" },
      segments: { type: "array", items: { type: "integer" }, description: "quote/redo：第几段，从 1 起；edit：修改文稿时指定一个段号" },
      version: { type: "integer", description: "adopt：第几版整段旁白" },
    }, async (a, exec) => {
      const session = exec?.agent?.session?.id || '';
      const projectIdInSession = await projectForSession(session);
      need(!projectIdInSession || !a.projectId || a.projectId === projectIdInSession, 'PROJECT_MISMATCH', '这个配音编号不属于当前声音项目。请打开对应项目再继续。');
      need(!a.newProject || !a.projectId, 'PROJECT_MISMATCH', '另建配音时请使用新的制作请求，不指定已有项目。');
      if (projectIdInSession && !a.projectId && !a.newProject && ['quote', 'start', 'redo', 'edit', 'adopt', 'state'].includes(a.op)) {
        a = { ...a, projectId: projectIdInSession };
      }
      if (a.op === "voices") {
        const [{ caps, rows }, { voices: saved }] = await Promise.all([candidates(), engine.snapshot()]);
        return { ok: true, capabilities: caps, saved, candidates: rows,
          next: rows.length > 1 ? "用一张 ask_user_question 摆 2–4 个音色：label 写音色名，description 写一句适合什么；有 preview 的在末尾接「 · 试听：<preview>」，路径原样照抄。" : "" };
      }
      if (a.op === "preview") {
        const own = (await engine.snapshot()).voices.find((v) => (v.voiceId === a.voice || v.label === a.voice) && v.provider === "fish");
        if (!own) need(a.confirmed === true, "CONFIRM", "做试听要配一句话（十几个字，按字数计费）。先问用户。");
        return startPreview(a.voice === "mine" ? (await voiceFor("mine")).voiceId : a.voice);
      }
      if (a.op === "adopt") {
        need(a.projectId, "NO_PROJECT", "要带 projectId。");
        return library.adopt(a.projectId, a.version);
      }
      if (a.op === "state") {
        need(a.projectId, "NO_PROJECT", "要带 start 返回的 projectId。");
        const r = await compose(a.projectId);
        if (!r.done) return { ok: true, projectId: r.p.id, done: false, segments: r.rows.map(({ index, status, error }) => ({ index, status, ...(error ? { error } : {}) })),
          next: r.failed.length ? `第 ${r.failed.map((x) => x.index).join("、")} 段没配成：${r.failed[0].error || "请看声音工作台"}。结果不明的段不要直接重配，先请用户核对。` : "还在配，稍后再看。" };
        return { ok: true, projectId: r.p.id, done: true, file: r.file, seconds: r.seconds, version: r.version, versions: r.versions, segments: r.rows.map((x) => ({ index: x.index, text: x.text })), placed: r.placed,
          next: r.stale ? "稿件台词已变更。这份配音已保留，但没有覆盖稿件当前的旁白。请核对后再使用。" : r.placementError ? `旁白已配好并保留在本机，但没能放回稿子：${r.placementError}` : r.placed ? "旁白已放回稿子的复刻（视频工作台制作时会用上），旧版都留着。" : "把 file 交给要用它的地方：复刻用 video_assets role=narration file=它。" };
      }
      if (a.op === "start" || a.op === "redo") {
        need(a.confirmed === true, "CONFIRM", "配音按字数计费。请先核对段数、字数和音色，并确认开始制作。");
        need(typeof a.requestId === "string" && /^[\w-]{8,200}$/u.test(a.requestId), "NO_REQUEST", "缺少本次配音编号，请沿用同一次配音的编号重试。");
      }
      if (["redo", "edit"].includes(a.op) || (["quote", "start"].includes(a.op) && a.projectId)) {
        need(a.projectId, "NO_PROJECT", "要带 projectId。");
        const p = (await engine.snapshot()).projects.find((x) => x.id === a.projectId);
        need(p, "NOT_FOUND", "找不到这份配音。");
        const existing = (await book.load()).narrations.find((row) => row.projectId === p.id);
        need(!a.draftId || a.draftId === existing?.draftId, "PROJECT_MISMATCH", "这篇稿子不属于当前声音项目。");
        need(!a.platform || a.platform === existing?.platform, "PROJECT_MISMATCH", "这个稿件版本不属于当前声音项目。");
        need(!a.title || [p.title, existing?.source?.title].some((title) => title?.includes(a.title.trim())), "PROJECT_MISMATCH", "该标题不属于当前声音项目。");
        if (a.op === "edit") {
          const changesCopy = typeof a.text === "string";
          const number = Number(a.segments?.[0]);
          const segment = p.segments[number - 1];
          if (changesCopy) need(a.segments?.length === 1 && Number.isInteger(number) && segment && a.text.trim(), "BAD_SEGMENT", "修改文稿时请给出一段文字和对应的段号。");
          const voiceId = a.voice ? (await voiceFor(a.voice)).voiceId : "";
          const settings = { ...(voiceId && { voiceId }), ...(a.speed != null && { speed: a.speed }) };
          need(changesCopy || Object.keys(settings).length, "NO_CHANGES", "请说明要改哪一段、音色或语速。");
          await engine.edit({
            projectId: p.id,
            ...(changesCopy && { segmentId: segment.id, revision: segment.revision, text: a.text }),
            ...(Object.keys(settings).length && { settings }),
          });
          return { ok: true, projectId: p.id, next: `已更新「${p.title}」，旧音频保留。要再配一版时先报价。` };
        }
        const requested = suppliedLines(a);
        if (requested.length) {
          const sameCopy = fingerprint(splitScript(requested.join("\n\n"))) === fingerprint(p.segments.map((segment) => segment.text));
          need(sameCopy, "PROJECT_SCRIPT_CHANGED", "当前项目已有文稿。请先修改原稿再重读，或明确要求另建一份独立配音。");
        }
        const requestedVoice = a.voice ? await voiceFor(a.voice) : null;
        if (a.op !== "quote") {
          need(!requestedVoice || requestedVoice.voiceId === p.settings.voiceId, "PROJECT_SETTINGS_CHANGED", "请先用 edit 保存当前项目的音色，再开始配音。");
          need(a.speed == null || a.speed === p.settings.speed, "PROJECT_SETTINGS_CHANGED", "请先用 edit 保存当前项目的语速，再开始配音。");
        }
        const picked = Array.isArray(a.segments) && a.segments.length ? [...new Set(a.segments.map(Number))] : p.segments.map((_, i) => i + 1);
        need(picked.every((n) => Number.isInteger(n) && n >= 1 && n <= p.segments.length), "BAD_SEGMENT", `这份配音只有 ${p.segments.length} 段。`);
        const segs = picked.map((n) => p.segments[n - 1]);
        const total = segs.reduce((n, s) => n + chars(s.text), 0);
        const label = requestedVoice?.label || await voiceLabel(p.settings.voiceId);
        if (a.op === "quote") return { ok: true, projectId: p.id, segments: segs.length, characters: total, voice: label, preview: segs.map((s) => s.text).slice(0, 6), next: `重读第 ${picked.join("、")} 段，${total} 字，用「${label}」，按字数计费，开始吗？旧的音频留着。` };
        const jobs = await engine.enqueue({ projectId: p.id, segmentIds: segs.map((s) => s.id), requestId: a.requestId });
        const link = await book.change((d) => { let x = d.narrations.find((n) => n.projectId === p.id); if (!x) { x = { projectId: p.id, at: new Date().toISOString() }; d.narrations.push(x); } x.watch = { sessionId: session, id: a.requestId, at: new Date().toISOString() }; return structuredClone(x); });
        await progress(link, { state: "running", label: `0 / ${p.segments.length} 段` });
        watch(p.id);
        const provenance = projectIdInSession ? { kind: "standalone" } : await callerOf(exec, await provenanceOf(exec));
        const handoff = voiceHandoff(provenance, existing?.draftId, engine.queuedLines(p.id, jobs).join("\n\n"));
        return { ok: true, projectId: p.id, jobId: a.requestId, jobs: jobs.length, voice: label, handoff, projectContext: `已开始配音「${p.title}」`, next: "配好后会在这段对话通知，右侧可以试听。" };
      }
      const from = a.draftId || a.title || (!a.text && !a.lines?.length) ? await draftLines(a, exec) : null;
      const lines = from ? from.lines : suppliedLines(a);
      need(lines.length, "NO_TEXT", "要念什么？给一段字，或说是哪篇稿子。");
      need(lines.length <= 100, "TOO_MANY", "一次最多 100 段。");
      const total = lines.reduce((n, l) => n + chars(l), 0);
      const voice = await voiceFor(a.voice);
      const caps = await engine.capabilities(voice.provider);
      const summary = { segments: lines.length, characters: total, voice: voice.label || voice.voiceId || "默认音色", channel: { fal: "fal.ai", deck: "DSH Deck", fish: "Fish Audio（我的声音）" }[caps.provider] || caps.provider || "", configured: caps.configured === true,
        ...(from ? { draft: { draftId: from.draft.id, title: from.draft.title, platform: from.platform } } : {}) };
      if (a.op === "quote") return { ok: true, ...summary, preview: lines.slice(0, 6),
        next: caps.configured
          ? `${lines.length} 段、${total} 字，用「${summary.voice}」配，按字数计费，开始吗？`
          : `${lines.length} 段、${total} 字，用「${summary.voice}」配，按字数计费。配音通道尚未配置，先确认配音方案吗？` };
      need(caps.configured === true, "VOICE_UNCONFIGURED", caps.reason || "请先在「设置 → 接口与密钥」配置配音服务。");
      const provenance = await provenanceOf(exec);
      const source = from ? { kind: "creator", id: from.draft.id, title: from.draft.title } : provenance;
      const hash = fingerprint([lines, voice.voiceId, caps.provider, caps.model, a.speed ?? 1, from?.draft.id || "", from?.platform || "", caps.accountScope || ""]);
      const projectTitle = from ? `${from.draft.title} · 旁白`.slice(0, 40) : lines[0].slice(0, 20);
      const projectId = await book.change(async (d) => {
        const prior = d.narrations.find((n) => n.requestId === a.requestId);
        if (prior) {
          need(prior.fingerprint === hash && (!prior.originSession || prior.originSession === session), "REQUEST_CONFLICT", "同一请求编号已用于其他配音。新意图请使用新编号。");
          return prior.projectId;
        }
        const projectId = await engine.create({ title: projectTitle, text: lines.join("\n\n"), settings: { ...(voice.voiceId ? { voiceId: voice.voiceId } : {}), ...(typeof a.speed === "number" ? { speed: a.speed } : {}) } });
        const at = new Date().toISOString();
        d.narrations.push({ requestId: a.requestId, ...(session ? { originSession: session } : {}), fingerprint: hash, linesHash: fingerprint(lines), projectId, voiceLabel: voice.label || "", ...(from ? { draftId: from.draft.id, platform: from.platform } : {}), ...(source ? { source } : {}), ...(from?.script ? { script: from.script } : {}), watch: { sessionId: session, id: a.requestId, at }, at });
        return projectId;
      });
      const jobs = await engine.enqueue({ projectId, requestId: a.requestId });
      const link = (await book.load()).narrations.find((n) => n.projectId === projectId);
      if (link?.watch?.id === a.requestId) {
        await progress(link, { state: "running", label: `0 / ${lines.length} 段` });
        watch(projectId);
      }
      await onStarted(session, projectId);
      const projectContext = `已开始配音「${projectTitle}」`;
      const handoff = voiceHandoff(await callerOf(exec, provenance), from?.draft.id, engine.queuedLines(projectId, jobs).join("\n\n"));
      return { ok: true, projectId, jobId: a.requestId, jobs: jobs.length, ...summary, handoff, projectContext, next: `${projectContext}。配好后宿主会在这里通知。` };
    }),

    make("voice_separate", [
      "把一段视频或音频的人声和伴奏分开（全部在本机，不上传）。用于从原片里取一段干净的人声建「我的声音」，或拿到伴奏。",
      "start：file＝本机路径，或用户在当前对话发送的附件 ID（同时给 fileName）。稿件用 draftId、platform 指定所属成稿。既有参考原片又有本人录制时，按用户的描述给 sourceRole（reference 或 take）。开始后结束本轮，宿主会通知这段对话，成果也保存在声音工作台。state 带本次 id 看 vocals（人声）和 background（去人声轨）。cancel 带 id 停止本次分离。",
      "import：用户已经用别的软件分好了，直接给人声文件（vocals），记下来给 voice_clone 选样本用。",
      "先让用户试听去人声轨；伴奏必须使用 background，不能把 mix、vocals 或原片本身当伴奏。",
    ].join(""), {
      op: str("操作", { required: true, enum: ["start", "state", "cancel", "import"] }),
      file: str("start：视频或音频的本机路径或对话附件 ID"),
      fileName: str("file 或 vocals 为附件 ID 时，发送时显示的原始文件名"),
      vocals: str("import：已分好的人声文件"),
      id: str("state：start 返回的 id"),
      draftId: str("视频稿 ID，在自媒体工作台成稿对话里可以省略"),
      platform: str("视频稿的发布平台", { enum: ["douyin", "xiaohongshu"] }),
      sourceRole: str("reference 参考原片，take 本人录制", { enum: ["reference", "take"] }),
    }, async (a, exec) => {
      const session = exec?.agent?.session;
      const originSession = session?.id || '';
      const projectId = await projectForSession(originSession);
      const currentSeparation = await separationForSession(originSession);
      const provenance = await provenanceOf(exec);
      const link = projectId ? (await book.load()).narrations.find((row) => row.projectId === projectId) : null;
      need(!projectId || !a.draftId || a.draftId === link?.draftId, 'PROJECT_MISMATCH', '这篇稿子不属于当前声音项目。请从对应项目发起分离。');
      need(!link?.platform || !a.platform || a.platform === link.platform, 'PROJECT_MISMATCH', '这个稿件版本不属于当前声音项目。');
      if (a.op === "import") {
        const vocals = resolveFile(a.vocals, a.fileName);
        await localFile(vocals, "人声文件");
        const seconds = await bins.audioSeconds(vocals);
        const id = "sep-" + randomUUID().slice(0, 8);
        const row = { id, source: vocals, vocals, background: "", seconds, status: "done", imported: true, originSession, provenance, ...(projectId ? { projectId } : {}), at: new Date().toISOString() };
        await book.change(d => { d.separations.push(row); });
        if (!projectId && originSession) await onSeparationStarted(originSession, separationObject(row));
        return { ok: true, id, vocals, seconds, next: "用 voice_clone op=sample 从里面选一段 10–30 秒、只有本人在说话的片段。" };
      }
      if (a.op === "state" || a.op === "cancel") {
        if (!a.id && currentSeparation) a = { ...a, id: currentSeparation };
        const rows = projectSeparations((await book.load()).separations, projectId, link);
        // 显式指定了稿子才要求自媒体工作台：只按 id 查一次分离时，没装插件也照常能查。
        const host = a.draftId ? deskChecked() : desk();
        const draftId = a.draftId || (!a.id ? host?.bound?.(exec) : "");
        if (a.draftId) need(typeof host?.remakeSource === "function", "DESK_OLD", "「自媒体工作台」还不能提供稿子的视频素材。请到 DSH Deck 更新「自媒体工作台」后再试。");
        const saved = a.id ? rows.find(row => row.id === a.id)?.reference : null;
        const role = a.sourceRole || (saved && (saved.sourceRole || "reference"));
        const original = draftId ? await host?.remakeSource?.(draftId, a.platform || saved?.platform, role) : null;
        const scope = draftId ? rows.filter(row => sameSource(row.reference, original)) : rows;
        const s = a.id ? scope.find((x) => x.id === a.id) : scope.at(-1);
        if (a.op === "cancel") need(a.id, "NEED_ID", "请提供这次分离的 id。");
        need(s, "NOT_FOUND", "没有找到这次分离。请核对当前稿件、原片和任务编号。");
        const live = separating.get(s.id);
        if (a.op === "cancel" && live) live.controller.abort();
        return describeSeparation(s);
      }
      if (!a.file && !a.draftId && !a.sourceRole && currentSeparation) {
        const previous = (await book.load()).separations.find(row => row.id === currentSeparation);
        if (previous) a = { ...a, file: previous.source, ...(previous.reference ? {
          draftId: previous.reference.draftId, platform: previous.reference.platform, sourceRole: previous.reference.sourceRole,
        } : {}) };
      }
      // 指定了稿子（或没给文件、只能从稿子取原片）时，读写都要自媒体工作台 >= 1。
      const host = a.draftId || a.sourceRole || !a.file ? deskChecked() : desk();
      const draftId = a.draftId || (!a.file || a.sourceRole ? link?.draftId || host?.bound?.(exec) : "");
      if (draftId) need(typeof host?.remakeSource === "function", "DESK_OLD", "「自媒体工作台」还不能提供稿子的视频素材。请到 DSH Deck 更新「自媒体工作台」后再试。");
      const original = draftId ? await host?.remakeSource?.(draftId, a.platform || link?.platform, a.sourceRole) : null;
      if (draftId) need(original?.file, "NO_REFERENCE", "这版还没有指定的视频素材。先获取参考原片或上传录制文件。");
      if (original?.noAudio) throw failure("原片没有可分离的音轨。", "no-audio");
      const file = resolveFile(a.file, a.fileName);
      const source = original?.file || file;
      if (original && file && file !== original.file) {
        const matches = await sameBoundRecording(file, original.file);
        const current = matches && await host.remakeSource(draftId, original.platform, original.sourceRole);
        need(current && current.key === original.key && current.file === original.file, "REFERENCE_CHANGED", "文件与当前版原片不一致，请检查后再分离。");
      }
      const reference = original && { draftId, platform: original.platform, key: original.key,
        ...(original.sourceRole ? { sourceRole: original.sourceRole } : {}) };
      await localFile(source, "原片");
      const id = "sep-" + randomUUID().slice(0, 8);
      const dir = join(directory, "separations", id);
      // Fail fast and clearly before anything runs in the background.
      if (!(await bins.findBin("ffmpeg"))) throw failure("本机没有 ffmpeg。在终端里运行 brew install ffmpeg 装上后再试。", "missing-ffmpeg");
      if (!(await bins.findBin("audio-separator"))) throw failure(bins.SEPARATOR_HINT, "missing-audio-separator");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const controller = new AbortController();
      const live = { controller, stage: "extracting", stages: ["extracting"] };
      const row = { id, source, reference, originSession, provenance, ...(projectId ? { projectId } : {}), status: "running", stages: ["extracting"], at: new Date().toISOString() };
      const existing = await book.change((d) => {
        const active = reference && d.separations.findLast(s => s.status === "running" && sameSource(s.reference, reference));
        if (active) return active;
        d.separations.push(row);
      });
      if (existing) {
        await rm(dir, { recursive: true, force: true });
        const current = (await book.load()).separations.find(row => row.id === existing.id);
        return { ...await describeSeparation(current || existing), reused: true };
      }
      separating.set(id, live);
      const job = (async () => {
        try {
          const mix = await bins.extractMix(source, join(dir, "mix.wav"), { signal: controller.signal });
          const stems = await bins.separate(mix, dir, { signal: controller.signal, onStage: stage => {
            live.stage = stage;
            if (Object.hasOwn(RECORD_STAGES, stage) && !live.stages.includes(stage)) live.stages.push(stage);
          } });
          const seconds = stems.seconds ?? await bins.audioSeconds(stems.vocals);
          controller.signal.throwIfAborted();
          await book.change((d) => {
            controller.signal.throwIfAborted();
            Object.assign(d.separations.find((x) => x.id === id), { status: "done", vocals: stems.vocals, background: stems.background, mix, seconds, models: stems.models, stages: live.stages, finishedAt: new Date().toISOString() });
          });
        } catch (e) {
          await book.change((d) => { Object.assign(d.separations.find((x) => x.id === id), { status: controller.signal.aborted ? "cancelled" : "failed", error: controller.signal.aborted ? "本机分离已取消，原文件保留。" : e.message, stages: live.stages, finishedAt: new Date().toISOString() }); }).catch(() => {});
          await rm(dir, { recursive: true, force: true }).catch(() => {});
        } finally {
          separating.delete(id);
          const settled = (await book.load()).separations.find(item => item.id === id);
          if (originSession && settled) {
            const result = await describeSeparation(settled);
            const text = result.status === 'done' ? '人声和伴奏已分开，可在声音工作台试听和下载。' : receiptError(result.error, '分离没有完成。');
            await Promise.resolve(notify({ sessionId: originSession }, { id, card: separationReceipt(result), text })).catch(() => {});
          }
        }
      })();
      live.job = job;
      if (!projectId && originSession) await onSeparationStarted(originSession, separationObject(row));
      const fileName = basename(source);
      const text = `分离${original?.sourceRole === "reference" ? "参考原片的" : original?.sourceRole === "take" ? "本人录制素材的" : ""}人声和伴奏。`;
      return { ok: true, id, jobId: id, status: "running", statusKey: id, ...reference, source: fileName,
        handoff: voiceHandoff(await callerOf(exec, provenance), reference?.draftId, text, [fileName]),
        next: "已在本机开始分离，结束本轮，完成后由宿主通知。" };
    }),

    make("voice_clone", [
      "我的声音（Fish Audio 私有音色）。只能用用户本人的声音，或说话人明确授权过的声音。",
      "sample：从人声文件（file，通常是 voice_separate 的 vocals）里截一段做样本（start、end 秒；10–60 秒，只有一个人在说话、没有配乐）。",
      "consent：用 ask_user_question 问过用户、他明确确认「这是我本人的声音」或「说话人授权我用」之后，才调；speaker=self｜authorised，name 写说话人。",
      "create：用已记授权的样本建私有音色（title、requestId；要 confirmed=true：用户同意上传这段样本）。state：查训练状态（voiceId）。list：我的声音。",
      "import：导入已存在的 Fish 私有音色，带 voiceId、speaker、name 和 purpose；先确认本人或已授权，在线验证后保存，不会重新建音色。",
      "ab：同一句话的原声片段（original）和用新音色配的（generated，voice_narrate 的 file）拼成对比，前后各一段、中间停 1 秒，响度对齐。",
    ].join(""), {
      op: str("操作", { required: true, enum: ["sample", "consent", "create", "import", "state", "list", "ab"] }),
      file: str("sample：人声文件的本机路径"),
      start: { type: "number", description: "sample：从第几秒开始" },
      end: { type: "number", description: "sample：到第几秒" },
      sample: str("consent/create：sample 返回的样本 id"),
      speaker: str("consent：self 本人｜authorised 已获授权", { enum: ["self", "authorised"] }),
      name: str("consent：说话人怎么称呼"),
      purpose: str("consent：用来做什么，例如「给自己的视频配旁白」"),
      title: str("create：音色名字"),
      requestId: str("create：这次建音色意图的稳定 ID"),
      confirmed: { type: "boolean", description: "create：用户同意把这段样本上传到 Fish Audio" },
      voiceId: str("state/import：音色 ID"),
      original: str("ab：原声片段的本机路径"),
      generated: str("ab：新音色配的同一句话的本机路径"),
    }, async (a, exec) => {
      const d = await book.load();
      if (a.op === "import") {
        need(a.speaker === "self" || a.speaker === "authorised", "NO_CONSENT", "导入前要确认是本人的声音，或已获得说话人授权。");
        need(String(a.name || "").trim(), "NO_NAME", "请记录说话人的称呼。");
        need(typeof hub()?.getVoiceModel === "function", "PROVIDER_OLD", "请更新「接口与密钥」以支持 Fish Audio。");
        const model = await hub().getVoiceModel({ id: a.voiceId });
        need(model.private, "NOT_PRIVATE", "只能导入当前账号的私有音色。");
        const consent = "cst-" + randomUUID();
        await book.change((x) => { x.consents.push({ id: consent, voiceId: model.id, speaker: a.speaker, name: String(a.name).trim().slice(0, 40), purpose: String(a.purpose || "").slice(0, 120), imported: true, at: new Date().toISOString() }); });
        const label = String(a.title || model.title || a.name).trim().slice(0, 40);
        await engine.saveVoice({ voiceId: model.id, label });
        await engine.store.transaction((state) => { Object.assign(state.voices.find((v) => v.voiceId === model.id), { provider: "fish", state: model.state, visibility: model.visibility, accountScope: model.accountScope || "", consent, speaker: a.speaker }); });
        return { ok: true, voiceId: model.id, label, state: model.state, next: model.state === "trained" ? "已导入私有音色，可以用 voice_narrate 配音。" : "已导入，待训练完成后再配音。" };
      }
      if (a.op === "list") {
        const own = (await engine.snapshot()).voices.filter((v) => v.provider === "fish");
        return { ok: true, voices: own.map((v) => ({ voiceId: v.voiceId, label: v.label, state: v.state || "unknown", speaker: v.speaker || "", at: v.createdAt })), next: own.length ? "" : "还没有。要一段 10 秒以上只有本人说话的录音（或视频）。" };
      }
      if (a.op === "sample") {
        await localFile(a.file, "人声文件");
        const total = await bins.audioSeconds(a.file);
        const start = Number(a.start), end = Number(a.end);
        need(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start, "BAD_RANGE", "要给 start 和 end（秒），end 大于 start。");
        need(end <= total + 0.05, "BAD_RANGE", `这个文件只有 ${total.toFixed(1)} 秒。`);
        need(end - start >= 10, "TOO_SHORT", "样本至少 10 秒。挑一段连续、只有一个人说话的。");
        need(end - start <= 60, "TOO_LONG", "样本最多 60 秒，10–30 秒最合适。");
        const id = "smp-" + randomUUID().slice(0, 8);
        await mkdir(join(directory, "samples"), { recursive: true, mode: 0o700 });
        const file = await bins.cutSample(a.file, start, end, join(directory, "samples", `${id}.wav`));
        const session = exec?.agent?.session;
        const provenance = await sourceOfSession(session);
        await book.change((x) => { x.samples.push({ id, file, source: a.file, start, end, seconds: Math.round((end - start) * 10) / 10, at: new Date().toISOString(), ...(session?.id && { originSession: session.id }), ...(provenance && { provenance }) }); x.samples = x.samples.slice(-100); });
        return { ok: true, sample: id, file, seconds: Math.round((end - start) * 10) / 10, next: "请用户先听一下这段（file）。然后用提问卡问清楚：这是你本人的声音，还是说话人授权你用的？确认后 op=consent。" };
      }
      if (a.op === "consent") {
        const s = d.samples.find((x) => x.id === a.sample);
        need(s, "NO_SAMPLE", "没有这个样本。先 op=sample。");
        need(a.speaker === "self" || a.speaker === "authorised", "NO_CONSENT", "要说清楚是本人（self）还是已获授权（authorised）。不确定就不要建音色。");
        need(String(a.name || "").trim(), "NO_NAME", "说话人怎么称呼？");
        const id = "cst-" + randomUUID().slice(0, 8);
        await book.change((x) => { x.consents.push({ id, sample: s.id, speaker: a.speaker, name: String(a.name).trim().slice(0, 40), purpose: String(a.purpose || "").slice(0, 120), at: new Date().toISOString() }); });
        return { ok: true, consent: id, sample: s.id, next: "授权已记在本机。建音色要把这段样本上传到 Fish Audio：问用户同意上传后，op=create confirmed=true。" };
      }
      if (a.op === "create") {
        const s = d.samples.find((x) => x.id === a.sample);
        need(s, "NO_SAMPLE", "没有这个样本。先 op=sample。");
        const consent = [...d.consents].reverse().find((c) => c.sample === s.id);
        need(consent, "NO_CONSENT", "这段样本还没有记授权。先问用户这是不是本人的声音（或已获授权），再 op=consent。");
        need(a.confirmed === true, "CONFIRM", "建音色要把样本上传到 Fish Audio。问用户同意后再带 confirmed=true。");
        need(typeof a.requestId === "string" && /^[\w-]{8,200}$/u.test(a.requestId), "NO_REQUEST", "create 要带 requestId（这次意图的稳定 ID）。");
        const h = hub();
        need(typeof h?.createVoiceModel === "function", "PROVIDER_OLD", "需要把「接口与密钥」更新到 0.8 以上（带 Fish Audio）。");
        const title = String(a.title || `${consent.name}的声音`).trim().slice(0, 40);
        const model = await h.createVoiceModel({ title, sample: { data: await readFile(s.file), mimeType: "audio/wav", name: "reference.wav" }, idempotencyKey: "clone-" + a.requestId });
        need(model.private, "NOT_PRIVATE", "创建结果不是私有音色，已停止。");
        await engine.saveVoice({ voiceId: model.id, label: title });
        await engine.store.transaction((state) => { const v = state.voices.find((x) => x.voiceId === model.id); Object.assign(v, { provider: "fish", state: model.state, visibility: model.visibility, accountScope: model.accountScope || "", sample: s.id, consent: consent.id, speaker: consent.speaker }); });
        return { ok: true, voiceId: model.id, label: title, state: model.state, next: model.state === "trained" ? "音色好了。可以用 voice_narrate voice=mine 配旁白；想听像不像，配一句原片里说过的话，再 op=ab。" : "Fish 在训练，通常一两分钟。稍后 op=state 查。" };
      }
      if (a.op === "state") {
        const voices = (await engine.snapshot()).voices;
        const saved = a.voiceId ? voices.find((v) => v.voiceId === a.voiceId) : voices.filter((v) => v.provider === "fish").at(-1);
        need(saved?.provider === "fish", "NOT_FOUND", "没有这个「我的声音」。");
        const model = await refreshVoice(saved);
        return { ok: true, voiceId: saved.voiceId, label: saved.label, state: model.state, next: model.state === "trained" ? "可以用了：voice_narrate voice=mine。" : model.state === "failed" ? "训练失败了。换一段更干净的样本再建。" : "还在训练。" };
      }
      // ab
      await localFile(a.original, "原声片段");
      await localFile(a.generated, "新配的片段");
      await mkdir(join(directory, "compare"), { recursive: true, mode: 0o700 });
      const file = await bins.abCompare(a.original, a.generated, join(directory, "compare", `ab-${Date.now()}.wav`));
      const first = await bins.audioSeconds(a.original);
      return { ok: true, file, seconds: await bins.audioSeconds(file), b: Math.round((first + 1) * 100) / 100, next: `对比文件：先原声，停 1 秒，再新音色（从第 ${(first + 1).toFixed(1)} 秒开始）。两段响度已对齐，像不像请用户自己听。` };
    }),
  ];
  // The page's reads ride along with the tools (not a tool: nothing for the model to call).
  Object.defineProperty(tools, "library", { value: library });
  return tools;
}

/** The short note every conversation gets, so voice requests reach these tools from anywhere. */
export const VOICE_ROUTING = [
  "## 配音和我的声音（声音工作台）",
  "配旁白用 voice_narrate：用 voices 查音色，用 quote 按标题、稿件 ID 或文字报段数、字数、音色和计费方式。报价成功后用 ask_user_question 询问，用户同意才 start（confirmed=true），再 state 查音频。若 configured=false，用提问卡让用户审阅配音方案，说明配置后才能制作，停在提问卡，禁止 start。",
  "要用自己的声音：voice_clone（样本 → 问清授权 → 同意上传 → 建私有音色）；人声和伴奏要先分开时用 voice_separate。只能用本人或已授权的声音。用「我的声音」配音只走 Fish Audio，不需要 fal.ai 或 Deck；别的音色才走默认配音通道。",
  "**配音、建音色都要用户先确认。**",
  "回复用用户看得懂的操作和成果名称，不要说出工具名、技能名或内部参数。",
].join("\n");

/** The small skills behind these tools: installed or updated from DSH Deck once, a little after start, without asking. */
export function ensureSkills(names, logger, label, delay = 20_000) {
  const timer = setTimeout(async () => {
    const deck = globalThis.__dshDeckSkills
    if (typeof deck?.ensure !== 'function') return
    try {
      const done = await deck.ensure(names)
      const changed = done.filter((x) => x.state === 'installed' || x.state === 'updated')
      if (changed.length) logger?.info?.('%s: skills %s', label, changed.map((x) => `${x.name}@${x.version}`).join(', '))
    } catch (error) { logger?.warn?.('%s: skills not checked (%s)', label, error?.message ?? error) }
  }, delay)
  timer.unref?.()
  return () => clearTimeout(timer)
}
