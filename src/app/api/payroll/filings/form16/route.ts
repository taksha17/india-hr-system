import { readdir } from "node:fs/promises";
import path from "node:path";
import { writeAudit } from "@/lib/audit";
import { requireAction } from "@/lib/auth/guard";
import {
  ExportNotFoundError,
  ExportValidationError,
  filingsForm16Rel,
  generateForm16ForFy,
} from "@/lib/payroll/exports";
import { errorResponse, readJson } from "@/lib/payroll/http";
import { readUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";

function uploadsRoot(): string {
  return path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
}

/** Generate Form 16 PDFs for a financial year from locked runs. Body: `{ "fy": "2026-27" }`. */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("payroll:filings");
    const body = (await readJson(request)) as { fy?: unknown };
    const fy = typeof body?.fy === "string" ? body.fy.trim() : "";
    if (!fy) throw new ExportValidationError("fy is required (e.g. 2026-27)");
    const result = await generateForm16ForFy(fy, user.id);
    return Response.json({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err, "generate Form 16");
  }
}

/**
 * Download Form 16 for an employee in a FY, or list available codes.
 * Query: `fy=2026-27` required; `employeeCode=` for PDF download.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const user = await requireAction("payroll:filings");
    const url = new URL(request.url);
    const fy = url.searchParams.get("fy")?.trim() ?? "";
    if (!fy) throw new ExportValidationError("fy query param required (e.g. 2026-27)");
    const employeeCode = url.searchParams.get("employeeCode")?.trim() ?? "";

    if (!employeeCode) {
      const dir = path.join(uploadsRoot(), "exports", "filings", "form16", fy);
      try {
        const files = await readdir(dir);
        return Response.json({
          fy,
          available: files.filter((f) => f.endsWith(".pdf")).map((f) => f.replace(/\.pdf$/, "")),
        });
      } catch {
        throw new ExportNotFoundError(
          `No Form 16 files for FY ${fy}. Generate via POST /api/payroll/filings/form16`,
        );
      }
    }

    const rel = filingsForm16Rel(fy, employeeCode);
    let buf: Buffer;
    try {
      buf = await readUpload(rel);
    } catch {
      throw new ExportNotFoundError(`Form 16 for ${employeeCode} in FY ${fy} not found`);
    }
    await writeAudit({
      actorId: user.id,
      action: "payroll:export_download",
      entityType: "filing",
      entityId: fy,
      after: { type: "form16", employeeCode, fy },
    });
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${employeeCode}-form16-${fy}.pdf"`,
      },
    });
  } catch (err) {
    return errorResponse(err, "download Form 16");
  }
}
