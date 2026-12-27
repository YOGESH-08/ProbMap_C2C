import type { Category } from "@fixmyjilla/shared";
import { sql } from "../lib/db.ts";
import { ml, toVector } from "../lib/ml.ts";
import { deleteOriginal, publishPhoto, readOriginal } from "../lib/photos.ts";
import { publish } from "../lib/redis.ts";

async function publishBlurred(key: string) {
  const original = await readOriginal(key);
  await publishPhoto(key, await ml.blurFaces(original));
  return original;
}

/** Safe to run twice: a finished report is skipped, and each step overwrites rather than adds. */
export async function enrichIssue(issueId: string) {
  const [issue] = await sql<{ photoKey: string }[]>`SELECT photo_key FROM issues WHERE id = ${issueId} AND ai_status <> 'done'`;
  if (!issue) return;
  const original = await publishBlurred(issue.photoKey);
  const { embedding, scores, accepted } = await ml.analyze(original);
  const top: { category: Category; confidence: number } | undefined = accepted ? scores[0] : undefined;
  await sql`
    UPDATE issues SET photo_ready = true, embedding = ${toVector(embedding)}::vector, ai_status = 'done',
      ai_category = ${top?.category ?? null}, ai_confidence = ${top?.confidence ?? null}
    WHERE id = ${issueId}`;
  await deleteOriginal(issue.photoKey);
  publish({ id: issueId, type: "enriched" });
}

export async function processProof(claimId: string) {
  const [claim] = await sql<{ proofKey: string; issueId: string }[]>`
    SELECT proof_key, issue_id FROM claims WHERE id = ${claimId} AND NOT proof_ready`;
  if (!claim) return;
  await publishBlurred(claim.proofKey);
  await sql`UPDATE claims SET proof_ready = true WHERE id = ${claimId}`;
  await deleteOriginal(claim.proofKey);
  publish({ id: claim.issueId, type: "claim" });
}
