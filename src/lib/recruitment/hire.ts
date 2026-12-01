import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { getDb, schema } from "@/lib/db/client";
import { createEmployee, type EmployeePublic } from "@/lib/employees/service";
import type { InStateCode } from "@/lib/employees/states";
import { RecruitmentValidationError, type Actor } from "./openings";
import { ApplicationNotFoundError, InvalidStageTransitionError, isoDate, parse, requireCan, stateCode } from "./pipeline";

/** Seeded for every new hire; the real onboarding module replaces this stub. */
export const ONBOARDING_STUB_TASKS = [
  "Collect identity and address documents",
  "Collect bank, PAN and UAN details",
  "Issue signed offer/appointment letter",
  "Create login account and assign manager",
  "Set up salary structure",
] as const;

const overridesSchema = z
  .object({
    joinDate: isoDate.optional(),
    workState: stateCode.optional(),
  })
  .strict();

export type HireOverrides = z.input<typeof overridesSchema>;

function splitName(full: string): { firstName: string; lastName: string } {
  const [first, ...rest] = full.trim().split(/\s+/);
  // employees.last_name is NOT NULL; mononyms get "-" which HR can edit later.
  return { firstName: first, lastName: rest.join(" ") || "-" };
}

/**
 * Owner/HR only. Converts an application at stage `offer` into an Employee.
 *
 * joinDate / workState come from the latest offer's terms; the optional
 * `overrides` argument (the hire API body) wins over the offer. If neither
 * names a workState, the company's work state is used when it has exactly one;
 * otherwise hire fails with a 400 asking for it. Name is split on the first
 * space, the application email becomes workEmail, and phone is copied.
 *
 * Everything (employee insert + audit via `createEmployee`, stage -> hired,
 * link back to the employee, onboarding checklist stub) is one transaction
 * holding a row lock on the application, so a double click can't hire twice.
 */
export async function hire(applicationId: string, actor: Actor, overrides: HireOverrides = {}): Promise<EmployeePublic> {
  requireCan(actor, "recruitment:manage");
  requireCan(actor, "employees:manage" as never);
  const over = parse(overridesSchema, overrides);

  return getDb().transaction(async (tx) => {
    const [app] = await tx
      .select({
        id: schema.applications.id,
        name: schema.applications.name,
        email: schema.applications.email,
        phone: schema.applications.phone,
        stage: schema.applications.stage,
      })
      .from(schema.applications)
      .where(eq(schema.applications.id, applicationId))
      .for("update");
    if (!app) throw new ApplicationNotFoundError();
    if (app.stage !== "offer") {
      throw new InvalidStageTransitionError(`Can only hire from the offer stage (application is ${app.stage})`);
    }

    const [offer] = await tx
      .select({
        designation: schema.offers.designation,
        department: schema.offers.department,
        employmentType: schema.offers.employmentType,
        joinDate: schema.offers.joinDate,
        workState: schema.offers.workState,
      })
      .from(schema.offers)
      .where(eq(schema.offers.applicationId, applicationId))
      .orderBy(desc(schema.offers.sentAt))
      .limit(1);
    if (!offer) throw new RecruitmentValidationError("No offer is recorded for this application");

    let workState: InStateCode | null | undefined = over.workState ?? (offer.workState as InStateCode | null);
    if (!workState) {
      const [company] = await tx.select({ workStates: schema.companies.workStates }).from(schema.companies).limit(1);
      if (company?.workStates.length === 1) workState = company.workStates[0] as InStateCode;
    }
    if (!workState) {
      throw new RecruitmentValidationError(
        "workState is required: the offer has none and the company works in more than one state",
      );
    }

    const employee = await createEmployee(
      {
        ...splitName(app.name),
        workEmail: app.email,
        phone: app.phone,
        designation: offer.designation,
        department: offer.department,
        employmentType: offer.employmentType,
        joinDate: over.joinDate ?? offer.joinDate,
        workState,
      },
      actor,
      tx,
    );

    await tx
      .update(schema.applications)
      .set({ stage: "hired", hiredEmployeeId: employee.id })
      .where(eq(schema.applications.id, applicationId));
    await tx
      .insert(schema.onboardingTasks)
      .values(ONBOARDING_STUB_TASKS.map((title) => ({ employeeId: employee.id, title })));
    await writeAudit(
      {
        actorId: actor.id,
        action: "application:hire",
        entityType: "application",
        entityId: applicationId,
        before: { stage: "offer" },
        after: { stage: "hired", employeeId: employee.id },
      },
      tx,
    );
    return employee;
  });
}
