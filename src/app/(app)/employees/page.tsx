import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";
import { can, type Role } from "@/lib/auth/rbac";
import { listEmployees } from "@/lib/employees/service";

export const dynamic = "force-dynamic";

export default async function EmployeesPage() {
  const user = (await getCurrentUser())!; // layout guarantees a session
  const role = user.role as Role;
  if (!can(role, "employees:manage") && !can(role, "employees:read_team")) {
    return (
      <section>
        <h1>Employees</h1>
        <p className="lede">You don&apos;t have access to the employee directory.</p>
      </section>
    );
  }

  const canManage = can(role, "employees:manage");
  const employees = await listEmployees({ id: user.id, role });

  return (
    <section>
      <div className="row">
        <h1>Employees</h1>
        {canManage && employees.length > 0 && (
          <Link className="btn" href="/employees/new">
            Add employee
          </Link>
        )}
      </div>

      {employees.length === 0 ? (
        <div className="empty">
          <h2>No employees yet</h2>
          {canManage ? (
            <>
              <p>Add your first employee to start building the directory, payroll and leave records.</p>
              <Link className="btn" href="/employees/new">
                Add your first employee
              </Link>
            </>
          ) : (
            <p>No one reports to you yet. HR can assign you as a manager on an employee record.</p>
          )}
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Designation</th>
              <th>Department</th>
              <th>State</th>
              <th>Joined</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {employees.map((e) => (
              <tr key={e.id}>
                <td>{e.employeeCode}</td>
                <td>
                  <Link href={`/employees/${e.id}`}>
                    {e.firstName} {e.lastName}
                  </Link>
                </td>
                <td>{e.designation ?? "—"}</td>
                <td>{e.department ?? "—"}</td>
                <td>{e.workState}</td>
                <td>{e.joinDate}</td>
                <td>{e.exitDate ? `Exited ${e.exitDate}` : "Active"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
