import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  EsiRule,
  LoadedRules,
  LwfRule,
  PfRule,
  PtRule,
  PtSlab,
  RuleMeta,
  TdsRegime,
  TdsRule,
  TdsSlab,
} from "./types";

type RawRuleFile = RuleMeta & Record<string, unknown>;

function yearMonthBounds(yearMonth: string): {
  start: string;
  end: string;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) {
    throw new Error(`invalid yearMonth: ${yearMonth}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error(`invalid yearMonth: ${yearMonth}`);
  }
  const start = `${yearMonth}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${yearMonth}-${String(lastDay).padStart(2, "0")}`;
  return { start, end };
}

function isEffective(
  meta: Pick<RuleMeta, "effectiveFrom" | "effectiveTo">,
  yearMonth: string,
): boolean {
  const { start, end } = yearMonthBounds(yearMonth);
  if (meta.effectiveFrom > end) return false;
  if (meta.effectiveTo && meta.effectiveTo < start) return false;
  return true;
}

function readRuleFiles(dir: string): RawRuleFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .map((f) => {
      const raw = parseYaml(fs.readFileSync(path.join(dir, f), "utf8")) as RawRuleFile;
      if (!raw?.jurisdiction || !raw?.effectiveFrom) {
        throw new Error(`invalid rule file: ${path.join(dir, f)}`);
      }
      return raw;
    });
}

function pickLatest(files: RawRuleFile[], yearMonth: string): RawRuleFile | null {
  const effective = files
    .filter((f) => isEffective(f, yearMonth))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return effective[0] ?? null;
}

function matchesJurisdiction(raw: RawRuleFile, code: string): boolean {
  return (
    raw.jurisdiction === code ||
    raw.jurisdiction === code.toLowerCase() ||
    raw.jurisdiction === code.toUpperCase()
  );
}

function toMeta(raw: RawRuleFile): RuleMeta {
  return {
    jurisdiction: raw.jurisdiction,
    effectiveFrom: raw.effectiveFrom,
    effectiveTo: raw.effectiveTo,
    sourceUrl: String(raw.sourceUrl ?? ""),
    verifiedOn:
      raw.verifiedOn === undefined ? null : (raw.verifiedOn as string | null),
    tests: Array.isArray(raw.tests) ? (raw.tests as RuleMeta["tests"]) : [],
  };
}

/** Coerce YAML numerics; reject NaN/Infinity so bad edits fail at load time. */
function finiteNumber(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new Error(`invalid rule file: ${field} must be a finite number`);
  }
  return n;
}

/** Optional finite number; null/undefined stay null (open-ended slab). */
function optionalFinite(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  return finiteNumber(value, field);
}

function toPf(raw: RawRuleFile): PfRule {
  return {
    meta: toMeta(raw),
    wageCeiling: finiteNumber(raw.wageCeiling, "wageCeiling"),
    employeeRate: finiteNumber(raw.employeeRate, "employeeRate"),
    employerRate: finiteNumber(raw.employerRate, "employerRate"),
  };
}

function toEsi(raw: RawRuleFile): EsiRule {
  return {
    meta: toMeta(raw),
    wageThreshold: finiteNumber(raw.wageThreshold, "wageThreshold"),
    employeeRate: finiteNumber(raw.employeeRate, "employeeRate"),
    employerRate: finiteNumber(raw.employerRate, "employerRate"),
  };
}

function toPt(raw: RawRuleFile): PtRule {
  const slabsRaw = Array.isArray(raw.slabs) ? raw.slabs : [];
  const slabs: PtSlab[] = slabsRaw.map((s, i) => {
    const row = s as { upto?: number | null; amount?: number };
    return {
      upto: optionalFinite(row.upto, `slabs[${i}].upto`),
      amount: finiteNumber(row.amount ?? 0, `slabs[${i}].amount`),
    };
  });
  return {
    meta: toMeta(raw),
    slabs,
  };
}

function toLwf(raw: RawRuleFile): LwfRule {
  const months = Array.isArray(raw.months)
    ? (raw.months as unknown[]).map((m, i) => finiteNumber(m, `months[${i}]`))
    : [];
  return {
    meta: toMeta(raw),
    employeeAmount: finiteNumber(raw.employeeAmount ?? 0, "employeeAmount"),
    employerAmount: finiteNumber(raw.employerAmount ?? 0, "employerAmount"),
    months,
  };
}

function toTdsSlabs(raw: unknown): TdsSlab[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((s, i) => {
    const row = s as { upto?: number | null; rate?: number };
    return {
      upto: optionalFinite(row.upto, `slabs[${i}].upto`),
      rate: finiteNumber(row.rate ?? 0, `slabs[${i}].rate`),
    };
  });
}

function toTdsRegime(raw: unknown): TdsRegime {
  const row = (raw ?? {}) as { slabs?: unknown; rebateLimit?: number };
  return {
    slabs: toTdsSlabs(row.slabs),
    rebateLimit:
      row.rebateLimit === undefined
        ? undefined
        : finiteNumber(row.rebateLimit, "rebateLimit"),
  };
}

function toTds(raw: RawRuleFile): TdsRule {
  const regimes = (raw.regimes ?? {}) as { old?: unknown; new?: unknown };
  return {
    meta: toMeta(raw),
    cessRate: finiteNumber(raw.cessRate ?? 0, "cessRate"),
    regimes: {
      old: toTdsRegime(regimes.old),
      new: toTdsRegime(regimes.new),
    },
  };
}

function snapshotStatutory(kind: "pf" | "esi", rule: PfRule | EsiRule) {
  if (kind === "pf") {
    const pf = rule as PfRule;
    return {
      jurisdiction: pf.meta.jurisdiction,
      effectiveFrom: pf.meta.effectiveFrom,
      effectiveTo: pf.meta.effectiveTo,
      sourceUrl: pf.meta.sourceUrl,
      verifiedOn: pf.meta.verifiedOn,
      wageCeiling: pf.wageCeiling,
      employeeRate: pf.employeeRate,
      employerRate: pf.employerRate,
    };
  }
  const esi = rule as EsiRule;
  return {
    jurisdiction: esi.meta.jurisdiction,
    effectiveFrom: esi.meta.effectiveFrom,
    effectiveTo: esi.meta.effectiveTo,
    sourceUrl: esi.meta.sourceUrl,
    verifiedOn: esi.meta.verifiedOn,
    wageThreshold: esi.wageThreshold,
    employeeRate: esi.employeeRate,
    employerRate: esi.employerRate,
  };
}

/**
 * Load statutory rules for a payroll month and work state.
 * Missing PT for the state is recorded as a blocker (draft still allowed).
 * PT with verifiedOn null adds an unverified-rules blocker.
 * Missing PF or ESI throws — national rules are required.
 */
export function loadRules(
  rulesDir: string,
  yearMonth: string,
  workState: string,
): LoadedRules {
  const pfRaw = pickLatest(readRuleFiles(path.join(rulesDir, "pf")), yearMonth);
  if (!pfRaw) {
    throw new Error(`no PF rules effective for ${yearMonth}`);
  }

  const esiRaw = pickLatest(
    readRuleFiles(path.join(rulesDir, "esi")),
    yearMonth,
  );
  if (!esiRaw) {
    throw new Error(`no ESI rules effective for ${yearMonth}`);
  }

  const blockers: string[] = [];
  const ptFiles = readRuleFiles(path.join(rulesDir, "pt")).filter((f) =>
    matchesJurisdiction(f, workState),
  );
  const ptRaw = pickLatest(ptFiles, yearMonth);
  let pt: PtRule | undefined;
  if (!ptRaw) {
    blockers.push(`no PT rules for ${workState} effective ${yearMonth}`);
  } else {
    pt = toPt(ptRaw);
    if (pt.meta.verifiedOn === null) {
      blockers.push(`unverified rules for ${workState}`);
    }
  }

  const lwfFiles = readRuleFiles(path.join(rulesDir, "lwf")).filter((f) =>
    matchesJurisdiction(f, workState),
  );
  const lwfRaw = pickLatest(lwfFiles, yearMonth);
  const lwf = lwfRaw ? toLwf(lwfRaw) : undefined;

  const tdsRaw = pickLatest(
    readRuleFiles(path.join(rulesDir, "tds")),
    yearMonth,
  );
  const tds = tdsRaw ? toTds(tdsRaw) : undefined;

  const pf = toPf(pfRaw);
  const esi = toEsi(esiRaw);

  return {
    pf,
    esi,
    pt,
    lwf,
    tds,
    blockers,
    snapshots: {
      pf: snapshotStatutory("pf", pf),
      esi: snapshotStatutory("esi", esi),
      ...(pt
        ? {
            pt: {
              jurisdiction: pt.meta.jurisdiction,
              effectiveFrom: pt.meta.effectiveFrom,
              verifiedOn: pt.meta.verifiedOn,
              slabs: pt.slabs,
            },
          }
        : {}),
      ...(lwf
        ? {
            lwf: {
              jurisdiction: lwf.meta.jurisdiction,
              effectiveFrom: lwf.meta.effectiveFrom,
              verifiedOn: lwf.meta.verifiedOn,
              employeeAmount: lwf.employeeAmount,
              employerAmount: lwf.employerAmount,
              months: lwf.months,
            },
          }
        : {}),
      ...(tds
        ? {
            tds: {
              jurisdiction: tds.meta.jurisdiction,
              effectiveFrom: tds.meta.effectiveFrom,
              verifiedOn: tds.meta.verifiedOn,
              cessRate: tds.cessRate,
            },
          }
        : {}),
    },
  };
}
