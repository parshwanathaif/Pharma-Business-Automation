import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/lib/server/db";
import { resetDb } from "./support/fixtures";

beforeEach(async () => { await resetDb(); vi.resetModules(); });

describe("document storage drivers", () => {
  it.each(["database", "local"])("%s driver stores, finds and returns identical bytes", async (driver) => {
    process.env.STORAGE_DRIVER = driver;
    const { storage, storageKeyFor } = await import("../src/lib/server/storage");
    const data = Buffer.from("%PDF-1.4 test document " + driver + " " + "x".repeat(5000));
    // unique per run: the local test folder persists between runs
    const key = storageKeyFor(randomBytes(32).toString("hex"), "pdf");
    expect(await storage().exists(key)).toBe(false);
    await storage().put(key, data);
    await storage().put(key, data); // idempotent
    expect(await storage().exists(key)).toBe(true);
    expect(Buffer.compare(await storage().get(key), data)).toBe(0);
    if (driver === "database") expect(await db.storedFile.count()).toBe(1);
    await expect(storage().get("../etc/passwd")).rejects.toThrow(/Invalid storage key/);
  });
});

describe("encryption key formats", () => {
  it("accepts a 32-byte base64 key or a long platform-generated secret, rejects short ones", async () => {
    const { encrypt, decrypt } = await import("../src/lib/server/crypto");
    for (const k of ["MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=", "render-generated-secret-value-0123456789abcdef"]) {
      process.env.APP_ENCRYPTION_KEY = k;
      expect(decrypt(encrypt("token"))).toBe("token");
    }
    process.env.APP_ENCRYPTION_KEY = "short";
    expect(() => encrypt("x")).toThrow(/too short/);
  });
});
