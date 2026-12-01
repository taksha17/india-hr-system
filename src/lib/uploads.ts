import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Subdirectories under the uploads root. Add new ones here, never from user input. */
export type UploadDir = "docs" | "resumes";

export class UploadError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "UploadError";
  }
}

type FileType = {
  ext: string;
  mime: string;
  /** Leading bytes the file must start with. */
  magic: readonly number[];
};

const PDF: FileType = { ext: "pdf", mime: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46, 0x2d] };
const PNG: FileType = { ext: "png", mime: "image/png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] };
const JPG: FileType = { ext: "jpg", mime: "image/jpeg", magic: [0xff, 0xd8, 0xff] };
// Legacy .doc is an OLE2 compound file; .docx is a zip container.
const DOC: FileType = {
  ext: "doc",
  mime: "application/msword",
  magic: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
};
const DOCX: FileType = {
  ext: "docx",
  mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  magic: [0x50, 0x4b, 0x03, 0x04],
};

export type UploadRules = { maxBytes: number; types: readonly FileType[] };

const MAX_BYTES = 5_242_880; // 5 MB
export const DOC_UPLOAD_RULES: UploadRules = { maxBytes: MAX_BYTES, types: [PDF, PNG, JPG, DOC, DOCX] };
export const RESUME_UPLOAD_RULES: UploadRules = { maxBytes: MAX_BYTES, types: [PDF, DOC, DOCX] };

export type SavedUpload = {
  /** Path relative to the uploads root, e.g. `docs/<uuid>.pdf`. Store this in the DB. */
  relPath: string;
  mimeType: string;
  sizeBytes: number;
};

function uploadsRoot(): string {
  return path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
}

/**
 * Validates and stores an upload. The extension, the declared content-type
 * (if any) and the file's leading magic bytes must all agree. The on-disk name
 * is generated; the client-supplied name is never used in a path.
 */
export async function saveUpload(
  dir: UploadDir,
  file: { name: string; type?: string; bytes: Buffer },
  rules: UploadRules,
): Promise<SavedUpload> {
  if (file.bytes.length === 0) throw new UploadError("File is empty");
  if (file.bytes.length > rules.maxBytes) {
    throw new UploadError(`File is too large (max ${Math.floor(rules.maxBytes / 1_048_576)} MB)`);
  }

  const ext = path.extname(file.name).slice(1).toLowerCase();
  const normalizedExt = ext === "jpeg" ? "jpg" : ext;
  const type = rules.types.find((t) => t.ext === normalizedExt);
  if (!type) {
    throw new UploadError(`File type not allowed (allowed: ${rules.types.map((t) => t.ext).join(", ")})`);
  }
  if (!type.magic.every((b, i) => file.bytes[i] === b)) {
    throw new UploadError("File content does not match its extension");
  }
  const declared = file.type?.split(";")[0].trim().toLowerCase();
  if (declared && declared !== "application/octet-stream" && declared !== type.mime) {
    throw new UploadError("File content-type does not match its extension");
  }

  const relPath = `${dir}/${randomUUID()}.${type.ext}`;
  const abs = path.join(uploadsRoot(), relPath);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, file.bytes, { mode: 0o640, flag: "wx" });
  return { relPath, mimeType: type.mime, sizeBytes: file.bytes.length };
}

/** Reads a stored upload by its relative path; rejects anything that escapes the uploads root. */
export async function readUpload(relPath: string): Promise<Buffer> {
  const root = uploadsRoot();
  const abs = path.resolve(root, relPath);
  if (path.isAbsolute(relPath) || relPath.split(/[\\/]/).includes("..") || !abs.startsWith(root + path.sep)) {
    throw new UploadError("Invalid upload path");
  }
  return readFile(abs);
}
