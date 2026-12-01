import { describe, expect, it } from "vitest";
import { parseAttendanceCsv } from "./csv";

describe("parseAttendanceCsv", () => {
  it("collects a bad row as an error without aborting the rest of the file", () => {
    const csv = [
      "employee_code,date,status",
      "EMP-0001,2026-06-01,present",
      "EMP-0002,not-a-date,present",
      "EMP-0003,2026-06-03,half_day",
      "EMP-0004,2026-06-04,bogus_status",
    ].join("\n");

    const result = parseAttendanceCsv(csv);

    expect(result.rows).toEqual([
      { employeeCode: "EMP-0001", date: "2026-06-01", status: "present" },
      { employeeCode: "EMP-0003", date: "2026-06-03", status: "half_day" },
    ]);
    expect(result.errors).toEqual([
      { line: 3, message: expect.stringMatching(/date/i) },
      { line: 5, message: expect.stringMatching(/status/i) },
    ]);
  });

  it("rejects a missing required column header", () => {
    const result = parseAttendanceCsv("employee_code,date\nEMP-0001,2026-06-01");
    expect(result.rows).toEqual([]);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]?.message).toMatch(/status/i);
  });
});
