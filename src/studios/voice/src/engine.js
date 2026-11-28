import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Store, atomicWrite, failure } from "./store.js";
import { writeZip } from "./vendor/zip.js";
import { validateAudio } from "./media.js";

const ACTIVE = new Set(["queued", "submitting", "pending", "downloading"]);
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const id = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,200}$/u.test(value);
const characters = (text) => [...text].length;
const PROJECT_MAX = 50000;
const SETTING_KEYS = ["voiceId", "language", "speed", "volume", "pitch", "emotion"];
/** Only the fields the caller actually sent; the rest stay as they are. */
const settingsPatch = (input) =>
  Object.fromEntries(
    SETTING_KEYS.filter((k) => input?.[k] !== undefined).map((k) => [k, input[k]]),
  );
const cleanTitle = (text) =>
  [...String(text || "未命名配音").trim()].slice(0, 100).join("") ||
  "未命名配音";
export function splitScript(text, max = 1000) {
  if (typeof text !== "string" || !text.trim() || characters(text) > PROJECT_MAX)
    throw failure(`稿件需要 1–${PROJECT_MAX} 个字`);
  const parts = [];
  for (const paragraph of text
    .replaceAll("\r\n", "\n")
    .split(/\n\s*\n/u)
    .map((s) => s.trim())
    .filter(Boolean)) {
    let remaining = [...paragraph];
    while (remaining.length > max) {
      let cut = max;
      for (let i = max; i > max / 2; i--)
        if (/[。！？.!?；;\n]/u.test(remaining[i - 1])) {
          cut = i;
          break;
        }
      parts.push(remaining.splice(0, cut).join("").trim());
    }
    if (remaining.length) parts.push(remaining.join("").trim());
  }
  if (parts.length > 100) throw failure("一份工程最多 100 段，请拆成多个工程");
  return parts;
}
export function validateSettings(input = {}) {
  const s = {
    voiceId: input.voiceId || "Wise_Woman",
    language: input.language || "auto",
    speed: input.speed ?? 1,
    volume: input.volume ?? 1,
    pitch: input.pitch ?? 0,
    emotion: input.emotion || "",
  };
  if (typeof s.voiceId !== "string" || !/^[\w.-]{1,150}$/u.test(s.voiceId))
    throw failure("音色 ID 只能含英文、数字、下划线、点或短横线");
  if (
    typeof s.language !== "string" ||
    s.language.length > 40 ||
    !/^[\w,]+$/u.test(s.language)
  )
    throw failure("语言格式无效");
  for (const [key, min, max] of [
    ["speed", 0.5, 2],
    ["volume", 0, 10],
    ["pitch", -12, 12],
  ])
    if (
      typeof s[key] !== "number" ||
      !Number.isFinite(s[key]) ||
      s[key] < min ||
      s[key] > max
    )
      throw failure(`${key} 超出允许范围`);
  if (!Number.isInteger(s.pitch)) throw failure("音调必须是整数");
  if (
    s.emotion &&
    ![
      "happy",
      "sad",
      "angry",
      "fearful",
      "disgusted",
      "surprised",
      "neutral",
    ].includes(s.emotion)
  )
    throw failure("情绪选项无效");
  return s;
}
const projectIn = (state, projectId) => {
  const p = state.projects.find((p) => p.id === projectId);
  if (!p) throw failure("找不到这个配音工程", "not-found", 404);
  return p;
};
const segmentIn = (p, segmentId) => {
  const s = p.segments.find((s) => s.id === segmentId);
  if (!s) throw failure("找不到这个段落", "not-found", 404);
  return s;
};
export class VoiceEngine {
  constructor({
    directory,
    hub,
    pollMs = 1500,
    logger = console,
    autoStart = true,
  }) {
    this.store = new Store(directory);
    this.hub = hub;
    this.logger = logger;
    this.pollMs = pollMs;
    this.stopped = false;
    this.working = false;
    this.lastError = "";
    this.pendingReceipts = new Map();
    this.abort = new AbortController();
    this.ready = this.init(autoStart);
  }
  async init(autoStart) {
    await this.store.ready;
    const interrupted = this.store.state.projects.some((p) =>
      p.jobs.some(
        (j) =>
          j.status === "submitting" || (j.status === "queued" && !j.provider),
      ),
    );
    if (interrupted)
      await this.store.transaction(async (state) => {
        for (const p of state.projects)
          for (const j of p.jobs) {
            if (j.status === "queued" && !j.provider) {
              j.status = "cancelled";
              j.error =
                "旧版排队任务未记录配音通道，没有自动提交；请确认通道后重新生成。";
            } else if (j.status === "submitting") {
              let receipt;
              try {
                receipt = JSON.parse(
                  await readFile(
                    join(this.store.directory, "receipts", j.id + ".json"),
                    "utf8",
                  ),
                );
              } catch (error) {
                if (error.code !== "ENOENT")
                  this.lastError = "任务回执无法读取，请核对原任务。";
              }
              if (
                receipt?.jobId === j.id &&
                id(receipt.taskId) &&
                receipt.provider === j.provider
              )
                Object.assign(j, receipt);
              if (!j.taskId && j.provider === "deck" && id(j.idempotencyKey))
                j.taskId = j.idempotencyKey;
              j.status = j.taskId ? "pending" : "uncertain";
              j.error = j.taskId
                ? ""
                : "提交期间程序中断，可能已计费。不会自动重新提交；请在服务商核对任务。";
            }
          }
      });
    if (autoStart) {
      this.timer = setInterval(
        () =>
          this.tick().catch((e) => {
            this.lastError = e.message;
          }),
        this.pollMs,
      );
      this.timer.unref?.();
    }
  }
  async close() {
    this.stopped = true;
    this.abort.abort();
    await this.ready.catch(() => {});
    clearInterval(this.timer);
    if (this.running) await this.running.catch(() => {});
    await this.store.close();
  }
  provider() {
    const hub = this.hub?.();
    if (
      !hub ||
      typeof hub.submitSpeech !== "function" ||
      typeof hub.querySpeech !== "function"
    )
      throw failure(
        "需要安装或更新「接口与密钥」到 0.6.0 及以上",
        "provider-missing",
        503,
      );
    return hub;
  }
  async capabilities(provider) {
    try {
      return await this.provider().getSpeechCapabilities(provider ? { provider } : undefined);
    } catch (e) {
      return {
        supported: false,
        configured: false,
        reason: e.message,
        voices: [],
        languages: ["auto", "Chinese", "English"],
        emotions: [],
        maxCharacters: 5000,
      };
    }
  }
  async snapshot() {
    await this.ready;
    const copy = structuredClone(this.store.state);
    for (const p of copy.projects) {
      delete p.requests;
      for (const j of p.jobs) {
        delete j.remoteUrl;
        delete j.requestHash;
        delete j.text;
        j.audioUrl = j.file ? "api/voice/audio?jobId=" + j.id : null;
        j.outdated =
          j.segmentRevision !==
            p.segments.find((s) => s.id === j.segmentId)?.revision ||
          digest(j.settings) !== digest(p.settings);
      }
    }
    return { ...copy, lastError: this.lastError };
  }
  /** Text accepted by the queue, including an older take when a request is replayed. */
  queuedLines(projectId, jobIds) {
    const jobs = projectIn(this.store.state, projectId).jobs;
    return jobIds.map((id) => jobs.find((job) => job.id === id)?.text).filter(Boolean);
  }
  async requestStatuses(projectId, requestId) {
    await this.ready;
    const project = this.store.state.projects.find(({ id }) => id === projectId);
    return project?.jobs.filter((job) => job.requestId === requestId).map(({ status }) => status) || [];
  }
  async create({ title, text, settings }) {
    await this.ready;
    const parts = splitScript(text),
      config = validateSettings(settings);
    const project = {
      id: randomUUID(),
      title: cleanTitle(title || parts[0].slice(0, 20)),
      settings: config,
      segments: parts.map((text) => ({
        id: randomUUID(),
        text,
        revision: 1,
        activeJobId: null,
        selectedJobId: null,
      })),
      jobs: [],
      requests: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await this.store.transaction((state) => {
      if (state.projects.length >= 200)
        throw failure("最多保存 200 份工程，请归档后继续");
      state.projects.unshift(project);
    });
    return project.id;
  }
  async edit({ projectId, segmentId, text, revision, settings, title }) {
    await this.ready;
    return this.store.transaction((state) => {
      const p = projectIn(state, projectId);
      if (segmentId) {
        const s = segmentIn(p, segmentId);
        if (s.revision !== revision)
          throw failure(
            "段落已被另一处修改，请刷新后再编辑",
            "stale-version",
            409,
          );
        if (typeof text !== "string" || !text.trim() || characters(text) > 5000)
          throw failure("每段需要 1–5000 个字");
        const before = p.segments.reduce((n, x) => n + characters(x.text), 0);
        const total = before - characters(s.text) + characters(text.trim());
        // Shortening an already-oversized legacy project is still allowed.
        if (total > PROJECT_MAX && total > before)
          throw failure(
            `改完后工程共 ${total} 字，超过单个工程 ${PROJECT_MAX} 字上限 ${total - PROJECT_MAX} 字；请缩短，或拆到新工程`,
            "project-too-long",
          );
        if (text !== s.text) {
          s.text = text.trim();
          s.revision++;
          for (const j of p.jobs)
            if (j.segmentId === s.id && j.status === "queued") {
              j.status = "cancelled";
              j.error = "文字已修改，未提交的旧任务已取消。";
            }
        }
      }
      if (settings) {
        // Partial update: only the fields that were sent change.
        const patch = settingsPatch(settings);
        if ("voiceId" in patch && (typeof patch.voiceId !== "string" || !patch.voiceId.trim()))
          throw failure("音色 ID 不能为空");
        const next = validateSettings({ ...p.settings, ...patch });
        if (digest(next) !== digest(p.settings))
          for (const j of p.jobs)
            if (j.status === "queued") {
              j.status = "cancelled";
              j.error = "参数已修改，未提交的旧任务已取消。";
            }
        p.settings = next;
      }
      if (title !== undefined) p.title = cleanTitle(title);
      p.updatedAt = new Date().toISOString();
      return p.id;
    });
  }
  async saveVoice({ voiceId, label }) {
    if (typeof voiceId !== "string" || !voiceId.trim())
      throw failure("收藏音色需要音色 ID", "voice-id-required");
    voiceId = voiceId.trim();
    validateSettings({ voiceId });
    if (typeof label !== "string" || !label.trim() || label.length > 60)
      throw failure("音色名称需要 1–60 个字符");
    return this.store.transaction((state) => {
      const existing = state.voices.find((v) => v.voiceId === voiceId);
      if (existing) existing.label = label.trim();
      else {
        if (state.voices.length >= 100) throw failure("最多收藏 100 个音色");
        state.voices.push({
          voiceId,
          label: label.trim(),
          createdAt: new Date().toISOString(),
        });
      }
    });
  }
  async removeVoice(voiceId) {
    return this.store.transaction((state) => {
      state.voices = state.voices.filter((v) => v.voiceId !== voiceId);
    });
  }
  async enqueue({
    projectId,
    segmentIds,
    requestId,
    acknowledgeUncertain = false,
  }) {
    await this.ready;
    if (!id(requestId)) throw failure("生成请求需要稳定的 requestId");
    const p = projectIn(this.store.state, projectId);
    const ids = segmentIds || p.segments.map((s) => s.id);
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
      throw failure("请选择不重复的段落");
    const hash = digest({ projectId, ids });
    const previous = p.requests.find((r) => r.id === requestId);
    if (previous) {
      if (previous.hash !== hash)
        throw failure("同一请求编号不能用于不同段落", "request-conflict", 409);
      return previous.jobs;
    }
    // A voice of one's own (「我的声音」) lives at one service: its jobs go there, whatever the default is.
    const own = this.store.state.voices.find((v) => v.voiceId === p.settings.voiceId && v.provider);
    if (!own && /^[a-f0-9]{24,64}$/iu.test(p.settings.voiceId))
      throw failure("这个音色 ID 尚未关联服务。Fish 私有音色请先在对话里导入，不能当作默认通道的音色使用。", "voice-import-required");
    if (own && own.state && own.state !== "trained")
      throw failure("这个音色还没训练好，先查一下它的状态", "voice-not-ready", 409);
    const capabilities = await this.capabilities(own?.provider);
    if (own?.accountScope && own.accountScope !== capabilities.accountScope)
      throw failure("Fish Audio 凭据已变更，请重新导入私有音色后配音", "account-changed", 409);
    if (capabilities.provider === "fish" && (p.settings.language !== "auto" || p.settings.emotion || p.settings.pitch !== 0 || p.settings.volume !== 1))
      throw failure("Fish 私有音色支持语速设置；请将语言设为自动、情绪设为自动、音调设为 0、音量设为 1 后再生成。", "invalid-speech");
    if (!capabilities.configured)
      throw failure(
        capabilities.reason || "请先配置 fal.ai 密钥",
        "provider-unconfigured",
        409,
      );
    if (
      capabilities.languages &&
      !capabilities.languages.includes(p.settings.language)
    )
      throw failure("当前服务商不支持所选语言");
    const result = await this.store.transaction((state) => {
      const project = projectIn(state, projectId);
      const again = project.requests.find((r) => r.id === requestId);
      if (again) {
        if (again.hash !== hash)
          throw failure("请求编号已被用于其他段落", "request-conflict", 409);
        return again.jobs;
      }
      const segments = ids.map((s) => segmentIn(project, s));
      if (
        segments.some((s) =>
          project.jobs.some(
            (j) => j.segmentId === s.id && ACTIVE.has(j.status),
          ),
        )
      )
        throw failure(
          "所选段落已有进行中的任务；请等待当前任务结束",
          "segment-busy",
          409,
        );
      if (
        acknowledgeUncertain !== true &&
        segments.some(
          (s) =>
            project.jobs.find((j) => j.id === s.activeJobId)?.status ===
            "uncertain",
        )
      )
        throw failure(
          "之前的提交结果不明，可能已经计费。请核对原任务；确需重新付费生成时设置 acknowledgeUncertain。",
          "uncertain-submit",
          409,
        );
      if (project.jobs.length + segments.length > 2000)
        throw failure("工程已经保存 2000 个音频版本，请新建工程继续");
      const jobs = segments.map((s) => ({
        id: randomUUID(),
        idempotencyKey: "voice-" + randomUUID(),
        provider: capabilities.provider || "fal",
        accountScope: capabilities.accountScope || "",
        model: capabilities.model,
        requestId,
        segmentId: s.id,
        segmentRevision: s.revision,
        text: s.text,
        settings: { ...project.settings },
        status: "queued",
        taskId: null,
        file: null,
        createdAt: new Date().toISOString(),
      }));
      for (const j of jobs) {
        project.jobs.push(j);
        segmentIn(project, j.segmentId).activeJobId = j.id;
      }
      project.requests.push({
        id: requestId,
        hash,
        jobs: jobs.map((j) => j.id),
      });
      project.updatedAt = new Date().toISOString();
      return jobs.map((j) => j.id);
    });
    return result;
  }
  async updateJob(projectId, jobId, patch) {
    await this.store.transaction((state) => {
      const p = projectIn(state, projectId);
      const j = p.jobs.find((j) => j.id === jobId);
      if (!j) throw failure("找不到任务");
      if (patch.status && patch.status !== j.status) p.updatedAt = new Date().toISOString();
      Object.assign(j, patch);
      if (patch.status === "succeeded") {
        const s = segmentIn(p, j.segmentId);
        const matches = (job) =>
          job &&
          job.status === "succeeded" &&
          s.revision === job.segmentRevision &&
          digest(job.settings) === digest(p.settings);
        // A recovered older task must not replace a newer take that is already
        // current; it stays in the history instead.
        const chosen = p.jobs.find((x) => x.id === s.selectedJobId);
        const newer =
          chosen && chosen.id !== j.id && p.jobs.indexOf(chosen) > p.jobs.indexOf(j) && matches(chosen);
        if (matches(j) && !newer) s.selectedJobId = j.id;
      }
    });
  }
  async recover({ projectId, jobId, taskId }) {
    await this.ready;
    const p = projectIn(this.store.state, projectId);
    const j = p.jobs.find((j) => j.id === jobId);
    if (!j || !["uncertain", "failed"].includes(j.status))
      throw failure("只有待核对或失败任务可以关联原任务编号");
    if (!id(taskId)) throw failure("任务编号格式无效");
    await this.updateJob(projectId, jobId, {
      taskId,
      status: "pending",
      nextPollAt: 0,
      retryCount: 0,
      error: "",
    });
  }
  async cancelQueued({ projectId, jobId }) {
    await this.ready;
    await this.store.transaction((state) => {
      const p = projectIn(state, projectId),
        j = p.jobs.find((j) => j.id === jobId);
      if (!j || j.status !== "queued")
        throw failure("只有尚未提交的排队任务可以取消。已提交任务仍可能计费。");
      j.status = "cancelled";
      j.error = "";
      p.updatedAt = new Date().toISOString();
    });
  }

  async tick() {
    await this.ready;
    if (this.stopped || this.working) return;
    this.working = true;
    this.running = this.work();
    try {
      await this.running;
    } finally {
      this.working = false;
      this.running = null;
    }
  }
  async work() {
    for (const [jobId, pending] of this.pendingReceipts) {
      try {
        await atomicWrite(
          join(this.store.directory, "receipts", jobId + ".json"),
          JSON.stringify(pending.receipt),
        );
        await this.updateJob(pending.projectId, jobId, {
          ...pending.receipt,
          status: "pending",
          error: "",
        });
        this.pendingReceipts.delete(jobId);
      } catch (error) {
        this.lastError = `任务 ${pending.receipt.taskId} 已受理，回执尚未保存：${error.message}`;
      }
    }
    const candidates = this.store.state.projects.flatMap((p) =>
      p.jobs
        .filter((j) => ["queued", "pending", "downloading"].includes(j.status))
        .map((job) => ({ projectId: p.id, job })),
    );
    const start = Math.max(
      0,
      candidates.findIndex((x) => x.job.id === this.lastJobId) + 1,
    );
    const ordered = [...candidates.slice(start), ...candidates.slice(0, start)];
    const selected = ordered.find((x) => !(x.job.nextPollAt > Date.now()));
    if (!selected) return;
    const { projectId } = selected;
    const job = structuredClone(selected.job);
    this.lastJobId = job.id;
    let acceptedTask;
    let hub;
    try {
      hub = this.provider();
    } catch (e) {
      this.lastError = e.message;
      return;
    }
    try {
      if (job.status === "queued") {
        // Claim a queued job in the same transaction that checks cancellation.
        const claimed = await this.store.transaction((state) => {
          const current = projectIn(state, projectId).jobs.find(
            (j) => j.id === job.id,
          );
          if (current?.status !== "queued") return false;
          current.status = "submitting";
          current.submittedAt = new Date().toISOString();
          return true;
        });
        if (!claimed) return;
        let task;
        try {
          task = await hub.submitSpeech({
            ...job.settings,
            text: job.text,
            provider: job.provider,
            accountScope: job.accountScope,
            idempotencyKey: job.idempotencyKey,
            caller: "声音工作台",
            signal: this.abort.signal,
          });
        } catch (error) {
          const taskId =
            error.taskId ||
            (job.provider === "deck" && error.uncertain !== false
              ? job.idempotencyKey
              : null);
          if (taskId && id(taskId))
            acceptedTask = {
              jobId: job.id,
              taskId,
              provider: job.provider,
              model: job.model,
            };
          if (acceptedTask)
            this.pendingReceipts.set(job.id, {
              projectId,
              receipt: acceptedTask,
            });
          if (acceptedTask)
            await atomicWrite(
              join(this.store.directory, "receipts", job.id + ".json"),
              JSON.stringify(acceptedTask),
            );
          await this.updateJob(projectId, job.id, {
            status: acceptedTask
              ? "pending"
              : error.uncertain === false ||
                  [
                    "invalid-speech",
                    "invalid-provider",
                    "provider-unconfigured",
                  ].includes(error.code)
                ? "failed"
                : "uncertain",
            taskId: acceptedTask?.taskId || null,
            error: error.message,
          });
          this.pendingReceipts.delete(job.id);
          return;
        }
        if (!id(task.taskId))
          throw failure(
            "服务商没有返回可用的任务编号；请到控制台核对",
            "bad-task",
          );
        acceptedTask = {
          jobId: job.id,
          taskId: task.taskId,
          provider: task.provider || job.provider,
          model: task.model,
        };
        this.pendingReceipts.set(job.id, { projectId, receipt: acceptedTask });
        await atomicWrite(
          join(this.store.directory, "receipts", job.id + ".json"),
          JSON.stringify(acceptedTask),
        );
        await this.updateJob(projectId, job.id, {
          status: "pending",
          taskId: task.taskId,
          provider: task.provider || job.provider,
          model: task.model,
          error: "",
        });
        this.pendingReceipts.delete(job.id);
        return;
      }
      if (job.status === "pending") {
        const result = await hub.querySpeech({
          taskId: job.taskId,
          provider: job.provider,
          signal: this.abort.signal,
        });
        if (result.status === "failed") {
          await this.updateJob(projectId, job.id, {
            status: "failed",
            error: result.error || "配音生成失败",
          });
          return;
        }
        if (result.status !== "succeeded") {
          await this.updateJob(projectId, job.id, {
            error: "",
            nextPollAt: Date.now() + this.pollMs,
          });
          return;
        }
        if (typeof result.url !== "string")
          throw failure("任务完成但缺少音频地址");
        await this.updateJob(projectId, job.id, {
          status: "downloading",
          remoteUrl: result.url,
          durationMs: result.durationMs || 0,
          error: "",
        });
        return;
      }
      const audio = await hub.downloadSpeech({
        url: job.remoteUrl,
        signal: this.abort.signal,
      });
      if (
        !Buffer.isBuffer(audio.buffer) ||
        audio.buffer.length === 0 ||
        audio.buffer.length > 64 * 1024 * 1024 ||
        ![".mp3", ".wav", ".ogg", ".flac"].includes(audio.suffix)
      )
        throw failure("服务商返回的音频格式或大小无效");
      const file = job.id + audio.suffix;
      await atomicWrite(
        join(this.store.directory, "audio", file),
        audio.buffer,
      );
      const decoded = job.provider === "fish" ? await validateAudio(join(this.store.directory, "audio", file), { signal: this.abort.signal }) : null;
      await this.updateJob(projectId, job.id, {
        status: "succeeded",
        file,
        mime: audio.mime,
        size: audio.buffer.length,
        sha256: createHash("sha256").update(audio.buffer).digest("hex"),
        ...(decoded ? { durationMs: Math.round(decoded.seconds * 1000) } : {}),
        finishedAt: new Date().toISOString(),
        error: "",
      });
      this.lastError = "";
    } catch (error) {
      this.lastError = error.message;
      const live = projectIn(this.store.state, projectId).jobs.find(
        (j) => j.id === job.id,
      );
      try {
        await this.updateJob(projectId, job.id, {
          ...(acceptedTask
            ? { ...acceptedTask, status: "pending" }
            : live.status === "submitting" ||
                [
                  "unknown-task",
                  "deck-credential-changed",
                  "deck-task-unknown",
                  "invalid-task",
                  "account-changed",
                  "bad-audio",
                  "local-failed",
                  "missing-ffmpeg",
                ].includes(error.code)
              ? { status: "uncertain" }
              : {}),
          retryCount: (live.retryCount || 0) + 1,
          nextPollAt:
            Date.now() +
            Math.min(60000, 1000 * 2 ** Math.min(6, live.retryCount || 0)),
          error: error.message,
        });
      } catch (persist) {
        this.logger.error?.(
          "voice-workbench: cannot persist task state: " + persist.message,
        );
      }
    }
  }
  async audio(jobId) {
    await this.ready;
    if (!id(jobId)) throw failure("音频编号无效");
    let job;
    for (const p of this.store.state.projects) {
      job = p.jobs.find((j) => j.id === jobId);
      if (job) break;
    }
    if (
      !job?.file ||
      !new RegExp("^" + job.id + "\\.(mp3|wav|ogg|flac)$", "u").test(job.file)
    )
      throw failure("音频尚未就绪", "not-found", 404);
    const path = join(this.store.directory, "audio", job.file);
    return {
      path,
      mime: job.mime,
      filename: job.file,
      size: (await stat(path)).size,
    };
  }
  async exportProject(projectId, { write = false } = {}) {
    await this.ready;
    const p = structuredClone(projectIn(this.store.state, projectId));
    const members = [],
      manifest = {
        title: p.title,
        format: "ordered-segment-audio",
        merged: false,
        exportedAt: new Date().toISOString(),
        settings: p.settings,
        segments: [],
      };
    let total = 0;
    for (let i = 0; i < p.segments.length; i++) {
      const s = p.segments[i],
        job = p.jobs.find((j) => j.id === s.selectedJobId);
      if (
        ACTIVE.has(p.jobs.find((j) => j.id === s.activeJobId)?.status) ||
        !job ||
        job.status !== "succeeded" ||
        job.segmentRevision !== s.revision ||
        digest(job.settings) !== digest(p.settings)
      )
        throw failure(
          `第 ${i + 1} 段还没有与当前文字和参数一致的音频，请生成后再导出`,
          "incomplete-project",
          409,
        );
      const audio = await this.audio(job.id);
      total += audio.size;
      if (total > 256 * 1024 * 1024)
        throw failure("音频包超过 256 MB，请分别下载");
      const filename = String(i + 1).padStart(3, "0") + "-" + audio.filename;
      members.push({
        name: filename,
        data: await readFile(audio.path),
        method: 0,
      });
      manifest.segments.push({
        index: i + 1,
        file: filename,
        text: s.text,
        voiceId: job.settings.voiceId,
        durationMs: job.durationMs || null,
        provider: job.provider,
        model: job.model,
        taskId: job.taskId,
      });
    }
    members.push(
      {
        name: "manifest.json",
        data: Buffer.from(JSON.stringify(manifest, null, 2)),
      },
      {
        name: "配音稿.txt",
        data: Buffer.from(
          p.segments.map((s, i) => `【${i + 1}】\n${s.text}`).join("\n\n"),
        ),
      },
      {
        name: "说明.txt",
        data: Buffer.from(
          "这是按顺序排列的分段音频包，不是合并后的单条 MP3。音频文件按 001、002… 顺序使用；原文与参数见 manifest.json。\n",
        ),
      },
    );
    const buffer = writeZip(members),
      filename =
        cleanTitle(p.title).replace(/[<>:"/\\|?*\x00-\x1f]/gu, "_") +
        "-分段音频.zip";
    let path;
    if (write) {
      path = join(
        this.store.directory,
        "exports",
        p.id + "-" + this.store.state.revision + ".zip",
      );
      await atomicWrite(path, buffer);
    }
    return { buffer, filename, path, segmentCount: p.segments.length };
  }
}
