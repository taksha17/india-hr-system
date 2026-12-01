import { describe, expect, it } from "vitest";
import { ACTIONS, ROLES, can } from "./rbac";

describe("rbac.can", () => {
  it("owner can do everything", () => {
    for (const action of ACTIONS) expect(can("owner", action)).toBe(true);
  });

  it("manager cannot read the vault or lock payroll", () => {
    expect(can("manager", "vault:read")).toBe(false);
    expect(can("manager", "payroll:lock")).toBe(false);
  });

  it("manager never gets salary, bank or payroll data", () => {
    for (const action of ACTIONS) {
      if (action.startsWith("vault:") || action.startsWith("payroll:") || action.startsWith("salary:")) {
        expect(can("manager", action), action).toBe(false);
      }
    }
  });

  it("manager keeps own payslip but cannot see others' salary, vault or lock payroll", () => {
    expect(can("manager", "payslip:read_own")).toBe(true);
    expect(can("manager", "vault:read")).toBe(false);
    expect(can("manager", "salary:read")).toBe(false);
    expect(can("manager", "salary:write")).toBe(false);
    expect(can("manager", "payroll:lock")).toBe(false);
  });

  it("manager keeps team workflows", () => {
    expect(can("manager", "leave:approve")).toBe(true);
    expect(can("manager", "attendance:read_team")).toBe(true);
  });

  it("hr can lock payroll and read the vault", () => {
    expect(can("hr", "payroll:lock")).toBe(true);
    expect(can("hr", "vault:read")).toBe(true);
  });

  it("hr cannot change company settings; owner can", () => {
    expect(can("hr", "company:manage")).toBe(false);
    expect(can("owner", "company:manage")).toBe(true);
  });

  it("employee only gets self-service", () => {
    expect(can("employee", "profile:read_own")).toBe(true);
    expect(can("employee", "payslip:read_own")).toBe(true);
    expect(can("employee", "vault:read")).toBe(false);
    expect(can("employee", "payroll:lock")).toBe(false);
    expect(can("employee", "employees:manage")).toBe(false);
  });

  it("denies unknown roles and actions", () => {
    // @ts-expect-error invalid role
    expect(can("intruder", "vault:read")).toBe(false);
    // @ts-expect-error invalid action
    expect(can("owner", "nonexistent:thing")).toBe(false);
  });

  it("exposes exactly the four roles", () => {
    expect([...ROLES]).toEqual(["owner", "hr", "manager", "employee"]);
  });
});
