// The previous screening room used 1.5 seconds to distinguish restart from previous chapter.
export function chapterTarget(chapters, time, key) {
  const next = chapters.findIndex(chapter => chapter.start > time)
  const current = next < 0 ? chapters.length - 1 : Math.max(0, next - 1)
  if (key === 'l') return chapters[Math.min(current + 1, chapters.length - 1)]?.start ?? 0
  const index = current - (time - chapters[current]?.start > 1.5 ? 0 : 1)
  return chapters[Math.max(0, index)]?.start ?? 0
}
