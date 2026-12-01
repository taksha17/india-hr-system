import { redirect } from "next/navigation";
import { can } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Stub until Task 2 lands company branding / SMTP settings. */
export default async function SettingsStubPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!can(user.role, "company:manage") && !can(user.role, "users:manage")) {
    redirect("/");
  }

  return (
    <div>
      <header className="hrify-page-header">
        <h1>Settings</h1>
        <p className="lede">Coming soon — company branding, users, and rules verification.</p>
      </header>
    </div>
  );
}
