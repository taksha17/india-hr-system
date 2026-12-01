import { writeAudit } from "@/lib/audit";
import { getCompany } from "@/lib/company";
import { getDb, schema } from "@/lib/db/client";
import type { Company } from "@/lib/db/schema";
import {
  deleteUpload,
  DOC_UPLOAD_RULES,
  readUpload,
  saveUpload,
  type SavedUpload,
} from "@/lib/uploads";

/** `#RRGGBB` only — keeps company accent safe to inject as a CSS variable. */
export const ACCENT_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export class CompanySettingsError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CompanySettingsError";
    this.status = status;
  }
}

export type CompanySettingsInput = {
  displayName?: string | null;
  accentColor?: string | null;
  legalName?: string;
  pan?: string | null;
  tan?: string | null;
  pfRegistration?: string | null;
  esiRegistration?: string | null;
  ptRegistration?: string | null;
  financialYearStartMonth?: number;
  leaveYearStartMonth?: number;
  registeredAddress?: string | null;
  gstin?: string | null;
};

export type CompanySettingsDto = {
  id: string;
  legalName: string;
  displayName: string | null;
  logoPath: string | null;
  accentColor: string | null;
  pan: string | null;
  tan: string | null;
  pfRegistration: string | null;
  esiRegistration: string | null;
  ptRegistration: string | null;
  gstin: string | null;
  registeredAddress: string | null;
  financialYearStartMonth: number;
  leaveYearStartMonth: number;
  rulesVerifiedAt: string | null;
  /** SMTP remains env-only this wave; expose readiness for the settings UI. */
  smtpConfigured: boolean;
};

/** Prefer display name when set; otherwise legal name. */
export function companyDisplayName(company: {
  displayName: string | null;
  legalName: string;
}): string {
  const display = company.displayName?.trim();
  return display || company.legalName;
}

/** True only for null-clearable `#RRGGBB` accents (never arbitrary CSS). */
export function isValidAccentColor(value: string | null | undefined): value is string {
  return typeof value === "string" && ACCENT_COLOR_RE.test(value);
}

/** Safe CSS custom-property value, or undefined when unset/invalid. */
export function accentCssVar(accentColor: string | null | undefined): string | undefined {
  return isValidAccentColor(accentColor) ? accentColor : undefined;
}

function smtpConfigured(): boolean {
  return !!process.env.SMTP_HOST;
}

function toDto(company: Company): CompanySettingsDto {
  return {
    id: company.id,
    legalName: company.legalName,
    displayName: company.displayName,
    logoPath: company.logoPath,
    accentColor: company.accentColor,
    pan: company.pan,
    tan: company.tan,
    pfRegistration: company.pfRegistration,
    esiRegistration: company.esiRegistration,
    ptRegistration: company.ptRegistration,
    gstin: company.gstin,
    registeredAddress: company.registeredAddress,
    financialYearStartMonth: company.financialYearStartMonth,
    leaveYearStartMonth: company.leaveYearStartMonth,
    rulesVerifiedAt: company.rulesVerifiedAt?.toISOString() ?? null,
    smtpConfigured: smtpConfigured(),
  };
}

function cleanOptionalText(value: unknown, field: string, max = 200): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new CompanySettingsError(`${field} must be a string or null`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    throw new CompanySettingsError(`${field} must be at most ${max} characters`);
  }
  return trimmed;
}

function cleanRequiredName(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new CompanySettingsError(`${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > 200) {
    throw new CompanySettingsError(`${field} must be at most 200 characters`);
  }
  return trimmed;
}

function cleanMonth(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 12) {
    throw new CompanySettingsError(`${field} must be an integer from 1 to 12`);
  }
  return value;
}

function cleanAccent(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new CompanySettingsError("accentColor must be #RRGGBB or null");
  }
  if (!ACCENT_COLOR_RE.test(value)) {
    throw new CompanySettingsError("accentColor must be #RRGGBB or null");
  }
  return value;
}

/** Owner settings snapshot for the Settings UI / API. */
export async function getCompanySettings(): Promise<CompanySettingsDto> {
  const company = await getCompany();
  if (!company) throw new CompanySettingsError("Company not found", 404);
  return toDto(company);
}

/**
 * Updates company branding + registration fields. SMTP stays env-only.
 * Accent must be null or `#RRGGBB`; other strings reject with status 400.
 */
export async function updateCompanySettings(
  actorId: string,
  input: CompanySettingsInput,
): Promise<Company> {
  const patch: Partial<Company> & { updatedAt: Date } = { updatedAt: new Date() };

  if ("displayName" in input) {
    patch.displayName = cleanOptionalText(input.displayName, "displayName");
  }
  if ("accentColor" in input) {
    patch.accentColor = cleanAccent(input.accentColor);
  }
  if ("legalName" in input) {
    patch.legalName = cleanRequiredName(input.legalName, "legalName");
  }
  if ("pan" in input) patch.pan = cleanOptionalText(input.pan, "pan", 20);
  if ("tan" in input) patch.tan = cleanOptionalText(input.tan, "tan", 20);
  if ("pfRegistration" in input) {
    patch.pfRegistration = cleanOptionalText(input.pfRegistration, "pfRegistration", 40);
  }
  if ("esiRegistration" in input) {
    patch.esiRegistration = cleanOptionalText(input.esiRegistration, "esiRegistration", 40);
  }
  if ("ptRegistration" in input) {
    patch.ptRegistration = cleanOptionalText(input.ptRegistration, "ptRegistration", 40);
  }
  if ("gstin" in input) patch.gstin = cleanOptionalText(input.gstin, "gstin", 20);
  if ("registeredAddress" in input) {
    patch.registeredAddress = cleanOptionalText(input.registeredAddress, "registeredAddress", 500);
  }
  if ("financialYearStartMonth" in input) {
    patch.financialYearStartMonth = cleanMonth(
      input.financialYearStartMonth,
      "financialYearStartMonth",
    );
  }
  if ("leaveYearStartMonth" in input) {
    patch.leaveYearStartMonth = cleanMonth(input.leaveYearStartMonth, "leaveYearStartMonth");
  }

  const keys = Object.keys(patch).filter((k) => k !== "updatedAt");
  if (keys.length === 0) {
    throw new CompanySettingsError("No settings fields to update");
  }

  const before = await getCompany();
  if (!before) throw new CompanySettingsError("Company not found", 404);

  return getDb().transaction(async (tx) => {
    const [updated] = await tx.update(schema.companies).set(patch).returning();
    if (!updated) throw new CompanySettingsError("Company not found", 404);

    await writeAudit(
      {
        actorId,
        action: "company:update_settings",
        entityType: "company",
        entityId: updated.id,
        before: {
          legalName: before.legalName,
          displayName: before.displayName,
          accentColor: before.accentColor,
          pan: before.pan,
          tan: before.tan,
          pfRegistration: before.pfRegistration,
          esiRegistration: before.esiRegistration,
          ptRegistration: before.ptRegistration,
          financialYearStartMonth: before.financialYearStartMonth,
        },
        after: {
          legalName: updated.legalName,
          displayName: updated.displayName,
          accentColor: updated.accentColor,
          pan: updated.pan,
          tan: updated.tan,
          pfRegistration: updated.pfRegistration,
          esiRegistration: updated.esiRegistration,
          ptRegistration: updated.ptRegistration,
          financialYearStartMonth: updated.financialYearStartMonth,
        },
      },
      tx,
    );

    return updated;
  });
}

/** Logo upload rules: PNG/JPG only (no SVG — avoids markup injection via brand mark). */
export const LOGO_UPLOAD_RULES = {
  maxBytes: DOC_UPLOAD_RULES.maxBytes,
  types: DOC_UPLOAD_RULES.types.filter((t) => t.ext === "png" || t.ext === "jpg"),
};

/**
 * Stores a new company logo under `uploads/logos/`, updates `logoPath`, and
 * deletes the previous file when present.
 */
export async function updateCompanyLogo(
  actorId: string,
  file: { name: string; type?: string; bytes: Buffer },
): Promise<Company> {
  const before = await getCompany();
  if (!before) throw new CompanySettingsError("Company not found", 404);

  let saved: SavedUpload;
  try {
    saved = await saveUpload("logos", file, LOGO_UPLOAD_RULES);
  } catch (err) {
    if (err && typeof err === "object" && "status" in err) throw err;
    throw err;
  }

  try {
    const updated = await getDb().transaction(async (tx) => {
      const [row] = await tx
        .update(schema.companies)
        .set({ logoPath: saved.relPath, updatedAt: new Date() })
        .returning();
      if (!row) throw new CompanySettingsError("Company not found", 404);

      await writeAudit(
        {
          actorId,
          action: "company:update_logo",
          entityType: "company",
          entityId: row.id,
          before: { logoPath: before.logoPath },
          after: { logoPath: row.logoPath, mimeType: saved.mimeType, sizeBytes: saved.sizeBytes },
        },
        tx,
      );
      return row;
    });

    if (before.logoPath) await deleteUpload(before.logoPath);
    return updated;
  } catch (err) {
    await deleteUpload(saved.relPath);
    throw err;
  }
}

/** Reads the stored company logo bytes for public branding routes. */
export async function getCompanyLogoFile(): Promise<{
  bytes: Buffer;
  mimeType: string;
} | null> {
  const company = await getCompany();
  if (!company?.logoPath) return null;
  const bytes = await readUpload(company.logoPath);
  const lower = company.logoPath.toLowerCase();
  const mimeType = lower.endsWith(".png")
    ? "image/png"
    : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
      ? "image/jpeg"
      : "application/octet-stream";
  return { bytes, mimeType };
}
