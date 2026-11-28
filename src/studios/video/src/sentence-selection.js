export function selectionAfterClick(previous, index, extend) {
  const anchor = previous.anchor ?? index
  if (extend) {
    const first = Math.min(anchor, index)
    const last = Math.max(anchor, index)
    return { anchor, indices:Array.from({length:last - first + 1}, (_, offset) => first + offset) }
  }
  const selected = new Set(previous.indices)
  if (selected.has(index)) selected.delete(index)
  else selected.add(index)
  return { anchor:index, indices:[...selected].sort((a,b) => a-b) }
}

