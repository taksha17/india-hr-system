import { describe, expect, it } from "vitest";
import { prorate } from "../src/prorate";

describe("prorate", () => {
  it("returns full amount when payable days equal month working days", () => {
    expect(prorate(30000, 30, 30)).toBe(30000);
  });

  it("scales amount by payableDays / monthWorkingDays", () => {
    expect(prorate(30000, 15, 30)).toBe(15000);
  });

  it("returns 0 when payable days are 0", () => {
    expect(prorate(30000, 0, 30)).toBe(0);
  });

  it("rounds to the nearest paisa (2 decimal places)", () => {
    expect(prorate(10000, 1, 3)).toBe(3333.33);
  });
});
