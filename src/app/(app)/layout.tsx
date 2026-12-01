import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import type { Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";
import { accentCssVar, companyDisplayName } from "@/lib/company/settings";

export const dynamic = "force-dynamic";

/** Signed-in shell. Same gate as `/`: setup first, then login. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const company = await getCompany();
  if (!company) redirect("/setup");
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <AppShell
      companyName={companyDisplayName(company)}
      accentColor={accentCssVar(company.accentColor)}
      logoUrl={company.logoPath ? "/api/settings/company/logo" : null}
      user={{ name: user.name, role: user.role as Role }}
    >
      {children}
    </AppShell>
  );
}
