import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db/client";
import {
  currentFinancialYear,
  getTaxDeclaration,
  toEngineTaxDeclaration,
} from "@/lib/ess/taxDeclaration";
import { TaxDeclarationForm } from "./tax-form";

export const dynamic = "force-dynamic";

export default async function MeTaxPage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;

  if (!can(role, "tax:declare_own")) {
    return (
      <section>
        <h1>Tax declaration</h1>
        <p className="lede">You don&apos;t have access to tax declarations.</p>
      </section>
    );
  }

  const [company] = await getDb()
    .select({ financialYearStartMonth: schema.companies.financialYearStartMonth })
    .from(schema.companies)
    .limit(1);
  const fyStart = company?.financialYearStartMonth ?? 4;
  const fy = currentFinancialYear(new Date(), fyStart);
  const declaration = await getTaxDeclaration(fy, { id: user.id, role });
  const engine = toEngineTaxDeclaration(declaration ?? undefined);

  return (
    <section>
      <h1>Tax declaration</h1>
      <p className="lede">
        Declare regime and exemptions for FY {fy}. This feeds payroll TDS estimates.
      </p>

      {engine && (
        <p className="muted">
          Engine input shape: regime={engine.regime}
          {engine.exemptions != null ? `, exemptions=${engine.exemptions}` : ""}
        </p>
      )}

      <TaxDeclarationForm
        financialYear={fy}
        initialRegime={declaration?.regime ?? "new"}
        initialExemptions={declaration?.exemptions ?? 0}
      />
    </section>
  );
}
