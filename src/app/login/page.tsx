import { redirect } from "next/navigation";
import { AuthChrome } from "@/components/shell/AuthChrome";
import { getCompany } from "@/lib/company";
import { accentCssVar, companyDisplayName } from "@/lib/company/settings";
import { getCurrentUser } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const company = await getCompany();
  if (!company) redirect("/setup");
  if (await getCurrentUser()) redirect("/");
  return (
    <AuthChrome
      companyName={companyDisplayName(company)}
      accentColor={accentCssVar(company.accentColor)}
      logoUrl={company.logoPath ? "/api/settings/company/logo" : null}
      title="Sign in"
      lede="Use your work email and password."
    >
      <LoginForm />
    </AuthChrome>
  );
}
