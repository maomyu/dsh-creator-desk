/**
 * 撤回栈：一条线性的版本历史。
 * 只存快照，不关心快照里是什么；撤销后再改，会把后面那截剪掉。
 */
const DEFAULT_HISTORY_LIMIT = 50;
function createHistory(initial, limit = DEFAULT_HISTORY_LIMIT) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`上限至少 1，收到 ${limit}`);
  }
  return { snapshots: [initial], index: 0, limit };
}
function pushSnapshot(history, snapshot) {
  if (history.snapshots[history.index] === snapshot) return history;
  const atEnd = history.index === history.snapshots.length - 1;
  const kept = atEnd ? [...history.snapshots] : [history.snapshots[history.index]];
  kept.push(snapshot);
  while (kept.length > history.limit) kept.shift();
  return { ...history, snapshots: kept, index: kept.length - 1 };
}
function canUndo(history) {
  return history.index > 0;
}
function canRedo(history) {
  return history.index < history.snapshots.length - 1;
}
function undo(history) {
  if (!canUndo(history)) return history;
  return { ...history, index: history.index - 1 };
}
function redo(history) {
  if (!canRedo(history)) return history;
  return { ...history, index: history.index + 1 };
}
function jumpTo(history, n) {
  if (!Number.isInteger(n) || n < 1 || n > history.snapshots.length) {
    throw new RangeError(`没有第 ${n} 版`);
  }
  if (n - 1 === history.index) return history;
  return { ...history, index: n - 1 };
}
function currentSnapshot(history) {
  return history.snapshots[history.index];
}
function currentVersion(history) {
  return history.index + 1;
}
function versionCount(history) {
  return history.snapshots.length;
}
export {
  DEFAULT_HISTORY_LIMIT,
  canRedo,
  canUndo,
  createHistory,
  currentSnapshot,
  currentVersion,
  jumpTo,
  pushSnapshot,
  redo,
  undo,
  versionCount
};
