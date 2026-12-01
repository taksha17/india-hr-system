import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Scripted fake db (same approach as the employee service tests): each awaited
// query chain resolves to the next queued result; an Error result rejects.
const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const makeChain = (): unknown =>
    new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") {
          const r = dbState.results.length ? dbState.results.shift() : [];
          return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
            r instanceof Error ? Promise.reject(r).then(res, rej) : Promise.resolve(r).then(res, rej);
        }
        return (...args: unknown[]) => {
          dbState.calls.push({ method: String(prop), args });
          return makeChain();
        };
      },
    });
  const client = {
    select: (...a: unknown[]) => {
      dbState.calls.push({ method: "select", args: a });
      return makeChain();
    },
    insert: (...a: unknown[]) => {
      dbState.calls.push({ method: "insert", args: a });
      return makeChain();
    },
    update: (...a: unknown[]) => {
      dbState.calls.push({ method: "update", args: a });
      return makeChain();
    },
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(client),
  };
  return { getDb: () => client, schema };
});

import { UploadError } from "@/lib/uploads";
import { OpeningClosedError, OpeningNotFoundError, RecruitmentValidationError } from "./openings";
import { submitApplication } from "./apply";
import { listPublicOpenings } from "./openings";

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 1)]);
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 3)]);
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64, 2)]);

const openOpening = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", slug: "sre-1a2b3c", status: "open" };
const base = { slug: "sre-1a2b3c", name: "Asha Rao", email: "Asha@Example.com", phone: "+91 98765 43210" };

let dir: string;
beforeEach(async () => {
  dbState.results = [];
  dbState.calls = [];
  dir = await mkdtemp(path.join(os.tmpdir(), "resumes-test-"));
  process.env.UPLOADS_DIR = dir;
});
afterEach(async () => {
  delete process.env.UPLOADS_DIR;
  await rm(dir, { recursive: true, force: true });
});

const files = async () => readdir(path.join(dir, "resumes")).catch(() => [] as string[]);
const inserted = () => dbState.calls.filter((c) => c.method === "values").map((c) => c.args[0] as Record<string, unknown>);

describe("submitApplication", () => {
  it("creates an application at stage 'applied' and stores the resume under uploads/resumes", async () => {
    dbState.results = [[openOpening], [openOpening], [{ id: "app-1" }]];
    const out = await submitApplication({
      ...base,
      resumeFile: { name: "resume.pdf", type: "application/pdf", bytes: PDF },
    });
    expect(out).toEqual({ applicationId: "app-1" });
    const [row] = inserted();
    expect(row).toMatchObject({
      openingId: openOpening.id,
      name: "Asha Rao",
      email: "asha@example.com",
      stage: "applied",
      resumeMimeType: "application/pdf",
    });
    expect(row.resumePath).toMatch(/^resumes\/[0-9a-f-]{36}\.pdf$/);
    expect(await files()).toHaveLength(1);
  });

  it("accepts docx resumes", async () => {
    dbState.results = [[openOpening], [openOpening], [{ id: "app-2" }]];
    await submitApplication({
      ...base,
      resumeFile: { name: "cv.docx", type: "", bytes: DOCX },
    });
    expect(inserted()[0].resumePath).toMatch(/\.docx$/);
  });

  it("fails for a closed opening and stores nothing", async () => {
    dbState.results = [[{ ...openOpening, status: "closed" }]];
    await expect(
      submitApplication({ ...base, resumeFile: { name: "resume.pdf", type: "application/pdf", bytes: PDF } }),
    ).rejects.toBeInstanceOf(OpeningClosedError);
    expect(inserted()).toHaveLength(0);
    expect(await files()).toHaveLength(0);
  });

  it("closes the race: opening closed after the early check but before insert commits", async () => {
    // 1st read (early exit) sees it open; the locked re-read inside the transaction sees it closed.
    dbState.results = [[openOpening], [{ ...openOpening, status: "closed" }]];
    await expect(
      submitApplication({ ...base, resumeFile: { name: "resume.pdf", type: "application/pdf", bytes: PDF } }),
    ).rejects.toBeInstanceOf(OpeningClosedError);
    expect(inserted()).toHaveLength(0);
    expect(await files()).toHaveLength(0); // stored resume cleaned up
  });

  it("re-reads the opening status under a row lock before inserting", async () => {
    dbState.results = [[openOpening], [openOpening], [{ id: "app-3" }]];
    await submitApplication({ ...base, resumeFile: { name: "resume.pdf", type: "application/pdf", bytes: PDF } });
    const methods = dbState.calls.map((c) => c.method);
    const lock = methods.indexOf("for");
    expect(dbState.calls[lock].args).toEqual(["share"]);
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(methods.indexOf("insert"));
  });

  it("fails for an unknown opening", async () => {
    dbState.results = [[]];
    await expect(
      submitApplication({ ...base, resumeFile: { name: "resume.pdf", type: "application/pdf", bytes: PDF } }),
    ).rejects.toBeInstanceOf(OpeningNotFoundError);
  });

  it("rejects an .exe upload", async () => {
    dbState.results = [[openOpening]];
    await expect(
      submitApplication({
        ...base,
        resumeFile: { name: "resume.exe", type: "application/octet-stream", bytes: EXE },
      }),
    ).rejects.toBeInstanceOf(UploadError);
    expect(inserted()).toHaveLength(0);
    expect(await files()).toHaveLength(0);
  });

  it("rejects an .exe renamed to .pdf / .docx (bad magic bytes)", async () => {
    for (const name of ["resume.pdf", "resume.docx", "resume.doc"]) {
      dbState.results = [[openOpening]];
      await expect(
        submitApplication({ ...base, resumeFile: { name, type: "", bytes: EXE } }),
      ).rejects.toBeInstanceOf(UploadError);
    }
    expect(await files()).toHaveLength(0);
  });

  it("rejects images and oversize resumes", async () => {
    dbState.results = [[openOpening]];
    await expect(
      submitApplication({ ...base, resumeFile: { name: "me.png", type: "image/png", bytes: PDF } }),
    ).rejects.toBeInstanceOf(UploadError);
    dbState.results = [[openOpening]];
    const big = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5_242_880)]);
    await expect(
      submitApplication({ ...base, resumeFile: { name: "big.pdf", type: "application/pdf", bytes: big } }),
    ).rejects.toBeInstanceOf(UploadError);
  });

  it("validates name and email before touching the db or disk", async () => {
    const resumeFile = { name: "resume.pdf", type: "application/pdf", bytes: PDF };
    await expect(submitApplication({ ...base, name: " ", resumeFile })).rejects.toBeInstanceOf(RecruitmentValidationError);
    await expect(submitApplication({ ...base, email: "nope", resumeFile })).rejects.toBeInstanceOf(RecruitmentValidationError);
    expect(dbState.calls).toHaveLength(0);
    expect(await files()).toHaveLength(0);
  });

  it("removes the stored resume if the insert fails", async () => {
    dbState.results = [[openOpening], [openOpening], new Error("db down")];
    await expect(
      submitApplication({ ...base, resumeFile: { name: "resume.pdf", type: "application/pdf", bytes: PDF } }),
    ).rejects.toThrow("db down");
    expect(await files()).toHaveLength(0);
  });
});

describe("listPublicOpenings", () => {
  it("returns an empty array when there are no openings", async () => {
    dbState.results = [[]];
    expect(await listPublicOpenings()).toEqual([]);
  });

  it("selects only whitelisted public columns for open openings", async () => {
    dbState.results = [[{ slug: "a", title: "A", location: "Pune", salaryRange: null, description: "d" }]];
    await listPublicOpenings();
    const sel = dbState.calls.find((c) => c.method === "select")!.args[0] as Record<string, unknown>;
    expect(Object.keys(sel).sort()).toEqual(["description", "location", "salaryRange", "slug", "status", "title"]);
  });
});
