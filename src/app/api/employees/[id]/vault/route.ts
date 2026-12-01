import { z } from "zod";
import { requireAction } from "@/lib/auth/guard";
import { errorResponse, isUuid, notFound, readJson, type IdContext } from "@/lib/employees/http";
import { EmployeeValidationError, employeeExists } from "@/lib/employees/service";
import { readVault, writeVault } from "@/lib/vault";

export const dynamic = "force-dynamic";

const digits = (n: number | [number, number], label: string) =>
  z
    .string()
    .transform((s) => s.replace(/[\s-]/g, ""))
    .refine(
      (s) => (typeof n === "number" ? /^\d+$/.test(s) && s.length === n : /^\d+$/.test(s) && s.length >= n[0] && s.length <= n[1]),
      `${label} is not in a valid format`,
    );

const putSchema = z
  .object({
    aadhaar: digits(12, "aadhaar").nullable(),
    pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "pan is not in a valid format").nullable(),
    uan: digits(12, "uan").nullable(),
    bankAccount: digits([9, 18], "bankAccount").nullable(),
    ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "ifsc is not in a valid format").nullable(),
    nominee: z.string().trim().min(1).max(200).nullable(),
  })
  .partial()
  .strict();

/** Owner/HR only. Decrypts and returns the vault; the read is audited. */
export async function GET(_request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("vault:read");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    return Response.json({ vault: await readVault(id, user.id) });
  } catch (err) {
    return errorResponse(err, "read vault");
  }
}

/** Owner/HR only. Upserts provided fields (null clears). Never echoes the values back. */
export async function PUT(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("vault:write");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const parsed = putSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new EmployeeValidationError(parsed.error.issues[0]?.message ?? "Invalid input");
    }
    if (Object.keys(parsed.data).length === 0) throw new EmployeeValidationError("No fields to update");
    if (!(await employeeExists(id))) return notFound();
    await writeVault(id, user.id, parsed.data);
    return Response.json({ ok: true, updated: Object.keys(parsed.data) });
  } catch (err) {
    return errorResponse(err, "update vault");
  }
}
