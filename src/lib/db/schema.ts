import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  integer,
  index,
  jsonb,
  numeric,
  pgEnum,
  pgSequence,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("user_role", ["owner", "hr", "manager", "employee"]);

/**
 * One company per install. `singleton` is always true and UNIQUE, so the
 * database itself rejects a second row. No tenant_id anywhere.
 */
export const companies = pgTable(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    singleton: boolean("singleton").notNull().default(true).unique(),
    legalName: text("legal_name").notNull(),
    /** Optional product/display name; UI prefers this over legalName when set. */
    displayName: text("display_name"),
    /** Relative path under uploads root, e.g. `logos/<uuid>.png`. */
    logoPath: text("logo_path"),
    /** Optional `#RRGGBB` brand accent; null means default Hrify token. */
    accentColor: text("accent_color"),
    gstin: text("gstin"),
    pan: text("pan"),
    tan: text("tan"),
    pfRegistration: text("pf_registration"),
    esiRegistration: text("esi_registration"),
    ptRegistration: text("pt_registration"),
    registeredAddress: text("registered_address"),
    workStates: text("work_states").array().notNull().default(sql`'{}'::text[]`),
    /** 1-12; default 4 = 1 April (Indian financial year). */
    financialYearStartMonth: integer("financial_year_start_month").notNull().default(4),
    /** 1-12; leave year start month. */
    leaveYearStartMonth: integer("leave_year_start_month").notNull().default(4),
    /** Set once a CA/owner has verified statutory rule files; null = unverified. */
    rulesVerifiedAt: timestamp("rules_verified_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    check("companies_singleton_true", sql`${t.singleton} = true`),
    check(
      "companies_fy_month_range",
      sql`${t.financialYearStartMonth} between 1 and 12`,
    ),
    check(
      "companies_leave_month_range",
      sql`${t.leaveYearStartMonth} between 1 and 12`,
    ),
  ],
);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  /** HMAC-SHA256(SESSION_SECRET, token) — the raw token is never stored. */
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/**
 * One-time user invite. Raw token is emailed / put in the URL; only `tokenHash`
 * is stored. Accepted invites keep `acceptedAt` set so the token cannot be reused.
 */
export const userInvites = pgTable(
  "user_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: roleEnum("role").notNull(),
    /** SHA-256 hex of the raw invite token — raw token never stored. */
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    /**
     * Optional employee master to link on accept (`employees.user_id`).
     * Closes hire → invite → ESS for role employee (and manager/hr when linked).
     */
    employeeId: uuid("employee_id").references((): AnyPgColumn => employees.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("user_invites_email_idx").on(t.email),
    index("user_invites_employee_idx").on(t.employeeId),
    check("user_invites_role_not_owner", sql`${t.role} <> 'owner'`),
  ],
);

/**
 * Append-only audit trail. `before`/`after` must never hold plaintext vault
 * secrets; `writeAudit` redacts known vault keys before insert.
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null only if the actor user row is later removed. */
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_events_created_at_idx").on(t.createdAt),
    index("audit_events_entity_idx").on(t.entityType, t.entityId),
    index("audit_events_actor_idx").on(t.actorId),
  ],
);

export const employmentTypeEnum = pgEnum("employment_type", [
  "full_time",
  "part_time",
  "contract",
  "intern",
]);
export const salaryComponentKindEnum = pgEnum("salary_component_kind", ["earning", "deduction"]);

export const employeeCodeSeq = pgSequence("employee_code_seq");

/**
 * Employee master record. Holds only non-sensitive fields: Aadhaar/PAN/UAN/bank
 * live in `employee_vaults`, pay lives in `salary_*`. Exit is recorded as
 * `exit_date` (no hard deletes). Dates are calendar dates (no timezone).
 */
export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeCode: text("employee_code")
      .notNull()
      .unique()
      .default(sql`'EMP-' || lpad(nextval('employee_code_seq')::text, 4, '0')`),
    /** Login account, if this employee has one. Used to resolve a manager's team. */
    userId: uuid("user_id").unique().references(() => users.id, { onDelete: "set null" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    workEmail: text("work_email"),
    /** Personal/contact phone; not in the manager-visible whitelist. */
    phone: text("phone"),
    designation: text("designation"),
    department: text("department"),
    employmentType: employmentTypeEnum("employment_type").notNull().default("full_time"),
    joinDate: date("join_date", { mode: "string" }).notNull(),
    exitDate: date("exit_date", { mode: "string" }),
    /** ISO 3166-2:IN subdivision code (e.g. KA, MH, DL); drives Professional Tax / LWF. */
    workState: text("work_state").notNull(),
    managerId: uuid("manager_id").references((): AnyPgColumn => employees.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("employees_manager_idx").on(t.managerId),
    check("employees_exit_after_join", sql`${t.exitDate} is null or ${t.exitDate} >= ${t.joinDate}`),
    check("employees_not_own_manager", sql`${t.managerId} is null or ${t.managerId} <> ${t.id}`),
  ],
);

/**
 * Sensitive per-employee fields, each AES-256-GCM encrypted (see lib/vault.ts).
 * `employee_id` is the employee's primary key.
 */
export const employeeVaults = pgTable("employee_vaults", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  aadhaarEnc: text("aadhaar_enc"),
  panEnc: text("pan_enc"),
  uanEnc: text("uan_enc"),
  bankAccountEnc: text("bank_account_enc"),
  ifscEnc: text("ifsc_enc"),
  nomineeEnc: text("nominee_enc"),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/** File metadata only; bytes live under uploads/docs/ (see lib/uploads.ts). */
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fileName: text("file_name").notNull(),
    /** Path relative to the uploads root, e.g. docs/<uuid>.pdf. */
    storedPath: text("stored_path").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("documents_employee_idx").on(t.employeeId)],
);

/**
 * One row per revision of an employee's pay structure. Only one open-ended
 * (effective_to is null) structure per employee; a new structure closes the
 * previous one the day before it starts.
 */
export const salaryStructures = pgTable(
  "salary_structures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("salary_structures_employee_from_uq").on(t.employeeId, t.effectiveFrom),
    uniqueIndex("salary_structures_one_open_uq").on(t.employeeId).where(sql`${t.effectiveTo} is null`),
    check(
      "salary_structures_range",
      sql`${t.effectiveTo} is null or ${t.effectiveTo} >= ${t.effectiveFrom}`,
    ),
  ],
);

/** Monthly amount in INR, numeric(12,2) (returned as a decimal string, never a float). */
export const salaryComponents = pgTable(
  "salary_components",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    structureId: uuid("structure_id")
      .notNull()
      .references(() => salaryStructures.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    kind: salaryComponentKindEnum("kind").notNull(),
    taxable: boolean("taxable").notNull().default(true),
    partOfCtc: boolean("part_of_ctc").notNull().default(true),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
  },
  (t) => [
    uniqueIndex("salary_components_structure_code_uq").on(t.structureId, t.code),
    check("salary_components_amount_nonneg", sql`${t.amount} >= 0`),
  ],
);

export const openingStatusEnum = pgEnum("opening_status", ["open", "closed"]);
export const applicationStageEnum = pgEnum("application_stage", [
  "applied",
  "screening",
  "interview",
  "offer",
  "hired",
  "rejected",
]);

/** Public-facing job posting. Holds nothing about employees. */
export const jobOpenings = pgTable(
  "job_openings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    location: text("location").notNull(),
    salaryRange: text("salary_range"),
    status: openingStatusEnum("status").notNull().default("open"),
    description: text("description").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("job_openings_status_idx").on(t.status)],
);

/** Candidate application; resume bytes live under uploads/resumes/ (see lib/uploads.ts). */
export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    openingId: uuid("opening_id")
      .notNull()
      .references(() => jobOpenings.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    stage: applicationStageEnum("stage").notNull().default("applied"),
    resumeFileName: text("resume_file_name").notNull(),
    /** Path relative to the uploads root, e.g. resumes/<uuid>.pdf. */
    resumePath: text("resume_path").notNull().unique(),
    resumeMimeType: text("resume_mime_type").notNull(),
    resumeSizeBytes: integer("resume_size_bytes").notNull(),
    /** Set when the candidate is hired (see lib/recruitment/hire.ts). */
    hiredEmployeeId: uuid("hired_employee_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("applications_opening_idx").on(t.openingId), index("applications_stage_idx").on(t.stage)],
);

/** Interview record + feedback. Feedback is visible to feedback-capable roles only; never holds pay data. */
export const interviews = pgTable(
  "interviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    interviewerId: uuid("interviewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true, mode: "date" }).notNull(),
    feedback: text("feedback"),
    /** 1-5. */
    rating: integer("rating"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("interviews_application_idx").on(t.applicationId),
    check("interviews_rating_range", sql`${t.rating} is null or ${t.rating} between 1 and 5`),
  ],
);

/** Offer sent to a candidate. Holds pay terms: owner/HR only (recruitment:manage). */
export const offers = pgTable(
  "offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    designation: text("designation").notNull(),
    department: text("department"),
    employmentType: employmentTypeEnum("employment_type").notNull().default("full_time"),
    annualCtc: numeric("annual_ctc", { precision: 14, scale: 2 }).notNull(),
    joinDate: date("join_date", { mode: "string" }).notNull(),
    /** ISO 3166-2:IN code; optional, hire falls back to the company's single work state. */
    workState: text("work_state"),
    notes: text("notes"),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("offers_application_idx").on(t.applicationId),
    check("offers_ctc_positive", sql`${t.annualCtc} > 0`),
  ],
);

/** Onboarding checklist stub, seeded when a candidate is hired. */
export const onboardingTasks = pgTable(
  "onboarding_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    done: boolean("done").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("onboarding_tasks_employee_idx").on(t.employeeId)],
);

export const leaveRequestStatusEnum = pgEnum("leave_request_status", [
  "pending",
  "approved",
  "rejected",
]);

/** Company leave type (CL/SL/EL etc.). HR/owner manage via leave:manage_policies. */
export const leavePolicies = pgTable(
  "leave_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    /** Default annual entitlement in days. */
    daysPerYear: numeric("days_per_year", { precision: 6, scale: 2 }).notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [check("leave_policies_days_nonneg", sql`${t.daysPerYear} >= 0`)],
);

/**
 * Per-employee remaining days for a policy in a leave year.
 * `leave_year` is the calendar year of the leave-year start (e.g. Apr 2026 → 2026).
 */
export const leaveBalances = pgTable(
  "leave_balances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => leavePolicies.id, { onDelete: "restrict" }),
    leaveYear: integer("leave_year").notNull(),
    daysRemaining: numeric("days_remaining", { precision: 6, scale: 2 }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("leave_balances_emp_policy_year_uq").on(t.employeeId, t.policyId, t.leaveYear),
    index("leave_balances_employee_idx").on(t.employeeId),
    check("leave_balances_days_nonneg", sql`${t.daysRemaining} >= 0`),
  ],
);

/** Leave request + approval trail. Balance is decremented only on approve. */
export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => leavePolicies.id, { onDelete: "restrict" }),
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    /** Inclusive calendar days between from and to. */
    days: numeric("days", { precision: 6, scale: 2 }).notNull(),
    reason: text("reason").notNull(),
    status: leaveRequestStatusEnum("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("leave_requests_employee_idx").on(t.employeeId),
    index("leave_requests_status_idx").on(t.status),
    check("leave_requests_range", sql`${t.toDate} >= ${t.fromDate}`),
    check("leave_requests_days_pos", sql`${t.days} > 0`),
  ],
);

export type Company = typeof companies.$inferSelect;
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type UserInvite = typeof userInvites.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type EmployeeVault = typeof employeeVaults.$inferSelect;
export type Employee = typeof employees.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type SalaryStructure = typeof salaryStructures.$inferSelect;
export type SalaryComponent = typeof salaryComponents.$inferSelect;
export type JobOpening = typeof jobOpenings.$inferSelect;
export type Application = typeof applications.$inferSelect;
export type Interview = typeof interviews.$inferSelect;
export type Offer = typeof offers.$inferSelect;
export type OnboardingTask = typeof onboardingTasks.$inferSelect;
export const attendanceDayStatusEnum = pgEnum("attendance_day_status", [
  "present",
  "absent",
  "half_day",
  "leave",
  "holiday",
  "weekly_off",
  "on_duty",
]);

/** One attendance mark per employee per calendar day. */
export const attendanceDays = pgTable(
  "attendance_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    status: attendanceDayStatusEnum("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_days_employee_date_uq").on(t.employeeId, t.date),
    index("attendance_days_employee_idx").on(t.employeeId),
    index("attendance_days_date_idx").on(t.date),
  ],
);

/**
 * Month-level freeze for payroll. When `frozenAt` is set, attendance days in
 * that YYYY-MM cannot be created/updated (CSV or manual) until unfrozen.
 */
export const attendanceMonths = pgTable("attendance_months", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Calendar month as YYYY-MM. */
  yearMonth: text("year_month").notNull().unique(),
  frozenAt: timestamp("frozen_at", { withTimezone: true, mode: "date" }),
  frozenBy: uuid("frozen_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const payrollRunStatusEnum = pgEnum("payroll_run_status", ["draft", "locked"]);

export const payrollRunKindEnum = pgEnum("payroll_run_kind", [
  "monthly",
  "full_and_final",
  "adjustment",
]);

/** Notice / leave encashment (and optional gratuity wage) for an F&F run. */
export type PayrollFfInputs = {
  noticePay?: number;
  leaveEncashment?: number;
  gratuityWage?: number;
};

/**
 * Payroll run. Locked rows are immutable; corrections use a new draft linked via
 * `source_run_id`. At most one open draft per `(yearMonth, kind)` — so a monthly
 * draft and a full-and-final draft may coexist for the same calendar month.
 */
export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Calendar month as YYYY-MM. */
    yearMonth: text("year_month").notNull(),
    status: payrollRunStatusEnum("status").notNull().default("draft"),
    kind: payrollRunKindEnum("kind").notNull().default("monthly"),
    /** Target employee for full-and-final runs; null for monthly/adjustment. */
    targetEmployeeId: uuid("target_employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    /**
     * F&F settlement inputs (`noticePay`, `leaveEncashment`, optional `gratuityWage`).
     * Stored on the run so calculate can call `computeFullAndFinal` without a
     * separate table. Null for non-F&F kinds.
     */
    ffInputs: jsonb("ff_inputs").$type<PayrollFfInputs | null>(),
    /** Locked source run this adjustment was cloned from; null for primary drafts. */
    sourceRunId: uuid("source_run_id").references((): AnyPgColumn => payrollRuns.id, {
      onDelete: "set null",
    }),
    lockedAt: timestamp("locked_at", { withTimezone: true, mode: "date" }),
    lockedBy: uuid("locked_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("payroll_runs_year_month_idx").on(t.yearMonth),
    uniqueIndex("payroll_runs_one_open_draft_uq")
      .on(t.yearMonth, t.kind)
      .where(sql`${t.status} = 'draft'`),
  ],
);

/**
 * Per-employee payslip snapshot for a run. `lines_json` + `rule_snapshots` hold
 * the full engine output so locked runs stay reproducible after rule changes.
 */
export const payrollLines = pgTable(
  "payroll_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    payableDays: numeric("payable_days", { precision: 6, scale: 2 }).notNull(),
    netPay: numeric("net_pay", { precision: 14, scale: 2 }).notNull(),
    /** Engine PayslipLine[] snapshot. */
    linesJson: jsonb("lines_json").notNull().$type<unknown[]>().default([]),
    ruleSnapshots: jsonb("rule_snapshots").notNull().$type<Record<string, unknown>>().default({}),
    blockers: jsonb("blockers").notNull().$type<string[]>().default([]),
    /** Set on lock when employee is incomplete (e.g. missing PAN). */
    excluded: boolean("excluded").notNull().default(false),
    exclusionReason: text("exclusion_reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payroll_lines_run_employee_uq").on(t.runId, t.employeeId),
    index("payroll_lines_run_idx").on(t.runId),
    index("payroll_lines_employee_idx").on(t.employeeId),
  ],
);

/**
 * Employee tax declaration for an Indian financial year (e.g. `2026-27`).
 * Feeds payroll engine `TaxDeclaration` on calculate.
 */
export const taxRegimeEnum = pgEnum("tax_regime", ["old", "new"]);

export const taxDeclarations = pgTable(
  "tax_declarations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Label like `2026-27` (start year–end year short). */
    financialYear: text("financial_year").notNull(),
    regime: taxRegimeEnum("regime").notNull(),
    /** Section 80C / other exemptions total used by TDS estimate (rupees). */
    exemptions: numeric("exemptions", { precision: 14, scale: 2 }).notNull().default("0"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tax_declarations_employee_fy_uq").on(t.employeeId, t.financialYear),
    index("tax_declarations_employee_idx").on(t.employeeId),
  ],
);

export type LeavePolicy = typeof leavePolicies.$inferSelect;
export type LeaveBalance = typeof leaveBalances.$inferSelect;
export type LeaveRequest = typeof leaveRequests.$inferSelect;
export type AttendanceDay = typeof attendanceDays.$inferSelect;
export type AttendanceMonth = typeof attendanceMonths.$inferSelect;
export type PayrollRun = typeof payrollRuns.$inferSelect;
export type PayrollLine = typeof payrollLines.$inferSelect;
export type TaxDeclarationRow = typeof taxDeclarations.$inferSelect;
