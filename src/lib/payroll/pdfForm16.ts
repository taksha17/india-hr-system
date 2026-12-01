import PDFDocument from "pdfkit";

export type Form16PdfInput = {
  companyName: string;
  companyPan: string | null;
  companyTan: string | null;
  financialYearLabel: string;
  employeeCode: string;
  employeeName: string;
  employeePan: string | null;
  /** Months included from locked runs, e.g. ["2026-04","2026-05"]. */
  monthsCovered: string[];
  /** Total TDS across locked runs in the FY. */
  tdsAmount: number;
  /** Sum of net pay snapshots across months (informational). */
  netPayTotal: number;
};

/** Minimal Form 16 Part B style PDF aggregated from locked FY runs. */
export async function renderForm16Pdf(input: Form16PdfInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));

  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  doc.fontSize(14).text("Form 16 (summary)", { align: "left" });
  doc.fontSize(10).text(`Financial year: ${input.financialYearLabel}`);
  doc.moveDown();
  doc.text(`Deductor: ${input.companyName}`);
  doc.text(`TAN: ${input.companyTan ?? "—"}`);
  doc.text(`PAN: ${input.companyPan ?? "—"}`);
  doc.moveDown();
  doc.text(`Employee: ${input.employeeCode} — ${input.employeeName}`);
  doc.text(`Employee PAN: ${input.employeePan ?? "—"}`);
  doc.moveDown();
  doc.text(
    `Months from locked runs: ${input.monthsCovered.length ? input.monthsCovered.join(", ") : "—"}`,
  );
  doc.text(`TDS (FY total from locked runs): ₹ ${input.tdsAmount.toFixed(2)}`);
  doc.text(`Net pay sum (snapshots): ₹ ${input.netPayTotal.toFixed(2)}`);
  doc.moveDown();
  doc
    .fontSize(8)
    .fillColor("#555")
    .text(
      "System-generated from locked payroll snapshots for the requested financial year. " +
        "Verify against books before e-filing.",
    );
  doc.end();

  return done;
}

/** Indian FY label for a calendar yearMonth given FY start month (default 4 = April). */
export function financialYearLabel(yearMonth: string, fyStartMonth = 4): string {
  const [ys, ms] = yearMonth.split("-");
  const y = Number(ys);
  const m = Number(ms);
  if (m >= fyStartMonth) return `${y}-${String(y + 1).slice(2)}`;
  return `${y - 1}-${String(y).slice(2)}`;
}

/** Calendar months (YYYY-MM) that belong to an FY label like `2026-27`. */
export function monthsInFinancialYear(fyLabel: string, fyStartMonth = 4): string[] {
  const startYear = Number(fyLabel.split("-")[0]);
  if (!Number.isFinite(startYear)) throw new Error(`Invalid FY label: ${fyLabel}`);
  const months: string[] = [];
  for (let i = 0; i < 12; i++) {
    const calMonth = ((fyStartMonth - 1 + i) % 12) + 1;
    const calYear = startYear + Math.floor((fyStartMonth - 1 + i) / 12);
    months.push(`${calYear}-${String(calMonth).padStart(2, "0")}`);
  }
  return months;
}
