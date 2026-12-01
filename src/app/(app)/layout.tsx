import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { LogoutButton } from "@/app/logout-button";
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
    <>
      <header className="appbar">
        <nav>
          <Link href="/">{company.legalName}</Link>
          <Link href="/me">My self-service</Link>
          <Link href="/employees">Employees</Link>
          <Link href="/recruitment">Recruitment</Link>
          <Link href="/leave">Leave</Link>
          <Link href="/attendance">Attendance</Link>
          <Link href="/payroll">Payroll</Link>
          <Link href="/filings">Filings</Link>
        </nav>
        <span className="who">
          {user.name} ({user.role})
        </span>
        <LogoutButton />
      </header>
      <main className="page">{children}</main>
    </>
  );
}
