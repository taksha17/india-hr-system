import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "@/lib/audit";
import { can } from "@/lib/auth/rbac";
import { getDb, schema } from "@/lib/db/client";
import { sendMail } from "@/lib/email";
import { IN_STATE_CODES } from "@/lib/employees/states";
import { RecruitmentAccessError, RecruitmentValidationError, type Actor } from "./openings";

/** Funnel order. `hired` and `rejected` are terminal. */
export const STAGES = ["applied", "screening", "interview", "offer", "hired", "rejected"] as const;
export type Stage = (typeof STAGES)[number];
export const TERMINAL_STAGES: readonly Stage[] = ["hired", "rejected"];
export const isTerminal = (s: Stage): boolean => TERMINAL_STAGES.includes(s);

export class ApplicationNotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Not found") {
    super(message);
    this.name = "ApplicationNotFoundError";
  }
}
/** The requested move is not allowed from the application's current stage. */
export class InvalidStageTransitionError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "InvalidStageTransitionError";
  }
}

export function requireCan(actor: Actor, action: Parameters<typeof can>[1]): void {
  if (!can(actor.role, action)) throw new RecruitmentAccessError();
}

export function parse<S extends z.ZodType>(schemaToUse: S, input: unknown): z.output<S> {
  const r = schemaToUse.safeParse(input);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new RecruitmentValidationError(`${i.path.join(".") || "body"}: ${i.message}`);
  }
  return r.data;
}

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Not a real calendar date");

export const stateCode = z.enum(IN_STATE_CODES, "must be an Indian state/UT code (e.g. KA, MH)");

// --------------------------------------------------------------------------
// Board
// --------------------------------------------------------------------------

export type BoardCard = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  stage: Stage;
  openingId: string;
  openingTitle: string;
  createdAt: Date;
};

/** Owner/HR only. Every application with its opening title; no resume bytes, no pay data. */
export async function listBoard(actor: Actor): Promise<BoardCard[]> {
  requireCan(actor, "recruitment:manage");
  return getDb()
    .select({
      id: schema.applications.id,
      name: schema.applications.name,
      email: schema.applications.email,
      phone: schema.applications.phone,
      stage: schema.applications.stage,
      openingId: schema.applications.openingId,
      openingTitle: schema.jobOpenings.title,
      createdAt: schema.applications.createdAt,
    })
    .from(schema.applications)
    .innerJoin(schema.jobOpenings, eq(schema.jobOpenings.id, schema.applications.openingId))
    .orderBy(asc(schema.applications.createdAt));
}

// --------------------------------------------------------------------------
// Stage transitions
// --------------------------------------------------------------------------

const stageSchema = z.enum(STAGES, `stage must be one of: ${STAGES.join(", ")}`);

/**
 * Owner/HR only. Forward-only through applied -> screening -> interview
 * (skipping ahead is fine), or `rejected` from any open stage. `offer` and
 * `hired` are not settable here: they need offer terms (`sendOffer`) and an
 * employee record (`hire`). Terminal stages never move again.
 */
export async function advanceStage(
  applicationId: string,
  stage: string,
  actor: Actor,
): Promise<{ id: string; stage: Stage }> {
  requireCan(actor, "recruitment:manage");
  const target = parse(stageSchema, stage);
  if (target === "offer") throw new RecruitmentValidationError("Use the offer action to move to the offer stage");
  if (target === "hired") throw new RecruitmentValidationError("Use the hire action to mark a candidate as hired");

  return getDb().transaction(async (tx) => {
    const [app] = await tx
      .select({ id: schema.applications.id, stage: schema.applications.stage })
      .from(schema.applications)
      .where(eq(schema.applications.id, applicationId))
      .for("update");
    if (!app) throw new ApplicationNotFoundError();
    if (isTerminal(app.stage)) {
      throw new InvalidStageTransitionError(`Application is ${app.stage}; it cannot move to another stage`);
    }
    const forward = STAGES.indexOf(target) > STAGES.indexOf(app.stage);
    if (!forward && target !== "rejected") {
      throw new InvalidStageTransitionError(`Cannot move from ${app.stage} to ${target}`);
    }
    const [row] = await tx
      .update(schema.applications)
      .set({ stage: target })
      .where(and(eq(schema.applications.id, applicationId), eq(schema.applications.stage, app.stage)))
      .returning({ id: schema.applications.id, stage: schema.applications.stage });
    await writeAudit(
      {
        actorId: actor.id,
        action: "application:stage",
        entityType: "application",
        entityId: applicationId,
        before: { stage: app.stage },
        after: { stage: target },
      },
      tx,
    );
    return row;
  });
}

// --------------------------------------------------------------------------
// Interviews (recruitment:feedback = owner/hr/manager)
// --------------------------------------------------------------------------

const interviewSchema = z
  .object({
    applicationId: z.string().uuid("applicationId must be a uuid"),
    interviewerId: z.string().uuid("interviewerId must be a uuid"),
    scheduledAt: z.coerce.date({ error: "scheduledAt must be a valid date/time" }),
    feedback: z.string().trim().max(5000).nullish().transform((v) => (v ? v : null)),
    rating: z.number().int().min(1, "rating must be 1-5").max(5, "rating must be 1-5").nullish().transform((v) => v ?? null),
  })
  .strict();

export type RecordInterviewInput = z.input<typeof interviewSchema>;

export type InterviewDto = {
  id: string;
  applicationId: string;
  interviewerId: string;
  scheduledAt: Date;
  feedback: string | null;
  rating: number | null;
  createdAt: Date;
};

const INTERVIEW_COLUMNS = {
  id: schema.interviews.id,
  applicationId: schema.interviews.applicationId,
  interviewerId: schema.interviews.interviewerId,
  scheduledAt: schema.interviews.scheduledAt,
  feedback: schema.interviews.feedback,
  rating: schema.interviews.rating,
  createdAt: schema.interviews.createdAt,
};

/**
 * Owner/HR/manager. HR/owner may schedule for any active user; a manager can
 * only record feedback as themself. Not allowed on hired/rejected applications.
 */
export async function recordInterview(input: RecordInterviewInput, actor: Actor): Promise<InterviewDto> {
  requireCan(actor, "recruitment:feedback");
  const data = parse(interviewSchema, input);
  if (!can(actor.role, "recruitment:manage") && data.interviewerId !== actor.id) {
    throw new RecruitmentAccessError();
  }

  return getDb().transaction(async (tx) => {
    const [app] = await tx
      .select({ id: schema.applications.id, stage: schema.applications.stage })
      .from(schema.applications)
      .where(eq(schema.applications.id, data.applicationId))
      .for("share");
    if (!app) throw new ApplicationNotFoundError();
    if (isTerminal(app.stage)) {
      throw new InvalidStageTransitionError(`Application is ${app.stage}; interviews can no longer be recorded`);
    }
    const [interviewer] = await tx
      .select({ id: schema.users.id, active: schema.users.active })
      .from(schema.users)
      .where(eq(schema.users.id, data.interviewerId))
      .limit(1);
    if (!interviewer || !interviewer.active) {
      throw new RecruitmentValidationError("interviewerId does not match an active user");
    }
    const [row] = await tx.insert(schema.interviews).values(data).returning(INTERVIEW_COLUMNS);
    await writeAudit(
      {
        actorId: actor.id,
        action: "interview:record",
        entityType: "interview",
        entityId: row.id,
        after: { applicationId: data.applicationId, interviewerId: data.interviewerId, rating: data.rating },
      },
      tx,
    );
    return row;
  });
}

/** Owner/HR see every interview on the application; a manager only their own. */
export async function listInterviews(applicationId: string, actor: Actor): Promise<InterviewDto[]> {
  requireCan(actor, "recruitment:feedback");
  const own = can(actor.role, "recruitment:manage") ? undefined : eq(schema.interviews.interviewerId, actor.id);
  return getDb()
    .select(INTERVIEW_COLUMNS)
    .from(schema.interviews)
    .where(and(eq(schema.interviews.applicationId, applicationId), own))
    .orderBy(desc(schema.interviews.scheduledAt));
}

// --------------------------------------------------------------------------
// Offers (recruitment:manage; holds pay terms, so never managers)
// --------------------------------------------------------------------------

const ctc = z
  .union([z.number(), z.string()])
  .transform((v) => (typeof v === "number" ? v.toString() : v.trim()))
  .refine((s) => /^\d{1,12}(\.\d{1,2})?$/.test(s), "annualCtc must be a number with at most 2 decimals")
  .refine((s) => Number(s) > 0, "annualCtc must be greater than 0")
  .transform((s) => Number(s).toFixed(2));

const offerSchema = z
  .object({
    designation: z.string().trim().min(1, "designation is required").max(200),
    department: z.string().trim().max(200).nullish().transform((v) => (v ? v : null)),
    employmentType: z.enum(["full_time", "part_time", "contract", "intern"]).default("full_time"),
    annualCtc: ctc,
    joinDate: isoDate,
    workState: stateCode.nullish().transform((v) => v ?? null),
    notes: z.string().trim().max(5000).nullish().transform((v) => (v ? v : null)),
  })
  .strict();

export type OfferTermsInput = z.input<typeof offerSchema>;

const OFFERABLE: readonly Stage[] = ["screening", "interview", "offer"];

/**
 * Owner/HR only. Records the offer and moves the application to `offer`
 * (from screening/interview; re-sending from `offer` is allowed), then emails
 * the candidate. The email goes out after the transaction commits: if SMTP
 * fails the offer stays recorded and the error is surfaced so HR can re-send.
 */
export async function sendOffer(
  applicationId: string,
  terms: OfferTermsInput,
  actor: Actor,
): Promise<{ applicationId: string; stage: "offer"; offerId: string }> {
  requireCan(actor, "recruitment:manage");
  const data = parse(offerSchema, terms);

  const { app, offerId } = await getDb().transaction(async (tx) => {
    const [app] = await tx
      .select({
        id: schema.applications.id,
        name: schema.applications.name,
        email: schema.applications.email,
        stage: schema.applications.stage,
        openingTitle: schema.jobOpenings.title,
      })
      .from(schema.applications)
      .innerJoin(schema.jobOpenings, eq(schema.jobOpenings.id, schema.applications.openingId))
      .where(eq(schema.applications.id, applicationId))
      .for("update", { of: schema.applications });
    if (!app) throw new ApplicationNotFoundError();
    if (!OFFERABLE.includes(app.stage)) {
      throw new InvalidStageTransitionError(`Cannot send an offer from the ${app.stage} stage`);
    }
    const [offer] = await tx
      .insert(schema.offers)
      .values({ applicationId, ...data, sentBy: actor.id })
      .returning({ id: schema.offers.id });
    if (app.stage !== "offer") {
      await tx.update(schema.applications).set({ stage: "offer" }).where(eq(schema.applications.id, applicationId));
    }
    await writeAudit(
      {
        actorId: actor.id,
        action: "offer:send",
        entityType: "application",
        entityId: applicationId,
        before: { stage: app.stage },
        after: { stage: "offer", offerId: offer.id, ...data },
      },
      tx,
    );
    return { app, offerId: offer.id };
  });

  await sendMail({
    to: app.email,
    subject: `Offer of employment: ${data.designation}`,
    text: offerEmailText(app.name, app.openingTitle, data),
  });
  return { applicationId, stage: "offer", offerId };
}

function offerEmailText(name: string, openingTitle: string, o: z.output<typeof offerSchema>): string {
  return [
    `Dear ${name},`,
    "",
    `We are pleased to offer you the position of ${o.designation} (${openingTitle}).`,
    "",
    `Annual CTC: INR ${o.annualCtc}`,
    `Employment type: ${o.employmentType.replace("_", " ")}`,
    `Proposed joining date: ${o.joinDate}`,
    ...(o.department ? [`Department: ${o.department}`] : []),
    ...(o.notes ? ["", o.notes] : []),
    "",
    "Please reply to this email to accept the offer.",
    "",
    "Regards,",
    "HR",
  ].join("\n");
}
