import { authErrorResponse } from "@/lib/auth/session";
import {
  AttendanceAccessError,
  AttendanceFrozenError,
  AttendanceValidationError,
} from "@/lib/time/attendance/service";
import {
  LeaveAccessError,
  LeaveNotFoundError,
  LeaveValidationError,
} from "@/lib/time/leave/service";
import { EssAccessError, EssNotFoundError, EssValidationError } from "./taxDeclaration";

/** Maps ESS/leave/attendance/auth errors to JSON; unknown errors become a generic 500. */
export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (
    err instanceof EssValidationError ||
    err instanceof LeaveValidationError ||
    err instanceof AttendanceValidationError
  ) {
    return Response.json({ error: err.message }, { status: 400 });
  }
  if (
    err instanceof EssAccessError ||
    err instanceof LeaveAccessError ||
    err instanceof AttendanceAccessError
  ) {
    return Response.json({ error: err.message || "Forbidden" }, { status: 403 });
  }
  if (err instanceof EssNotFoundError || err instanceof LeaveNotFoundError) {
    return Response.json({ error: err.message || "Not found" }, { status: 404 });
  }
  if (err instanceof AttendanceFrozenError) {
    return Response.json({ error: err.message }, { status: 409 });
  }
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new EssValidationError("Request body must be valid JSON");
  });
}
