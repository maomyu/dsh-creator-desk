/**
 * 稿件版本引擎：压缩、比对、多版本切换。
 * 纯逻辑，不碰 DOM；界面只负责把结果排出来。
 */
const FILLERS = [
  "说实话",
  "老实说",
  "也就是说",
  "其实",
  "真的",
  "比较",
  "有点儿",
  "有点",
  "基本上",
  "大概",
  "反正"
];
const LEADING_CONNECTIVES = [
  "所以说",
  "那么",
  "因此",
  "所以",
  "但是",
  "不过",
  "而且",
  "然后",
  "另外",
  "还有",
  "总之",
  "这样",
  "就"
];
const CLAUSE_BREAK = /[，,；;、]/;
function normalizeSpaces(text) {
  return text.replace(/[ \t]{2,}/g, " ");
}
function tidy(text) {
  let s = normalizeSpaces(text).trim();
  s = s.replace(/^[，,；;、。！？!?：:]+/, "");
  s = s.replace(/([，,；;、])\s*[，,；;、]+/g, "$1");
  s = s.replace(/[，,；;、]+([。！？!?])/g, "$1");
  s = s.replace(/[，,；;、]+$/, "");
  return s;
}
function compressText(text, level = 1) {
  let s = text;
  if (level >= 1) {
    for (const word of FILLERS) {
      s = s.split(word).join("");
    }
    s = tidy(s);
  }
  if (level >= 2) {
    s = s.replace(/[（(][^（）()]*[）)]/g, "");
    s = s.trim();
    for (const word of LEADING_CONNECTIVES) {
      if (s.startsWith(word) && s.length > word.length) {
        s = s.slice(word.length);
        break;
      }
    }
    s = tidy(s);
  }
  if (level >= 3) {
    s = tidy(s);
    const body = s.replace(/[。！？!?]$/, "");
    const clauses = body.split(CLAUSE_BREAK);
    if (clauses.length > 1) {
      let shortest = 0;
      for (let i = 1; i < clauses.length; i += 1) {
        if (clauses[i].trim().length < clauses[shortest].trim().length) shortest = i;
      }
      clauses.splice(shortest, 1);
      const tail = s.match(/[。！？!?]$/)?.[0] ?? "。";
      s = tidy(clauses.join("，") + tail);
    }
  }
  return s;
}
function recompress(text) {
  const trimmed = text.trim();
  if (!trimmed) return "（空）";
  for (const level of [1, 2, 3]) {
    const next = compressText(trimmed, level);
    if (next && next !== trimmed) return next;
  }
  const withoutTail = trimmed.replace(/[。！？!?…]+$/, "").trim();
  if (withoutTail && withoutTail !== trimmed) return withoutTail;
  if (trimmed.length > 1) return trimmed.slice(0, -1);
  return `${trimmed} `;
}
function codePoints(text) {
  return Array.from(text);
}
const MAX_DIFF_CELLS = 4e6;
function lcsTable(a, b) {
  const rows = [];
  for (let i = 0; i <= a.length; i += 1) rows.push(new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      rows[i][j] = a[i] === b[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
    }
  }
  return rows;
}
function diffText(before, after) {
  if (before === after) {
    return {
      ops: before ? [{ type: "same", text: before }] : [],
      added: 0,
      removed: 0,
      changed: false,
      before,
      after
    };
  }
  const beforeChars = codePoints(before);
  const afterChars = codePoints(after);
  if (beforeChars.length * afterChars.length > MAX_DIFF_CELLS) {
    const ops2 = [];
    if (before) ops2.push({ type: "del", text: before });
    if (after) ops2.push({ type: "add", text: after });
    return {
      ops: ops2,
      added: afterChars.length,
      removed: beforeChars.length,
      changed: true,
      before,
      after
    };
  }
  const table = lcsTable(beforeChars, afterChars);
  const ops = [];
  let added = 0;
  let removed = 0;
  const push = (type, ch) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += ch;
    else ops.push({ type, text: ch });
  };
  let i = 0;
  let j = 0;
  while (i < beforeChars.length && j < afterChars.length) {
    if (beforeChars[i] === afterChars[j]) {
      push("same", beforeChars[i]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      push("del", beforeChars[i]);
      removed += 1;
      i += 1;
    } else {
      push("add", afterChars[j]);
      added += 1;
      j += 1;
    }
  }
  while (i < beforeChars.length) {
    push("del", beforeChars[i]);
    removed += 1;
    i += 1;
  }
  while (j < afterChars.length) {
    push("add", afterChars[j]);
    added += 1;
    j += 1;
  }
  return { ops, added, removed, changed: true, before, after };
}
function createVersionState(text, note) {
  return { versions: [{ n: 1, text, note }], current: 0 };
}
function assertVersionIndex(state, n) {
  if (!Number.isInteger(n) || n < 1 || n > state.versions.length) {
    throw new RangeError(`没有第 ${n} 版`);
  }
}
function addVersion(state, text, note) {
  const same = state.versions[state.current]?.text === text;
  const nextText = same ? recompress(text) : text;
  const versions = [...state.versions, { n: state.versions.length + 1, text: nextText, note }];
  return { versions, current: versions.length - 1 };
}
function currentText(state) {
  return state.versions[state.current]?.text ?? "";
}
function switchVersion(state, n) {
  assertVersionIndex(state, n);
  if (n - 1 === state.current) return state;
  return { ...state, current: n - 1 };
}
function diffVersions(state, a, b) {
  assertVersionIndex(state, a);
  assertVersionIndex(state, b);
  return diffText(state.versions[a - 1].text, state.versions[b - 1].text);
}
export {
  addVersion,
  compressText,
  createVersionState,
  currentText,
  diffText,
  diffVersions,
  recompress,
  switchVersion
};
