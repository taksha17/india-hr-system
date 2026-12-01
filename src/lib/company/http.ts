import { authErrorResponse } from "@/lib/auth/session";
import { UploadError } from "@/lib/uploads";
import { CompanySettingsError } from "./settings";

/** Maps company settings / upload / auth errors to JSON responses. */
export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (err instanceof CompanySettingsError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof UploadError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new CompanySettingsError("Request body must be valid JSON");
  });
}
