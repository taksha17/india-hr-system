import type {
  EsiRule,
  LwfRule,
  PfRule,
  PtRule,
  TaxDeclaration,
  TdsRule,
  TdsRegime,
} from "./types";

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

/** Professional tax from ordered slabs (first matching inclusive upto). */
export function computePt(ptWages: number, rule: PtRule): number {
  for (const slab of rule.slabs) {
    if (slab.upto === null || ptWages <= slab.upto) {
      return round2(slab.amount);
    }
  }
  return 0;
}

/** Labour Welfare Fund for the payroll month when the month is a collection month. */
export function computeLwf(
  yearMonth: string,
  rule: LwfRule,
): { employee: number; employer: number } {
  const month = Number(yearMonth.slice(5, 7));
  const active =
    rule.months.length === 0 || rule.months.includes(month);
  if (!active) {
    return { employee: 0, employer: 0 };
  }
  return {
    employee: round2(rule.employeeAmount),
    employer: round2(rule.employerAmount),
  };
}

function taxOnSlabs(annualTaxable: number, regime: TdsRegime): number {
  let tax = 0;
  let prev = 0;
  for (const slab of regime.slabs) {
    const cap = slab.upto ?? Number.POSITIVE_INFINITY;
    if (annualTaxable <= prev) break;
    const band = Math.min(annualTaxable, cap) - prev;
    if (band > 0) tax += band * slab.rate;
    prev = cap;
    if (annualTaxable <= cap) break;
  }
  if (
    regime.rebateLimit !== undefined &&
    annualTaxable <= regime.rebateLimit
  ) {
    tax = Math.max(0, tax - tax); // full 87A rebate within limit
  }
  return tax;
}

/**
 * Annual income-tax estimate for a regime (including cess), before monthly split.
 */
export function computeAnnualTds(
  annualTaxable: number,
  rule: TdsRule,
  regime: "old" | "new",
): number {
  const taxable = Math.max(0, annualTaxable);
  const base = taxOnSlabs(taxable, rule.regimes[regime]);
  return round2(base * (1 + rule.cessRate));
}

/** Remaining months in the Indian FY (Apr–Mar), including the current month. */
export function fyMonthsRemaining(yearMonth: string): number {
  const month = Number(yearMonth.slice(5, 7));
  if (month >= 4) return 12 - (month - 4);
  return 4 - month;
}

/**
 * Monthly TDS estimate: annualise earnings, subtract exemptions, apply slabs,
 * then spread remaining annual tax after ytdTds across FY months left.
 */
export function computeMonthlyTds(
  monthlyTaxableEarnings: number,
  declaration: TaxDeclaration | undefined,
  ytdTds: number,
  yearMonth: string,
  rule: TdsRule,
): number {
  const regime = declaration?.regime ?? "new";
  const exemptions = declaration?.exemptions ?? 0;
  const annualTaxable = monthlyTaxableEarnings * 12 - exemptions;
  const annualTax = computeAnnualTds(annualTaxable, rule, regime);
  const remaining = Math.max(0, annualTax - ytdTds);
  const monthsLeft = Math.max(1, fyMonthsRemaining(yearMonth));
  return round2(remaining / monthsLeft);
}

/**
 * Payment of Gratuity Act style: (lastDrawn * 15/26) * completedYears,
 * only when tenure ≥ 5 years.
 */
export function computeGratuity(
  lastDrawnWage: number,
  joinDate: string,
  exitDate: string,
): number {
  const years = completedYears(joinDate, exitDate);
  if (years < 5) return 0;
  return round2(lastDrawnWage * (15 / 26) * years);
}

export function completedYears(joinDate: string, exitDate: string): number {
  const join = parseUtcDate(joinDate);
  const exit = parseUtcDate(exitDate);
  if (exit.getTime() < join.getTime()) return 0;

  let years = exit.getUTCFullYear() - join.getUTCFullYear();
  const anniversary = Date.UTC(
    exit.getUTCFullYear(),
    join.getUTCMonth(),
    join.getUTCDate(),
  );
  if (exit.getTime() < anniversary) years -= 1;
  return Math.max(0, years);
}

function parseUtcDate(iso: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new Error(`invalid date: ${iso}`);
  return new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
}
