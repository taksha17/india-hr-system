import PDFDocument from "pdfkit";
import type { PayslipLine } from "@india-hr/payroll-engine";

export type PayslipPdfInput = {
  companyName: string;
  yearMonth: string;
  employeeCode: string;
  employeeName: string;
  designation: string | null;
  workState: string;
  payableDays: string;
  netPay: string;
  lines: PayslipLine[];
};

/** Renders a single payslip PDF from a locked payroll line snapshot. */
export async function renderPayslipPdf(input: PayslipPdfInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));

  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  doc.fontSize(16).text(input.companyName, { align: "left" });
  doc.fontSize(12).text(`Payslip — ${input.yearMonth}`, { align: "left" });
  doc.moveDown();
  doc.fontSize(10);
  doc.text(`Employee: ${input.employeeCode} — ${input.employeeName}`);
  if (input.designation) doc.text(`Designation: ${input.designation}`);
  doc.text(`Work state: ${input.workState}`);
  doc.text(`Payable days: ${input.payableDays}`);
  doc.moveDown();

  doc.font("Helvetica-Bold").text("Earnings / deductions");
  doc.font("Helvetica");
  for (const line of input.lines) {
    const amt = Number(line.amount).toFixed(2);
    doc.text(`${line.code.padEnd(16)} ${line.kind.padEnd(10)} ${amt}`);
  }
  doc.moveDown();
  doc.font("Helvetica-Bold").fontSize(12).text(`Net pay: ₹ ${input.netPay}`);
  doc.end();

  return done;
}
