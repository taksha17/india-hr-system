import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = vi.hoisted(() => ({
  results: [] as unknown[],
  calls: [] as { method: string; args: unknown[] }[],
}));
const mail = vi.hoisted(() => ({ sendMail: vi.fn() }));

vi.mock("@/lib/db/client", async () => {
  const schema = await import("@/lib/db/schema");
  const { makeFakeClient } = await import("./test-db");
  const client = makeFakeClient(dbState);
  return { getDb: () => client, schema };
});
vi.mock("@/lib/email", () => mail);

import { RecruitmentAccessError, RecruitmentValidationError } from "./openings";
import {
  advanceStage,
  ApplicationNotFoundError,
  InvalidStageTransitionError,
  recordInterview,
  sendOffer,
} from "./pipeline";

const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const hr = { id: USER, role: "hr" as const };
const owner = { id: USER, role: "owner" as const };
const manager = { id: USER, role: "manager" as const };
const employee = { id: USER, role: "employee" as const };

const methods = () => dbState.calls.map((c) => c.method);
const inserted = () => dbState.calls.filter((c) => c.method === "values").map((c) => c.args[0] as Record<string, unknown>);
const updated = () => dbState.calls.filter((c) => c.method === "set").map((c) => c.args[0] as Record<string, unknown>);

beforeEach(() => {
  dbState.results = [];
  dbState.calls = [];
  mail.sendMail.mockReset();
  mail.sendMail.mockResolvedValue(undefined);
});

describe("advanceStage", () => {
  it("moves applied -> screening and audits", async () => {
    dbState.results = [[{ id: APP, stage: "applied" }], [{ id: APP, stage: "screening" }]];
    const out = await advanceStage(APP, "screening", hr);
    expect(out).toEqual({ id: APP, stage: "screening" });
    expect(updated()[0]).toMatchObject({ stage: "screening" });
    expect(inserted().some((v) => v.action === "application:stage")).toBe(true);
  });

  it("locks the application row before checking the stage", async () => {
    dbState.results = [[{ id: APP, stage: "applied" }], [{ id: APP, stage: "screening" }]];
    await advanceStage(APP, "screening", hr);
    expect(methods().indexOf("for")).toBeGreaterThan(-1);
    expect(methods().indexOf("for")).toBeLessThan(methods().indexOf("update"));
  });

  it("allows skipping ahead (screening -> interview) and rejecting from any open stage", async () => {
    for (const [from, to] of [["screening", "interview"], ["applied", "rejected"], ["offer", "rejected"]] as const) {
      dbState.results = [[{ id: APP, stage: from }], [{ id: APP, stage: to }]];
      await expect(advanceStage(APP, to, owner)).resolves.toEqual({ id: APP, stage: to });
    }
  });

  it("rejected is terminal: cannot advance, and nothing is written", async () => {
    dbState.results = [[{ id: APP, stage: "rejected" }]];
    await expect(advanceStage(APP, "screening", hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
    expect(methods()).not.toContain("update");
  });

  it("hired is terminal too (cannot be rejected or moved)", async () => {
    for (const to of ["rejected", "interview"] as const) {
      dbState.results = [[{ id: APP, stage: "hired" }]];
      await expect(advanceStage(APP, to, hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
    }
    expect(methods()).not.toContain("update");
  });

  it("cannot move backwards or stay in place", async () => {
    dbState.results = [[{ id: APP, stage: "interview" }]];
    await expect(advanceStage(APP, "screening", hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
    dbState.results = [[{ id: APP, stage: "interview" }]];
    await expect(advanceStage(APP, "interview", hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
  });

  it("offer and hired are only reachable via sendOffer / hire", async () => {
    await expect(advanceStage(APP, "offer", hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    await expect(advanceStage(APP, "hired", hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    expect(dbState.calls).toHaveLength(0);
  });

  it("rejects unknown stages and unknown applications", async () => {
    await expect(advanceStage(APP, "bogus", hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    dbState.results = [[]];
    await expect(advanceStage(APP, "screening", hr)).rejects.toBeInstanceOf(ApplicationNotFoundError);
  });

  it.each([manager, employee])("denies $role before touching the db", async (actor) => {
    await expect(advanceStage(APP, "screening", actor)).rejects.toBeInstanceOf(RecruitmentAccessError);
    expect(dbState.calls).toHaveLength(0);
  });
});

describe("recordInterview", () => {
  const base = { applicationId: APP, interviewerId: USER, scheduledAt: "2026-12-05T10:00:00Z" };
  const row = { id: "int-1", applicationId: APP, interviewerId: USER };

  it("lets a manager record feedback as themselves", async () => {
    dbState.results = [[{ id: APP, stage: "interview" }], [{ id: USER, active: true }], [row]];
    const out = await recordInterview({ ...base, feedback: "Strong", rating: 4 }, manager);
    expect(out).toEqual(row);
    expect(inserted()[0]).toMatchObject({
      applicationId: APP,
      interviewerId: USER,
      feedback: "Strong",
      rating: 4,
      scheduledAt: new Date("2026-12-05T10:00:00Z"),
    });
  });

  it("does not let a manager record feedback on behalf of someone else", async () => {
    await expect(recordInterview({ ...base, interviewerId: OTHER }, manager)).rejects.toBeInstanceOf(
      RecruitmentAccessError,
    );
    expect(dbState.calls).toHaveLength(0);
  });

  it("lets HR schedule an interview for another user, without feedback", async () => {
    dbState.results = [[{ id: APP, stage: "screening" }], [{ id: OTHER, active: true }], [row]];
    await recordInterview({ ...base, interviewerId: OTHER }, hr);
    expect(inserted()[0]).toMatchObject({ interviewerId: OTHER, feedback: null, rating: null });
  });

  it("denies employees", async () => {
    await expect(recordInterview(base, employee)).rejects.toBeInstanceOf(RecruitmentAccessError);
  });

  it("validates rating range and date", async () => {
    await expect(recordInterview({ ...base, rating: 6 }, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    await expect(recordInterview({ ...base, rating: 0 }, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    await expect(recordInterview({ ...base, scheduledAt: "soon" }, hr)).rejects.toBeInstanceOf(
      RecruitmentValidationError,
    );
  });

  it("refuses interviews on terminal applications", async () => {
    dbState.results = [[{ id: APP, stage: "rejected" }]];
    await expect(recordInterview(base, hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
    expect(inserted().some((v) => v.interviewerId)).toBe(false);
  });

  it("refuses an unknown or inactive interviewer", async () => {
    dbState.results = [[{ id: APP, stage: "interview" }], []];
    await expect(recordInterview(base, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    dbState.results = [[{ id: APP, stage: "interview" }], [{ id: USER, active: false }]];
    await expect(recordInterview(base, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
  });
});

describe("sendOffer", () => {
  const terms = { designation: "SRE", annualCtc: 1200000, joinDate: "2027-01-10", workState: "KA" as const };
  const application = { id: APP, name: "Asha Rao", email: "asha@example.com", stage: "interview", openingTitle: "SRE" };

  it("emails the candidate, stores the offer, and sets stage offer", async () => {
    dbState.results = [[application], [{ id: "offer-1" }]];
    const out = await sendOffer(APP, terms, hr);
    expect(out).toMatchObject({ applicationId: APP, stage: "offer" });
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
    const sent = mail.sendMail.mock.calls[0][0];
    expect(sent.to).toBe("asha@example.com");
    expect(sent.text).toContain("SRE");
    expect(sent.text).toContain("1200000.00");
    expect(sent.text).toContain("2027-01-10");
    expect(inserted()[0]).toMatchObject({
      applicationId: APP,
      designation: "SRE",
      annualCtc: "1200000.00",
      joinDate: "2027-01-10",
      workState: "KA",
      sentBy: USER,
    });
    expect(updated()[0]).toMatchObject({ stage: "offer" });
  });

  it("sends the email only after the db transaction has finished", async () => {
    dbState.results = [[application], [{ id: "offer-1" }]];
    mail.sendMail.mockImplementation(async () => {
      expect(methods()).toContain("update");
    });
    await sendOffer(APP, terms, hr);
    expect(mail.sendMail).toHaveBeenCalled();
  });

  it("can be re-sent while already at the offer stage", async () => {
    dbState.results = [[{ ...application, stage: "offer" }], [{ id: "offer-2" }]];
    await expect(sendOffer(APP, terms, hr)).resolves.toMatchObject({ stage: "offer" });
    expect(mail.sendMail).toHaveBeenCalledTimes(1);
  });

  it.each(["applied", "hired", "rejected"])("refuses from stage %s and sends nothing", async (stage) => {
    dbState.results = [[{ ...application, stage }]];
    await expect(sendOffer(APP, terms, hr)).rejects.toBeInstanceOf(InvalidStageTransitionError);
    expect(mail.sendMail).not.toHaveBeenCalled();
    expect(inserted().some((v) => v.designation)).toBe(false);
  });

  it("denies managers (offers hold pay) and never touches the db", async () => {
    await expect(sendOffer(APP, terms, manager)).rejects.toBeInstanceOf(RecruitmentAccessError);
    expect(dbState.calls).toHaveLength(0);
    expect(mail.sendMail).not.toHaveBeenCalled();
  });

  it("validates terms", async () => {
    for (const bad of [
      { ...terms, annualCtc: 0 },
      { ...terms, annualCtc: "lots" },
      { ...terms, joinDate: "10/01/2027" },
      { ...terms, workState: "XX" },
      { ...terms, designation: "" },
      { ...terms, extra: 1 },
    ]) {
      await expect(sendOffer(APP, bad as typeof terms, hr)).rejects.toBeInstanceOf(RecruitmentValidationError);
    }
    expect(dbState.calls).toHaveLength(0);
  });

  it("surfaces an email failure but keeps the recorded offer so it can be re-sent", async () => {
    dbState.results = [[application], [{ id: "offer-1" }]];
    mail.sendMail.mockRejectedValue(new Error("smtp down"));
    await expect(sendOffer(APP, terms, hr)).rejects.toThrow("smtp down");
    expect(updated()[0]).toMatchObject({ stage: "offer" });
  });
});
