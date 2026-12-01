import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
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

export type Company = typeof companies.$inferSelect;
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
