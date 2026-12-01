import { unlink } from "node:fs/promises";
import path from "node:path";
import { and, asc, desc, eq, gt, inArray, isNull, max } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema, type DbClient } from "@/lib/db/client";
import type { Employee as EmployeeRow } from "@/lib/db/schema";
import { DOC_UPLOAD_RULES, readUpload, saveUpload } from "@/lib/uploads";
import { readVault, VaultNotFoundError, type VaultDto } from "@/lib/vault";
import { IN_STATE_CODES } from "./states";

export type Actor = { id: string; role: Role };

export class EmployeeValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "EmployeeValidationError";
  }
}
export class EmployeeAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "EmployeeAccessError";
  }
}
export class EmployeeNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "EmployeeNotFoundError";
  }
}

// --------------------------------------------------------------------------
// DTOs
// --------------------------------------------------------------------------

/**
 * Non-sensitive employee fields, selected by explicit whitelist. This is the
 * only shape a manager can ever receive; new columns are NOT exposed until they
 * are added here on purpose.
 */
const PUBLIC_COLUMNS = {
  id: schema.employees.id,
  employeeCode: schema.employees.employeeCode,
  firstName: schema.employees.firstName,
  lastName: schema.employees.lastName,
  workEmail: schema.employees.workEmail,
  designation: schema.employees.designation,
  department: schema.employees.department,
  employmentType: schema.employees.employmentType,
  joinDate: schema.employees.joinDate,
  exitDate: schema.employees.exitDate,
  workState: schema.employees.workState,
  managerId: schema.employees.managerId,
};

export type EmployeePublic = {
  [K in keyof typeof PUBLIC_COLUMNS]: EmployeeRow[K];
};

export type SalaryComponentDto = {
  id: string;
  code: string;
  amount: string;
  kind: "earning" | "deduction";
  taxable: boolean;
  partOfCtc: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
};
export type SalaryStructureDto = {
  id: string;
  employeeId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  components: SalaryComponentDto[];
};

/** Owner/HR only. Never construct this for any other role. */
export type EmployeeFull = EmployeePublic & { vault: VaultDto | null; salary: SalaryStructureDto[] };

// --------------------------------------------------------------------------
// Input validation
// --------------------------------------------------------------------------

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Not a real calendar date");

const stateCode = z.enum(IN_STATE_CODES, "must be an Indian state/UT code (e.g. KA, MH)");
const optText = z.string().trim().max(200).nullish().transform((v) => (v ? v : null));

const employeeFields = {
  firstName: z.string().trim().min(1, "firstName is required").max(100),
  lastName: z.string().trim().min(1, "lastName is required").max(100),
  workEmail: z.string().trim().toLowerCase().email().max(320).nullish().transform((v) => v ?? null),
  phone: z.string().trim().max(30).nullish().transform((v) => (v ? v : null)),
  designation: optText,
  department: optText,
  employmentType: z.enum(["full_time", "part_time", "contract", "intern"]),
  joinDate: isoDate,
  exitDate: isoDate.nullish().transform((v) => v ?? null),
  workState: stateCode,
  managerId: z.string().uuid().nullish().transform((v) => v ?? null),
  userId: z.string().uuid().nullish().transform((v) => v ?? null),
};

const createSchema = z
  .object({ ...employeeFields, employmentType: employeeFields.employmentType.default("full_time") })
  .strict()
  .refine((d) => !d.exitDate || d.exitDate >= d.joinDate, {
    message: "exitDate cannot be before joinDate",
    path: ["exitDate"],
  });

const updateSchema = z
  .object({
    firstName: employeeFields.firstName,
    lastName: employeeFields.lastName,
    workEmail: employeeFields.workEmail,
    designation: employeeFields.designation,
    department: employeeFields.department,
    employmentType: employeeFields.employmentType,
    joinDate: employeeFields.joinDate,
    exitDate: employeeFields.exitDate,
    workState: employeeFields.workState,
    managerId: employeeFields.managerId,
  })
  .partial()
  .strict();

export type CreateEmployeeInput = z.input<typeof createSchema>;
export type UpdateEmployeeInput = z.input<typeof updateSchema>;

const money = z
  .union([z.number(), z.string()])
  .transform((v) => (typeof v === "number" ? v.toString() : v.trim()))
  .refine((s) => /^\d{1,10}(\.\d{1,2})?$/.test(s), "amount must be a non-negative number with at most 2 decimals")
  .transform((s) => Number(s).toFixed(2));

const componentSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,31}$/, "Invalid component code"),
    amount: money,
    kind: z.enum(["earning", "deduction"]),
    taxable: z.boolean().default(true),
    partOfCtc: z.boolean().default(true),
    effectiveFrom: isoDate.nullish().transform((v) => v ?? null),
    effectiveTo: isoDate.nullish().transform((v) => v ?? null),
  })
  .strict();

const salarySchema = z
  .object({
    effectiveFrom: isoDate,
    components: z.array(componentSchema).min(1, "At least one component is required").max(50),
  })
  .strict();

export type SalaryStructureInput = z.input<typeof salarySchema>;

function parse<S extends z.ZodType>(schemaDef: S, input: unknown): z.output<S> {
  const r = schemaDef.safeParse(input);
  if (!r.success) {
    const issue = r.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    throw new EmployeeValidationError(`${where}${issue?.message ?? "Invalid input"}`);
  }
  return r.data;
}

function requireCan(actor: Actor, ...actions: Parameters<typeof can>[1][]): void {
  if (!actions.every((a) => can(actor.role, a))) throw new EmployeeAccessError();
}

// --------------------------------------------------------------------------
// Employees
// --------------------------------------------------------------------------

async function assertValidManager(client: DbClient, managerId: string, selfId?: string): Promise<void> {
  if (selfId && managerId === selfId) throw new EmployeeValidationError("An employee cannot manage themselves");
  const [m] = await client
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.id, managerId))
    .limit(1);
  if (!m) throw new EmployeeValidationError("managerId does not match an employee");
  if (!selfId) return;
  // Walk up the chain from the proposed manager; reaching `selfId` means a cycle.
  let cursor: string | null = managerId;
  for (let depth = 0; cursor && depth < 100; depth++) {
    if (cursor === selfId) throw new EmployeeValidationError("managerId would create a reporting cycle");
    const [row]: { managerId: string | null }[] = await client
      .select({ managerId: schema.employees.managerId })
      .from(schema.employees)
      .where(eq(schema.employees.id, cursor))
      .limit(1);
    cursor = row?.managerId ?? null;
  }
}

/**
 * Owner/HR only. `joinDate` and `workState` (IN state code) are required.
 * Pass `client` (a transaction handle) to make the insert + audit part of a
 * caller's larger transaction (e.g. hire-from-offer).
 */
export async function createEmployee(
  input: CreateEmployeeInput,
  actor: Actor,
  client: DbClient = getDb(),
): Promise<EmployeePublic> {
  requireCan(actor, "employees:manage");
  const data = parse(createSchema, input);

  return client.transaction(async (tx) => {
    if (data.managerId) await assertValidManager(tx, data.managerId);
    const [created] = await tx.insert(schema.employees).values(data).returning(PUBLIC_COLUMNS);
    await writeAudit(
      { actorId: actor.id, action: "employee:create", entityType: "employee", entityId: created.id, after: created },
      tx,
    );
    return created;
  });
}

/** Owner/HR only. Only provided fields change. */
export async function updateEmployee(id: string, input: UpdateEmployeeInput, actor: Actor): Promise<EmployeePublic> {
  requireCan(actor, "employees:manage");
  const patch = parse(updateSchema, input);
  if (Object.keys(patch).length === 0) throw new EmployeeValidationError("No fields to update");

  return getDb().transaction(async (tx) => {
    const [before] = await tx.select(PUBLIC_COLUMNS).from(schema.employees).where(eq(schema.employees.id, id)).limit(1);
    if (!before) throw new EmployeeNotFoundError();

    const joinDate = patch.joinDate ?? before.joinDate;
    const exitDate = patch.exitDate === undefined ? before.exitDate : patch.exitDate;
    if (exitDate && exitDate < joinDate) throw new EmployeeValidationError("exitDate cannot be before joinDate");
    if (patch.managerId) await assertValidManager(tx, patch.managerId, id);

    const [after] = await tx
      .update(schema.employees)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.employees.id, id))
      .returning(PUBLIC_COLUMNS);
    await writeAudit({ actorId: actor.id, action: "employee:update", entityType: "employee", entityId: id, before, after }, tx);
    return after;
  });
}

export async function employeeExists(id: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.id, id))
    .limit(1);
  return !!row;
}

/** Non-sensitive fields only. No access check: callers must scope first (see getEmployeeForActor). */
export async function getEmployeePublic(id: string): Promise<EmployeePublic | null> {
  const [row] = await getDb().select(PUBLIC_COLUMNS).from(schema.employees).where(eq(schema.employees.id, id)).limit(1);
  return row ?? null;
}

async function ownEmployeeId(actor: Actor): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(eq(schema.employees.userId, actor.id))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Public DTO scoped to what `actor` may see: owner/hr anyone; a manager their
 * direct reports and themself; an employee only themself. Returns null for
 * anything out of scope so existence is not leaked.
 */
export async function getEmployeeForActor(id: string, actor: Actor): Promise<EmployeePublic | null> {
  if (!can(actor.role, "employees:manage") && !can(actor.role, "employees:read_team") && !can(actor.role, "profile:read_own")) {
    throw new EmployeeAccessError();
  }
  const emp = await getEmployeePublic(id);
  if (!emp) return null;
  if (can(actor.role, "employees:manage")) return emp;

  const me = await ownEmployeeId(actor);
  if (!me) return null;
  if (emp.id === me) return emp;
  if (can(actor.role, "employees:read_team") && emp.managerId === me) return emp;
  return null;
}

/** Owner/HR see everyone; a manager sees their direct reports. Others are denied. */
export async function listEmployees(actor: Actor): Promise<EmployeePublic[]> {
  const db = getDb();
  if (can(actor.role, "employees:manage")) {
    return db.select(PUBLIC_COLUMNS).from(schema.employees).orderBy(asc(schema.employees.employeeCode));
  }
  if (can(actor.role, "employees:read_team")) {
    const me = await ownEmployeeId(actor);
    if (!me) return [];
    return db
      .select(PUBLIC_COLUMNS)
      .from(schema.employees)
      .where(eq(schema.employees.managerId, me))
      .orderBy(asc(schema.employees.employeeCode));
  }
  throw new EmployeeAccessError();
}

// --------------------------------------------------------------------------
// Salary
// --------------------------------------------------------------------------

async function loadSalary(client: DbClient, employeeId: string): Promise<SalaryStructureDto[]> {
  const structures = await client
    .select()
    .from(schema.salaryStructures)
    .where(eq(schema.salaryStructures.employeeId, employeeId))
    .orderBy(desc(schema.salaryStructures.effectiveFrom));
  if (structures.length === 0) return [];
  const comps = await client
    .select()
    .from(schema.salaryComponents)
    .where(inArray(schema.salaryComponents.structureId, structures.map((s) => s.id)))
    .orderBy(asc(schema.salaryComponents.code));
  return structures.map((s) => ({
    id: s.id,
    employeeId: s.employeeId,
    effectiveFrom: s.effectiveFrom,
    effectiveTo: s.effectiveTo,
    components: comps
      .filter((c) => c.structureId === s.id)
      .map(({ structureId: _sid, ...c }) => c),
  }));
}

/** Owner/HR only (`salary:read`). Audited. Newest structure first. */
export async function getSalaryStructures(employeeId: string, actor: Actor): Promise<SalaryStructureDto[]> {
  requireCan(actor, "salary:read");
  return getDb().transaction(async (tx) => {
    const structures = await loadSalary(tx, employeeId);
    await writeAudit({ actorId: actor.id, action: "salary:read", entityType: "salary_structure", entityId: employeeId }, tx);
    return structures;
  });
}

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Owner/HR only (`salary:write`). Adds a new structure revision starting
 * `effectiveFrom`, closing the previous open one the day before. Must start
 * after the latest existing revision and not before the join date. Audited in
 * the same transaction.
 */
export async function setSalaryStructure(
  employeeId: string,
  input: SalaryStructureInput,
  actor: Actor,
): Promise<SalaryStructureDto> {
  requireCan(actor, "salary:write");
  const data = parse(salarySchema, input);
  const codes = new Set<string>();
  for (const c of data.components) {
    if (codes.has(c.code)) throw new EmployeeValidationError(`Duplicate component code ${c.code}`);
    codes.add(c.code);
    const from = c.effectiveFrom ?? data.effectiveFrom;
    if (c.effectiveTo && c.effectiveTo < from) {
      throw new EmployeeValidationError(`${c.code}: effectiveTo cannot be before effectiveFrom`);
    }
  }

  return getDb().transaction(async (tx) => {
    const [emp] = await tx
      .select({ joinDate: schema.employees.joinDate })
      .from(schema.employees)
      .where(eq(schema.employees.id, employeeId))
      .limit(1);
    if (!emp) throw new EmployeeNotFoundError();
    if (data.effectiveFrom < emp.joinDate) {
      throw new EmployeeValidationError("effectiveFrom cannot be before the join date");
    }
    // A new structure is open-ended, so its window is [effectiveFrom, ∞) and
    // every component must start inside it (which also implies >= joinDate).
    const windowStart = data.effectiveFrom > emp.joinDate ? data.effectiveFrom : emp.joinDate;
    for (const c of data.components) {
      if (c.effectiveFrom && c.effectiveFrom < windowStart) {
        throw new EmployeeValidationError(
          `${c.code}: effectiveFrom ${c.effectiveFrom} is before the structure's effective window (starts ${windowStart})`,
        );
      }
    }

    const [latest] = await tx
      .select({ id: schema.salaryStructures.id, effectiveFrom: schema.salaryStructures.effectiveFrom })
      .from(schema.salaryStructures)
      .where(eq(schema.salaryStructures.employeeId, employeeId))
      .orderBy(desc(schema.salaryStructures.effectiveFrom))
      .limit(1);
    if (latest) {
      if (data.effectiveFrom <= latest.effectiveFrom) {
        throw new EmployeeValidationError(
          `effectiveFrom must be after the current structure's start (${latest.effectiveFrom})`,
        );
      }
      const closeOn = dayBefore(data.effectiveFrom);
      // Closing the previous structure must not leave its components outside its new window.
      const [{ lastStart }] = await tx
        .select({ lastStart: max(schema.salaryComponents.effectiveFrom) })
        .from(schema.salaryComponents)
        .where(eq(schema.salaryComponents.structureId, latest.id));
      if (lastStart && lastStart > closeOn) {
        throw new EmployeeValidationError(
          `effectiveFrom must be after the start of the current structure's components (${lastStart})`,
        );
      }
      await tx
        .update(schema.salaryStructures)
        .set({ effectiveTo: closeOn })
        .where(and(eq(schema.salaryStructures.employeeId, employeeId), isNull(schema.salaryStructures.effectiveTo)));
      await tx
        .update(schema.salaryComponents)
        .set({ effectiveTo: closeOn })
        .where(
          and(
            eq(schema.salaryComponents.structureId, latest.id),
            isNull(schema.salaryComponents.effectiveTo),
          ),
        );
      await tx
        .update(schema.salaryComponents)
        .set({ effectiveTo: closeOn })
        .where(and(eq(schema.salaryComponents.structureId, latest.id), gt(schema.salaryComponents.effectiveTo, closeOn)));
    }

    const [structure] = await tx
      .insert(schema.salaryStructures)
      .values({ employeeId, effectiveFrom: data.effectiveFrom, createdBy: actor.id })
      .returning();
    const components = await tx
      .insert(schema.salaryComponents)
      .values(
        data.components.map((c) => ({
          structureId: structure.id,
          code: c.code,
          amount: c.amount,
          kind: c.kind,
          taxable: c.taxable,
          partOfCtc: c.partOfCtc,
          effectiveFrom: c.effectiveFrom ?? data.effectiveFrom,
          effectiveTo: c.effectiveTo,
        })),
      )
      .returning();

    await writeAudit(
      {
        actorId: actor.id,
        action: "salary:write",
        entityType: "salary_structure",
        entityId: structure.id,
        after: {
          employeeId,
          effectiveFrom: data.effectiveFrom,
          components: data.components.map((c) => ({ code: c.code, amount: c.amount, kind: c.kind })),
        },
      },
      tx,
    );
    return {
      id: structure.id,
      employeeId,
      effectiveFrom: structure.effectiveFrom,
      effectiveTo: structure.effectiveTo,
      components: components.map(({ structureId: _sid, ...c }) => c),
    };
  });
}

// --------------------------------------------------------------------------
// Full DTO (owner/hr only)
// --------------------------------------------------------------------------

/**
 * Employee + decrypted vault + salary. Requires BOTH vault:read and
 * salary:read, so it is never built for a manager or employee: access is
 * checked before any query runs. The vault read and salary read are each audited.
 */
export async function getEmployeeFull(id: string, actor: Actor): Promise<EmployeeFull> {
  requireCan(actor, "vault:read", "salary:read");
  const emp = await getEmployeePublic(id);
  if (!emp) throw new EmployeeNotFoundError();

  let vault: VaultDto | null = null;
  try {
    vault = await readVault(id, actor.id);
  } catch (err) {
    if (!(err instanceof VaultNotFoundError)) throw err;
  }
  const salary = await getSalaryStructures(id, actor);
  return { ...emp, vault, salary };
}

// --------------------------------------------------------------------------
// Documents
// --------------------------------------------------------------------------

export const DOCUMENT_KINDS = [
  "offer_letter",
  "contract",
  "id_proof",
  "address_proof",
  "education",
  "experience",
  "other",
] as const;

export type DocumentDto = {
  id: string;
  employeeId: string;
  kind: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
};

const DOC_COLUMNS = {
  id: schema.documents.id,
  employeeId: schema.documents.employeeId,
  kind: schema.documents.kind,
  fileName: schema.documents.fileName,
  mimeType: schema.documents.mimeType,
  sizeBytes: schema.documents.sizeBytes,
  createdAt: schema.documents.createdAt,
};

/** Owner/HR only. */
export async function listDocuments(employeeId: string, actor: Actor): Promise<DocumentDto[]> {
  requireCan(actor, "employees:manage");
  return getDb()
    .select(DOC_COLUMNS)
    .from(schema.documents)
    .where(eq(schema.documents.employeeId, employeeId))
    .orderBy(desc(schema.documents.createdAt));
}

function cleanFileName(name: string): string {
  // Display only; never used to build a filesystem path.
  const base = path.basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f"]/g, "").trim();
  return base.slice(0, 200) || "document";
}

/** Owner/HR only. Validates + stores the file, then records metadata and audit atomically. */
export async function addDocument(
  employeeId: string,
  input: { kind: string; file: { name: string; type?: string; bytes: Buffer } },
  actor: Actor,
): Promise<DocumentDto> {
  requireCan(actor, "employees:manage");
  if (!(DOCUMENT_KINDS as readonly string[]).includes(input.kind)) {
    throw new EmployeeValidationError(`kind must be one of: ${DOCUMENT_KINDS.join(", ")}`);
  }
  if (!(await employeeExists(employeeId))) throw new EmployeeNotFoundError();

  const saved = await saveUpload("docs", input.file, DOC_UPLOAD_RULES);
  try {
    return await getDb().transaction(async (tx) => {
      const [doc] = await tx
        .insert(schema.documents)
        .values({
          employeeId,
          kind: input.kind,
          fileName: cleanFileName(input.file.name),
          storedPath: saved.relPath,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          uploadedBy: actor.id,
        })
        .returning(DOC_COLUMNS);
      await writeAudit(
        {
          actorId: actor.id,
          action: "document:upload",
          entityType: "document",
          entityId: doc.id,
          after: { employeeId, kind: doc.kind, fileName: doc.fileName, sizeBytes: doc.sizeBytes },
        },
        tx,
      );
      return doc;
    });
  } catch (err) {
    // Don't leave an orphan file behind if the record could not be committed.
    await unlink(path.join(path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads")), saved.relPath)).catch(() => {});
    throw err;
  }
}

/** Owner/HR only. Audited download. */
export async function getDocumentFile(
  employeeId: string,
  documentId: string,
  actor: Actor,
): Promise<{ document: DocumentDto; bytes: Buffer }> {
  requireCan(actor, "employees:manage");
  const [row] = await getDb()
    .select({ ...DOC_COLUMNS, storedPath: schema.documents.storedPath })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, documentId), eq(schema.documents.employeeId, employeeId)))
    .limit(1);
  if (!row) throw new EmployeeNotFoundError();
  const { storedPath, ...document } = row;
  const bytes = await readUpload(storedPath);
  await writeAudit({ actorId: actor.id, action: "document:download", entityType: "document", entityId: document.id });
  return { document, bytes };
}
