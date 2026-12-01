import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";

export type OwnEmployee = {
  id: string;
  employeeCode: string;
  userId: string | null;
  firstName: string;
  lastName: string;
  workEmail: string | null;
  department: string | null;
  designation: string | null;
  joinDate: string;
  workState: string;
};

/** Resolve the employee master row linked to a login user via `employees.userId`. */
export async function resolveOwnEmployee(userId: string): Promise<OwnEmployee | null> {
  const [row] = await getDb()
    .select({
      id: schema.employees.id,
      employeeCode: schema.employees.employeeCode,
      userId: schema.employees.userId,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      workEmail: schema.employees.workEmail,
      department: schema.employees.department,
      designation: schema.employees.designation,
      joinDate: schema.employees.joinDate,
      workState: schema.employees.workState,
    })
    .from(schema.employees)
    .where(eq(schema.employees.userId, userId))
    .limit(1);
  return row ?? null;
}
