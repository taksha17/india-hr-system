import { createRateLimiter } from "@/lib/auth/rate-limit";
import { submitApplication } from "@/lib/recruitment/apply";
import { errorResponse, type SlugContext } from "@/lib/recruitment/http";
import { RecruitmentValidationError } from "@/lib/recruitment/openings";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited, RESUME_UPLOAD_RULES } from "@/lib/uploads";

export const dynamic = "force-dynamic";

// File cap plus multipart framing overhead; enforced while reading, not just from headers.
const MAX_REQUEST_BYTES = RESUME_UPLOAD_RULES.maxBytes + MULTIPART_OVERHEAD_BYTES;

// 5 applications per hour per IP. In-memory: fine for the single-container v1 deployment.
// The IP comes from x-forwarded-for (set by the reverse proxy); behind no proxy it is spoofable.
const limiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });

/** Public (no login). multipart/form-data: name, email, phone?, resume (PDF/DOC/DOCX, max 5 MB). */
export async function POST(request: Request, { params }: SlugContext): Promise<Response> {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    // Checked before reading the body so a flood costs us nothing.
    if (!limiter.allow(ip)) {
      return Response.json({ error: "Too many applications. Try again later." }, { status: 429 });
    }
    const { slug } = await params;

    const body = await readBodyLimited(request, MAX_REQUEST_BYTES);
    const form = await new Response(new Uint8Array(body), {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    })
      .formData()
      .catch(() => {
        throw new RecruitmentValidationError("Expected multipart/form-data");
      });
    const str = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : "";
    };
    const resume = form.get("resume");
    if (!(resume instanceof File)) throw new RecruitmentValidationError("resume is required");

    const { applicationId } = await submitApplication({
      slug,
      name: str("name"),
      email: str("email"),
      phone: str("phone"),
      resumeFile: { name: resume.name, type: resume.type, bytes: Buffer.from(await resume.arrayBuffer()) },
    });
    return Response.json({ applicationId }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "submit application");
  }
}
