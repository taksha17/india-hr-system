import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadRules } from "../src/loadRules";

const rulesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../rules",
);

describe("loadRules", () => {
  it("loads PF and ESI national rules effective for the payroll month", () => {
    const loaded = loadRules(rulesDir, "2024-05", "KA");

    expect(loaded.pf.wageCeiling).toBe(15000);
    expect(loaded.pf.employeeRate).toBe(0.12);
    expect(loaded.pf.employerRate).toBe(0.12);
    expect(loaded.pf.meta.jurisdiction).toBe("in-national");
    expect(loaded.pf.meta.effectiveFrom).toBe("2024-04-01");

    expect(loaded.esi.wageThreshold).toBe(21000);
    expect(loaded.esi.employeeRate).toBe(0.0075);
    expect(loaded.esi.employerRate).toBe(0.0325);
    expect(loaded.esi.meta.jurisdiction).toBe("in-national");
  });

  it("loads PT for KA and flags unverified rules when verifiedOn is null", () => {
    const loaded = loadRules(rulesDir, "2024-05", "KA");
    expect(loaded.pt).toBeTruthy();
    expect(loaded.pt!.slabs.length).toBeGreaterThan(0);
    expect(loaded.blockers).toContain("unverified rules for KA");
    expect(loaded.blockers).not.toContain(
      "no PT rules for KA effective 2024-05",
    );
  });

  it("throws when no PF rule is effective for the month", () => {
    expect(() => loadRules(rulesDir, "2020-01", "KA")).toThrow(
      /no PF rules/i,
    );
  });
});
