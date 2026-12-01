import { redirect } from "next/navigation";
import { getCompany } from "@/lib/company";
import { SetupForm } from "./setup-form";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (await getCompany()) redirect("/login");
  return (
    <main className="card">
      <h1>Set up your company</h1>
      <p className="lede">Create the company and its owner account. This runs once per install.</p>
      <SetupForm defaultCompanyName={process.env.COMPANY_NAME ?? ""} />
    </main>
  );
}
