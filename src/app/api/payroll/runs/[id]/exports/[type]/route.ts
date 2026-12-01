import { readdir } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { requireAction } from "@/lib/auth/guard";
import { getDb, schema } from "@/lib/db/client";
import {
  EXPORT_TYPES,
  ExportDraftError,
  ExportNotFoundError,
  exportDirForRun,
  exportRelPath,
  type ExportType,
} from "@/lib/payroll/exports";
import { errorResponse } from "@/lib/payroll/http";
import { readUpload } from "@/lib/uploads";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; type: string }> };

const MIME: Record<string, string> = {
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
};

function isExportType(t: string): t is ExportType {
  return (EXPORT_TYPES as readonly string[]).includes(t);
}

/**
 * Download a locked-run export. Owner + HR via `payroll:filings` for all types
 * in v1 (including bank CSV).
 *
 * For `payslips` / `form16`, pass `?employeeCode=EMP-0001`.
 */
export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  try {
    await requireAction("payroll:filings");
    const { id: runId, type: rawType } = await ctx.params;
    if (!isExportType(rawType)) {
      return Response.json(
        { error: `Unknown export type (allowed: ${EXPORT_TYPES.join(", ")})` },
        { status: 400 },
      );
    }
    const type = rawType;

    const [run] = await getDb()
      .select()
      .from(schema.payrollRuns)
      .where(eq(schema.payrollRuns.id, runId))
      .limit(1);
    if (!run) throw new ExportNotFoundError("Payroll run not found");
    if (run.status !== "locked") {
      throw new ExportDraftError("Exports are only available after the run is locked");
    }

    const url = new URL(request.url);
    const employeeCode = url.searchParams.get("employeeCode") ?? undefined;

    if (type === "payslips" || type === "form16") {
      if (!employeeCode) {
        const dir = path.join(exportDirForRun(runId), type === "payslips" ? "payslips" : "form16");
        try {
          const files = await readdir(dir);
          return Response.json(
            {
              error: "employeeCode query param required",
              available: files
                .filter((f) => f.endsWith(".pdf"))
                .map((f) => f.replace(/\.pdf$/, "")),
            },
            { status: 400 },
          );
        } catch {
          throw new ExportNotFoundError(`No ${type} files for this run`);
        }
      }
      const rel = exportRelPath(runId, type, employeeCode);
      let buf: Buffer;
      try {
        buf = await readUpload(rel);
      } catch {
        throw new ExportNotFoundError(`${type} for ${employeeCode} not found`);
      }
      return new Response(new Uint8Array(buf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${employeeCode}-${type}.pdf"`,
        },
      });
    }

    const rel = exportRelPath(runId, type);
    let buf: Buffer;
    try {
      buf = await readUpload(rel);
    } catch {
      throw new ExportNotFoundError(`${type} export not found for this run`);
    }
    const filename = path.basename(rel);
    const ext = path.extname(filename);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    if (err instanceof ExportDraftError) {
      return Response.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ExportNotFoundError) {
      return Response.json({ error: err.message }, { status: 404 });
    }
    return errorResponse(err, "download payroll export");
  }
}
