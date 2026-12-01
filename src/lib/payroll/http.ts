import { authErrorResponse } from "@/lib/auth/session";
import {
  ExportBankDetailsError,
  ExportDraftError,
  ExportNotFoundError,
  ExportValidationError,
} from "./exports";
import {
  PayrollAccessError,
  PayrollConflictError,
  PayrollLockedError,
  PayrollNotFoundError,
  PayrollValidationError,
} from "./runService";

export type IdContext = { params: Promise<{ id: string }> };

export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (
    err instanceof PayrollValidationError ||
    err instanceof ExportBankDetailsError ||
    err instanceof ExportValidationError
  ) {
    return Response.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof PayrollAccessError) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (err instanceof PayrollNotFoundError || err instanceof ExportNotFoundError) {
    return Response.json({ error: err.message }, { status: 404 });
  }
  if (
    err instanceof PayrollConflictError ||
    err instanceof PayrollLockedError ||
    err instanceof ExportDraftError
  ) {
    return Response.json({ error: err.message }, { status: 409 });
  }
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new PayrollValidationError("Request body must be valid JSON");
  });
}
