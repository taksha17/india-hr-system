import { eq } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { requireAction } from "@/lib/auth/guard";
import { getDb, schema } from "@/lib/db/client";
import {
  ExportDraftError,
  ExportNotFoundError,
  RUN_EXPORT_TYPES,
  exportRelPath,
  filingsForm24qRel,
  fyQuarter,
  type RunExportType,
} from "@/lib/payroll/exports";
import { errorResponse } from "@/lib/payroll/http";
import { readUpload } from "@/lib/uploads";
import path from "node:path";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; type: string }> };

const MIME: Record<string, string> = {
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
};

function isRunExportType(t: string): t is RunExportType {
  return (RUN_EXPORT_TYPES as readonly string[]).includes(t);
}

/**
 * Download a locked-run export. Owner + HR via `payroll:filings`.
 * `form24q` resolves to the FY-quarter aggregate file.
 * Form 16 is FY-scoped — use `/api/payroll/filings/form16`.
 */
export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const user = await requireAction("payroll:filings");
    const { id: runId, type: rawType } = await ctx.params;

    if (rawType === "form16") {
      return Response.json(
        {
          error:
            "Form 16 is generated per financial year. Use POST/GET /api/payroll/filings/form16?fy=YYYY-YY&employeeCode=…",
        },
        { status: 400 },
      );
    }

    if (!isRunExportType(rawType)) {
      return Response.json(
        { error: `Unknown export type (allowed: ${RUN_EXPORT_TYPES.join(", ")})` },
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

    if (type === "payslips") {
      if (!employeeCode) {
        return Response.json(
          { error: "employeeCode query param required (open Filings hub for per-employee links)" },
          { status: 400 },
        );
      }
      const rel = exportRelPath(runId, type, employeeCode);
      let buf: Buffer;
      try {
        buf = await readUpload(rel);
      } catch {
        throw new ExportNotFoundError(`payslip for ${employeeCode} not found`);
      }
      await writeAudit({
        actorId: user.id,
        action: "payroll:export_download",
        entityType: "payroll_run",
        entityId: runId,
        after: { type, employeeCode },
      });
      return new Response(new Uint8Array(buf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${employeeCode}-payslip.pdf"`,
        },
      });
    }

    let rel: string;
    if (type === "form24q") {
      const [company] = await getDb().select().from(schema.companies).limit(1);
      const { fyLabel, quarter } = fyQuarter(
        run.yearMonth,
        company?.financialYearStartMonth ?? 4,
      );
      rel = filingsForm24qRel(fyLabel, quarter);
    } else {
      rel = exportRelPath(runId, type);
    }

    let buf: Buffer;
    try {
      buf = await readUpload(rel);
    } catch {
      throw new ExportNotFoundError(`${type} export not found for this run`);
    }
    const filename = path.basename(rel);
    const ext = path.extname(filename);
    await writeAudit({
      actorId: user.id,
      action: "payroll:export_download",
      entityType: "payroll_run",
      entityId: runId,
      after: { type, filename },
    });
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return errorResponse(err, "download payroll export");
  }
}
