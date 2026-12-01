import { authErrorResponse } from "@/lib/auth/session";
import { UploadError } from "@/lib/uploads";
import {
  OpeningClosedError,
  OpeningNotFoundError,
  RecruitmentAccessError,
  RecruitmentValidationError,
} from "./openings";

export type IdContext = { params: Promise<{ id: string }> };
export type SlugContext = { params: Promise<{ slug: string }> };

/** Maps service/auth/upload errors to JSON; unknown errors are logged and returned as a generic 500. */
export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (err instanceof UploadError) return Response.json({ error: err.message }, { status: err.status });
  if (err instanceof RecruitmentValidationError) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof RecruitmentAccessError) return Response.json({ error: "Forbidden" }, { status: 403 });
  if (err instanceof OpeningNotFoundError) return Response.json({ error: "Not found" }, { status: 404 });
  if (err instanceof OpeningClosedError) return Response.json({ error: err.message }, { status: 409 });
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new RecruitmentValidationError("Request body must be valid JSON");
  });
}
