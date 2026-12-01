export type GoldenTest = {
  name: string;
  input: Record<string, number | string>;
  expect: Record<string, number>;
};

export type RuleMeta = {
  jurisdiction: string;
  effectiveFrom: string;
  effectiveTo?: string;
  sourceUrl: string;
  verifiedOn: string | null;
  tests: GoldenTest[];
};

export type Component = {
  code: string;
  amount: number;
  kind: "earning" | "deduction" | "employer";
  /** Counts toward PF wages when true. */
  pfWage?: boolean;
  /** Counts toward ESI gross wages when true. */
  esiWage?: boolean;
};

export type TaxDeclaration = {
  regime: "old" | "new";
  exemptions?: number;
};

export type PayslipInput = {
  employee: {
    workState: string;
    joinDate: string;
    exitDate?: string;
  };
  yearMonth: string;
  payableDays: number;
  monthWorkingDays: number;
  structure: Component[];
  taxDeclaration?: TaxDeclaration;
  ytdTds: number;
};

/** Full-and-final settlement input; extends a normal payslip month. */
export type FullAndFinalInput = PayslipInput & {
  noticePay?: number;
  leaveEncashment?: number;
  /** Last-drawn wage for gratuity (defaults to sum of structure earnings). */
  gratuityWage?: number;
};

export type PayslipLine = {
  code: string;
  amount: number;
  kind: "earning" | "deduction" | "employer";
};

export type PayslipResult = {
  lines: PayslipLine[];
  netPay: number;
  tds: number;
  blockers: string[];
  ruleSnapshots: Record<string, unknown>;
};

export type PfRule = {
  meta: RuleMeta;
  wageCeiling: number;
  employeeRate: number;
  employerRate: number;
};

export type EsiRule = {
  meta: RuleMeta;
  wageThreshold: number;
  employeeRate: number;
  employerRate: number;
};

export type PtSlab = {
  /** Inclusive upper bound; null = open-ended. */
  upto: number | null;
  amount: number;
};

export type PtRule = {
  meta: RuleMeta;
  slabs: PtSlab[];
};

export type LwfRule = {
  meta: RuleMeta;
  employeeAmount: number;
  employerAmount: number;
  /** Calendar months (1–12) when LWF is collected; empty = every month. */
  months: number[];
};

export type TdsSlab = {
  upto: number | null;
  rate: number;
};

export type TdsRegime = {
  slabs: TdsSlab[];
  /** Section 87A rebate applies when taxable income ≤ this limit. */
  rebateLimit?: number;
};

export type TdsRule = {
  meta: RuleMeta;
  cessRate: number;
  regimes: {
    old: TdsRegime;
    new: TdsRegime;
  };
};

export type LoadedRules = {
  pf: PfRule;
  esi: EsiRule;
  pt?: PtRule;
  lwf?: LwfRule;
  tds?: TdsRule;
  blockers: string[];
  snapshots: Record<string, unknown>;
};
