import PDFDocument from "pdfkit";

export type Form16PdfInput = {
  companyName: string;
  companyPan: string | null;
  companyTan: string | null;
  financialYearLabel: string;
  employeeCode: string;
  employeeName: string;
  employeePan: string | null;
  yearMonth: string;
  /** TDS deducted in this run (snapshot); full FY roll-up is Task 12+. */
  tdsAmount: number;
  netPay: string;
};

/** Minimal Form 16 Part B style PDF from a locked run snapshot. */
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
  doc.text(`Period covered (this run): ${input.yearMonth}`);
  doc.text(`TDS for period: ₹ ${input.tdsAmount.toFixed(2)}`);
  doc.text(`Net pay (snapshot): ₹ ${input.netPay}`);
  doc.moveDown();
  doc.fontSize(8).fillColor("#555").text(
    "This is a system-generated summary from the locked payroll snapshot. " +
      "Full FY Form 16 consolidation is available from the filings hub when requested.",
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
