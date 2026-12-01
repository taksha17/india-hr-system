import type { Role } from "@/lib/auth/rbac";
import { requireAction } from "@/lib/auth/guard";
import { errorResponse, isUuid, notFound, type IdContext } from "@/lib/employees/http";
import { DOC_UPLOAD_RULES, MULTIPART_OVERHEAD_BYTES, readBodyLimited } from "@/lib/uploads";
import {
  addDocument,
  EmployeeValidationError,
  getDocumentFile,
  listDocuments,
} from "@/lib/employees/service";

export const dynamic = "force-dynamic";

// File cap plus multipart framing overhead; enforced while reading, not just from headers.
const MAX_REQUEST_BYTES = DOC_UPLOAD_RULES.maxBytes + MULTIPART_OVERHEAD_BYTES;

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

    // Cap the body before parsing: Content-Length is only a hint, so the stream itself is counted.
    const body = await readBodyLimited(request, MAX_REQUEST_BYTES);
    const form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    })
      .formData()
      .catch(() => {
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
