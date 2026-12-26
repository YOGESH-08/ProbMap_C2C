/**
 * Category colours follow the paint codes survey crews spray on streets to mark
 * buried utilities: red = electric, blue = potable water, green = sewer, and so on.
 * `slaHours` is the resolution target at medium severity.
 */
export const CATEGORIES = {
  pothole: { label: "Pothole", color: "#D9480F", slaHours: 72 },
  road_damage: { label: "Road damage", color: "#8A5A2B", slaHours: 168 },
  road_sign: { label: "Road sign", color: "#B98900", slaHours: 96 },
  garbage: { label: "Garbage", color: "#6B7A12", slaHours: 48 },
  vandalism: { label: "Vandalism", color: "#8E3FBF", slaHours: 240 },
  street_light: { label: "Street light", color: "#D11A2A", slaHours: 72 },
  water_leak: { label: "Water leak", color: "#1769D2", slaHours: 24 },
  drainage: { label: "Drainage", color: "#14804A", slaHours: 48 },
  other: { label: "Other", color: "#5B6470", slaHours: 168 },
} as const;

export type Category = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as [Category, ...Category[]];

export const SEVERITIES = ["low", "medium", "high"] as const;
export type Severity = (typeof SEVERITIES)[number];
const SLA_MULTIPLIER: Record<Severity, number> = { low: 2, medium: 1, high: 0.5 };

export const slaHours = (category: Category, severity: Severity) =>
  CATEGORIES[category].slaHours * SLA_MULTIPLIER[severity];

export const STATUSES = ["reported", "acknowledged", "in_progress", "resolved", "rejected"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABELS: Record<Status, string> = {
  reported: "Reported",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  resolved: "Resolved",
  rejected: "Rejected",
};
export const OPEN_STATUSES = ["reported", "acknowledged", "in_progress"] as const;
export const isOpen = (status: Status) => (OPEN_STATUSES as readonly Status[]).includes(status);

/** The issue lifecycle. The API rejects anything not listed here. */
export const TRANSITIONS: Record<Status, readonly Status[]> = {
  reported: ["acknowledged", "in_progress", "resolved", "rejected"],
  acknowledged: ["in_progress", "resolved", "rejected"],
  in_progress: ["resolved", "acknowledged"],
  resolved: ["in_progress"],
  rejected: ["reported"],
};
export const canTransition = (from: Status, to: Status) => TRANSITIONS[from].includes(to);

export const ROLES = ["citizen", "admin", "superadmin"] as const;
export type Role = (typeof ROLES)[number];
export const VOLUNTEER_STATUSES = ["none", "pending", "approved", "rejected"] as const;
export type VolunteerStatus = (typeof VOLUNTEER_STATUSES)[number];

export const CLAIM_POINTS = 10;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/** Distinct residents, besides the reporter, needed before a report counts as community verified. */
export const VERIFY_AT = 5;
/** Below this many closed reports a district's rates are withheld: too few to be fair. */
export const MIN_SCORECARD_SAMPLE = 10;
