import type { IssueSummary } from "@fixmyjilla/shared";
import { sql } from "../lib/db.ts";
import { photoUrl } from "../lib/photos.ts";

export const issueColumns = sql`
  i.id, i.ref, i.title, i.category, i.severity, i.status,
  ST_Y(i.location::geometry) AS lat, ST_X(i.location::geometry) AS lng,
  i.district_id, d.name AS district_name, i.photo_key, i.photo_ready,
  i.supporters, i.priority, i.due_at, i.created_at, i.resolved_at`;

export type IssueRow = Omit<IssueSummary, "photoUrl"> & { photoKey: string; photoReady: boolean };

export function toSummary<T extends IssueRow>(row: T) {
  const { photoKey, photoReady, ...rest } = row;
  return { ...rest, photoUrl: photoUrl(photoKey, photoReady) };
}

export const point = (lat: number, lng: number) => sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;
export const OPEN = sql`('reported', 'acknowledged', 'in_progress')`;
