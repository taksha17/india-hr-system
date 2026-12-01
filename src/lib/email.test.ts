import { afterEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ sendMail: vi.fn(), createTransport: vi.fn() }));
vi.mock("nodemailer", () => ({
  default: { createTransport: sent.createTransport },
  createTransport: sent.createTransport,
}));

import { EmailSendError, sendMail } from "./email";

afterEach(() => {
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  sent.sendMail.mockReset();
  sent.createTransport.mockReset();
  vi.restoreAllMocks();
});

describe("sendMail", () => {
  it("is a logging no-op without SMTP_HOST", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await sendMail({ to: "a@b.co", subject: "Hi", text: "x" });
    expect(sent.createTransport).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalled();
  });

  it("sends through nodemailer when SMTP_HOST is set", async () => {
    process.env.SMTP_HOST = "smtp.test";
    process.env.SMTP_PORT = "465";
    sent.createTransport.mockReturnValue({ sendMail: sent.sendMail.mockResolvedValue({}) });
    await sendMail({ to: "a@b.co", subject: "Hi", text: "x" });
    expect(sent.createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: "smtp.test", port: 465, secure: true }));
    expect(sent.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "a@b.co", subject: "Hi", text: "x" }));
  });

  it("wraps transport failures in EmailSendError", async () => {
    process.env.SMTP_HOST = "smtp.test";
    vi.spyOn(console, "error").mockImplementation(() => {});
    sent.createTransport.mockReturnValue({ sendMail: sent.sendMail.mockRejectedValue(new Error("boom")) });
    await expect(sendMail({ to: "a@b.co", subject: "Hi", text: "x" })).rejects.toBeInstanceOf(EmailSendError);
  });
});
