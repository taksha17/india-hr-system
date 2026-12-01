export const ATTENDANCE_STATUSES = [
  "present",
  "absent",
  "half_day",
  "leave",
  "holiday",
  "weekly_off",
  "on_duty",
] as const;

export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export type AttendanceCsvRow = {
  employeeCode: string;
  date: string;
  status: AttendanceStatus;
};

export type AttendanceCsvError = { line: number; message: string };

export type ParseAttendanceCsvResult = {
  rows: AttendanceCsvRow[];
  errors: AttendanceCsvError[];
};

const STATUS_SET = new Set<string>(ATTENDANCE_STATUSES);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parses attendance CSV (`employee_code,date,status`). Invalid data rows are
 * collected as errors; valid rows continue. Header problems abort with no rows.
 */
export function parseAttendanceCsv(content: string): ParseAttendanceCsvResult {
  const text = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n");
  while (lines.length && lines[lines.length - 1] === "") lines.pop();

  if (lines.length === 0) {
    return { rows: [], errors: [{ line: 1, message: "CSV is empty" }] };
  }

  const headerCells = splitCsvLine(lines[0]!).map((h) => h.trim().toLowerCase());
  const required = ["employee_code", "date", "status"] as const;
  for (const col of required) {
    if (!headerCells.includes(col)) {
      return {
        rows: [],
        errors: [{ line: 1, message: `Missing required column: ${col}` }],
      };
    }
  }
  const idx = {
    employee_code: headerCells.indexOf("employee_code"),
    date: headerCells.indexOf("date"),
    status: headerCells.indexOf("status"),
  };

  const rows: AttendanceCsvRow[] = [];
  const errors: AttendanceCsvError[] = [];

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i]!;
    if (raw.trim() === "") continue;
    const cells = splitCsvLine(raw);
    const employeeCode = (cells[idx.employee_code] ?? "").trim();
    const date = (cells[idx.date] ?? "").trim();
    const statusRaw = (cells[idx.status] ?? "").trim().toLowerCase();

    if (!employeeCode) {
      errors.push({ line: lineNo, message: "employee_code is required" });
      continue;
    }
    if (!isRealDate(date)) {
      errors.push({ line: lineNo, message: "date must be a real YYYY-MM-DD calendar date" });
      continue;
    }
    if (!STATUS_SET.has(statusRaw)) {
      errors.push({
        line: lineNo,
        message: `status must be one of: ${ATTENDANCE_STATUSES.join(", ")}`,
      });
      continue;
    }

    rows.push({
      employeeCode,
      date,
      status: statusRaw as AttendanceStatus,
    });
  }

  return { rows, errors };
}
