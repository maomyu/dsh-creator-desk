import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { lstat, readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { need } from './errors.js'

// SQLite's OS lock is released by the kernel on crash. We never reclaim a live
// writer based on wall time, nor race unlink against another lock's acquisition.
// Only short local read/merge/write operations run inside this transaction.
const queues = new Map()
export async function withWriteLock(directory, fn, { timeoutMs = 10000 } = {}) {
  const queue = queues.get(directory) || { tail: Promise.resolve(), count: 0 }
  need(queue.count < 128, 'WRITE_QUEUE_FULL', '资料库的本地写入队列已满，请稍后再试。已收到的采集结果会保留，重新打开记录即可恢复，不需要重新采集。')
  queues.set(directory, queue)
  queue.count++
  const deadline = Date.now() + timeoutMs
  const run = queue.tail.catch(() => {}).then(async () => {
    // Old versions used an empty file without owner metadata. Never delete that
    // unknown lock or assume an old still-running plugin has stopped writing.
    try {
      const legacy = join(directory, '.lock')
      const info = await lstat(legacy)
      need(!info.isSymbolicLink(), 'UNSAFE_PATH', '旧资料库锁不能是符号链接。')
      let dead = false
      try {
        const owner = JSON.parse(await readFile(legacy, 'utf8'))
        if (Number.isSafeInteger(owner.pid) && owner.pid > 0) {
          try { process.kill(owner.pid, 0) } catch (e) { dead = e.code === 'ESRCH' }
        }
      } catch {}
      need(dead, 'LEGACY_LOCK', '发现旧版本留下的资料库锁，无法确认旧进程已退出。请退出旧版雷达并备份资料库后处理 .lock；本次没有发起新查询。')
      // A provably dead legacy owner cannot write again. Keep the file for audit.
    } catch (e) { if (e.code !== 'ENOENT') throw e }
    const filename = join(directory, '.write-lock.sqlite')
    try { need(!(await lstat(filename)).isSymbolicLink(), 'UNSAFE_PATH', '资料库锁不能是符号链接。') } catch (e) { if (e.code !== 'ENOENT') throw e }
    const db = new DatabaseSync(filename)
    db.exec('PRAGMA busy_timeout = 0')
    let locked = false
    try {
      while (!locked) {
        need(Date.now() < deadline, 'WRITE_TIMEOUT', '等待本地资料库写入超时。已收到的采集结果会保留；稍后重新打开记录即可恢复，不需要重新采集。')
        try {
          db.exec('BEGIN EXCLUSIVE')
          locked = true
          db.exec('CREATE TABLE IF NOT EXISTS write_lock (id INTEGER PRIMARY KEY)')
        } catch (e) {
          if (e.errcode !== 5 && e.errcode !== 6) throw e
          await delay(Math.min(20, Math.max(1, deadline - Date.now())))
        }
      }
      const result = await fn()
      db.exec('COMMIT')
      locked = false
      return result
    } finally {
      if (locked) db.exec('ROLLBACK')
      db.close()
    }
  })
  queue.tail = run
  try { return await run } finally {
    queue.count--
    if (!queue.count && queues.get(directory) === queue) queues.delete(directory)
  }
}
