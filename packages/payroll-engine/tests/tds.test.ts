import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  computeFullAndFinal,
  computePayslip,
  netPayFromLines,
} from "../src/computePayslip";
import { loadRules } from "../src/loadRules";
import type { FullAndFinalInput, PayslipInput } from "../src/types";

const rulesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../rules",
);

function baseInput(overrides: Partial<PayslipInput> = {}): PayslipInput {
  return {
    employee: {
      workState: "KA",
      joinDate: "2024-01-01",
      ...overrides.employee,
    },
    yearMonth: overrides.yearMonth ?? "2024-05",
    payableDays: overrides.payableDays ?? 30,
    monthWorkingDays: overrides.monthWorkingDays ?? 30,
    structure: overrides.structure ?? [
      {
        code: "BASIC",
        amount: 100000,
        kind: "earning",
        pfWage: true,
        esiWage: false,
      },
    ],
    taxDeclaration: overrides.taxDeclaration ?? {
      regime: "new",
      exemptions: 0,
    },
    ytdTds: overrides.ytdTds ?? 0,
  };
}

describe("TDS monthly estimate", () => {
  it("loads national TDS rules", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    expect(rules.tds).toBeTruthy();
    expect(rules.tds!.meta.jurisdiction).toBe("in-national");
  });

  it("estimates monthly TDS from annualised taxable pay under new regime", () => {
    // 100000/mo → 12L annual; new regime FY24-25 approx tax before cess,
    // monthly estimate > 0 and reflected on payslip.
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const result = computePayslip(baseInput(), rules);

    expect(result.tds).toBeGreaterThan(0);
    expect(result.lines.find((l) => l.code === "TDS")?.amount).toBe(result.tds);
    expect(result.netPay).toBeLessThan(100000);
  });

  it("reduces TDS when declared exemptions lower taxable income", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const full = computePayslip(baseInput({ taxDeclaration: { regime: "new", exemptions: 0 } }), rules);
    const relieved = computePayslip(
      baseInput({ taxDeclaration: { regime: "new", exemptions: 200000 } }),
      rules,
    );

    expect(relieved.tds).toBeLessThan(full.tds);
  });

  it("honours old vs new regime flag on the declaration", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const neu = computePayslip(
      baseInput({ taxDeclaration: { regime: "new", exemptions: 0 } }),
      rules,
    );
    const old = computePayslip(
      baseInput({ taxDeclaration: { regime: "old", exemptions: 0 } }),
      rules,
    );

    // Same gross; regimes yield different monthly estimates.
    expect(neu.tds).not.toBe(old.tds);
  });
});

describe("computeFullAndFinal hooks", () => {
  it("adds notice pay and leave encashment earnings lines", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const input: FullAndFinalInput = {
      ...baseInput({
        employee: {
          workState: "KA",
          joinDate: "2020-01-01",
          exitDate: "2024-05-31",
        },
        structure: [
          {
            code: "BASIC",
            amount: 30000,
            kind: "earning",
            pfWage: true,
            esiWage: false,
          },
        ],
      }),
      noticePay: 30000,
      leaveEncashment: 10000,
    };

    const result = computeFullAndFinal(input, rules);
    expect(result.lines.find((l) => l.code === "NOTICE_PAY")?.amount).toBe(30000);
    expect(result.lines.find((l) => l.code === "LEAVE_ENCASHMENT")?.amount).toBe(
      10000,
    );
  });

  it("adds gratuity when tenure is at least 5 years", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const input: FullAndFinalInput = {
      ...baseInput({
        employee: {
          workState: "KA",
          joinDate: "2018-05-01",
          exitDate: "2024-05-31",
        },
        structure: [
          {
            code: "BASIC",
            amount: 26000,
            kind: "earning",
            pfWage: true,
          },
        ],
      }),
      gratuityWage: 26000,
    };

    const result = computeFullAndFinal(input, rules);
    // 26000 * 15/26 * 6 years = 90000
    expect(result.lines.find((l) => l.code === "GRATUITY")?.amount).toBe(90000);
  });

  it("omits gratuity when tenure is under 5 years", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const input: FullAndFinalInput = {
      ...baseInput({
        employee: {
          workState: "KA",
          joinDate: "2021-05-01",
          exitDate: "2024-05-31",
        },
        structure: [
          { code: "BASIC", amount: 26000, kind: "earning", pfWage: true },
        ],
      }),
      gratuityWage: 26000,
    };

    const result = computeFullAndFinal(input, rules);
    expect(result.lines.find((l) => l.code === "GRATUITY")).toBeUndefined();
  });

  it("unifies netPay as earnings minus deduction lines (TDS counted once) for monthly and F&F", () => {
    const rules = loadRules(rulesDir, "2024-05", "KA");
    const input: FullAndFinalInput = {
      ...baseInput({
        employee: {
          workState: "KA",
          joinDate: "2018-05-01",
          exitDate: "2024-05-31",
        },
        structure: [
          {
            code: "BASIC",
            amount: 100000,
            kind: "earning",
            pfWage: true,
            esiWage: false,
          },
        ],
        taxDeclaration: { regime: "new", exemptions: 0 },
      }),
      noticePay: 100000,
      leaveEncashment: 25000,
      gratuityWage: 100000,
    };

    const monthly = computePayslip(input, rules);
    const ff = computeFullAndFinal(input, rules);

    expect(monthly.tds).toBeGreaterThan(0);
    expect(monthly.lines.some((l) => l.code === "TDS")).toBe(true);
    expect(monthly.netPay).toBe(netPayFromLines(monthly.lines));
    expect(ff.netPay).toBe(netPayFromLines(ff.lines));

    const ffExtras =
      (ff.lines.find((l) => l.code === "NOTICE_PAY")?.amount ?? 0) +
      (ff.lines.find((l) => l.code === "LEAVE_ENCASHMENT")?.amount ?? 0) +
      (ff.lines.find((l) => l.code === "GRATUITY")?.amount ?? 0);
    expect(ff.netPay).toBe(
      Math.round((monthly.netPay + ffExtras) * 100) / 100,
    );
  });
});
