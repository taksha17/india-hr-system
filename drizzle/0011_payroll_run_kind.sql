CREATE TYPE "public"."payroll_run_kind" AS ENUM('monthly', 'full_and_final', 'adjustment');--> statement-breakpoint
DROP INDEX "payroll_runs_one_open_draft_uq";--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "kind" "payroll_run_kind" DEFAULT 'monthly' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "target_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "ff_inputs" jsonb;--> statement-breakpoint
UPDATE "payroll_runs" SET "kind" = 'adjustment' WHERE "source_run_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_target_employee_id_employees_id_fk" FOREIGN KEY ("target_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_one_open_draft_uq" ON "payroll_runs" USING btree ("year_month","kind") WHERE "payroll_runs"."status" = 'draft';