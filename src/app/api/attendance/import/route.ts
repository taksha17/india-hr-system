import { requireAction } from "@/lib/auth/guard";
import type { Role } from "@/lib/auth/rbac";
import { errorResponse } from "@/lib/time/attendance/http";
import { AttendanceValidationError, importCsv } from "@/lib/time/attendance/service";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited, UploadError } from "@/lib/uploads";

export const dynamic = "force-dynamic";

const MAX_CSV_BYTES = 2 * 1_048_576; // 2 MB
const MAX_REQUEST_BYTES = MAX_CSV_BYTES + MULTIPART_OVERHEAD_BYTES;

/** CSV import: multipart field `file` with columns employee_code,date,status. */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("attendance:manage");
    const body = await readBodyLimited(request, MAX_REQUEST_BYTES);
    const form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    })
      .formData()
      .catch(() => {
        throw new AttendanceValidationError("Expected multipart/form-data");
      });

    const file = form.get("file");
    if (!(file instanceof File)) throw new AttendanceValidationError("file is required");
    if (file.size > MAX_CSV_BYTES) {
      throw new UploadError(`File is too large (max ${Math.floor(MAX_CSV_BYTES / 1_048_576)} MB)`);
    }
    const name = file.name.toLowerCase();
    if (!name.endsWith(".csv") && file.type && !file.type.includes("csv") && file.type !== "text/plain") {
      throw new AttendanceValidationError("file must be a CSV");
    }

    const result = await importCsv(file, { id: user.id, role: user.role as Role });
    return Response.json(result, { status: 200 });
  } catch (err) {
    return errorResponse(err, "import attendance CSV");
  }
}
