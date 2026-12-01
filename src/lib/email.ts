export type Mail = { to: string; subject: string; text: string };

export class EmailSendError extends Error {
  readonly status = 502;
  constructor(message = "Could not send email") {
    super(message);
    this.name = "EmailSendError";
  }
}

/** True when SMTP is configured (SMTP_HOST set); otherwise mails are logged, not sent. */
export function smtpConfigured(): boolean {
  return !!process.env.SMTP_HOST;
}

/**
 * Sends one plain-text mail with Nodemailer. Config: SMTP_HOST, SMTP_PORT
 * (default 587), SMTP_USER/SMTP_PASS (optional), SMTP_FROM (default
 * "no-reply@localhost"). If SMTP_HOST is unset this is a logging no-op, so dev
 * and tests never need a mail server (tests can `vi.mock("@/lib/email")` or
 * spy on `sendMail`).
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (!smtpConfigured()) {
    console.info(`[email:stub] SMTP_HOST not set; not sending "${mail.subject}" to ${mail.to}`);
    return;
  }
  try {
    const mod = await import("nodemailer");
    const nodemailer = mod.default ?? mod;
    const port = Number(process.env.SMTP_PORT || 587);
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM || "no-reply@localhost",
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
  } catch (err) {
    console.error("email send failed", err);
    throw new EmailSendError();
  }
}
