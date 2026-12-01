import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { computePayslip } from "../src/computePayslip";
import { loadRules } from "../src/loadRules";
import { computeEsi, computePf } from "../src/statutory";
import type { PayslipInput } from "../src/types";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const rulesDir = path.join(root, "rules");

type GoldenCase = {
  name: string;
  input: Record<string, number>;
  expect: Record<string, number>;
};

function loadGolden(file: string): {
  wageCeiling?: number;
  wageThreshold?: number;
  employeeRate: number;
  employerRate: number;
  tests: GoldenCase[];
} {
  return parseYaml(fs.readFileSync(file, "utf8")) as {
    wageCeiling?: number;
    wageThreshold?: number;
    employeeRate: number;
    employerRate: number;
    tests: GoldenCase[];
  };
}

describe("PF golden fixtures from rule YAML", () => {
  const file = path.join(rulesDir, "pf/in-national.2024-04-01.yaml");
  const pf = loadGolden(file);
  const rules = loadRules(rulesDir, "2024-05", "KA");

  for (const t of pf.tests) {
    it(t.name, () => {
      const result = computePf(t.input.pfWages, rules.pf);
      expect(result.employee).toBe(t.expect.employeePf);
      expect(result.employer).toBe(t.expect.employerPf);
    });
  }
});

describe("ESI golden fixtures from rule YAML", () => {
  const file = path.join(rulesDir, "esi/in-national.2024-04-01.yaml");
  const esi = loadGolden(file);
  const rules = loadRules(rulesDir, "2024-05", "KA");

  for (const t of esi.tests) {
    it(t.name, () => {
      const result = computeEsi(t.input.grossWages, rules.esi);
      expect(result.employee).toBe(t.expect.employeeEsi);
      expect(result.employer).toBe(t.expect.employerEsi);
    });
  }
});

function baseInput(
  overrides: Partial<PayslipInput> & {
    structure: PayslipInput["structure"];
  },
): PayslipInput {
  return {
    employee: {
      workState: "KA",
      joinDate: "2024-01-01",
      ...overrides.employee,
    },
    yearMonth: overrides.yearMonth ?? "2024-05",
    payableDays: overrides.payableDays ?? 30,
    monthWorkingDays: overrides.monthWorkingDays ?? 30,
    structure: overrides.structure,
    taxDeclaration: overrides.taxDeclaration,
    ytdTds: overrides.ytdTds ?? 0,
  };
}

describe("computePayslip PF and ESI", () => {
  const rules = loadRules(rulesDir, "2024-05", "KA");

  it("applies PF on wages below the ceiling", () => {
    const result = computePayslip(
      baseInput({
        structure: [
          {
            code: "BASIC",
            amount: 10000,
            kind: "earning",
            pfWage: true,
            esiWage: true,
          },
        ],
      }),
      rules,
    );

    expect(result.lines.find((l) => l.code === "PF_EE")).toEqual({
      code: "PF_EE",
      amount: 1200,
      kind: "deduction",
    });
    expect(result.lines.find((l) => l.code === "PF_ER")).toEqual({
      code: "PF_ER",
      amount: 1200,
      kind: "employer",
    });
  });

  it("caps PF wages at the rule wage ceiling", () => {
    const result = computePayslip(
      baseInput({
        structure: [
          {
            code: "BASIC",
            amount: 20000,
            kind: "earning",
            pfWage: true,
            esiWage: true,
          },
        ],
      }),
      rules,
    );

    expect(result.lines.find((l) => l.code === "PF_EE")?.amount).toBe(1800);
    expect(result.lines.find((l) => l.code === "PF_ER")?.amount).toBe(1800);
  });

  it("charges ESI when gross wages are at or below the threshold", () => {
    const result = computePayslip(
      baseInput({
        structure: [
          {
            code: "BASIC",
            amount: 15000,
            kind: "earning",
            pfWage: true,
            esiWage: true,
          },
          { code: "HRA", amount: 5000, kind: "earning", esiWage: true },
        ],
      }),
      rules,
    );

    expect(result.lines.find((l) => l.code === "ESI_EE")?.amount).toBe(150);
    expect(result.lines.find((l) => l.code === "ESI_ER")?.amount).toBe(650);
  });

  it("skips ESI when gross wages exceed the threshold", () => {
    const result = computePayslip(
      baseInput({
        structure: [
          {
            code: "BASIC",
            amount: 20000,
            kind: "earning",
            pfWage: true,
            esiWage: true,
          },
          { code: "HRA", amount: 5000, kind: "earning", esiWage: true },
        ],
      }),
      rules,
    );

    expect(result.lines.find((l) => l.code === "ESI_EE")).toBeUndefined();
    expect(result.lines.find((l) => l.code === "ESI_ER")).toBeUndefined();
  });

  it("prorates earnings before PF and sets net pay", () => {
    const result = computePayslip(
      baseInput({
        payableDays: 15,
        monthWorkingDays: 30,
        structure: [
          {
            code: "BASIC",
            amount: 20000,
            kind: "earning",
            pfWage: true,
            esiWage: true,
          },
        ],
      }),
      rules,
    );

    // prorated basic 10000; PF 1200; ESI employee 75 (gross 10000 ≤ 21000)
    expect(result.lines.find((l) => l.code === "BASIC")?.amount).toBe(10000);
    expect(result.lines.find((l) => l.code === "PF_EE")?.amount).toBe(1200);
    expect(result.lines.find((l) => l.code === "ESI_EE")?.amount).toBe(75);
    expect(result.netPay).toBe(8725);
    expect(result.tds).toBe(0);
    expect(result.blockers).toContain("no PT rules for KA effective 2024-05");
    expect(result.ruleSnapshots.pf).toBeTruthy();
    expect(result.ruleSnapshots.esi).toBeTruthy();
  });
});
