ALTER TABLE "user_invites" ADD COLUMN "employee_id" uuid;--> statement-breakpoint
ALTER TABLE "user_invites" ADD CONSTRAINT "user_invites_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_invites_employee_idx" ON "user_invites" USING btree ("employee_id");