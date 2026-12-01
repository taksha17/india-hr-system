import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { computePayslip } from "../src/computePayslip";
import { loadRules } from "../src/loadRules";
import { computePt } from "../src/statutory";
import type { PayslipInput } from "../src/types";
import { IN_STATE_CODES } from "../../../src/lib/employees/states";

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

function loadPtGolden(file: string): {
  slabs: { upto: number | null; amount: number }[];
  tests: GoldenCase[];
} {
  return parseYaml(fs.readFileSync(file, "utf8")) as {
    slabs: { upto: number | null; amount: number }[];
    tests: GoldenCase[];
  };
}

function baseInput(
  workState: string,
  monthlySalary: number,
  overrides: Partial<PayslipInput> = {},
): PayslipInput {
  return {
    employee: {
      workState,
      joinDate: "2024-01-01",
      ...overrides.employee,
    },
    yearMonth: overrides.yearMonth ?? "2024-05",
    payableDays: overrides.payableDays ?? 30,
    monthWorkingDays: overrides.monthWorkingDays ?? 30,
    structure: [
      {
        code: "BASIC",
        amount: monthlySalary,
        kind: "earning",
        pfWage: true,
        esiWage: true,
      },
    ],
    taxDeclaration: overrides.taxDeclaration,
    ytdTds: overrides.ytdTds ?? 0,
  };
}

describe("PT rule skeleton covers all Indian states/UTs", () => {
  it("has a PT YAML file for every IN_STATE_CODES entry", () => {
    const ptDir = path.join(rulesDir, "pt");
    const files = fs.readdirSync(ptDir).filter((f) => f.endsWith(".yaml"));
    for (const code of IN_STATE_CODES) {
      const match = files.find((f) =>
        f.toLowerCase().startsWith(`${code.toLowerCase()}.`),
      );
      expect(match, `missing PT rules for ${code}`).toBeTruthy();
    }
  });
});

describe("PT golden fixtures MH / KA / GJ", () => {
  for (const code of ["MH", "KA", "GJ"] as const) {
    const file = path.join(rulesDir, "pt", `${code.toLowerCase()}.2024-04-01.yaml`);
    it(`${code} rule file exists with golden tests`, () => {
      expect(fs.existsSync(file)).toBe(true);
    });

    if (!fs.existsSync(file)) continue;

    const golden = loadPtGolden(file);
    const rules = loadRules(rulesDir, "2024-05", code);

    for (const t of golden.tests) {
      it(`${code}: ${t.name}`, () => {
        expect(rules.pt).toBeTruthy();
        const pt = computePt(t.input.ptWages, rules.pt!);
        expect(pt).toBe(t.expect.pt);
      });
    }
  }
});

describe("computePayslip applies PT for sample states", () => {
  it("deducts KA mid-slab PT and keeps unverified blocker", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const result = computePayslip(baseInput("KA", 20000), rules);

    expect(result.lines.find((l) => l.code === "PT")?.amount).toBe(200);
    expect(result.blockers).toContain("unverified rules for KA");
  });

  it("deducts MH top-slab PT", () => {
    const rules = loadRules(rulesDir, "2024-05", "MH");
    const result = computePayslip(baseInput("MH", 15000), rules);

    expect(result.lines.find((l) => l.code === "PT")?.amount).toBe(200);
  });

  it("deducts GJ PT above exemption", () => {
    const rules = loadRules(rulesDir, "2024-05", "GJ");
    const result = computePayslip(baseInput("GJ", 15000), rules);

    expect(result.lines.find((l) => l.code === "PT")?.amount).toBe(200);
  });

  it("applies LWF when the state has a rule for the collection month", () => {
    const rules = loadRules(rulesDir, "2024-06", "MH");
    const result = computePayslip(
      baseInput("MH", 15000, { yearMonth: "2024-06" }),
      rules,
    );

    expect(result.lines.find((l) => l.code === "LWF_EE")?.amount).toBeGreaterThan(
      0,
    );
    expect(result.lines.find((l) => l.code === "LWF_ER")?.amount).toBeGreaterThan(
      0,
    );
  });
});
