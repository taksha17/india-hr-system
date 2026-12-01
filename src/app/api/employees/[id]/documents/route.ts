import type { Role } from "@/lib/auth/rbac";
import { requireAction } from "@/lib/auth/guard";
import { errorResponse, isUuid, notFound, type IdContext } from "@/lib/employees/http";
import {
  addDocument,
  EmployeeValidationError,
  getDocumentFile,
  listDocuments,
} from "@/lib/employees/service";

export const dynamic = "force-dynamic";

// File cap is 5 MB; allow a little multipart overhead before rejecting up front.
const MAX_REQUEST_BYTES = 6 * 1_048_576;

/** Owner/HR only. No `id` param: list metadata. `?id=<documentId>`: audited download. */
export async function GET(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("employees:manage");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const actor = { id: user.id, role: user.role as Role };

    const docId = new URL(request.url).searchParams.get("id");
    if (docId === null) return Response.json({ documents: await listDocuments(id, actor) });
    if (!isUuid(docId)) return notFound();

    const { document, bytes } = await getDocumentFile(id, docId, actor);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": document.mimeType,
        "content-length": String(bytes.length),
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.fileName)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return errorResponse(err, "load documents");
  }
}

/** Owner/HR only. multipart/form-data: `file` (PDF/PNG/JPG/DOC/DOCX, max 5 MB) and `kind`. */
export async function POST(request: Request, { params }: IdContext): Promise<Response> {
  try {
    const user = await requireAction("employees:manage");
    const { id } = await params;
    if (!isUuid(id)) return notFound();

    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MAX_REQUEST_BYTES) {
      return Response.json({ error: "File is too large (max 5 MB)" }, { status: 413 });
    }
    const form = await request.formData().catch(() => {
      throw new EmployeeValidationError("Expected multipart/form-data");
    });
    const file = form.get("file");
    const kind = form.get("kind");
    if (!(file instanceof File)) throw new EmployeeValidationError("file is required");
    if (typeof kind !== "string") throw new EmployeeValidationError("kind is required");

    const document = await addDocument(
      id,
      { kind, file: { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) } },
      { id: user.id, role: user.role as Role },
    );
    return Response.json({ document }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "upload document");
  }
}
