import { prorate } from "./prorate";
import { computeEsi, computePf } from "./statutory";
import type { LoadedRules, PayslipInput, PayslipLine, PayslipResult } from "./types";

/**
 * Compute a payslip for one employee/month using loaded statutory rules.
 * Task 8 covers earnings proration, PF (wage ceiling), and ESI (threshold).
 * PT / LWF / TDS land in Task 9.
 */
export function computePayslip(
  input: PayslipInput,
  rules: LoadedRules,
): PayslipResult {
  const lines: PayslipLine[] = [];
  let pfWages = 0;
  let esiGross = 0;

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

    if (component.kind === "earning" && component.pfWage) {
      pfWages += amount;
    }
    if (component.kind === "earning" && component.esiWage) {
      esiGross += amount;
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

  const earnings = lines
    .filter((l) => l.kind === "earning")
    .reduce((s, l) => s + l.amount, 0);
  const deductions = lines
    .filter((l) => l.kind === "deduction")
    .reduce((s, l) => s + l.amount, 0);

  const tds = 0;
  const netPay =
    Math.round((earnings - deductions - tds) * 100) / 100;

  return {
    lines,
    netPay,
    tds,
    blockers: [...rules.blockers],
    ruleSnapshots: { ...rules.snapshots },
  };
}
