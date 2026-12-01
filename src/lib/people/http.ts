import { authErrorResponse } from "@/lib/auth/session";
import { UploadError } from "@/lib/uploads";
import { VaultAccessError, VaultNotFoundError } from "@/lib/vault";
import { EmployeeAccessError, EmployeeNotFoundError, EmployeeValidationError } from "./service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID.test(v);

export type IdContext = { params: Promise<{ id: string }> };

export const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

/** Maps service/auth errors to JSON responses; unknown errors are logged and returned as a generic 500. */
export function errorResponse(err: unknown, what: string): Response {
  const auth = authErrorResponse(err);
  if (auth) return auth;
  if (err instanceof UploadError) return Response.json({ error: err.message }, { status: err.status });
  if (err instanceof EmployeeValidationError) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof EmployeeAccessError || err instanceof VaultAccessError) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (err instanceof EmployeeNotFoundError || err instanceof VaultNotFoundError) return notFound();
  console.error(`${what} failed`, err);
  return Response.json({ error: `Could not ${what}` }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new EmployeeValidationError("Request body must be valid JSON");
  });
}
