import { can, type Action, type Role } from "@/lib/auth/rbac";

export type NavItem = { group: string; href: string; label: string };

type NavDef = NavItem & { anyOf: readonly Action[] };

/** Canonical product nav. Filtered by RBAC so Pay/Filings/Settings stay off employee chrome. */
const NAV: readonly NavDef[] = [
  {
    group: "People",
    href: "/employees",
    label: "Employees",
    anyOf: ["employees:manage", "employees:read_team"],
  },
  {
    group: "Hire",
    href: "/recruitment",
    label: "Recruitment",
    anyOf: ["recruitment:manage"],
  },
  {
    group: "Time",
    href: "/leave",
    label: "Leave",
    anyOf: ["leave:manage_policies", "leave:approve"],
  },
  {
    group: "Time",
    href: "/attendance",
    label: "Attendance",
    anyOf: ["attendance:manage", "attendance:read_team"],
  },
  {
    group: "Pay",
    href: "/payroll",
    label: "Payroll",
    anyOf: ["payroll:draft"],
  },
  {
    group: "Pay",
    href: "/filings",
    label: "Filings",
    anyOf: ["payroll:filings"],
  },
  {
    group: "Me",
    href: "/me",
    label: "Self-service",
    anyOf: ["profile:read_own"],
  },
  {
    group: "Settings",
    href: "/settings",
    label: "Settings",
    anyOf: ["company:manage", "users:manage"],
  },
];

export function navItemsFor(role: Role): NavItem[] {
  return NAV.filter((item) => item.anyOf.some((action) => can(role, action))).map(
    ({ group, href, label }) => ({ group, href, label }),
  );
}
