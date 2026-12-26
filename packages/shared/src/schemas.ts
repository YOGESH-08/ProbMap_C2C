import { z } from "zod";
import { CATEGORY_KEYS, SEVERITIES, STATUSES, VOLUNTEER_STATUSES } from "./domain.ts";

// Zod otherwise probes for `new Function`, which the site's Content-Security-Policy blocks and logs.
z.config({ jitless: true });

const password = z.string().min(10, "Use at least 10 characters").max(128);
const email = z.email().max(254).transform((v) => v.toLowerCase());
export const latitude = z.coerce.number().min(-90).max(90);
export const longitude = z.coerce.number().min(-180).max(180);

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your name").max(80),
  email,
  password,
});
export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });

export const createIssueSchema = z.object({
  title: z.string().trim().min(5, "Use at least 5 characters").max(100),
  description: z.string().trim().min(10, "Use at least 10 characters").max(2000),
  category: z.enum(CATEGORY_KEYS),
  severity: z.enum(SEVERITIES),
  lat: latitude,
  lng: longitude,
  /** Generated once per form, so a retried submit cannot create a second report. */
  clientRequestId: z.uuid(),
});
export const assistSchema = z.object({ lat: latitude, lng: longitude });

export const listIssuesSchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum([...STATUSES, "open"]).optional(),
  category: z.enum(CATEGORY_KEYS).optional(),
  districtId: z.coerce.number().int().positive().optional(),
  mine: z.stringbool().optional(),
  overdue: z.stringbool().optional(),
  sort: z.enum(["priority", "newest", "supported"]).default("newest"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const askSchema = z.object({ question: z.string().trim().min(3, "Ask a longer question").max(300) });

export const updateStatusSchema = z.object({
  status: z.enum(STATUSES),
  note: z.string().trim().max(1000).optional(),
  /** Version the admin was looking at. A stale one is answered with 409. */
  version: z.number().int().positive(),
});
export const mergeSchema = z.object({ duplicateOf: z.uuid() });
export const commentSchema = z.object({ body: z.string().trim().min(1).max(1000) });
export const volunteerRequestSchema = z.object({ districtId: z.number().int().positive() });
export const volunteerReviewSchema = z.object({ status: z.enum(["approved", "rejected"]) });
export const volunteerListSchema = z.object({ status: z.enum(VOLUNTEER_STATUSES).default("pending") });
export const claimSchema = z.object({ message: z.string().trim().min(5).max(1000) });
export const claimReviewSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(1000).optional(),
});
export const createStaffSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email,
  password,
  districtId: z.number().int().positive(),
});
export const idParam = z.object({ id: z.uuid() });

export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
export type CreateIssueInput = z.input<typeof createIssueSchema>;
export type ListIssuesInput = z.input<typeof listIssuesSchema>;
