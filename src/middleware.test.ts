import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { middleware } from "./middleware";

const call = (path: string) => middleware(new NextRequest(`http://localhost${path}`));
const isPassThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

describe("middleware public allowlist", () => {
  it.each([
    "/careers",
    "/careers/sre-1a2b3c",
    "/api/careers/sre-1a2b3c/apply",
    "/login",
    "/setup",
    "/invite/abc",
    "/api/invite/abc",
    "/api/settings/company/logo",
  ])("lets %s through without a session", (p) => expect(isPassThrough(call(p))).toBe(true));

  it.each(["/recruitment", "/employees", "/api/openings", "/api/employees", "/careersx", "/api/careersx/apply"])(
    "still gates %s",
    (p) => expect(isPassThrough(call(p))).toBe(false),
  );

  it("returns 401 JSON for gated api paths and redirects pages to /login", async () => {
    expect(call("/api/openings").status).toBe(401);
    const page = call("/recruitment");
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toContain("/login");
  });
});
