import { redirect } from "next/navigation";
import { AuthChrome } from "@/components/shell/AuthChrome";
import { getCompany } from "@/lib/company";
import { getCurrentUser } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const company = await getCompany();
  if (!company) redirect("/setup");
  if (await getCurrentUser()) redirect("/");
  return (
    <AuthChrome
      companyName={company.legalName}
      title="Sign in"
      lede="Use your work email and password."
    >
      <LoginForm />
    </AuthChrome>
  );
}
