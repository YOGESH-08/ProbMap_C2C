import type { Category, Role, Severity, Status, VolunteerStatus } from "./domain.ts";
import type { PriorityBreakdown } from "./priority.ts";

export interface District {
  id: number;
  name: string;
  lat: number;
  lng: number;
}

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  districtId: number | null;
  points: number;
  volunteerStatus: VolunteerStatus;
}

export interface IssueSummary {
  id: string;
  ref: string;
  title: string;
  category: Category;
  severity: Severity;
  status: Status;
  lat: number;
  lng: number;
  districtId: number;
  districtName: string;
  /** null until faces have been blurred; the original is never served. */
  photoUrl: string | null;
  supporters: number;
  priority: number;
  dueAt: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface IssueEvent {
  id: string;
  type: "created" | "status" | "merged" | "claim" | "ai";
  fromStatus: Status | null;
  toStatus: Status | null;
  note: string | null;
  actor: string | null;
  createdAt: string;
}

export interface IssueComment {
  id: string;
  author: string;
  isStaff: boolean;
  body: string;
  createdAt: string;
}

export interface SimilarIssue extends IssueSummary {
  distanceM: number;
  similarity: number;
}

export interface IssueDetail extends IssueSummary {
  description: string;
  version: number;
  reporter: string;
  reporterEmail: string | null;
  isMine: boolean;
  supportedByMe: boolean;
  duplicateOf: { id: string; ref: string } | null;
  aiStatus: "pending" | "done" | "failed";
  aiCategory: Category | null;
  aiConfidence: number | null;
  priorityBreakdown: PriorityBreakdown;
  hasOpenClaim: boolean;
  events: IssueEvent[];
  comments: IssueComment[];
}

export interface AssistResult {
  available: boolean;
  district: District | null;
  /** null when the model abstains: the photo is unlike anything it was trained on. */
  suggestion: { category: Category; confidence: number } | null;
  scores: { category: Category; confidence: number }[];
  duplicates: SimilarIssue[];
}

export interface AskResult {
  answer: string;
  /** "facts" is assembled from the query itself; "model" was written by the LLM from the same facts. */
  writtenBy: "facts" | "model";
  /** The filters the question was read as, so a misreading is visible. */
  understoodAs: string[];
  total: number;
  /** Answers cite these as [1], [2] and so on. */
  sources: IssueSummary[];
  /** An LLM is configured, so a fuller answer can be requested. */
  canElaborate: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Claim {
  id: string;
  issue: IssueSummary;
  volunteer: string;
  message: string;
  proofUrl: string | null;
  status: "submitted" | "approved" | "rejected";
  createdAt: string;
}

export interface Person {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  districtName: string | null;
  points: number;
  volunteerStatus: VolunteerStatus;
  createdAt: string;
}

export interface Stats {
  open: number;
  overdue: number;
  resolved30d: number;
  medianResolutionHours: number | null;
  slaHitRate: number | null;
  byStatus: { status: Status; count: number }[];
  byCategory: { category: Category; open: number; resolved: number }[];
  daily: { day: string; reported: number; resolved: number }[];
}

export interface Hotspot {
  id: number;
  lat: number;
  lng: number;
  count: number;
  radiusM: number;
  topCategory: Category;
}

export interface Notification {
  id: string;
  issueId: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface AppConfig {
  districts: District[];
  demoAccounts: { label: string; email: string; password: string }[];
}

export interface Scorecard {
  districtId: number;
  name: string;
  open: number;
  overdue: number;
  closed: number;
  /** null while the district has fewer than MIN_SCORECARD_SAMPLE resolved reports. */
  onTimeRate: number | null;
  medianHours: number | null;
}

export interface Leader {
  id: string;
  name: string;
  points: number;
  districtName: string | null;
}
