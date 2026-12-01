import { redirect } from "next/navigation";
import { can } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getCompanySettings } from "@/lib/company/settings";
import { CompanySettingsForm } from "./company-settings-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const canManageCompany = can(user.role, "company:manage");
  const canManageUsers = can(user.role, "users:manage");
  if (!canManageCompany && !canManageUsers) redirect("/");

  const settings = canManageCompany ? await getCompanySettings() : null;

  return (
    <div>
      <header className="hrify-page-header">
        <h1>Settings</h1>
        <p className="lede">
          Company branding, registrations, and email status for this install.
        </p>
      </header>

      {canManageCompany && settings ? (
        <CompanySettingsForm initial={settings} />
      ) : (
        <p className="muted">
          Company branding is owner-only. User invites land in a later release.
        </p>
      )}
    </div>
  );
}
