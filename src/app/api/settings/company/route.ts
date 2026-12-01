import { requireAction } from "@/lib/auth/guard";
import { errorResponse, readJson } from "@/lib/company/http";
import {
  CompanySettingsError,
  getCompanySettings,
  updateCompanySettings,
  type CompanySettingsInput,
} from "@/lib/company/settings";

export const dynamic = "force-dynamic";

/** Owner only (`company:manage`). Returns branding + registration settings. */
export async function GET(): Promise<Response> {
  try {
    await requireAction("company:manage");
    const settings = await getCompanySettings();
    return Response.json({ settings });
  } catch (err) {
    return errorResponse(err, "load company settings");
  }
}

/** Owner only. PATCH JSON branding / registration fields (SMTP stays env-only). */
export async function PATCH(request: Request): Promise<Response> {
  try {
    const user = await requireAction("company:manage");
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new CompanySettingsError("Request body must be a JSON object");
    }
    const company = await updateCompanySettings(user.id, body as CompanySettingsInput);
    return Response.json({
      settings: await getCompanySettings(),
      company: {
        id: company.id,
        legalName: company.legalName,
        displayName: company.displayName,
        accentColor: company.accentColor,
        logoPath: company.logoPath,
      },
    });
  } catch (err) {
    return errorResponse(err, "update company settings");
  }
}
