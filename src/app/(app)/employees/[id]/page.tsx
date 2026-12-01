import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { can, type Role } from "@/lib/auth/rbac";
import {
  EmployeeNotFoundError,
  getEmployeeForActor,
  getEmployeeFull,
  listDocuments,
  type EmployeePublic,
} from "@/lib/employees/service";
import { isUuid } from "@/lib/employees/http";
import { CreateFullAndFinalForm } from "@/app/(app)/payroll/payroll-actions";

export const dynamic = "force-dynamic";

const mask = (v: string | null) => (v ? `${"•".repeat(Math.max(v.length - 4, 0))}${v.slice(-4)}` : "—");

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const user = (await getCurrentUser())!; // layout guarantees a session
  const actor = { id: user.id, role: user.role as Role };

  // Owner/HR get vault + salary (each view is audited). Everyone else gets the public DTO only.
  const privileged = can(actor.role, "vault:read") && can(actor.role, "salary:read");
  let employee: EmployeePublic | null;
  let full: Awaited<ReturnType<typeof getEmployeeFull>> | null = null;
  if (privileged) {
    full = await getEmployeeFull(id, actor).catch((err) => {
      if (err instanceof EmployeeNotFoundError) return null;
      throw err;
    });
    employee = full;
  } else {
    employee = await getEmployeeForActor(id, actor);
  }
  if (!employee) notFound();
  const documents = can(actor.role, "employees:manage") ? await listDocuments(id, actor) : [];
  const canFf = can(actor.role, "payroll:draft");
  const ffYearMonth = employee.exitDate
    ? employee.exitDate.slice(0, 7)
    : undefined;

  return (
    <section>
      <p><Link href="/employees">← Employees</Link></p>
      <h1>{employee.firstName} {employee.lastName}</h1>
      <p className="lede">{employee.employeeCode} · {employee.designation ?? "No designation"}</p>

      <dl className="facts">
        <dt>Department</dt><dd>{employee.department ?? "—"}</dd>
        <dt>Employment type</dt><dd>{employee.employmentType.replace("_", " ")}</dd>
        <dt>Work state</dt><dd>{employee.workState}</dd>
        <dt>Joined</dt><dd>{employee.joinDate}</dd>
        <dt>Exit date</dt><dd>{employee.exitDate ?? "—"}</dd>
        <dt>Work email</dt><dd>{employee.workEmail ?? "—"}</dd>
      </dl>

      {canFf && employee.exitDate && (
        <div className="stack">
          <h2>Full &amp; final settlement</h2>
          <p className="muted">
            Exit date is set. Create a full &amp; final payroll draft for the exit month.
          </p>
          <CreateFullAndFinalForm
            employees={[
              {
                id: employee.id,
                label: `${employee.employeeCode} — ${employee.firstName} ${employee.lastName}`,
              },
            ]}
            defaultEmployeeId={employee.id}
            defaultYearMonth={ffYearMonth}
          />
        </div>
      )}

      {full && (
        <>
          <h2>Statutory &amp; bank details</h2>
          {full.vault ? (
            <dl className="facts">
              <dt>Aadhaar</dt><dd>{mask(full.vault.aadhaar)}</dd>
              <dt>PAN</dt><dd>{mask(full.vault.pan)}</dd>
              <dt>UAN</dt><dd>{mask(full.vault.uan)}</dd>
              <dt>Bank account</dt><dd>{mask(full.vault.bankAccount)}</dd>
              <dt>IFSC</dt><dd>{full.vault.ifsc ?? "—"}</dd>
              <dt>Nominee</dt><dd>{full.vault.nominee ?? "—"}</dd>
            </dl>
          ) : (
            <p className="lede">Not captured yet. Add them with PUT /api/employees/{id}/vault.</p>
          )}

          <h2>Salary structure</h2>
          {full.salary.length === 0 ? (
            <p className="lede">No salary structure yet.</p>
          ) : (
            full.salary.map((s) => (
              <div key={s.id}>
                <h3>From {s.effectiveFrom}{s.effectiveTo ? ` to ${s.effectiveTo}` : " (current)"}</h3>
                <table>
                  <thead>
                    <tr><th>Component</th><th>Kind</th><th>Monthly (₹)</th><th>Taxable</th><th>Part of CTC</th></tr>
                  </thead>
                  <tbody>
                    {s.components.map((c) => (
                      <tr key={c.id}>
                        <td>{c.code}</td><td>{c.kind}</td><td>{c.amount}</td>
                        <td>{c.taxable ? "Yes" : "No"}</td><td>{c.partOfCtc ? "Yes" : "No"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </>
      )}

      {can(actor.role, "employees:manage") && (
        <>
          <h2>Documents</h2>
          {documents.length === 0 ? (
            <p className="lede">No documents uploaded.</p>
          ) : (
            <ul>
              {documents.map((d) => (
                <li key={d.id}>
                  <a href={`/api/employees/${id}/documents?id=${d.id}`}>{d.fileName}</a> ({d.kind})
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
