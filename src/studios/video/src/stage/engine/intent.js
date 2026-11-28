/**
 * 一句话意图：从对话里读出「选第几个」「换几张」「用谁的声音」这类指令，
 * 顺便认一下视频链接。这里只做识别，不联网、不抓取。
 */
const PLATFORM_LABELS = {
  douyin: "抖音",
  xiaohongshu: "小红书",
  bilibili: "哔哩哔哩",
  kuaishou: "快手"
};
const FULLWIDTH_DIGITS = "０１２３４５６７８９";
const CHINESE_DIGITS = {
  零: 0,
  一: 1,
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
};
function halfwidth(text) {
  return text.replace(/[０-９]/g, (d) => String(FULLWIDTH_DIGITS.indexOf(d)));
}
function parseNumber(raw) {
  const s = halfwidth(raw.trim());
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "十") return 10;
  if (/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(s)) {
    const [left, right] = s.split("十");
    const tens = left ? CHINESE_DIGITS[left] : 1;
    const ones = right ? CHINESE_DIGITS[right] : 0;
    return tens * 10 + ones;
  }
  if (s.length === 1 && s in CHINESE_DIGITS) return CHINESE_DIGITS[s];
  return Number.NaN;
}
const NUM = "([0-9０-９]+|[一二两三四五六七八九十]+)";
const PICK_PATTERNS = [
  new RegExp(`选\\s*${NUM}`),
  new RegExp(`用\\s*第\\s*${NUM}\\s*[个条张]`),
  new RegExp(`第\\s*${NUM}\\s*[个条张]`)
];
const COUNT_PATTERN = new RegExp(`(?:换|再来|再出|来)\\s*${NUM}\\s*张`);
const QUOTED_VOICE = /用\s*[「“"]([^」”"]{1,16})[」”"]/;
const PLATFORM_HOSTS = [
  { platform: "douyin", hosts: ["douyin.com", "iesdouyin.com"] },
  { platform: "xiaohongshu", hosts: ["xiaohongshu.com", "xhslink.com"] },
  { platform: "bilibili", hosts: ["bilibili.com", "b23.tv"] },
  { platform: "kuaishou", hosts: ["kuaishou.com"] }
];
const URL_SHAPE = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s，。！？、；]*)?/i;
function platformOf(url) {
  let host = "";
  try {
    host = new globalThis.URL(url).hostname.toLowerCase();
  } catch {
    host = url.toLowerCase();
  }
  for (const entry of PLATFORM_HOSTS) {
    if (entry.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return entry.platform;
  }
  return null;
}
function routeVideoLink(text) {
  const found = halfwidth(text).match(URL_SHAPE);
  if (!found) return null;
  const trimmed = found[0].replace(/[。！？!?，,；;、）)」”"']+$/, "");
  const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const platform = platformOf(url);
  if (!platform) return null;
  const label = PLATFORM_LABELS[platform];
  return {
    platform,
    platformLabel: label,
    url,
    needLocalUpload: true,
    hint: `这条${label}链接先记下了。把原片放进本地，我就能接着剪。`
  };
}
function parseIntent(text) {
  const raw = text.trim();
  const flat = halfwidth(raw);
  const link = routeVideoLink(raw);
  if (link) return { kind: "link", ...link, route: link, raw };
  for (const pattern of PICK_PATTERNS) {
    const m = flat.match(pattern);
    if (!m) continue;
    const index = parseNumber(m[1]);
    if (Number.isInteger(index) && index >= 1) {
      return { kind: "pick", index, offset: index - 1, raw };
    }
  }
  const countMatch = flat.match(COUNT_PATTERN);
  if (countMatch) {
    const count = parseNumber(countMatch[1]);
    if (Number.isInteger(count) && count >= 1) return { kind: "count", count, raw };
  }
  const MY_VOICE = /用\s*我(?:自己|本人)?\s*的?\s*声音/;
  const negated = /(别|不要|不用|甭)\s*用\s*我(?:自己|本人)?\s*的?\s*声音/.test(flat);
  if (!negated && MY_VOICE.test(flat)) {
    return { kind: "voice", mine: true, raw };
  }
  const quoted = flat.match(QUOTED_VOICE);
  if (quoted) {
    return { kind: "voice", mine: false, name: quoted[1], raw };
  }
  if (/^(先不|算了|先放着|回头再说)/.test(flat)) {
    return { kind: "defer", raw };
  }
  if (/^(跳过|下一个|下一条|这个不要了)/.test(flat)) {
    return { kind: "skip", raw };
  }
  return { kind: "text", text: raw };
}
export {
  PLATFORM_LABELS,
  parseIntent,
  parseNumber,
  routeVideoLink
};
