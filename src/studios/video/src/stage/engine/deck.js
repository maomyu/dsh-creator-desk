/**
 * 分页稿：一页页翻，拖着改顺序。
 * 顺序一动，配图跟着页走，实拍图按新顺序重新编号。
 */
function assertIndex(at, length, what) {
  if (!Number.isInteger(at) || at < 0 || at >= length) {
    throw new RangeError(`${what}不在范围内：${at}`);
  }
}
function reorderPages(pages, from, to) {
  assertIndex(from, pages.length, "这一页");
  assertIndex(to, pages.length, "目标位置");
  const next = [...pages];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
function reorderDeck(deck, from, to) {
  const ordered = reorderPages(deck.pages, from, to);
  const images = {};
  const liveShots = {};
  let shotNo = 0;
  const pages = ordered.map((page) => {
    const imageId = page.imageId ?? deck.images[page.id] ?? null;
    images[page.id] = imageId;
    const carried = page.liveShot ?? deck.liveShots[page.id] ?? null;
    let liveShot = null;
    if (carried !== null) {
      shotNo += 1;
      liveShot = shotNo;
      liveShots[page.id] = liveShot;
    }
    return { ...page, imageId, liveShot };
  });
  return { pages, images, liveShots };
}
export {
  reorderDeck,
  reorderPages
};
