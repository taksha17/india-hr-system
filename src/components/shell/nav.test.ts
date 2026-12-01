import { describe, expect, it } from "vitest";
import { navItemsFor } from "./nav";

describe("navItemsFor", () => {
  it("hides Pay and Settings from employee", () => {
    const hrefs = navItemsFor("employee").map((i) => i.href);
    expect(hrefs).not.toContain("/payroll");
    expect(hrefs).not.toContain("/filings");
    expect(hrefs).not.toContain("/settings");
    expect(hrefs).toContain("/me");
  });

  it("shows Pay and Settings for owner", () => {
    const hrefs = navItemsFor("owner").map((i) => i.href);
    expect(hrefs).toEqual(
      expect.arrayContaining(["/employees", "/payroll", "/filings", "/settings", "/me"]),
    );
  });
});
