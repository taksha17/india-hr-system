import type { EsiRule, PfRule } from "./types";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Employee + employer PF on wages, capped at the rule wage ceiling. */
export function computePf(
  pfWages: number,
  rule: PfRule,
): { employee: number; employer: number; wagesUsed: number } {
  const wagesUsed = Math.min(pfWages, rule.wageCeiling);
  return {
    wagesUsed,
    employee: round2(wagesUsed * rule.employeeRate),
    employer: round2(wagesUsed * rule.employerRate),
  };
}

/** Employee + employer ESI when gross wages are at or below the threshold. */
export function computeEsi(
  grossWages: number,
  rule: EsiRule,
): { employee: number; employer: number; eligible: boolean } {
  const eligible = grossWages > 0 && grossWages <= rule.wageThreshold;
  if (!eligible) {
    return { employee: 0, employer: 0, eligible: false };
  }
  return {
    eligible: true,
    employee: round2(grossWages * rule.employeeRate),
    employer: round2(grossWages * rule.employerRate),
  };
}
