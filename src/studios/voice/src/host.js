import { homedir } from "node:os";
import { join } from "node:path";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { VoiceEngine } from "./engine.js";
import { failure } from "./store.js";
import { ownerGate } from "./owner.js";
import { VoiceChats } from "./chat.js";
import { VoiceObjects, nativeRequest } from "./native-voice.js";
import { createVoiceTools, VOICE_ROUTING } from "./voice-tools.js";
export const name = "dsh-voice-workbench";
const BASE = "/api/voice";
const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (status, value) =>
  new Response(JSON.stringify(value), { status, headers });
const problem = (e) =>
  json(e.status || 400, {
    ok: false,
    error: e.message || String(e),
    code: e.code || "voice-error",
  });
const disposition = (filename) =>
  "attachment; filename*=UTF-8''" + encodeURIComponent(filename);
export async function command(engine, input) {
  switch (input.op) {
    case "create":
      return { projectId: await engine.create(input) };
    case "edit":
      await engine.edit(input);
      return {};
    case "voice-save":
      await engine.saveVoice(input);
      return {};
    case "voice-remove":
      await engine.removeVoice(input.voiceId);
      return {};
    case "generate":
      return { jobs: await engine.enqueue(input) };
    case "recover":
      await engine.recover(input);
      return {};
    case "cancel":
      await engine.cancelQueued(input);
      return {};
    default:
      throw failure("无法识别这个声音工程操作");
  }
}
export function apply(ctx, config = {}) {
  const directory =
    config.directory ||
    join(process.env.DSH_HOME || join(homedir(), ".dsh"), "voice-workbench");
  const engine = new VoiceEngine({
    directory,
    hub: () => {
      try {
        return ctx.get("mediaProviders");
      } catch {
        return null;
      }
    },
    logger: ctx.logger,
  });
  // 0.5: the panel's own conversation is gone (native sessions in the main column instead), so
  // every turn goes through the same owner gate as any other DSH conversation.
  const canAccess = ownerGate(ctx);
  engine.ready.catch((e) =>
    ctx.logger?.error?.("voice-workbench: " + e.message),
  );
  ctx.effect(() => () => engine.close(), "voice:engine");
  ctx.inject(["mediaProviders"], (scope) =>
    scope.effect(
      () =>
        scope.mediaProviders.registerConsumer({
          id: "voice-workbench",
          label: "声音工作台",
          kinds: ["audio", "fal"],
        }),
      "voice:consumer",
    ),
  );
  let skillTools = [];
  let objects = null;
  try {
    skillTools = createVoiceTools({
      defineTool, engine, directory, canAccess, logger: ctx.logger,
      sourceOfSession: (session) => objects?.sourceOfSession(session),
      projectForSession: async (sessionId) => {
        await objects?.ready;
        return objects?.ownerOf(sessionId).match(/^project:(.+)$/u)?.[1] || '';
      },
      separationForSession: async sessionId => {
        await objects?.ready;
        return objects?.ownerOf(sessionId).match(/^separation:(.+)$/u)?.[1] || '';
      },
      onSeparationStarted: (sessionId, object) => objects?.adoptObject(sessionId, object).catch(() => {}),
      // A narration finished in the background: tell the conversation that started it (same as 视频工作台).
      // The shared shell keys finished receipts by the 'dsh-wb:v1:video:' notice prefix (see 5b/验收.md).
      notify: async (to, { id, card, text }) => {
        if (!to?.sessionId) return;
        const controller = ctx.get?.("sessionController");
        const r = await controller?.resolveAgent?.(to.sessionId).catch(() => null);
        if (!r?.agent) return;
        await controller.prompt({ requestId: "dsh-wb:v1:video:" + id, sessionId: to.sessionId, mode: "queue", content: [{ type: "text", text: text + "\n工作台回执 " + JSON.stringify({ card }) }] }, AbortSignal.timeout(30_000));
      },
      onStarted: async (sessionId, projectId) => {
        const p = (await engine.snapshot()).projects.find((x) => x.id === projectId);
        if (p && sessionId) await objects?.adoptProject(sessionId, p).catch(() => {});
      },
      attachmentPath: (reference) => ctx.get?.('attachments')?.fileHostPath(reference),
      hub: () => { try { return ctx.get("mediaProviders"); } catch { return null; } },
      exposeSeparation(service) {
        ctx.effect(() => {
          // 对外宿主对象 __dshVoiceSeparationHost（version: 1）：接口只增不改，改形状要升版本。
          globalThis.__dshVoiceSeparationHost = service;
          return () => {
            if (globalThis.__dshVoiceSeparationHost === service) delete globalThis.__dshVoiceSeparationHost;
            return service.close();
          };
        }, "voice:separation");
      },
    });
  } catch (error) {
    ctx.logger?.warn?.("voice-workbench: skill tools not available (" + (error?.message ?? error) + ")");
  }
  ctx.inject(["tools"], (scope) => {
    for (const tool of skillTools) scope.effect(() => scope.tools.register(tool), "voice:" + tool.name);
  });
  // The parent desk registers all three bundled voice skills in its skills provider.
  ctx.inject(["systemPrompt"], (scope) => {
    try {
      scope.systemPrompt.context({ name: "voice-workbench:routing", order: 237, interpolate: false, text: () => VOICE_ROUTING });
    } catch (error) {
      ctx.logger?.warn?.("voice-workbench: routing note not added (" + (error?.message ?? error) + ")");
    }
  });
  // Old panel conversations stay readable (「以前的对话」); nothing new is started there.
  const chats = new VoiceChats({ ctx, engine, directory, tools: [], defineTool });
  engine.ready.then(() => skillTools.library?.resume()).catch(() => {});
  ctx.effect(() => () => skillTools.library?.close(), "voice:watch");
  ctx.inject(["sessionController", "workspaceRegistry", "sessionTitle", "systemPrompt", "agents", "sessionPersistence"], (scope) => {
    objects = new VoiceObjects(scope, { directory, engine, library: skillTools.library, archive: () => chats.readLinks() });
    scope.effect(() => () => { objects = null; }, "voice:native");
  });
  ctx.inject(["connection"], (scope) => {
    const route = (suffix, method, fetch) =>
      scope.effect(
        () =>
          scope.connection.fetch.register({
            path: BASE + "/" + suffix,
            methods: [method],
            requestBody: "buffered",
            fetch,
          }),
        "voice:" + suffix,
      );
    route("state", "GET", async (request) => {
      try {
        const version = new URL(request.url).searchParams.get("version");
        await engine.ready;
        if (version !== null && Number(version) === engine.store.state.revision)
          return json(200, {
            ok: true,
            value: { unchanged: true, lastError: engine.lastError },
          });
        return json(200, { ok: true, value: await engine.snapshot() });
      } catch (e) {
        return problem(e);
      }
    });
    route("capabilities", "GET", async (request) =>
      json(200, { ok: true, value: await engine.capabilities(new URL(request.url).searchParams.get("provider") || undefined) }),
    );
    route("command", "POST", async (request) => {
      try {
        if (!request.headers.get("content-type")?.includes("application/json"))
          throw failure("只接受 JSON");
        const raw = await request.text();
        if (raw.length > 1024 * 1024) throw failure("请求超过 1 MB");
        const result = await command(engine, JSON.parse(raw));
        return json(200, {
          ok: true,
          value: { ...result, state: await engine.snapshot() },
        });
      } catch (e) {
        return problem(e);
      }
    });
    route("chat", "POST", async (request) => {
      try {
        if (!request.headers.get("content-type")?.includes("application/json"))
          throw failure("只接受 JSON");
        const raw = await request.text();
        if (raw.length > 256 * 1024) throw failure("请求超过 256 KB");
        const input = JSON.parse(raw);
        const key = typeof input.key === "string" && input.key ? input.key : "desk";
        let value;
        if (input.op === "poll") value = await chats.poll(key);
        else throw failure("面板对话已移到 DSH 主栏。以前的对话可以在声音工作台的对象菜单里查看。", "PANEL_CHAT_MOVED");
        return json(200, { ok: true, value });
      } catch (e) {
        return problem(e);
      }
    });
    route("native", "POST", async (request) => {
      try {
        if (!request.headers.get("content-type")?.includes("application/json"))
          throw failure("只接受 JSON");
        const raw = await request.text();
        if (raw.length > 256 * 1024) throw failure("请求超过 256 KB");
        return json(200, { ok: true, value: await nativeRequest(objects, JSON.parse(raw)) });
      } catch (e) {
        return problem(e);
      }
    });
    route("audio", "GET", async (request) => {
      try {
        const q = new URL(request.url).searchParams;
        const audio = await engine.audio(q.get("jobId"));
        const fh = await open(audio.path, "r");
        let streaming = false;
        try {
          const { size } = await fh.stat();
          const h = {
            "Content-Type": audio.mime,
            "Content-Length": String(size),
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
          };
          if (q.get("download"))
            h["Content-Disposition"] = disposition(audio.filename);
          const range = request.headers.get("range");
          if (range) {
            const m = /^bytes=(\d*)-(\d*)$/u.exec(range);
            if (!m)
              return new Response(null, {
                status: 416,
                headers: { "Content-Range": "bytes */" + size },
              });
            const start = m[1]
              ? Number(m[1])
              : Math.max(0, size - Number(m[2]));
            const end =
              m[1] && m[2]
                ? Math.min(size - 1, Number(m[2]))
                : size - 1;
            if (
              !Number.isSafeInteger(start) ||
              !Number.isSafeInteger(end) ||
              start > end ||
              start >= size
            )
              return new Response(null, {
                status: 416,
                headers: { "Content-Range": "bytes */" + size },
              });
            const stream = fh.createReadStream({
              start,
              end,
              signal: request.signal,
            });
            const response = new Response(Readable.toWeb(stream), {
              status: 206,
              headers: {
                ...h,
                "Content-Length": String(end - start + 1),
                "Content-Range": `bytes ${start}-${end}/${size}`,
              },
            });
            streaming = true;
            return response;
          }
          if (size === 0) return new Response(new Uint8Array(0), { headers: h });
          const stream = fh.createReadStream({ signal: request.signal });
          const response = new Response(Readable.toWeb(stream), { headers: h });
          streaming = true;
          return response;
        } finally {
          if (!streaming) await fh.close();
        }
      } catch (e) {
        return problem(e);
      }
    });
    route("export", "GET", async (request) => {
      try {
        const result = await engine.exportProject(
          new URL(request.url).searchParams.get("projectId"),
        );
        return new Response(result.buffer, {
          headers: {
            "Content-Type": "application/zip",
            "Content-Length": String(result.buffer.length),
            "Content-Disposition": disposition(result.filename),
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (e) {
        return problem(e);
      }
    });
  });
}
