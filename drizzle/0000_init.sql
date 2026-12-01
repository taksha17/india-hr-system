CREATE TYPE "public"."user_role" AS ENUM('owner', 'hr', 'manager', 'employee');--> statement-breakpoint
CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"singleton" boolean DEFAULT true NOT NULL,
	"legal_name" text NOT NULL,
	"gstin" text,
	"pan" text,
	"tan" text,
	"pf_registration" text,
	"esi_registration" text,
	"pt_registration" text,
	"registered_address" text,
	"work_states" text[] DEFAULT '{}'::text[] NOT NULL,
	"financial_year_start_month" integer DEFAULT 4 NOT NULL,
	"leave_year_start_month" integer DEFAULT 4 NOT NULL,
	"rules_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_singleton_unique" UNIQUE("singleton"),
	CONSTRAINT "companies_singleton_true" CHECK ("companies"."singleton" = true),
	CONSTRAINT "companies_fy_month_range" CHECK ("companies"."financial_year_start_month" between 1 and 12),
	CONSTRAINT "companies_leave_month_range" CHECK ("companies"."leave_year_start_month" between 1 and 12)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;