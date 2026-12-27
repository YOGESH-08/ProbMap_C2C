// k6 run infra/load.js   Read-heavy mix, like residents browsing the map.
import http from "k6/http";
import { check } from "k6";

const base = `${__ENV.BASE || "http://localhost:8080"}/api/v1`;
export const options = {
  scenarios: { browse: { executor: "constant-vus", vus: 50, duration: "30s" } },
  thresholds: { http_req_failed: ["rate<0.001"], http_req_duration: ["p(95)<300"] },
};
export function setup() {
  return http.get(`${base}/issues?pageSize=50`).json("items").map((i) => i.id);
}
export default function (ids) {
  const id = ids[Math.floor(Math.random() * ids.length)];
  const res = http.batch([
    ["GET", `${base}/issues?status=open&sort=priority`],
    ["GET", `${base}/issues/map`],
    ["GET", `${base}/issues/${id}`],
    ["GET", `${base}/scorecards`],
  ]);
  check(res, { "all 200": (r) => r.every((x) => x.status === 200) });
}
