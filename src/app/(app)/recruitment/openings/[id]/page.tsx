import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { getOpening, listApplications, OpeningNotFoundError } from "@/lib/recruitment/openings";
import { StatusToggle } from "./status-toggle";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function OpeningPage({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  if (!can(role, "recruitment:manage")) redirect("/recruitment");
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const actor = { id: user.id, role };
  const opening = await getOpening(id, actor).catch((e) => {
    if (e instanceof OpeningNotFoundError) notFound();
    throw e;
  });
  const applications = await listApplications(id, actor);

  return (
    <section>
      <p>
        <Link href="/recruitment">← Recruitment</Link>
      </p>
      <div className="row">
        <h1>{opening.title}</h1>
        <StatusToggle id={opening.id} status={opening.status} />
      </div>
      <dl className="facts">
        <dt>Status</dt>
        <dd>{opening.status}</dd>
        <dt>Location</dt>
        <dd>{opening.location}</dd>
        <dt>Salary range</dt>
        <dd>{opening.salaryRange ?? "—"}</dd>
        <dt>Public link</dt>
        <dd>
          <Link href={`/careers/${opening.slug}`}>/careers/{opening.slug}</Link>
        </dd>
      </dl>
      <div className="prose">{opening.description}</div>

      <h2>Applications ({applications.length})</h2>
      {applications.length === 0 ? (
        <div className="empty">
          <p>No applications yet.</p>
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Stage</th>
              <th>Applied</th>
            </tr>
          </thead>
          <tbody>
            {applications.map((a) => (
              <tr key={a.id}>
                <td>{a.name}</td>
                <td>{a.email}</td>
                <td>{a.phone ?? "—"}</td>
                <td>{a.stage}</td>
                <td>{a.createdAt.toISOString().slice(0, 10)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
