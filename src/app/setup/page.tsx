import { redirect } from "next/navigation";
import { AuthChrome } from "@/components/shell/AuthChrome";
import { getCompany } from "@/lib/company";
import { SetupForm } from "./setup-form";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (await getCompany()) redirect("/login");
  return (
    <AuthChrome
      title="Set up your company"
      lede="Create the company and its owner account. This runs once per install."
    >
      <SetupForm defaultCompanyName={process.env.COMPANY_NAME ?? ""} />
    </AuthChrome>
  );
}
