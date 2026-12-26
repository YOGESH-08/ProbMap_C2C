import { Router } from "express";
import {
  assistSchema,
  commentSchema,
  createIssueSchema,
  idParam,
  listIssuesSchema,
  mergeSchema,
  updateStatusSchema,
  type AssistResult,
} from "@fixmyjilla/shared";
import { limit } from "../lib/limits.ts";
import { log } from "../lib/log.ts";
import { ml } from "../lib/ml.ts";
import { route } from "../lib/route.ts";
import * as issues from "./issues.service.ts";

export const issueRoutes = Router();
const tag = "Issues";

route(issueRoutes, { method: "get", path: "/issues", tag, access: "public", summary: "List or search reports", query: listIssuesSchema }, ({ query, user }) =>
  issues.listIssues(query, user),
);
route(issueRoutes, { method: "get", path: "/issues/map", tag, access: "public", summary: "Lightweight points for the map" }, () => issues.mapPoints());
route(
  issueRoutes,
  { method: "post", path: "/issues", tag, access: "user", summary: "File a report", body: createIssueSchema, photo: true, status: 201, use: [limit("report", 20, 60)] },
  ({ user, body, photo }) => issues.createIssue(user, body, photo),
);
route(
  issueRoutes,
  { method: "post", path: "/issues/assist", tag, access: "user", summary: "Suggest a category and find likely duplicates", body: assistSchema, photo: true, use: [limit("assist", 40, 60)] },
  async ({ body, photo }): Promise<AssistResult> => {
    const district = await issues.districtAt(body.lat, body.lng);
    try {
      const { scores, accepted, embedding } = await ml.analyze(photo);
      return {
        available: true,
        district,
        suggestion: accepted ? scores[0]! : null,
        scores: scores.slice(0, 3),
        duplicates: await issues.findSimilar({ ...body, embedding }),
      };
    } catch (err) {
      // Reporting must work without the model, and must never show an invented answer.
      log.warn({ err }, "assist unavailable");
      return { available: false, district, suggestion: null, scores: [], duplicates: [] };
    }
  },
);
route(issueRoutes, { method: "get", path: "/issues/:id", tag, access: "public", summary: "Full report with timeline", params: idParam }, ({ params, user }) =>
  issues.getIssue(params.id, user),
);
route(issueRoutes, { method: "delete", path: "/issues/:id", tag, access: "user", summary: "Withdraw your own report", params: idParam }, ({ params, user }) =>
  issues.deleteIssue(user, params.id),
);
route(issueRoutes, { method: "get", path: "/issues/:id/similar", tag, access: "admin", summary: "Likely duplicates nearby", params: idParam }, ({ params }) =>
  issues.similarTo(params.id),
);
route(issueRoutes, { method: "post", path: "/issues/:id/support", tag, access: "user", summary: "Confirm you have seen this too", params: idParam }, ({ params, user }) =>
  issues.setSupport(user, params.id, true),
);
route(issueRoutes, { method: "delete", path: "/issues/:id/support", tag, access: "user", summary: "Withdraw your confirmation", params: idParam }, ({ params, user }) =>
  issues.setSupport(user, params.id, false),
);
route(
  issueRoutes,
  { method: "post", path: "/issues/:id/comments", tag, access: "user", summary: "Comment", params: idParam, body: commentSchema, use: [limit("comment", 30, 10)] },
  ({ params, user, body }) => issues.addComment(user, params.id, body.body),
);
route(
  issueRoutes,
  { method: "patch", path: "/issues/:id/status", tag, access: "admin", summary: "Move a report through its lifecycle", params: idParam, body: updateStatusSchema },
  ({ params, user, body }) => issues.updateStatus(user, params.id, body),
);
route(
  issueRoutes,
  { method: "post", path: "/issues/:id/merge", tag, access: "admin", summary: "Merge a duplicate into another report", params: idParam, body: mergeSchema },
  ({ params, user, body }) => issues.merge(user, params.id, body.duplicateOf),
);
