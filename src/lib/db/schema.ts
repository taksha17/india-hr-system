import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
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

/**
 * Sensitive per-employee fields, each AES-256-GCM encrypted (see lib/vault.ts).
 * `employee_id` is the employee's primary key; the FK to `employees` is added
 * when that table is introduced.
 */
export const employeeVaults = pgTable("employee_vaults", {
  employeeId: uuid("employee_id").primaryKey(),
  aadhaarEnc: text("aadhaar_enc"),
  panEnc: text("pan_enc"),
  uanEnc: text("uan_enc"),
  bankAccountEnc: text("bank_account_enc"),
  ifscEnc: text("ifsc_enc"),
  nomineeEnc: text("nominee_enc"),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type Company = typeof companies.$inferSelect;
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type EmployeeVault = typeof employeeVaults.$inferSelect;
