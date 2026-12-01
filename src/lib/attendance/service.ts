import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema, type DbClient } from "@/lib/db/client";
import {
  ATTENDANCE_STATUSES,
  parseAttendanceCsv,
  type AttendanceStatus,
} from "./csv";

export type Actor = { id: string; role: Role };

export class AttendanceValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "AttendanceValidationError";
  }
}
export class AttendanceAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "AttendanceAccessError";
  }
}
export class AttendanceFrozenError extends Error {
  readonly status = 409;
  constructor(yearMonth: string) {
    super(`Attendance for ${yearMonth} is frozen`);
    this.name = "AttendanceFrozenError";
  }
}

const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Not a real calendar date");

function assertYearMonth(yearMonth: string): string {
  if (!YEAR_MONTH.test(yearMonth)) {
    throw new AttendanceValidationError("yearMonth must be YYYY-MM");
  }
  return yearMonth;
}

function yearMonthOf(date: string): string {
  return date.slice(0, 7);
}

function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

function allDatesInMonth(yearMonth: string): string[] {
  const n = daysInMonth(yearMonth);
  const out: string[] = [];
  for (let d = 1; d <= n; d++) {
    out.push(`${yearMonth}-${String(d).padStart(2, "0")}`);
  }
  return out;
}

/** Payable weight per day status. Absent pays nothing; half_day is half. */
export function statusPayableWeight(status: AttendanceStatus): number {
  switch (status) {
    case "present":
    case "leave":
    case "holiday":
    case "weekly_off":
    case "on_duty":
      return 1;
    case "half_day":
      return 0.5;
    case "absent":
      return 0;
  }
}

async function assertManage(actor: Actor): Promise<void> {
  if (!can(actor.role, "attendance:manage")) throw new AttendanceAccessError();
}

async function getFrozenAt(yearMonth: string, client: DbClient = getDb()): Promise<Date | null> {
  const [row] = await client
    .select({ frozenAt: schema.attendanceMonths.frozenAt })
    .from(schema.attendanceMonths)
    .where(eq(schema.attendanceMonths.yearMonth, yearMonth))
    .limit(1);
  return row?.frozenAt ?? null;
}

async function assertNotFrozen(date: string, client: DbClient = getDb()): Promise<void> {
  const ym = yearMonthOf(date);
  const frozenAt = await getFrozenAt(ym, client);
  if (frozenAt) throw new AttendanceFrozenError(ym);
}

const daySchema = z
  .object({
    employeeId: z.string().uuid(),
    date: isoDate,
    status: z.enum(ATTENDANCE_STATUSES),
  })
  .strict();

export type SetAttendanceDayInput = z.input<typeof daySchema>;

export type AttendanceDayDto = {
  id: string;
  employeeId: string;
  date: string;
  status: AttendanceStatus;
  createdAt: Date;
  updatedAt: Date;
  employeeCode?: string;
  employeeName?: string;
};

const DAY_COLUMNS = {
  id: schema.attendanceDays.id,
  employeeId: schema.attendanceDays.employeeId,
  date: schema.attendanceDays.date,
  status: schema.attendanceDays.status,
  createdAt: schema.attendanceDays.createdAt,
  updatedAt: schema.attendanceDays.updatedAt,
};

/** Upsert one day. Blocked when that month is frozen. Requires attendance:manage. */
export async function setAttendanceDay(
  input: SetAttendanceDayInput,
  actor: Actor,
): Promise<AttendanceDayDto> {
  await assertManage(actor);
  const parsed = daySchema.safeParse(input);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new AttendanceValidationError(`${i.path.join(".") || "body"}: ${i.message}`);
  }
  const data = parsed.data;
  const db = getDb();
  await assertNotFrozen(data.date, db);

  const [emp] = await db
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.id, data.employeeId))
    .limit(1);
  if (!emp) throw new AttendanceValidationError("employeeId does not match an employee");

  const [row] = await db
    .insert(schema.attendanceDays)
    .values({
      employeeId: data.employeeId,
      date: data.date,
      status: data.status,
    })
    .onConflictDoUpdate({
      target: [schema.attendanceDays.employeeId, schema.attendanceDays.date],
      set: { status: data.status, updatedAt: new Date() },
    })
    .returning(DAY_COLUMNS);

  await writeAudit({
    actorId: actor.id,
    action: "attendance:set_day",
    entityType: "attendance_day",
    entityId: row.id,
    after: { employeeId: data.employeeId, date: data.date, status: data.status },
  });

  return row as AttendanceDayDto;
}

export type AttendanceMonthDto = {
  yearMonth: string;
  frozenAt: Date | null;
  frozenBy: string | null;
};

export async function getMonthStatus(yearMonth: string): Promise<AttendanceMonthDto> {
  assertYearMonth(yearMonth);
  const [row] = await getDb()
    .select({
      yearMonth: schema.attendanceMonths.yearMonth,
      frozenAt: schema.attendanceMonths.frozenAt,
      frozenBy: schema.attendanceMonths.frozenBy,
    })
    .from(schema.attendanceMonths)
    .where(eq(schema.attendanceMonths.yearMonth, yearMonth))
    .limit(1);
  return {
    yearMonth,
    frozenAt: row?.frozenAt ?? null,
    frozenBy: row?.frozenBy ?? null,
  };
}

/** Freeze a month so edits/imports are blocked until unfreeze. HR/owner only. */
export async function freezeMonth(yearMonth: string, actor: Actor): Promise<void> {
  await assertManage(actor);
  assertYearMonth(yearMonth);
  const db = getDb();
  const now = new Date();
  await db
    .insert(schema.attendanceMonths)
    .values({
      yearMonth,
      frozenAt: now,
      frozenBy: actor.id,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.attendanceMonths.yearMonth,
      set: { frozenAt: now, frozenBy: actor.id, updatedAt: now },
    });
  await writeAudit({
    actorId: actor.id,
    action: "attendance:freeze",
    entityType: "attendance_month",
    entityId: yearMonth,
    after: { frozenAt: now.toISOString() },
  });
}

/** Clear freeze so attendance can be edited again. HR/owner only. */
export async function unfreezeMonth(yearMonth: string, actor: Actor): Promise<void> {
  await assertManage(actor);
  assertYearMonth(yearMonth);
  const db = getDb();
  const [existing] = await db
    .select({ id: schema.attendanceMonths.id })
    .from(schema.attendanceMonths)
    .where(eq(schema.attendanceMonths.yearMonth, yearMonth))
    .limit(1);
  if (existing) {
    await db
      .update(schema.attendanceMonths)
      .set({ frozenAt: null, frozenBy: null, updatedAt: new Date() })
      .where(eq(schema.attendanceMonths.id, existing.id));
  }
  await writeAudit({
    actorId: actor.id,
    action: "attendance:unfreeze",
    entityType: "attendance_month",
    entityId: yearMonth,
    after: { frozenAt: null },
  });
}

export type PayableDaysResult = { days: number; gaps: string[] };

/**
 * Sum payable weights for recorded days in the month; `gaps` lists calendar
 * dates with no attendance row (half_day = 0.5).
 */
export async function payableDays(employeeId: string, yearMonth: string): Promise<PayableDaysResult> {
  assertYearMonth(yearMonth);
  if (!z.string().uuid().safeParse(employeeId).success) {
    throw new AttendanceValidationError("employeeId must be a UUID");
  }
  const start = `${yearMonth}-01`;
  const end = `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, "0")}`;
  const rows = await getDb()
    .select({
      date: schema.attendanceDays.date,
      status: schema.attendanceDays.status,
    })
    .from(schema.attendanceDays)
    .where(
      and(
        eq(schema.attendanceDays.employeeId, employeeId),
        gte(schema.attendanceDays.date, start),
        lte(schema.attendanceDays.date, end),
      ),
    )
    .orderBy(asc(schema.attendanceDays.date));

  const byDate = new Map(rows.map((r) => [r.date, r.status as AttendanceStatus]));
  let days = 0;
  const gaps: string[] = [];
  for (const d of allDatesInMonth(yearMonth)) {
    const status = byDate.get(d);
    if (!status) {
      gaps.push(d);
      continue;
    }
    days += statusPayableWeight(status);
  }
  return { days, gaps };
}

export type ImportCsvResult = {
  upserted: number;
  errors: { line: number; message: string }[];
};

/**
 * Import CSV attendance. Bad rows become errors; good rows upsert.
 * Dates in a frozen month are skipped as per-row errors.
 */
export async function importCsv(
  file: string | Buffer | { text(): Promise<string> },
  actor: Actor,
): Promise<ImportCsvResult> {
  await assertManage(actor);
  let content: string;
  if (typeof file === "string") content = file;
  else if (Buffer.isBuffer(file)) content = file.toString("utf8");
  else content = await file.text();

  const parsed = parseAttendanceCsv(content);
  const errors = [...parsed.errors];
  if (parsed.rows.length === 0) {
    return { upserted: 0, errors };
  }

  const db = getDb();
  const codes = [...new Set(parsed.rows.map((r) => r.employeeCode))];
  const empRows = await db
    .select({ id: schema.employees.id, employeeCode: schema.employees.employeeCode })
    .from(schema.employees)
    .where(inArray(schema.employees.employeeCode, codes));
  const codeToId = new Map(empRows.map((e) => [e.employeeCode, e.id]));

  const frozenCache = new Map<string, boolean>();
  async function isFrozen(ym: string): Promise<boolean> {
    if (frozenCache.has(ym)) return frozenCache.get(ym)!;
    const at = await getFrozenAt(ym, db);
    const frozen = !!at;
    frozenCache.set(ym, frozen);
    return frozen;
  }

  // Line numbers: header is line 1; data rows map by re-scanning isn't available.
  // Attach approximate line from original parse order — parseAttendanceCsv doesn't
  // return line for good rows. Reconstruct by re-walking content.
  const lineByKey = new Map<string, number>();
  {
    const text = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = text.split("\n");
    for (let i = 1; i < lines.length; i++) {
      const raw = lines[i]!;
      if (!raw.trim()) continue;
      const cells = raw.split(",").map((c) => c.trim());
      const key = `${cells[0]}|${cells[1]}|${(cells[2] ?? "").toLowerCase()}`;
      if (!lineByKey.has(key)) lineByKey.set(key, i + 1);
    }
  }

  let upserted = 0;
  for (const row of parsed.rows) {
    const line =
      lineByKey.get(`${row.employeeCode}|${row.date}|${row.status}`) ?? 0;
    const employeeId = codeToId.get(row.employeeCode);
    if (!employeeId) {
      errors.push({ line, message: `Unknown employee_code: ${row.employeeCode}` });
      continue;
    }
    const ym = yearMonthOf(row.date);
    if (await isFrozen(ym)) {
      errors.push({ line, message: `Attendance for ${ym} is frozen` });
      continue;
    }
    await db
      .insert(schema.attendanceDays)
      .values({
        employeeId,
        date: row.date,
        status: row.status,
      })
      .onConflictDoUpdate({
        target: [schema.attendanceDays.employeeId, schema.attendanceDays.date],
        set: { status: row.status, updatedAt: new Date() },
      });
    upserted++;
  }

  await writeAudit({
    actorId: actor.id,
    action: "attendance:import",
    entityType: "attendance_month",
    entityId: "csv",
    after: { upserted, errorCount: errors.length },
  });

  return { upserted, errors };
}

/** List days for an employee in a month (calendar view). */
export async function listDaysForEmployee(
  employeeId: string,
  yearMonth: string,
  actor: Actor,
): Promise<AttendanceDayDto[]> {
  assertYearMonth(yearMonth);
  if (
    !can(actor.role, "attendance:manage") &&
    !can(actor.role, "attendance:read_team") &&
    !can(actor.role, "attendance:correct_own")
  ) {
    throw new AttendanceAccessError();
  }

  if (!can(actor.role, "attendance:manage")) {
    const me = await ownEmployeeId(actor.id);
    if (can(actor.role, "attendance:read_team") && me) {
      if (employeeId !== me) {
        const [target] = await getDb()
          .select({ managerId: schema.employees.managerId })
          .from(schema.employees)
          .where(eq(schema.employees.id, employeeId))
          .limit(1);
        if (!target || target.managerId !== me) throw new AttendanceAccessError();
      }
    } else if (me !== employeeId) {
      throw new AttendanceAccessError();
    }
  }

  const start = `${yearMonth}-01`;
  const end = `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, "0")}`;
  const rows = await getDb()
    .select(DAY_COLUMNS)
    .from(schema.attendanceDays)
    .where(
      and(
        eq(schema.attendanceDays.employeeId, employeeId),
        gte(schema.attendanceDays.date, start),
        lte(schema.attendanceDays.date, end),
      ),
    )
    .orderBy(asc(schema.attendanceDays.date));
  return rows as AttendanceDayDto[];
}

/** HR calendar: all marks in a month across employees. */
export async function listDaysForMonth(
  yearMonth: string,
  actor: Actor,
): Promise<AttendanceDayDto[]> {
  await assertManage(actor);
  assertYearMonth(yearMonth);
  const start = `${yearMonth}-01`;
  const end = `${yearMonth}-${String(daysInMonth(yearMonth)).padStart(2, "0")}`;
  const rows = await getDb()
    .select({
      ...DAY_COLUMNS,
      employeeCode: schema.employees.employeeCode,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
    })
    .from(schema.attendanceDays)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.attendanceDays.employeeId))
    .where(and(gte(schema.attendanceDays.date, start), lte(schema.attendanceDays.date, end)))
    .orderBy(asc(schema.attendanceDays.date), asc(schema.employees.employeeCode));
  return rows.map(({ firstName, lastName, ...rest }) => ({
    ...rest,
    status: rest.status as AttendanceStatus,
    employeeName: `${firstName} ${lastName}`.trim(),
  }));
}

async function ownEmployeeId(userId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.userId, userId))
    .limit(1);
  return row?.id ?? null;
}
