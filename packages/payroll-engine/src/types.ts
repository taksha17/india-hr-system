export type GoldenTest = {
  name: string;
  input: Record<string, number>;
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

export type PtRule = {
  meta: RuleMeta;
  /** Opaque for Task 8; PT slabs land in Task 9. */
  raw: Record<string, unknown>;
};

export type LoadedRules = {
  pf: PfRule;
  esi: EsiRule;
  pt?: PtRule;
  blockers: string[];
  snapshots: Record<string, unknown>;
};
