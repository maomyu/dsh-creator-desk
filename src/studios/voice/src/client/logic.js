/**
 * 面板里不依赖 React 的小逻辑，单独放出来便于测试（test/fix-021.test.js）。
 */

/** 对话里一次最多发多少字（按字计，不按 UTF-16）。更长的稿子请用「新建配音」粘贴。 */
export const CHAT_MAX = 8000;
export function chatTooLong(text) {
  const count = [...String(text ?? "").trim()].length;
  return count > CHAT_MAX ? { count, max: CHAT_MAX, over: count - CHAT_MAX } : null;
}

/**
 * 轮询结果只在仍属于当前工程时才用：迟到的旧工程响应整个丢掉，
 * 卡片必须带卡片 ID 且所属工程与当前工程一致才显示。
 */
export function acceptPoll(currentKey, value) {
  if (!value || value.key !== currentKey) return null;
  const q = value.question;
  const question = q && q.id && q.key === currentKey && Array.isArray(q.questions) ? q : null;
  return { ...value, question };
}

/** Completed history is a baseline; only subsequently completed steps may navigate. */
export function advanceChatSteps(previous, key, messages) {
  const steps = messages.filter((m) => m.role === "tool" && m.state !== "running");
  const keys = new Set(steps.map((m) => m.callId + m.state));
  const fresh = previous?.key === key ? steps.filter((m) => !previous.keys.has(m.callId + m.state)) : [];
  if (previous?.key === key) for (const old of previous.keys) keys.add(old);
  return { seen: { key, keys }, fresh };
}

/** 确认卡提交：失败要恢复可点并给出原因；成功保持禁用，等卡片自己消失。 */
export async function guardedSubmit(setBusy, send) {
  setBusy(true);
  try {
    await send();
    return { ok: true };
  } catch (e) {
    setBusy(false);
    return { ok: false, error: e?.message || "请求失败" };
  }
}

/** 未保存的段落文字按「工程 + 段落」存在本机，宿主切页后还能找回。 */
const DRAFT = "dsh-voice-workbench:draft:";
export function createDrafts(storage = () => window.localStorage) {
  const store = () => {
    try { return storage() || null; } catch { return null; }
  };
  const key = (projectId, segmentId) => DRAFT + projectId + ":" + segmentId;
  return {
    save(projectId, segmentId, text, revision) {
      try { store()?.setItem(key(projectId, segmentId), JSON.stringify({ projectId, segmentId, text, revision, savedAt: Date.now() })); } catch {}
    },
    load(projectId, segmentId) {
      try {
        const raw = store()?.getItem(key(projectId, segmentId));
        if (!raw) return null;
        const d = JSON.parse(raw);
        return d && typeof d.text === "string" && Number.isInteger(d.revision) ? d : null;
      } catch { return null; }
    },
    clear(projectId, segmentId) {
      try { store()?.removeItem(key(projectId, segmentId)); } catch {}
    },
    list() {
      try {
        const s = store();
        if (!s) return [];
        const out = [];
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          if (!k?.startsWith(DRAFT)) continue;
          try {
            const d = JSON.parse(s.getItem(k));
            if (d && typeof d.text === "string" && d.projectId && d.segmentId) out.push(d);
          } catch {}
        }
        return out;
      } catch { return []; }
    },
  };
}

/** 回来时要不要恢复本机草稿：与已保存文字相同就不算；段落在别处改过要标出来。 */
export function restoreDraft(segment, draft) {
  if (!draft || draft.text === segment.text) return null;
  return { text: draft.text, revision: draft.revision, conflict: draft.revision !== segment.revision };
}

/** 只看当前工程的段落；别的工程残留的标记不锁导航。 */
export function hasDirtyIn(project, dirtyIds) {
  if (!project) return false;
  return project.segments.some((s) => dirtyIds?.[s.id]);
}

/** 助手新建了工程：有未保存稿时不自动切走，改为提示。 */
export const createdProjectAction = (dirty) => (dirty ? "hold" : "open");

/**
 * 导出 ZIP。能用系统保存窗口（showSaveFilePicker）就先开窗口再取数据：
 * 取消/Esc 会得到 AbortError，按取消处理；写完才算保存成功。
 * 不支持时退回浏览器下载，这时页面无法知道是否保存了，只说「已交给系统保存」。
 */
export async function saveExport({ filename, picker, fetchBlob, anchor }) {
  let handle = null;
  if (typeof picker === "function") {
    try {
      handle = await picker({ suggestedName: filename, types: [{ description: "ZIP 音频包", accept: { "application/zip": [".zip"] } }] });
    } catch (e) {
      if (e?.name === "AbortError") return { status: "cancelled" };
      handle = null; // 宿主不允许选择窗口：退回下载
    }
  }
  let blob;
  try {
    blob = await fetchBlob();
  } catch (e) {
    try { await handle?.remove?.(); } catch {}
    throw e;
  }
  if (handle) {
    const out = await handle.createWritable();
    try {
      await out.write(blob);
      await out.close();
    } catch (e) {
      try { await out.abort?.(); } catch {}
      throw e;
    }
    return { status: "saved" };
  }
  anchor(blob, filename);
  return { status: "handed-off" };
}
export const exportMessage = {
  saved: "已保存分段音频与文字清单",
  cancelled: "已取消导出，没有保存文件",
  "handed-off": "已把音频包交给系统保存。请到保存位置确认文件；如果在保存窗口点了取消，就没有保存。",
};

/** 按面板实际宽度排版：宽屏三栏；中等宽度收起工程栏；窄屏只留一个主区。 */
export function layoutFor(width) {
  if (!width) return "wide";
  if (width < 640) return "narrow";
  if (width < 1080) return "medium";
  return "wide";
}
