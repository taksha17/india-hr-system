import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse, readJson } from "@/lib/ess/http";
import {
  currentFinancialYear,
  getTaxDeclaration,
  upsertTaxDeclaration,
  type TaxDeclarationInput,
} from "@/lib/ess/taxDeclaration";
import { getDb, schema } from "@/lib/db/client";

export const dynamic = "force-dynamic";

async function fyStartMonth(): Promise<number> {
  const [company] = await getDb()
    .select({ financialYearStartMonth: schema.companies.financialYearStartMonth })
    .from(schema.companies)
    .limit(1);
  return company?.financialYearStartMonth ?? 4;
}

/** Get own tax declaration for ?fy=YYYY-YY (defaults to current FY). */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireAction("tax:declare_own");
    const actor = { id: user.id, role: user.role as Role };
    const url = new URL(request.url);
    const fy =
      url.searchParams.get("fy") ?? currentFinancialYear(new Date(), await fyStartMonth());
    const declaration = await getTaxDeclaration(fy, actor);
    return Response.json({ financialYear: fy, declaration });
  } catch (err) {
    return errorResponse(err, "load tax declaration");
  }
}

/** Create/update own tax declaration for the current (or body.financialYear) FY. */
export async function PUT(request: Request): Promise<Response> {
  try {
    const user = await requireAction("tax:declare_own");
    const body = (await readJson(request)) as Partial<TaxDeclarationInput> & {
      financialYear?: string;
    };
    const declaration = await upsertTaxDeclaration(
      {
        regime: body.regime as TaxDeclarationInput["regime"],
        exemptions: body.exemptions,
      },
      { id: user.id, role: user.role as Role },
      body.financialYear ? { financialYear: body.financialYear } : undefined,
    );
    return Response.json({ declaration });
  } catch (err) {
    return errorResponse(err, "save tax declaration");
  }
}
