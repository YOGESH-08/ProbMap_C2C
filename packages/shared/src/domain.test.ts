import { describe, expect, it } from "vitest";
import { STATUSES, TRANSITIONS, canTransition, priorityScore, slaHours } from "./index.ts";

describe("issue lifecycle", () => {
  it("never allows a status to transition to itself", () => {
    for (const s of STATUSES) expect(canTransition(s, s)).toBe(false);
  });
  it("lets every status be left, so no issue can get stuck", () => {
    for (const s of STATUSES) expect(TRANSITIONS[s].length).toBeGreaterThan(0);
  });
  it("does not let a rejected issue jump straight to resolved", () => {
    expect(canTransition("rejected", "resolved")).toBe(false);
  });
});

describe("priorityScore", () => {
  const base = { severity: "medium", supporters: 0, nearbyOpen: 0, ageHours: 0, slaHours: 72 } as const;
  it("is the sum of its parts and never exceeds 100", () => {
    const max = priorityScore({ severity: "high", supporters: 1e6, nearbyOpen: 99, ageHours: 1e6, slaHours: 1 });
    expect(max.total).toBe(100);
    expect(max.severity + max.support + max.urgency + max.density).toBe(100);
  });
  it("has diminishing returns on support", () => {
    const at = (n: number) => priorityScore({ ...base, supporters: n }).support;
    expect(at(7) - at(1)).toBeGreaterThan(at(37) - at(31));
  });
  it("rises as the deadline approaches", () => {
    expect(priorityScore({ ...base, ageHours: 60 }).total).toBeGreaterThan(priorityScore({ ...base, ageHours: 6 }).total);
  });
});

it("halves the deadline for high severity", () => {
  expect(slaHours("pothole", "high")).toBe(36);
});
