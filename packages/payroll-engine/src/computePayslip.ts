import { prorate } from "./prorate";
import {
  computeEsi,
  computeGratuity,
  computeLwf,
  computeMonthlyTds,
  computePf,
  computePt,
} from "./statutory";
import type {
  FullAndFinalInput,
  LoadedRules,
  PayslipInput,
  PayslipLine,
  PayslipResult,
} from "./types";

/** Net pay from final lines: earnings − deductions (TDS must already be a deduction line). */
export function netPayFromLines(lines: PayslipLine[]): number {
  const earnings = lines
    .filter((l) => l.kind === "earning")
    .reduce((s, l) => s + l.amount, 0);
  const deductions = lines
    .filter((l) => l.kind === "deduction")
    .reduce((s, l) => s + l.amount, 0);
  return Math.round((earnings - deductions) * 100) / 100;
}

/**
 * Compute a payslip for one employee/month using loaded statutory rules.
 * Includes PF, ESI, PT, LWF (when applicable), and monthly TDS estimate.
 */
export function computePayslip(
  input: PayslipInput,
  rules: LoadedRules,
): PayslipResult {
  const lines: PayslipLine[] = [];
  let pfWages = 0;
  let esiGross = 0;
  let earningsForPt = 0;

  for (const component of input.structure) {
    const amount =
      component.kind === "earning"
        ? prorate(
            component.amount,
            input.payableDays,
            input.monthWorkingDays,
          )
        : component.amount;

    lines.push({
      code: component.code,
      amount,
      kind: component.kind,
    });

    if (component.kind === "earning") {
      earningsForPt += amount;
      if (component.pfWage) pfWages += amount;
      if (component.esiWage) esiGross += amount;
    }
  }

  const pf = computePf(pfWages, rules.pf);
  if (pf.employee > 0 || pf.employer > 0) {
    lines.push({ code: "PF_EE", amount: pf.employee, kind: "deduction" });
    lines.push({ code: "PF_ER", amount: pf.employer, kind: "employer" });
  }

  const esi = computeEsi(esiGross, rules.esi);
  if (esi.eligible) {
    lines.push({ code: "ESI_EE", amount: esi.employee, kind: "deduction" });
    lines.push({ code: "ESI_ER", amount: esi.employer, kind: "employer" });
  }

  if (rules.pt) {
    const ptAmount = computePt(earningsForPt, rules.pt);
    if (ptAmount > 0) {
      lines.push({ code: "PT", amount: ptAmount, kind: "deduction" });
    }
  }

  if (rules.lwf) {
    const lwf = computeLwf(input.yearMonth, rules.lwf);
    if (lwf.employee > 0 || lwf.employer > 0) {
      lines.push({ code: "LWF_EE", amount: lwf.employee, kind: "deduction" });
      lines.push({ code: "LWF_ER", amount: lwf.employer, kind: "employer" });
    }
  }

  const taxableEarnings = lines
    .filter((l) => l.kind === "earning")
    .reduce((s, l) => s + l.amount, 0);

  let tds = 0;
  if (rules.tds) {
    tds = computeMonthlyTds(
      taxableEarnings,
      input.taxDeclaration,
      input.ytdTds,
      input.yearMonth,
      rules.tds,
    );
    if (tds > 0) {
      lines.push({ code: "TDS", amount: tds, kind: "deduction" });
    }
  }

  return {
    lines,
    netPay: netPayFromLines(lines),
    tds,
    blockers: [...rules.blockers],
    ruleSnapshots: { ...rules.snapshots },
  };
}

/**
 * Full-and-final settlement: normal payslip plus notice pay, leave encashment,
 * and gratuity (when tenure ≥ 5 years).
 */
export function computeFullAndFinal(
  input: FullAndFinalInput,
  rules: LoadedRules,
): PayslipResult {
  const base = computePayslip(input, rules);
  const lines = [...base.lines];

  if (input.noticePay && input.noticePay > 0) {
    lines.push({
      code: "NOTICE_PAY",
      amount: Math.round(input.noticePay * 100) / 100,
      kind: "earning",
    });
  }

  if (input.leaveEncashment && input.leaveEncashment > 0) {
    lines.push({
      code: "LEAVE_ENCASHMENT",
      amount: Math.round(input.leaveEncashment * 100) / 100,
      kind: "earning",
    });
  }

  const exitDate = input.employee.exitDate ?? `${input.yearMonth}-28`;
  const wage =
    input.gratuityWage ??
    input.structure
      .filter((c) => c.kind === "earning")
      .reduce((s, c) => s + c.amount, 0);
  const gratuity = computeGratuity(
    wage,
    input.employee.joinDate,
    exitDate,
  );
  if (gratuity > 0) {
    lines.push({ code: "GRATUITY", amount: gratuity, kind: "earning" });
  }

  return {
    lines,
    netPay: netPayFromLines(lines),
    tds: base.tds,
    blockers: base.blockers,
    ruleSnapshots: base.ruleSnapshots,
  };
}
