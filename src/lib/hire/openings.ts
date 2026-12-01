import { randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { can, type Role } from "@/lib/auth/rbac";
import { getDb, schema } from "@/lib/db/client";

export type Actor = { id: string; role: Role };

export class RecruitmentValidationError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "RecruitmentValidationError";
  }
}
export class RecruitmentAccessError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "RecruitmentAccessError";
  }
}
export class OpeningNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "OpeningNotFoundError";
  }
}
/** Applying to an opening that is no longer accepting applications. */
export class OpeningClosedError extends Error {
  readonly status = 409;
  constructor(message = "This opening is closed and no longer accepts applications") {
    super(message);
    this.name = "OpeningClosedError";
  }
}

// --------------------------------------------------------------------------
// DTOs
// --------------------------------------------------------------------------

/**
 * The only columns the public careers site can ever read. Selected by explicit
 * whitelist: no ids, no createdBy, nothing about employees or the vault.
 */
const PUBLIC_COLUMNS = {
  slug: schema.jobOpenings.slug,
  title: schema.jobOpenings.title,
  location: schema.jobOpenings.location,
  salaryRange: schema.jobOpenings.salaryRange,
  status: schema.jobOpenings.status,
  description: schema.jobOpenings.description,
};

export type OpeningStatus = "open" | "closed";
export type PublicOpening = {
  slug: string;
  title: string;
  location: string;
  salaryRange: string | null;
  status: OpeningStatus;
  description: string;
};
export type OpeningDto = PublicOpening & { id: string; createdAt: Date; updatedAt: Date };

export type ApplicationDto = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  stage: string;
  resumeFileName: string;
  createdAt: Date;
};

// --------------------------------------------------------------------------
// Public (no auth)
// --------------------------------------------------------------------------

/** Open openings only, newest first. Empty array when there are none. */
export async function listPublicOpenings(): Promise<PublicOpening[]> {
  return getDb()
    .select(PUBLIC_COLUMNS)
    .from(schema.jobOpenings)
    .where(eq(schema.jobOpenings.status, "open"))
    .orderBy(desc(schema.jobOpenings.createdAt));
}

/** Any opening by slug (so a closed one can say "closed"); null if unknown. */
export async function getPublicOpening(slug: string): Promise<PublicOpening | null> {
  const [row] = await getDb()
    .select(PUBLIC_COLUMNS)
    .from(schema.jobOpenings)
    .where(eq(schema.jobOpenings.slug, slug))
    .limit(1);
  return row ?? null;
}

// --------------------------------------------------------------------------
// Management (recruitment:manage = owner/hr)
// --------------------------------------------------------------------------

function requireManage(actor: Actor): void {
  if (!can(actor.role, "recruitment:manage")) throw new RecruitmentAccessError();
}

const optText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

const openingFields = {
  title: z.string().trim().min(1, "title is required").max(200),
  location: z.string().trim().min(1, "location is required").max(200),
  salaryRange: optText(100),
  description: z.string().trim().min(1, "description is required").max(20_000),
  status: z.enum(["open", "closed"]),
};

const createSchema = z
  .object({ ...openingFields, status: openingFields.status.default("open") })
  .strict();
const updateSchema = z.object(openingFields).partial().strict();

export type CreateOpeningInput = z.input<typeof createSchema>;
export type UpdateOpeningInput = z.input<typeof updateSchema>;

function parse<S extends z.ZodType>(schemaToUse: S, input: unknown): z.output<S> {
  const r = schemaToUse.safeParse(input);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new RecruitmentValidationError(`${i.path.join(".") || "body"}: ${i.message}`);
  }
  return r.data;
}

export function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  // Random suffix keeps slugs unique and unguessable-ish without a lookup loop.
  return `${base || "opening"}-${randomBytes(3).toString("hex")}`;
}

const MANAGE_COLUMNS = {
  id: schema.jobOpenings.id,
  ...PUBLIC_COLUMNS,
  createdAt: schema.jobOpenings.createdAt,
  updatedAt: schema.jobOpenings.updatedAt,
};

export async function listOpenings(actor: Actor): Promise<OpeningDto[]> {
  requireManage(actor);
  return getDb()
    .select(MANAGE_COLUMNS)
    .from(schema.jobOpenings)
    .orderBy(desc(schema.jobOpenings.createdAt));
}

export async function getOpening(id: string, actor: Actor): Promise<OpeningDto> {
  requireManage(actor);
  const [row] = await getDb()
    .select(MANAGE_COLUMNS)
    .from(schema.jobOpenings)
    .where(eq(schema.jobOpenings.id, id))
    .limit(1);
  if (!row) throw new OpeningNotFoundError();
  return row;
}

export async function createOpening(input: unknown, actor: Actor): Promise<OpeningDto> {
  requireManage(actor);
  const data = parse(createSchema, input);
  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.jobOpenings)
      .values({ ...data, slug: slugify(data.title), createdBy: actor.id })
      .returning(MANAGE_COLUMNS);
    await writeAudit(
      { actorId: actor.id, action: "opening:create", entityType: "job_opening", entityId: row.id, after: data },
      tx,
    );
    return row;
  });
}

/** Edits fields and/or opens/closes an opening. The slug never changes (public links stay valid). */
export async function updateOpening(id: string, input: unknown, actor: Actor): Promise<OpeningDto> {
  requireManage(actor);
  const data = parse(updateSchema, input);
  if (Object.keys(data).length === 0) throw new RecruitmentValidationError("No fields to update");
  return getDb().transaction(async (tx) => {
    const [before] = await tx
      .select(MANAGE_COLUMNS)
      .from(schema.jobOpenings)
      .where(eq(schema.jobOpenings.id, id))
      .limit(1);
    if (!before) throw new OpeningNotFoundError();
    const [row] = await tx
      .update(schema.jobOpenings)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(schema.jobOpenings.id, id))
      .returning(MANAGE_COLUMNS);
    await writeAudit(
      {
        actorId: actor.id,
        action: "opening:update",
        entityType: "job_opening",
        entityId: id,
        before: { title: before.title, location: before.location, status: before.status },
        after: data,
      },
      tx,
    );
    return row;
  });
}

export async function listApplications(openingId: string, actor: Actor): Promise<ApplicationDto[]> {
  requireManage(actor);
  return getDb()
    .select({
      id: schema.applications.id,
      name: schema.applications.name,
      email: schema.applications.email,
      phone: schema.applications.phone,
      stage: schema.applications.stage,
      resumeFileName: schema.applications.resumeFileName,
      createdAt: schema.applications.createdAt,
    })
    .from(schema.applications)
    .where(eq(schema.applications.openingId, openingId))
    .orderBy(desc(schema.applications.createdAt));
}
