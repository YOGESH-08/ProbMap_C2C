import type { Severity } from "./domain.ts";

export interface PriorityInput {
  severity: Severity;
  supporters: number;
  nearbyOpen: number;
  ageHours: number;
  slaHours: number;
}

export interface PriorityBreakdown {
  severity: number;
  support: number;
  urgency: number;
  density: number;
  total: number;
}

const SEVERITY_POINTS: Record<Severity, number> = { low: 10, medium: 25, high: 40 };
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 10) / 10;

/**
 * A deliberately simple, explainable 0-100 score. There is no labelled
 * "true priority" to learn from, so a learned model here would only be guessing;
 * a triage officer can check every point of this one.
 *
 * Support is logarithmic so a coordinated group cannot dominate the queue:
 * 1 -> 7 supporters matters far more than 101 -> 107.
 */
export function priorityScore(input: PriorityInput): PriorityBreakdown {
  const severity = SEVERITY_POINTS[input.severity];
  const support = round(25 * clamp01(Math.log2(1 + input.supporters) / 6));
  const urgency = round(20 * clamp01(input.ageHours / input.slaHours));
  const density = round(15 * clamp01(input.nearbyOpen / 5));
  return { severity, support, urgency, density, total: round(severity + support + urgency + density) };
}
