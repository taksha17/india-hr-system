import Link from "next/link";
import type { CSSProperties } from "react";
import { getCompany } from "@/lib/company";
import { accentCssVar, companyDisplayName } from "@/lib/company/settings";
import { listPublicOpenings } from "@/lib/recruitment/openings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Careers" };

/** Public job board. Reads only whitelisted opening columns, never employee data. */
export default async function CareersPage() {
  const [company, openings] = await Promise.all([getCompany(), listPublicOpenings()]);
  const name = company ? companyDisplayName(company) : null;
  const accent = accentCssVar(company?.accentColor);
  const accentStyle: CSSProperties | undefined = accent
    ? ({
        ["--hrify-accent"]: accent,
        ["--accent"]: accent,
      } as CSSProperties)
    : undefined;
  return (
    <main className="page" style={accentStyle}>
      {company?.logoPath ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="hrify-logo" src="/api/settings/company/logo" alt="" width={48} height={48} />
      ) : null}
      <h1>Careers{name ? ` at ${name}` : ""}</h1>
      {openings.length === 0 ? (
        <div className="empty">
          <h2>No openings right now</h2>
          <p>We aren&apos;t hiring at the moment. Please check back soon.</p>
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Location</th>
              <th>Salary</th>
            </tr>
          </thead>
          <tbody>
            {openings.map((o) => (
              <tr key={o.slug}>
                <td>
                  <Link href={`/careers/${o.slug}`}>{o.title}</Link>
                </td>
                <td>{o.location}</td>
                <td>{o.salaryRange ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
