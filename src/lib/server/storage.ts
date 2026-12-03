import "server-only";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import path from "node:path";

/**
 * Private document storage. Files are content-addressed by SHA-256 and are
 * only ever streamed through authenticated route handlers - never served
 * statically. STORAGE_DRIVER=local (private directory, needs a persistent
 * disk) or database (inside PostgreSQL, for hosts without a disk).
 */
export interface StorageDriver {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
}

class LocalStorage implements StorageDriver {
  private root = path.resolve(process.env.STORAGE_LOCAL_DIR ?? "./storage");

  private resolve(key: string) {
    if (!/^[a-z0-9/_.-]+$/i.test(key) || key.includes("..")) throw new Error("Invalid storage key");
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new Error("Invalid storage key");
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.resolve(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600 });
  }
  async get(key: string) {
    return readFile(this.resolve(key));
  }
  async exists(key: string) {
    try { await access(this.resolve(key)); return true; } catch { return false; }
  }
}

/** Files kept in PostgreSQL - for hosting without a persistent disk (free tiers). */
class DatabaseStorage implements StorageDriver {
  private check(key: string) {
    if (!/^[a-z0-9/_.-]+$/i.test(key) || key.includes("..")) throw new Error("Invalid storage key");
  }
  private async client() {
    return (await import("./db")).db;
  }
  async put(key: string, data: Buffer) {
    this.check(key);
    const db = await this.client();
    // content-addressed: an existing key already holds identical bytes
    await db.storedFile.upsert({ where: { key }, create: { key, data: new Uint8Array(data), size: data.length }, update: {} });
  }
  async get(key: string) {
    this.check(key);
    const db = await this.client();
    const f = await db.storedFile.findUnique({ where: { key } });
    if (!f) throw new Error("File not found in storage");
    return Buffer.from(f.data);
  }
  async exists(key: string) {
    this.check(key);
    const db = await this.client();
    return (await db.storedFile.count({ where: { key } })) > 0;
  }
}

let driver: StorageDriver | null = null;
export function storage(): StorageDriver {
  if (driver) return driver;
  const kind = process.env.STORAGE_DRIVER ?? "local";
  if (kind === "local") driver = new LocalStorage();
  else if (kind === "database") driver = new DatabaseStorage();
  else throw new Error(`Storage driver "${kind}" is not available; use STORAGE_DRIVER=local or database`);
  return driver;
}

export function storageKeyFor(sha: string, ext: string) {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  return `docs/${sha.slice(0, 2)}/${sha}.${safeExt}`;
}
