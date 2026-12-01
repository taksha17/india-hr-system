/**
 * Task 11 expands this: writes payslips PDF, bank CSV, PF ECR, ESI, PT, Form 24Q/16
 * under `uploads/exports/{runId}/`.
 *
 * Called after a successful lock so exporters can assume an immutable snapshot.
 */
export async function generateExports(_runId: string): Promise<void> {
  // no-op stub — Task 11 implements real exporters
}
