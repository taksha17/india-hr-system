import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadRules } from "../src/loadRules";

const repoRules = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../rules",
);

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function copyNational(tmp: string) {
  for (const kind of ["pf", "esi"] as const) {
    const dest = path.join(tmp, kind);
    fs.mkdirSync(dest, { recursive: true });
    const src = path.join(repoRules, kind);
    for (const f of fs.readdirSync(src)) {
      fs.copyFileSync(path.join(src, f), path.join(dest, f));
    }
  }
}

describe("missing and unverified PT rules", () => {
  it("records a blocker when no PT file exists for the work state", () => {
    const loaded = loadRules(repoRules, "2024-05", "XX");
    expect(loaded.blockers).toContain("no PT rules for XX effective 2024-05");
  });

  it("records unverified rules blocker when PT verifiedOn is null", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pt-unverified-"));
    tempDirs.push(tmp);
    copyNational(tmp);
    fs.mkdirSync(path.join(tmp, "pt"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "pt", "ka.2024-04-01.yaml"),
      [
        "jurisdiction: KA",
        'effectiveFrom: "2024-04-01"',
        'sourceUrl: "https://example.local/pt/ka"',
        "verifiedOn: null",
        "slabs:",
        "  - upto: null",
        "    amount: 200",
        "",
      ].join("\n"),
    );

    const loaded = loadRules(tmp, "2024-05", "KA");
    expect(loaded.pt).toBeTruthy();
    expect(loaded.blockers).toContain("unverified rules for KA");
    expect(loaded.blockers).not.toContain(
      "no PT rules for KA effective 2024-05",
    );
  });

  it("omits unverified blocker when PT verifiedOn is set", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pt-verified-"));
    tempDirs.push(tmp);
    copyNational(tmp);
    fs.mkdirSync(path.join(tmp, "pt"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "pt", "ka.2024-04-01.yaml"),
      [
        "jurisdiction: KA",
        'effectiveFrom: "2024-04-01"',
        'sourceUrl: "https://example.local/pt/ka"',
        'verifiedOn: "2024-04-15"',
        "slabs:",
        "  - upto: null",
        "    amount: 200",
        "",
      ].join("\n"),
    );

    const loaded = loadRules(tmp, "2024-05", "KA");
    expect(loaded.blockers).not.toContain("unverified rules for KA");
  });

  it("throws when a required numeric field is non-finite", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pf-nan-"));
    tempDirs.push(tmp);
    fs.mkdirSync(path.join(tmp, "pf"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "esi"), { recursive: true });
    // Copy ESI so PF is the failing file
    for (const f of fs.readdirSync(path.join(repoRules, "esi"))) {
      fs.copyFileSync(
        path.join(repoRules, "esi", f),
        path.join(tmp, "esi", f),
      );
    }
    fs.writeFileSync(
      path.join(tmp, "pf", "bad.yaml"),
      [
        "jurisdiction: in-national",
        'effectiveFrom: "2024-04-01"',
        'sourceUrl: "https://example.local/pf"',
        "verifiedOn: null",
        "wageCeiling: not-a-number",
        "employeeRate: 0.12",
        "employerRate: 0.12",
        "",
      ].join("\n"),
    );

    expect(() => loadRules(tmp, "2024-05", "KA")).toThrow(/invalid rule file/i);
  });
});
