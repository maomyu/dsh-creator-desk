/**
 * The topic card format (插件规划/39a). Since 0.4.0 the radar no longer makes cards — the media
 * desk does (插件规划/39c) — but cards saved by 0.2.x–0.3.x are handed over once through
 * `__dshViralRadarHost.legacy()` in this shape. Cards saved before 0.2.7 simply lack `form` and `spoken`.
 */

export const TOPIC_SCHEMA = 1

/** A card as another plugin receives it. Strips anything internal. */
export function exportTopic(card) {
  const { schema, id, title, headlines, hook, outline, materials, platform, reason, sources, research, createdAt } = card
  return {
    schema, id, title, headlines, hook, outline, materials, platform, reason,
    sources: (sources || []).map(({ platform, url, title, author, tags, breakdown, sampledAt, form, spoken }) => ({
      platform, url, title, author, tags, breakdown, sampledAt,
      ...(form ? { form } : {}),
      ...(typeof spoken === 'boolean' ? { spoken } : {}),
    })),
    research, createdAt,
  }
}
