import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DOC_UPLOAD_RULES, readBodyLimited, readUpload, saveUpload, UploadError, UploadTooLargeError } from "./uploads";

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64, 2)]);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "uploads-test-"));
  process.env.UPLOADS_DIR = dir;
});
afterEach(async () => {
  delete process.env.UPLOADS_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe("saveUpload", () => {
  it("stores a valid pdf under uploads/docs with a generated name", async () => {
    const saved = await saveUpload("docs", { name: "../../evil name.pdf", type: "application/pdf", bytes: PDF }, DOC_UPLOAD_RULES);
    expect(saved.relPath).toMatch(/^docs\/[0-9a-f-]{36}\.pdf$/);
    expect(saved.mimeType).toBe("application/pdf");
    expect(saved.sizeBytes).toBe(PDF.length);
    expect(path.dirname(path.join(dir, saved.relPath))).toBe(path.join(dir, "docs"));
    expect(await readFile(path.join(dir, saved.relPath))).toEqual(PDF);
    expect((await stat(path.join(dir, saved.relPath))).mode & 0o111).toBe(0); // non-executable
  });

  it("accepts png images", async () => {
    const saved = await saveUpload("docs", { name: "id.png", type: "image/png", bytes: PNG }, DOC_UPLOAD_RULES);
    expect(saved.relPath.endsWith(".png")).toBe(true);
  });

  it("rejects an .exe renamed to .pdf (magic bytes)", async () => {
    await expect(
      saveUpload("docs", { name: "resume.pdf", type: "application/pdf", bytes: EXE }, DOC_UPLOAD_RULES),
    ).rejects.toBeInstanceOf(UploadError);
  });

  it("rejects extension / content mismatch and disallowed extensions", async () => {
    await expect(
      saveUpload("docs", { name: "a.png", type: "image/png", bytes: PDF }, DOC_UPLOAD_RULES),
    ).rejects.toBeInstanceOf(UploadError);
    await expect(
      saveUpload("docs", { name: "a.exe", type: "application/octet-stream", bytes: EXE }, DOC_UPLOAD_RULES),
    ).rejects.toBeInstanceOf(UploadError);
  });

  it("rejects declared content-type that disagrees with the file", async () => {
    await expect(
      saveUpload("docs", { name: "a.pdf", type: "text/html", bytes: PDF }, DOC_UPLOAD_RULES),
    ).rejects.toBeInstanceOf(UploadError);
  });

  it("rejects empty and oversize files", async () => {
    await expect(
      saveUpload("docs", { name: "a.pdf", type: "application/pdf", bytes: Buffer.alloc(0) }, DOC_UPLOAD_RULES),
    ).rejects.toBeInstanceOf(UploadError);
    const big = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5_242_880)]);
    await expect(
      saveUpload("docs", { name: "a.pdf", type: "application/pdf", bytes: big }, DOC_UPLOAD_RULES),
    ).rejects.toBeInstanceOf(UploadError);
  });
});

describe("readUpload", () => {
  it("reads back a saved file", async () => {
    const saved = await saveUpload("docs", { name: "a.pdf", type: "application/pdf", bytes: PDF }, DOC_UPLOAD_RULES);
    expect(await readUpload(saved.relPath)).toEqual(PDF);
  });

  it("refuses path traversal and absolute paths", async () => {
    await expect(readUpload("../etc/passwd")).rejects.toBeInstanceOf(UploadError);
    await expect(readUpload("docs/../../etc/passwd")).rejects.toBeInstanceOf(UploadError);
    await expect(readUpload("/etc/passwd")).rejects.toBeInstanceOf(UploadError);
  });
});

describe("readBodyLimited", () => {
  const streamOf = (chunks: number, size: number, onPull?: () => void) => {
    let i = 0;
    return new ReadableStream<Uint8Array>({
      pull(ctrl) {
        onPull?.();
        if (i++ >= chunks) return ctrl.close();
        ctrl.enqueue(new Uint8Array(size));
      },
    });
  };
  const req = (body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
    new Request("http://x/upload", { method: "POST", body, headers, duplex: "half" } as RequestInit);

  it("returns the body when within the cap", async () => {
    const out = await readBodyLimited(req(streamOf(2, 10)), 100);
    expect(out.length).toBe(20);
  });

  it("rejects early on an oversized Content-Length without reading the body", async () => {
    let pulls = 0;
    const r = req(streamOf(5, 10, () => pulls++), { "content-length": "1000" });
    const err = await readBodyLimited(r, 100).catch((e) => e);
    expect(err).toBeInstanceOf(UploadTooLargeError);
    expect(err.status).toBe(413);
    expect(pulls).toBeLessThanOrEqual(1);
  });

  it("rejects an oversized body with no Content-Length and stops reading at the cap", async () => {
    let pulls = 0;
    const r = req(streamOf(1000, 10, () => pulls++));
    await expect(readBodyLimited(r, 100)).rejects.toBeInstanceOf(UploadTooLargeError);
    expect(pulls).toBeLessThan(50); // cancelled shortly after the cap, not drained
  });

  it("rejects an oversized body when Content-Length lies low", async () => {
    const r = req(streamOf(1000, 10), { "content-length": "5" });
    await expect(readBodyLimited(r, 100)).rejects.toBeInstanceOf(UploadTooLargeError);
  });

  it("rejects a malformed Content-Length", async () => {
    const r = req(streamOf(1, 1), { "content-length": "abc" });
    await expect(readBodyLimited(r, 100)).rejects.toBeInstanceOf(UploadError);
  });
});
