import Link from "next/link";
import { getCompany } from "@/lib/company";
import { listPublicOpenings } from "@/lib/recruitment/openings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Careers" };

/** Public job board. Reads only whitelisted opening columns, never employee data. */
export default async function CareersPage() {
  const [company, openings] = await Promise.all([getCompany(), listPublicOpenings()]);
  return (
    <main className="page">
      <h1>Careers{company ? ` at ${company.legalName}` : ""}</h1>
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
