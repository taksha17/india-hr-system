import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { can, type Role } from "@/lib/auth/rbac";
import { NewEmployeeForm } from "./new-employee-form";

export const dynamic = "force-dynamic";

export default async function NewEmployeePage() {
  const user = await getCurrentUser();
  if (!user || !can(user.role as Role, "employees:manage")) redirect("/employees");
  return (
    <section>
      <h1>Add employee</h1>
      <p className="lede">Join date and work state are required; state drives Professional Tax.</p>
      <NewEmployeeForm />
    </section>
  );
}
