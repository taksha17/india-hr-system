import Link from "next/link";
import { redirect } from "next/navigation";
import { getCompany } from "@/lib/company";
import { getCurrentUser } from "@/lib/auth/session";
import { LogoutButton } from "./logout-button";

export const dynamic = "force-dynamic";

export default async function Home() {
  const company = await getCompany();
  if (!company) redirect("/setup");
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <main className="card">
      <h1>{company.legalName}</h1>
      <p className="lede">
        Signed in as {user.name} ({user.role})
      </p>
      <p>
        <Link href="/employees">Employees</Link>
      </p>
      <LogoutButton />
    </main>
  );
}
