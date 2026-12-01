export const ROLES = ["owner", "hr", "manager", "employee"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  // company
  "company:manage",
  "users:manage",
  "audit:read",
  // employees
  "employees:manage",
  "employees:read_team",
  "profile:read_own",
  // sensitive vault (Aadhaar, PAN, UAN, bank, nominee) — never for managers
  "vault:read",
  "vault:write",
  // salary + payroll — never for managers
  "salary:read",
  "salary:write",
  "payroll:draft",
  "payroll:lock",
  "payroll:delete_draft",
  "payroll:export_bank",
  "payroll:filings",
  "payslip:read_own",
  // leave + attendance
  "leave:manage_policies",
  "leave:approve",
  "leave:request_own",
  "attendance:manage",
  "attendance:read_team",
  "attendance:correct_own",
  // recruitment
  "recruitment:manage",
  "recruitment:feedback",
  // tax
  "tax:declare_own",
] as const;
export type Action = (typeof ACTIONS)[number];

const HR_ACTIONS: readonly Action[] = [
  "users:manage",
  "audit:read",
  "employees:manage",
  "employees:read_team",
  "profile:read_own",
  "vault:read",
  "vault:write",
  "salary:read",
  "salary:write",
  "payroll:draft",
  "payroll:lock",
  "payroll:filings",
  "payslip:read_own",
  "leave:manage_policies",
  "leave:approve",
  "leave:request_own",
  "attendance:manage",
  "attendance:read_team",
  "attendance:correct_own",
  "recruitment:manage",
  "recruitment:feedback",
  "tax:declare_own",
];

// Managers: team workflows only. Deliberately no vault:*, salary:*, payroll:*.
const MANAGER_ACTIONS: readonly Action[] = [
  "employees:read_team",
  "profile:read_own",
  "leave:approve",
  "leave:request_own",
  "attendance:read_team",
  "attendance:correct_own",
  "recruitment:feedback",
  "payslip:read_own",
  "tax:declare_own",
];

const EMPLOYEE_ACTIONS: readonly Action[] = [
  "profile:read_own",
  "payslip:read_own",
  "leave:request_own",
  "attendance:correct_own",
  "tax:declare_own",
];

const MATRIX: Record<Role, ReadonlySet<Action>> = {
  owner: new Set(ACTIONS),
  hr: new Set(HR_ACTIONS),
  manager: new Set(MANAGER_ACTIONS),
  employee: new Set(EMPLOYEE_ACTIONS),
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[role]?.has(action) ?? false;
}

export const rbac = { can };
