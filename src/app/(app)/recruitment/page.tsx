import Link from "next/link";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { listOpenings } from "@/lib/recruitment/openings";
import { NewOpeningForm } from "./new-opening-form";

export const dynamic = "force-dynamic";

export default async function RecruitmentPage() {
  const user = (await getCurrentUser())!; // layout guarantees a session
  const role = user.role as Role;
  if (!can(role, "recruitment:manage")) {
    return (
      <section>
        <h1>Recruitment</h1>
        <p className="lede">You don&apos;t have access to job openings.</p>
      </section>
    );
  }
  const openings = await listOpenings({ id: user.id, role });

  return (
    <section>
      <div className="row">
        <h1>Recruitment</h1>
        <Link href="/recruitment/board">Pipeline board</Link>
        <Link href="/careers" target="_blank">Public careers page ↗</Link>
      </div>

      {openings.length === 0 ? (
        <div className="empty">
          <h2>No openings yet</h2>
          <p>Create an opening below; open ones appear on the public careers page.</p>
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Location</th>
              <th>Status</th>
              <th>Public link</th>
            </tr>
          </thead>
          <tbody>
            {openings.map((o) => (
              <tr key={o.id}>
                <td>
                  <Link href={`/recruitment/openings/${o.id}`}>{o.title}</Link>
                </td>
                <td>{o.location}</td>
                <td>{o.status}</td>
                <td>
                  <Link href={`/careers/${o.slug}`}>/careers/{o.slug}</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>New opening</h2>
      <NewOpeningForm />
    </section>
  );
}
