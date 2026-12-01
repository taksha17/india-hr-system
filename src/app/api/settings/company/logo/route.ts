import { requireAction } from "@/lib/auth/guard";
import { errorResponse } from "@/lib/company/http";
import {
  CompanySettingsError,
  getCompanyLogoFile,
  getCompanySettings,
  LOGO_UPLOAD_RULES,
  updateCompanyLogo,
} from "@/lib/company/settings";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited } from "@/lib/uploads";

export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = LOGO_UPLOAD_RULES.maxBytes + MULTIPART_OVERHEAD_BYTES;

/**
 * Public branding asset (login / careers / shell). Returns 404 when no logo
 * is configured — never leaks path details.
 */
export async function GET(): Promise<Response> {
  try {
    const file = await getCompanyLogoFile();
    if (!file) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "content-type": file.mimeType,
        "content-length": String(file.bytes.length),
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=300",
      },
    });
  } catch (err) {
    return errorResponse(err, "load company logo");
  }
}

/** Owner only. multipart/form-data field `file` (PNG/JPG, max 5 MB). */
export async function POST(request: Request): Promise<Response> {
  try {
    const user = await requireAction("company:manage");
    const body = await readBodyLimited(request, MAX_REQUEST_BYTES);
    const form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    })
      .formData()
      .catch(() => {
        throw new CompanySettingsError("Expected multipart/form-data");
      });

    const file = form.get("file");
    if (!(file instanceof File)) throw new CompanySettingsError("file is required");

    const company = await updateCompanyLogo(user.id, {
      name: file.name,
      type: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
    });

    return Response.json({
      settings: await getCompanySettings(),
      company: {
        id: company.id,
        logoPath: company.logoPath,
      },
    });
  } catch (err) {
    return errorResponse(err, "upload company logo");
  }
}
