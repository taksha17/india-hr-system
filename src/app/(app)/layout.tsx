import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import type { Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompany } from "@/lib/company";

export const dynamic = "force-dynamic";

/** Signed-in shell. Same gate as `/`: setup first, then login. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const company = await getCompany();
  if (!company) redirect("/setup");
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <AppShell
      companyLegalName={company.legalName}
      user={{ name: user.name, role: user.role as Role }}
    >
      {children}
    </AppShell>
  );
}
