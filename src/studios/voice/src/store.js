import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
export const failure = (message, code = "invalid-request", status = 400) =>
  Object.assign(new Error(message), { code, status });
export async function atomicWrite(path, data) {
  const temp = path + "." + randomUUID() + ".tmp";
  let file;
  try {
    file = await open(temp, "wx", 0o600);
    await file.writeFile(data);
    await file.sync();
    await file.close();
    file = null;
    await rename(temp, path);
  } finally {
    if (file) await file.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
  }
}
export class Store {
  constructor(directory) {
    this.directory = directory;
    this.file = join(directory, "projects.json");
    this.lock = join(directory, "writer.lock");
    this.token = randomUUID();
    this.queue = Promise.resolve();
    this.state = { schema: 1, revision: 0, projects: [], voices: [] };
    this.ready = this.init();
  }
  async init() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await mkdir(join(this.directory, "audio"), {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(join(this.directory, "exports"), {
      recursive: true,
      mode: 0o700,
    });
    await mkdir(join(this.directory, "receipts"), {
      recursive: true,
      mode: 0o700,
    });
    try {
      const lock = await open(this.lock, "wx", 0o600);
      await lock.writeFile(
        JSON.stringify({ pid: process.pid, token: this.token }),
      );
      await lock.close();
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let previous;
      try {
        previous = JSON.parse(await readFile(this.lock, "utf8"));
        if (!Number.isInteger(previous.pid) || previous.pid < 1)
          throw new Error("invalid lock");
      } catch {
        throw failure(
          "声音工程锁文件无法读取，请保留文件并检查磁盘状态",
          "store-lock",
          503,
        );
      }
      let alive = true;
      try {
        process.kill(previous.pid, 0);
      } catch (e) {
        if (e.code === "ESRCH") alive = false;
      }
      if (alive)
        throw failure(
          "另一个声音工作台实例正在写入这个数据目录",
          "store-busy",
          503,
        );
      await rm(this.lock);
      return this.init();
    }
    try {
      const info = await stat(this.file);
      if (info.size > 32 * 1024 * 1024)
        throw failure("工程索引超过 32 MB，请先备份整理", "store-large", 503);
      const value = JSON.parse(await readFile(this.file, "utf8"));
      if (
        value.schema !== 1 ||
        !Array.isArray(value.projects) ||
        !Array.isArray(value.voices)
      )
        throw new Error("invalid state");
      this.state = value;
    } catch (error) {
      if (error.code !== "ENOENT") {
        await this.close();
        throw failure(
          "声音工程索引无法读取；原文件已保留：" + error.message,
          "store-corrupt",
          503,
        );
      }
    }
  }
  async transaction(fn) {
    await this.ready;
    const run = this.queue.then(async () => {
      const next = structuredClone(this.state);
      const result = await fn(next);
      next.revision++;
      const serialized = JSON.stringify(next);
      if (Buffer.byteLength(serialized) > 32 * 1024 * 1024)
        throw failure(
          "工程索引已达 32 MB 上限，请备份整理后继续",
          "store-large",
          507,
        );
      await atomicWrite(this.file, serialized);
      this.state = next;
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
  async close() {
    await this.queue;
    try {
      const lock = JSON.parse(await readFile(this.lock, "utf8"));
      if (lock.token === this.token) await rm(this.lock);
    } catch {}
  }
}
