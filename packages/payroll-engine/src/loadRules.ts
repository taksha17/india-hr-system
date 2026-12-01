import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  EsiRule,
  LoadedRules,
  PfRule,
  PtRule,
  RuleMeta,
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

function toPf(raw: RawRuleFile): PfRule {
  return {
    meta: toMeta(raw),
    wageCeiling: Number(raw.wageCeiling),
    employeeRate: Number(raw.employeeRate),
    employerRate: Number(raw.employerRate),
  };
}

function toEsi(raw: RawRuleFile): EsiRule {
  return {
    meta: toMeta(raw),
    wageThreshold: Number(raw.wageThreshold),
    employeeRate: Number(raw.employeeRate),
    employerRate: Number(raw.employerRate),
  };
}

function toPt(raw: RawRuleFile): PtRule {
  return {
    meta: toMeta(raw),
    raw,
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
  const ptFiles = readRuleFiles(path.join(rulesDir, "pt")).filter(
    (f) =>
      f.jurisdiction === workState ||
      f.jurisdiction === workState.toLowerCase() ||
      f.jurisdiction === workState.toUpperCase(),
  );
  const ptRaw = pickLatest(ptFiles, yearMonth);
  let pt: PtRule | undefined;
  if (!ptRaw) {
    blockers.push(`no PT rules for ${workState} effective ${yearMonth}`);
  } else {
    pt = toPt(ptRaw);
  }

  const pf = toPf(pfRaw);
  const esi = toEsi(esiRaw);

  return {
    pf,
    esi,
    pt,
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
            },
          }
        : {}),
    },
  };
}
