/**
 * 本机音频处理：ffmpeg / ffprobe / audio-separator，都用参数数组启动，有超时，可取消。
 * Nothing here talks to the network.
 */
import { spawn } from "node:child_process";
import { access, constants, mkdtemp, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { failure } from "./store.js";

const DIRS = () => [
  ...String(process.env.PATH || "").split(":").filter(Boolean),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  join(homedir(), ".local", "bin"),
  join(homedir(), ".cache", "audio-separator", "venv", "bin"),
  join(homedir(), ".cache", "audio-separator", "xhs-venv", "bin"),
  ...["3.14", "3.13", "3.12", "3.11", "3.10"].map((v) => join(homedir(), "Library", "Python", v, "bin")),
];
const found = new Map();
export async function findBin(name) {
  const configured = name === "audio-separator" ? process.env.DSH_AUDIO_SEPARATOR_BIN : "";
  const candidates = [configured && isAbsolute(configured) ? configured : "", found.get(name), ...DIRS().map((dir) => join(dir, name))].filter(Boolean);
  for (const path of new Set(candidates)) {
    try {
      await access(path, constants.X_OK);
      found.set(name, path);
      return path;
    } catch {}
  }
  found.delete(name); // An installation made while DSH is open must be discovered on the next attempt.
  return "";
}
/** For tests: forget what was found. */
export function resetBins() { found.clear(); }

export function run(bin, args, { timeout = 120_000, signal, includeStderr = false } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(failure("本机处理已取消", "local-cancelled")); return; }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const stop = () => child.kill("SIGKILL");
    const timer = setTimeout(stop, timeout);
    signal?.addEventListener?.("abort", stop, { once: true });
    child.stdout.on("data", (d) => { if (out.length < 1 << 20) out += d; });
    child.stderr.on("data", (d) => { err = (err + d).slice(-(1 << 16)); });
    child.on("error", (e) => { clearTimeout(timer); signal?.removeEventListener?.("abort", stop); reject(e); });
    child.on("close", (code, sig) => {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", stop);
      if (code === 0) resolve(includeStderr ? { stdout: out, stderr: err } : out);
      else reject(failure(sig ? "本机处理超时或被取消" : "本机音频处理失败：" + err.trim().split("\n").slice(-2).join(" ").slice(0, 300), "local-failed", 500));
    });
  });
}

async function need(name, hint) {
  const bin = await findBin(name);
  if (!bin) throw failure(hint, "missing-" + name, 503);
  return bin;
}
const FFMPEG_HINT = "本机没有 ffmpeg。在终端里运行 brew install ffmpeg 装上后再试。";

/** Seconds of the first audio stream. */
export async function audioSeconds(file, opts) {
  const bin = await need("ffprobe", FFMPEG_HINT);
  const out = await run(bin, ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=duration:format=duration", "-of", "json", file], { timeout: 30_000, ...opts });
  let info;
  try { info = JSON.parse(out); } catch { throw failure("读不出这个文件的时长", "bad-audio"); }
  const seconds = Number(info.streams?.[0]?.duration) || Number(info.format?.duration) || 0;
  if (!info.streams?.length) throw failure("这个文件里没有声音", "no-audio");
  return Math.round(seconds * 1000) / 1000;
}

/** Decode the complete stream before announcing a newly generated Fish recording as ready. */
export async function validateAudio(file, opts = {}) {
  const bin = await need("ffmpeg", FFMPEG_HINT);
  await run(bin, ["-nostdin", "-v", "error", "-xerror", "-i", file, "-map", "0:a:0", "-f", "null", "-"], { timeout: 300_000, ...opts });
  const seconds = await audioSeconds(file, opts);
  if (!(seconds > 0)) throw failure("生成音频没有有效时长", "bad-audio");
  return { seconds };
}

/** One file from many, in order: 48 kHz mono 16-bit WAV (what video projects take). */
export async function joinAudio(files, out, { gapMs = 120 } = {}) {
  if (!files.length) throw failure("没有可合并的音频", "empty");
  const bin = await need("ffmpeg", FFMPEG_HINT);
  const inputs = files.flatMap((f) => ["-i", f]);
  const silence = gapMs > 0 && files.length > 1;
  const parts = files.map((_, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono[a${i}]`);
  const order = files.flatMap((_, i) => (silence && i < files.length - 1 ? [`[a${i}]`, `[s${i}]`] : [`[a${i}]`]));
  const gaps = silence ? files.slice(0, -1).map((_, i) => `aevalsrc=0:d=${gapMs / 1000}:s=48000:c=mono[s${i}]`) : [];
  const graph = [...parts, ...gaps, `${order.join("")}concat=n=${order.length}:v=0:a=1[out]`].join(";");
  await run(bin, ["-nostdin", "-v", "error", "-y", ...inputs, "-filter_complex", graph, "-map", "[out]", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out], { timeout: 300_000 });
  return out;
}

/** The mix of a video or audio file as a WAV (source rate and channels kept). */
export async function extractMix(file, out, opts) {
  const bin = await need("ffmpeg", FFMPEG_HINT);
  await run(bin, ["-nostdin", "-v", "error", "-xerror", "-y", "-i", file, "-map", "0:a:0", "-c:a", "pcm_s24le", out], { timeout: 600_000, ...opts });
  return out;
}

/** A clip cut for a voice sample: 48 kHz mono 16-bit, short fades. */
export async function cutSample(file, start, end, out) {
  const bin = await need("ffmpeg", FFMPEG_HINT);
  const length = end - start;
  const fade = Math.min(0.015, length / 4);
  await run(bin, ["-nostdin", "-v", "error", "-xerror", "-y", "-ss", String(start), "-i", file, "-t", String(length),
    "-af", `afade=t=in:d=${fade},afade=t=out:st=${Math.max(0, length - fade)}:d=${fade}`, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out], { timeout: 120_000 });
  return out;
}

/** Measure the input after the same downmix used by A/B; no processed output is kept. */
export async function measureLoudness(file) {
  const bin = await need("ffmpeg", FFMPEG_HINT);
  const result = await run(bin, ["-nostdin", "-v", "info", "-xerror", "-i", file, "-af", "aresample=48000,aformat=channel_layouts=mono,loudnorm=I=-20:TP=-2:LRA=11:print_format=json", "-f", "null", "-"], { timeout: 300_000, includeStderr: true });
  const raw = result.stderr.match(/\{\s*"input_i"[\s\S]*?\}/u)?.[0];
  let values;
  try { values = JSON.parse(raw); } catch { throw failure("读不出响度，请检查音频是否完整", "bad-audio"); }
  const integrated = Number(values.input_i), truePeak = Number(values.input_tp);
  if (!Number.isFinite(integrated) || !Number.isFinite(truePeak)) throw failure("音频没有足够的有效声音，无法进行响度对比", "silent-audio");
  return { integrated, truePeak };
}

/** A then one second of silence then B. Fixed gain preserves each recording's dynamics. */
export async function abCompare(a, b, out) {
  const bin = await need("ffmpeg", FFMPEG_HINT);
  const levels = await Promise.all([measureLoudness(a), measureLoudness(b)]);
  // Lower the common target if either recording would exceed -2 dBTP. No compression/limiting.
  const target = Math.min(-20, ...levels.map((x) => x.integrated - x.truePeak - 2));
  const graph = [
    `[0:a]aresample=48000,aformat=channel_layouts=mono,volume=${target - levels[0].integrated}dB[a]`,
    "aevalsrc=0:d=1:s=48000:c=mono[gap]",
    `[1:a]aresample=48000,aformat=channel_layouts=mono,volume=${target - levels[1].integrated}dB[b]`,
    "[a][gap][b]concat=n=3:v=0:a=1[out]",
  ].join(";");
  await run(bin, ["-nostdin", "-v", "error", "-xerror", "-y", "-i", a, "-i", b, "-filter_complex", graph, "-map", "[out]", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out], { timeout: 120_000 });
  return out;
}

export const SEPARATOR_HINT = "本机还没有人声分离工具。在终端里运行：pip3 install --user \"audio-separator[cpu]\"。第一次分离会下载模型，音频全程在本机。也可以把已经分好的人声文件发到对话。";
export const SEPARATION_MODELS = {
  vocals: "Kim_Vocal_2.onnx",
  background: "UVR-MDX-NET-Inst_HQ_4.onnx",
};

export async function separate(mix, dir, { signal, onStage } = {}) {
  const bin = await need("audio-separator", SEPARATOR_HINT);
  const ffmpeg = await need("ffmpeg", FFMPEG_HINT);
  const modelDir = process.env.AUDIO_SEPARATOR_MODEL_DIR || join(homedir(), ".cache", "audio-separator", "models");
  const temp = await mkdtemp(join(dir, ".stems-"));
  const stages = { background: "Instrumental", vocals: "Vocals" };
  // Decode and hash at the same rate/layout. A renamed mix or duplicated stem is a failed job.
  const digest = (file) => run(ffmpeg, ["-nostdin", "-v", "error", "-xerror", "-i", file,
    "-map", "0:a:0", "-ar", "44100", "-ac", "2", "-c:a", "pcm_s24le", "-f", "hash", "-hash", "sha256", "-"],
  { timeout: 300_000, signal });
  try {
    const seconds = await audioSeconds(mix, { signal });
    for (const [role, stem] of Object.entries(stages)) {
      onStage?.(role);
      await run(bin, [mix, "--model_filename", SEPARATION_MODELS[role], "--model_file_dir", modelDir,
        "--output_dir", temp, "--output_format", "WAV", "--single_stem", stem, "--use_soundfile",
        "--mdx_segment_size", "256", "--mdx_overlap", "0.25",
        "--custom_output_names", JSON.stringify({ [stem]: role })],
      { timeout: 45 * 60_000, signal });
    }
    onStage?.("validating");
    const files = [mix, ...Object.keys(stages).map((role) => join(temp, role + ".wav"))];
    const [mixHash, backgroundHash, vocalsHash] = await Promise.all(files.map(digest));
    const [backgroundSeconds, vocalSeconds] = await Promise.all(files.slice(1).map((file) => audioSeconds(file, { signal })));
    if ([backgroundSeconds, vocalSeconds].some((duration) => !(duration > 0) || Math.abs(duration - seconds) > 0.15)) {
      throw failure("分离出的音轨时长不完整，已停止使用。", "bad-stems");
    }
    if (backgroundHash === mixHash || backgroundHash === vocalsHash) {
      throw failure("去人声轨与原音频或人声轨完全相同，请重新分离或上传新的伴奏。", "bad-stems");
    }
    signal?.throwIfAborted();
    const stems = { vocals: join(dir, "vocals.wav"), background: join(dir, "background.wav") };
    for (const [role, file] of Object.entries(stems)) await rename(join(temp, role + ".wav"), file);
    return { ...stems, seconds, models: SEPARATION_MODELS };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
