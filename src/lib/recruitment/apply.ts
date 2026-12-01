import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db/client";
import { deleteUpload, RESUME_UPLOAD_RULES, saveUpload } from "@/lib/uploads";
import { OpeningClosedError, OpeningNotFoundError, RecruitmentValidationError } from "./openings";

export type SubmitApplicationInput = {
  slug: string;
  name: string;
  email: string;
  phone?: string | null;
  resumeFile: { name: string; type?: string; bytes: Buffer };
};

const fields = z.object({
  name: z.string().trim().min(1, "name is required").max(200),
  email: z.string().trim().toLowerCase().email("a valid email is required").max(320),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[0-9+()\-\s.]*$/, "phone may only contain digits, spaces and + ( ) - .")
    .nullish()
    .transform((v) => (v ? v : null)),
});

/**
 * Public application. Order matters: validate fields, check the opening is
 * open, then validate+store the resume (type/size/magic bytes), then insert.
 * A failed insert removes the stored file so no orphan resumes are left.
 */
export async function submitApplication(input: SubmitApplicationInput): Promise<{ applicationId: string }> {
  const parsed = fields.safeParse({ name: input.name, email: input.email, phone: input.phone });
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new RecruitmentValidationError(`${i.path.join(".")}: ${i.message}`);
  }

  const [opening] = await getDb()
    .select({ id: schema.jobOpenings.id, status: schema.jobOpenings.status })
    .from(schema.jobOpenings)
    .where(eq(schema.jobOpenings.slug, input.slug))
    .limit(1);
  if (!opening) throw new OpeningNotFoundError();
  if (opening.status !== "open") throw new OpeningClosedError();

  const saved = await saveUpload("resumes", input.resumeFile, RESUME_UPLOAD_RULES);
  try {
    // The check above is only an early exit. HR may close the opening while the
    // resume is being validated/stored, so re-read the status under a row lock
    // (FOR SHARE blocks a concurrent close until we commit) and insert in the
    // same transaction: an application can never commit against a non-open opening.
    return await getDb().transaction(async (tx) => {
      const [locked] = await tx
        .select({ status: schema.jobOpenings.status })
        .from(schema.jobOpenings)
        .where(eq(schema.jobOpenings.id, opening.id))
        .for("share");
      if (!locked) throw new OpeningNotFoundError();
      if (locked.status !== "open") throw new OpeningClosedError();
      const [row] = await tx
        .insert(schema.applications)
        .values({
          openingId: opening.id,
          ...parsed.data,
          stage: "applied",
          resumeFileName: input.resumeFile.name.slice(0, 255),
          resumePath: saved.relPath,
          resumeMimeType: saved.mimeType,
          resumeSizeBytes: saved.sizeBytes,
        })
        .returning({ id: schema.applications.id });
      return { applicationId: row.id };
    });
  } catch (err) {
    await deleteUpload(saved.relPath);
    throw err;
  }
}
