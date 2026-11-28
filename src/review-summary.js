/** Rank only observed play counts. Missing data and a single work cannot establish a winner. */
export function reviewSummary(works) {
  const measured = works.filter((work) => Number.isFinite(work.views) && work.views >= 0)
  const views = measured.length ? measured.reduce((sum, work) => sum + work.views, 0) : null
  const maximum = Math.max(0, ...measured.map((work) => work.views))
  const leaders = measured.length > 1 && maximum > 0 ? measured.filter((work) => work.views === maximum) : []
  return { views, measured: measured.length, leaders }
}
