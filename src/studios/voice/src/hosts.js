/**
 * 插件之间用 globalThis 上的宿主对象互相调用，没有类型，也没有握手：插件没装、版本旧时，
 * 直接读字段只会得到 undefined 或一句原始 TypeError。所有“要有对方才能做”的跨插件调用
 * 先在这里核对接口版本：缺哪个插件、要哪个版本、去哪里装或更新，都用用户看得懂的话说出来。
 */
import { failure } from "./store.js";

/** 自媒体工作台（dsh-creator-desk）对外宿主对象 __dshMediaDeskHost 的接口版本。最低 1。 */
export const MEDIA_DESK = Object.freeze({
  name: "自媒体工作台",
  package: "dsh-creator-desk",
  minVersion: 1,
});

/** 已安装的自媒体工作台宿主对象；没装是 undefined。只给可以优雅降级的可选功能用。 */
export function mediaDeskHost() {
  return globalThis.__dshMediaDeskHost;
}

/**
 * 需要自媒体工作台时先过这里：对象不存在、或接口版本低于 minVersion，都抛一句人话。
 * @param {number} [minVersion] 需要的接口版本，默认 1
 * @param {object} [host] 已解析的宿主对象（测试注入）；默认取已安装的插件
 */
export function requireDeskHost(minVersion = MEDIA_DESK.minVersion, host = mediaDeskHost()) {
  if (!host || typeof host !== "object") {
    throw failure(
      `要按稿子读写，得先装「${MEDIA_DESK.name}」（${MEDIA_DESK.package}），接口版本 ${minVersion} 以上。请到 DSH Deck 安装「${MEDIA_DESK.name}」后再试；也可以直接把要念的文字给我。`,
      "NO_DESK",
    );
  }
  const version = Number(host.version);
  if (!Number.isInteger(version) || version < minVersion) {
    const seen = Number.isInteger(version) ? String(version) : "未提供";
    throw failure(
      `「${MEDIA_DESK.name}」版本太旧：接口版本 ${seen}，至少需要 ${minVersion}。请到 DSH Deck 更新「${MEDIA_DESK.name}」后再试。`,
      "DESK_OUTDATED",
    );
  }
  return host;
}
