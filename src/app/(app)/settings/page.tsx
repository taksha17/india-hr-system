import { and, asc, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { can } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompanySettings } from "@/lib/company/settings";
import { getDb, schema } from "@/lib/db/client";
import { CompanySettingsForm } from "./company-settings-form";
import { InviteUserForm } from "./invite-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const canManageCompany = can(user.role, "company:manage");
  const canManageUsers = can(user.role, "users:manage");
  if (!canManageCompany && !canManageUsers) redirect("/");

  const settings = canManageCompany ? await getCompanySettings() : null;

  const linkableEmployees = canManageUsers
    ? await getDb()
        .select({
          id: schema.employees.id,
          employeeCode: schema.employees.employeeCode,
          firstName: schema.employees.firstName,
          lastName: schema.employees.lastName,
        })
        .from(schema.employees)
        .where(and(isNull(schema.employees.userId), isNull(schema.employees.exitDate)))
        .orderBy(asc(schema.employees.employeeCode))
    : [];

  return (
    <div>
      <header className="hrify-page-header">
        <h1>Settings</h1>
        <p className="lede">
          Company branding, registrations, user invites, and email status for this install.
        </p>
      </header>

      <div className="stack">
        {canManageUsers ? <InviteUserForm linkableEmployees={linkableEmployees} /> : null}

        {canManageCompany && settings ? (
          <CompanySettingsForm initial={settings} />
        ) : (
          <p className="muted">Company branding is owner-only.</p>
        )}
      </div>
    </div>
  );
}
