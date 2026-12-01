import { redirect } from "next/navigation";
import { getCompany } from "@/lib/company";
import { getCurrentUser } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const company = await getCompany();
  if (!company) redirect("/setup");
  if (await getCurrentUser()) redirect("/");
  return (
    <main className="card">
      <h1>Sign in</h1>
      <p className="lede">{company.legalName}</p>
      <LoginForm />
    </main>
  );
}
