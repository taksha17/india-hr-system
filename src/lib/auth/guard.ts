import { can, type Action, type Role } from "./rbac";
import { AuthError, requireUser } from "./session";

/**
 * Returns the signed-in user only if their role may perform `action`
 * (401 if signed out, 403 otherwise). The RBAC matrix is the single source of
 * truth, so sensitive routes can't drift from `can()` via ad-hoc role lists.
 */
export async function requireAction(action: Action) {
  const user = await requireUser();
  if (!can(user.role as Role, action)) throw new AuthError(403, "Forbidden");
  return user;
}
