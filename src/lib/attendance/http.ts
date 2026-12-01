import { authErrorResponse } from "@/lib/auth/session";
import { UploadError } from "@/lib/uploads";
import {
  AttendanceAccessError,
  AttendanceFrozenError,
  AttendanceValidationError,
} from "./service";

export type IdContext = { params: Promise<{ id: string }> };

/** Maps attendance/auth/upload errors to JSON; unknown errors become a generic 500. */
export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (err instanceof AttendanceValidationError) {
    return Response.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof AttendanceAccessError) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (err instanceof AttendanceFrozenError) {
    return Response.json({ error: err.message }, { status: 409 });
  }
  if (err instanceof UploadError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new AttendanceValidationError("Request body must be valid JSON");
  });
}
