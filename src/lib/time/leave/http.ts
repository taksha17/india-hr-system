import { authErrorResponse } from "@/lib/auth/session";
import { EmailSendError } from "@/lib/email";
import { LeaveAccessError, LeaveNotFoundError, LeaveValidationError } from "./service";

export type IdContext = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID.test(v);

/** Maps leave/auth/email errors to JSON; unknown errors become a generic 500. */
export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (err instanceof LeaveValidationError) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof LeaveAccessError) return Response.json({ error: "Forbidden" }, { status: 403 });
  if (err instanceof LeaveNotFoundError) return Response.json({ error: "Not found" }, { status: 404 });
  if (err instanceof EmailSendError) return Response.json({ error: err.message }, { status: err.status });
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new LeaveValidationError("Request body must be valid JSON");
  });
}
