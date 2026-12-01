import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema, type DbClient } from "@/lib/db/client";
import { sendMail } from "@/lib/email";

export type Actor = { id: string; role: Role };
export type LeaveDecision = "approved" | "rejected";

export class LeaveValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "LeaveValidationError";
  }
}
export class LeaveAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "LeaveAccessError";
  }
}
export class LeaveNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "LeaveNotFoundError";
  }
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Not a real calendar date");

function parse<S extends z.ZodType>(schemaToUse: S, input: unknown): z.output<S> {
  const r = schemaToUse.safeParse(input);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new LeaveValidationError(`${i.path.join(".") || "body"}: ${i.message}`);
  }
  return r.data;
}

/** Inclusive calendar-day count between two YYYY-MM-DD dates. */
export function leaveDays(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) {
    throw new LeaveValidationError("to must be on or after from");
  }
  return Math.round((b - a) / 86_400_000) + 1;
}

/** Leave year label for a date given company leaveYearStartMonth (1-12). */
export function leaveYearForDate(iso: string, startMonth: number): number {
  const [y, m] = iso.split("-").map(Number);
  return m >= startMonth ? y : y - 1;
}

function daysStr(n: number): string {
  return n.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function asNumber(v: string | number): number {
  return typeof v === "number" ? v : Number(v);
}

// --------------------------------------------------------------------------
// Policies
// --------------------------------------------------------------------------

const policySchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[A-Za-z0-9_-]+$/, "code must be alphanumeric"),
    name: z.string().trim().min(1).max(100),
    daysPerYear: z
      .union([z.number(), z.string()])
      .transform((v) => (typeof v === "number" ? v : Number(v)))
      .refine((n) => Number.isFinite(n) && n >= 0, "daysPerYear must be >= 0"),
    active: z.boolean().optional().default(true),
  })
  .strict();

export type CreatePolicyInput = z.input<typeof policySchema>;

export type LeavePolicyDto = {
  id: string;
  code: string;
  name: string;
  daysPerYear: string;
  active: boolean;
  createdAt: Date;
};

const POLICY_COLUMNS = {
  id: schema.leavePolicies.id,
  code: schema.leavePolicies.code,
  name: schema.leavePolicies.name,
  daysPerYear: schema.leavePolicies.daysPerYear,
  active: schema.leavePolicies.active,
  createdAt: schema.leavePolicies.createdAt,
};

export async function listPolicies(actor: Actor, opts?: { activeOnly?: boolean }): Promise<LeavePolicyDto[]> {
  if (
    !can(actor.role, "leave:manage_policies") &&
    !can(actor.role, "leave:request_own") &&
    !can(actor.role, "leave:approve")
  ) {
    throw new LeaveAccessError();
  }
  const where = opts?.activeOnly ? eq(schema.leavePolicies.active, true) : undefined;
  return getDb()
    .select(POLICY_COLUMNS)
    .from(schema.leavePolicies)
    .where(where)
    .orderBy(asc(schema.leavePolicies.code));
}

export async function createPolicy(input: CreatePolicyInput, actor: Actor): Promise<LeavePolicyDto> {
  if (!can(actor.role, "leave:manage_policies")) throw new LeaveAccessError();
  const data = parse(policySchema, input);
  const [row] = await getDb()
    .insert(schema.leavePolicies)
    .values({
      code: data.code.toUpperCase(),
      name: data.name,
      daysPerYear: daysStr(data.daysPerYear),
      active: data.active,
    })
    .returning(POLICY_COLUMNS);
  await writeAudit({
    actorId: actor.id,
    action: "leave_policy:create",
    entityType: "leave_policy",
    entityId: row.id,
    after: { code: row.code, name: row.name, daysPerYear: row.daysPerYear },
  });
  return row;
}

// --------------------------------------------------------------------------
// Balances
// --------------------------------------------------------------------------

const balanceGrantSchema = z
  .object({
    employeeId: z.string().uuid(),
    policyId: z.string().uuid(),
    leaveYear: z.number().int().min(2000).max(2100),
    daysRemaining: z
      .union([z.number(), z.string()])
      .transform((v) => (typeof v === "number" ? v : Number(v)))
      .refine((n) => Number.isFinite(n) && n >= 0, "daysRemaining must be >= 0"),
  })
  .strict();

export type GrantBalanceInput = z.input<typeof balanceGrantSchema>;

export type LeaveBalanceDto = {
  id: string;
  employeeId: string;
  policyId: string;
  leaveYear: number;
  daysRemaining: string;
  policyCode?: string;
  policyName?: string;
};

/** HR/owner: set or replace entitlement for an employee/policy/year. */
export async function upsertBalance(input: GrantBalanceInput, actor: Actor): Promise<LeaveBalanceDto> {
  if (!can(actor.role, "leave:manage_policies")) throw new LeaveAccessError();
  const data = parse(balanceGrantSchema, input);
  const db = getDb();
  const [existing] = await db
    .select({ id: schema.leaveBalances.id })
    .from(schema.leaveBalances)
    .where(
      and(
        eq(schema.leaveBalances.employeeId, data.employeeId),
        eq(schema.leaveBalances.policyId, data.policyId),
        eq(schema.leaveBalances.leaveYear, data.leaveYear),
      ),
    )
    .limit(1);
  const days = daysStr(data.daysRemaining);
  if (existing) {
    const [row] = await db
      .update(schema.leaveBalances)
      .set({ daysRemaining: days, updatedAt: new Date() })
      .where(eq(schema.leaveBalances.id, existing.id))
      .returning({
        id: schema.leaveBalances.id,
        employeeId: schema.leaveBalances.employeeId,
        policyId: schema.leaveBalances.policyId,
        leaveYear: schema.leaveBalances.leaveYear,
        daysRemaining: schema.leaveBalances.daysRemaining,
      });
    return row;
  }
  const [row] = await db
    .insert(schema.leaveBalances)
    .values({
      employeeId: data.employeeId,
      policyId: data.policyId,
      leaveYear: data.leaveYear,
      daysRemaining: days,
    })
    .returning({
      id: schema.leaveBalances.id,
      employeeId: schema.leaveBalances.employeeId,
      policyId: schema.leaveBalances.policyId,
      leaveYear: schema.leaveBalances.leaveYear,
      daysRemaining: schema.leaveBalances.daysRemaining,
    });
  return row;
}

/**
 * HR/owner: any employee. Manager with leave:approve: self or direct report.
 * Employee: self only.
 */
export async function listBalancesForEmployee(employeeId: string, actor: Actor): Promise<LeaveBalanceDto[]> {
  if (can(actor.role, "leave:manage_policies")) {
    // owner/hr — unrestricted
  } else if (can(actor.role, "leave:approve")) {
    const me = await ownEmployeeId(actor.id);
    if (!me) throw new LeaveAccessError();
    if (employeeId !== me) {
      const [target] = await getDb()
        .select({ managerId: schema.employees.managerId })
        .from(schema.employees)
        .where(eq(schema.employees.id, employeeId))
        .limit(1);
      if (!target || target.managerId !== me) throw new LeaveAccessError();
    }
  } else if (can(actor.role, "leave:request_own")) {
    const me = await ownEmployeeId(actor.id);
    if (me !== employeeId) throw new LeaveAccessError();
  } else {
    throw new LeaveAccessError();
  }

  return getDb()
    .select({
      id: schema.leaveBalances.id,
      employeeId: schema.leaveBalances.employeeId,
      policyId: schema.leaveBalances.policyId,
      leaveYear: schema.leaveBalances.leaveYear,
      daysRemaining: schema.leaveBalances.daysRemaining,
      policyCode: schema.leavePolicies.code,
      policyName: schema.leavePolicies.name,
    })
    .from(schema.leaveBalances)
    .innerJoin(schema.leavePolicies, eq(schema.leavePolicies.id, schema.leaveBalances.policyId))
    .where(eq(schema.leaveBalances.employeeId, employeeId))
    .orderBy(desc(schema.leaveBalances.leaveYear), asc(schema.leavePolicies.code));
}

async function ownEmployeeId(userId: string, client: DbClient = getDb()): Promise<string | null> {
  const [row] = await client
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.userId, userId))
    .limit(1);
  return row?.id ?? null;
}

// --------------------------------------------------------------------------
// Requests
// --------------------------------------------------------------------------

const requestSchema = z
  .object({
    employeeId: z.string().uuid(),
    policyId: z.string().uuid(),
    from: isoDate,
    to: isoDate,
    reason: z.string().trim().min(1).max(2000),
  })
  .strict()
  .refine((v) => v.to >= v.from, { message: "to must be on or after from", path: ["to"] });

export type RequestLeaveInput = z.input<typeof requestSchema>;

export type LeaveRequestDto = {
  id: string;
  employeeId: string;
  policyId: string;
  fromDate: string;
  toDate: string;
  days: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  employeeName?: string;
  policyCode?: string;
  policyName?: string;
};

const REQUEST_COLUMNS = {
  id: schema.leaveRequests.id,
  employeeId: schema.leaveRequests.employeeId,
  policyId: schema.leaveRequests.policyId,
  fromDate: schema.leaveRequests.fromDate,
  toDate: schema.leaveRequests.toDate,
  days: schema.leaveRequests.days,
  reason: schema.leaveRequests.reason,
  status: schema.leaveRequests.status,
  decidedBy: schema.leaveRequests.decidedBy,
  decidedAt: schema.leaveRequests.decidedAt,
  createdAt: schema.leaveRequests.createdAt,
};

/**
 * Creates a pending leave request. Auth is enforced at the route; this validates
 * employee/policy existence, date range, and that a balance row exists for the leave year.
 */
export async function requestLeave(input: RequestLeaveInput): Promise<LeaveRequestDto> {
  const data = parse(requestSchema, input);
  const days = leaveDays(data.from, data.to);
  const db = getDb();

  const [emp] = await db
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.id, data.employeeId))
    .limit(1);
  if (!emp) throw new LeaveValidationError("employeeId does not match an employee");

  const [policy] = await db
    .select({ id: schema.leavePolicies.id, active: schema.leavePolicies.active })
    .from(schema.leavePolicies)
    .where(eq(schema.leavePolicies.id, data.policyId))
    .limit(1);
  if (!policy) throw new LeaveValidationError("policyId does not match a leave policy");
  if (!policy.active) throw new LeaveValidationError("Leave policy is inactive");

  const [company] = await db
    .select({ leaveYearStartMonth: schema.companies.leaveYearStartMonth })
    .from(schema.companies)
    .limit(1);
  const startMonth = company?.leaveYearStartMonth ?? 4;
  const leaveYear = leaveYearForDate(data.from, startMonth);

  const [balance] = await db
    .select({ id: schema.leaveBalances.id, daysRemaining: schema.leaveBalances.daysRemaining })
    .from(schema.leaveBalances)
    .where(
      and(
        eq(schema.leaveBalances.employeeId, data.employeeId),
        eq(schema.leaveBalances.policyId, data.policyId),
        eq(schema.leaveBalances.leaveYear, leaveYear),
      ),
    )
    .limit(1);
  if (!balance) {
    throw new LeaveValidationError(`No leave balance for leave year ${leaveYear}; ask HR to grant entitlement`);
  }

  const [row] = await db
    .insert(schema.leaveRequests)
    .values({
      employeeId: data.employeeId,
      policyId: data.policyId,
      fromDate: data.from,
      toDate: data.to,
      days: daysStr(days),
      reason: data.reason,
      status: "pending",
    })
    .returning(REQUEST_COLUMNS);
  return row;
}

async function assertCanDecide(
  client: DbClient,
  actor: { id: string; role: Role },
  employee: { id: string; managerId: string | null },
): Promise<void> {
  if (can(actor.role, "leave:manage_policies")) return; // hr/owner
  if (!can(actor.role, "leave:approve")) throw new LeaveAccessError();
  if (!employee.managerId) throw new LeaveAccessError();
  const [mgr] = await client
    .select({ id: schema.employees.id, userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employee.managerId))
    .limit(1);
  if (!mgr || mgr.userId !== actor.id) throw new LeaveAccessError();
}

/**
 * Manager of the employee, or hr/owner. On approve, decrements balance (fails if
 * insufficient). Emails the employee after the decision commits.
 */
export async function decideLeave(
  requestId: string,
  decision: LeaveDecision,
  actorId: string,
): Promise<LeaveRequestDto> {
  if (decision !== "approved" && decision !== "rejected") {
    throw new LeaveValidationError("decision must be approved or rejected");
  }

  const result = await getDb().transaction(async (tx) => {
    const [req] = await tx
      .select(REQUEST_COLUMNS)
      .from(schema.leaveRequests)
      .where(eq(schema.leaveRequests.id, requestId))
      .for("update");
    if (!req) throw new LeaveNotFoundError();
    if (req.status !== "pending") {
      throw new LeaveValidationError(`Request is already ${req.status}`);
    }

    const [actor] = await tx
      .select({
        id: schema.users.id,
        role: schema.users.role,
        email: schema.users.email,
        name: schema.users.name,
      })
      .from(schema.users)
      .where(eq(schema.users.id, actorId))
      .limit(1);
    if (!actor) throw new LeaveAccessError();

    const [emp] = await tx
      .select({
        id: schema.employees.id,
        managerId: schema.employees.managerId,
        workEmail: schema.employees.workEmail,
        userId: schema.employees.userId,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
      })
      .from(schema.employees)
      .where(eq(schema.employees.id, req.employeeId))
      .limit(1);
    if (!emp) throw new LeaveNotFoundError();

    await assertCanDecide(tx, { id: actor.id, role: actor.role as Role }, emp);

    let notifyEmail = emp.workEmail?.trim() || null;
    if (!notifyEmail && emp.userId) {
      const [linked] = await tx
        .select({ email: schema.users.email })
        .from(schema.users)
        .where(eq(schema.users.id, emp.userId))
        .limit(1);
      notifyEmail = linked?.email?.trim() || null;
    }
    if (!notifyEmail) {
      throw new LeaveValidationError(
        "Employee has no work email or linked login email; update the employee record before deciding leave",
      );
    }

    if (decision === "approved") {
      const [company] = await tx
        .select({ leaveYearStartMonth: schema.companies.leaveYearStartMonth })
        .from(schema.companies)
        .limit(1);
      const startMonth = company?.leaveYearStartMonth ?? 4;
      const leaveYear = leaveYearForDate(req.fromDate, startMonth);

      const [balance] = await tx
        .select({ id: schema.leaveBalances.id, daysRemaining: schema.leaveBalances.daysRemaining })
        .from(schema.leaveBalances)
        .where(
          and(
            eq(schema.leaveBalances.employeeId, req.employeeId),
            eq(schema.leaveBalances.policyId, req.policyId),
            eq(schema.leaveBalances.leaveYear, leaveYear),
          ),
        )
        .for("update");
      if (!balance) {
        throw new LeaveValidationError(`No leave balance for leave year ${leaveYear}`);
      }
      const remaining = asNumber(balance.daysRemaining);
      const needed = asNumber(req.days);
      if (remaining < needed) {
        throw new LeaveValidationError(
          `Insufficient leave balance (${daysStr(remaining)} remaining, ${daysStr(needed)} required)`,
        );
      }
      const next = daysStr(remaining - needed);
      await tx
        .update(schema.leaveBalances)
        .set({ daysRemaining: next, updatedAt: new Date() })
        .where(eq(schema.leaveBalances.id, balance.id));
    }

    const [updated] = await tx
      .update(schema.leaveRequests)
      .set({
        status: decision,
        decidedBy: actorId,
        decidedAt: new Date(),
      })
      .where(eq(schema.leaveRequests.id, requestId))
      .returning(REQUEST_COLUMNS);

    await writeAudit(
      {
        actorId,
        action: `leave:${decision}`,
        entityType: "leave_request",
        entityId: requestId,
        before: { status: "pending" },
        after: { status: decision, days: req.days },
      },
      tx,
    );

    return {
      request: updated,
      email: notifyEmail,
      name: `${emp.firstName} ${emp.lastName}`.trim(),
    };
  });

  await sendMail({
    to: result.email,
    subject: `Leave request ${decision}`,
    text: [
      `Dear ${result.name},`,
      "",
      `Your leave request (${result.request.fromDate} to ${result.request.toDate}, ${result.request.days} day(s)) has been ${decision}.`,
      result.request.reason ? `Reason on file: ${result.request.reason}` : "",
      "",
      "Regards,",
      "HR",
    ]
      .filter((l) => l !== undefined)
      .join("\n"),
  });

  return result.request;
}

/** Pending requests for a manager's direct reports, or all pending for HR/owner. */
export async function listPendingForActor(actor: Actor): Promise<LeaveRequestDto[]> {
  if (!can(actor.role, "leave:approve") && !can(actor.role, "leave:manage_policies")) {
    throw new LeaveAccessError();
  }
  const db = getDb();
  const baseSelect = {
    ...REQUEST_COLUMNS,
    employeeName: schema.employees.firstName,
    policyCode: schema.leavePolicies.code,
    policyName: schema.leavePolicies.name,
  };

  if (can(actor.role, "leave:manage_policies")) {
    const rows = await db
      .select({
        ...baseSelect,
        lastName: schema.employees.lastName,
      })
      .from(schema.leaveRequests)
      .innerJoin(schema.employees, eq(schema.employees.id, schema.leaveRequests.employeeId))
      .innerJoin(schema.leavePolicies, eq(schema.leavePolicies.id, schema.leaveRequests.policyId))
      .where(eq(schema.leaveRequests.status, "pending"))
      .orderBy(asc(schema.leaveRequests.fromDate));
    return rows.map(({ lastName, employeeName, ...rest }) => ({
      ...rest,
      employeeName: `${employeeName} ${lastName}`.trim(),
    }));
  }

  const me = await ownEmployeeId(actor.id);
  if (!me) return [];
  const team = await db
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.managerId, me));
  if (team.length === 0) return [];
  const ids = team.map((t) => t.id);
  const rows = await db
    .select({
      ...baseSelect,
      lastName: schema.employees.lastName,
    })
    .from(schema.leaveRequests)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.leaveRequests.employeeId))
    .innerJoin(schema.leavePolicies, eq(schema.leavePolicies.id, schema.leaveRequests.policyId))
    .where(and(eq(schema.leaveRequests.status, "pending"), inArray(schema.leaveRequests.employeeId, ids)))
    .orderBy(asc(schema.leaveRequests.fromDate));
  return rows.map(({ lastName, employeeName, ...rest }) => ({
    ...rest,
    employeeName: `${employeeName} ${lastName}`.trim(),
  }));
}

export async function listRequestsForEmployee(employeeId: string, actor: Actor): Promise<LeaveRequestDto[]> {
  if (
    !can(actor.role, "leave:manage_policies") &&
    !can(actor.role, "leave:approve") &&
    !can(actor.role, "leave:request_own")
  ) {
    throw new LeaveAccessError();
  }
  if (!can(actor.role, "leave:manage_policies")) {
    const me = await ownEmployeeId(actor.id);
    if (can(actor.role, "leave:approve") && me) {
      const [emp] = await getDb()
        .select({ managerId: schema.employees.managerId })
        .from(schema.employees)
        .where(eq(schema.employees.id, employeeId))
        .limit(1);
      if (employeeId !== me && emp?.managerId !== me) throw new LeaveAccessError();
    } else if (me !== employeeId) {
      throw new LeaveAccessError();
    }
  }
  return getDb()
    .select({
      ...REQUEST_COLUMNS,
      policyCode: schema.leavePolicies.code,
      policyName: schema.leavePolicies.name,
    })
    .from(schema.leaveRequests)
    .innerJoin(schema.leavePolicies, eq(schema.leavePolicies.id, schema.leaveRequests.policyId))
    .where(eq(schema.leaveRequests.employeeId, employeeId))
    .orderBy(desc(schema.leaveRequests.createdAt));
}
