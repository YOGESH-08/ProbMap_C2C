import { CATEGORIES, type Claim, type Hotspot, type IssueSummary, type Page as PageOf, type Person, type Stats } from "@fixmyjilla/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Suspense, lazy, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, toQuery } from "../lib/api.ts";
import { ago, duration, percent } from "../lib/format.ts";
import { useConfig, useSession } from "../lib/session.tsx";
import type { MapPoint } from "../ui/IssueMap.tsx";
import { Bar, Count, LiveList, TabLine } from "../ui/motion.tsx";
import { ActionButton, CategoryTag, Empty, ErrorNote, IssueRow, Page, Photo, Spinner } from "../ui/kit.tsx";

const IssueMap = lazy(() => import("../ui/IssueMap.tsx").then((m) => ({ default: m.IssueMap })));
const TrendChart = lazy(() => import("../ui/TrendChart.tsx"));
const TABS = { queue: "Queue", fixes: "Fixes to review", volunteers: "Volunteers", figures: "Figures" } as const;
type Tab = keyof typeof TABS;

export default function Desk() {
  const { user } = useSession();
  const { data: config } = useConfig();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "queue") as Tab;
  const claims = useQuery({ queryKey: ["claims"], queryFn: () => api.get<Claim[]>("/admin/claims") });
  const pending = useQuery({ queryKey: ["volunteers", "pending"], queryFn: () => api.get<Person[]>("/admin/volunteers?status=pending") });
  const counts: Partial<Record<Tab, number>> = { fixes: claims.data?.length, volunteers: pending.data?.length };
  const place = config?.districts.find((d) => d.id === user!.districtId)?.name ?? "All districts";
  const exportCsv = async () => {
    const url = URL.createObjectURL(await api.blob("/admin/export.csv"));
    Object.assign(document.createElement("a"), { href: url, download: "fixmyjilla-reports.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <Page title={`${place} desk`} aside={<ActionButton action={exportCsv}><Download size={17} aria-hidden /> Export CSV</ActionButton>}>
      <div role="tablist" className="mb-5 flex gap-5 scroll-x border-b border-line">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setParams({ tab: t })} className={`relative py-2.5 font-semibold whitespace-nowrap ${tab === t ? "" : "text-muted hover:text-ink"}`}>
            {TABS[t]}{counts[t] ? <span className="ml-1.5 rounded-full bg-ink px-1.5 font-mono text-xs text-sheet">{counts[t]}</span> : null}{tab === t && <TabLine group="desk" />}
          </button>
        ))}
      </div>
      {tab === "queue" && <QueueTab />}
      {tab === "fixes" && <FixesTab query={claims} />}
      {tab === "volunteers" && <VolunteersTab pending={pending.data ?? []} />}
      {tab === "figures" && <FiguresTab />}
    </Page>
  );
}

function QueueTab() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState("open");
  const [overdue, setOverdue] = useState(false);
  const [hovered, setHovered] = useState<IssueSummary | null>(null);
  const filters = { status, overdue: overdue || undefined, sort: "priority", pageSize: 50, districtId: user!.role === "admin" ? user!.districtId : undefined };
  const list = useQuery({ queryKey: ["issues", "queue", filters], queryFn: () => api.get<PageOf<IssueSummary>>(`/issues${toQuery(filters)}`) });
  const hotspots = useQuery({ queryKey: ["hotspots"], queryFn: () => api.get<Hotspot[]>("/admin/hotspots") });
  const { data: config } = useConfig();
  const points: MapPoint[] = useMemo(() => list.data?.items ?? [], [list.data]);
  const home = config?.districts.find((d) => d.id === user!.districtId);
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.2fr_1fr]">
      <section>
        <div className="mb-3 flex flex-wrap items-center gap-4">
          <select className="field w-auto" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">All open</option><option value="reported">Reported</option><option value="acknowledged">Acknowledged</option><option value="in_progress">In progress</option>
          </select>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-mark" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Overdue only</label>
          {list.data && <span className="ml-auto text-sm text-muted">{list.data.total} reports, highest priority first</span>}
        </div>
        <div className="sheet divide-y divide-line overflow-hidden">
          {list.isPending && <Spinner />}
          {list.isError && <ErrorNote error={list.error} retry={() => list.refetch()} />}
          {list.data?.items.length === 0 && <Empty title="Nothing waiting" />}
          <LiveList items={list.data?.items ?? []}>{(i) => <div onPointerEnter={() => setHovered(i)} onPointerLeave={() => setHovered(null)}><IssueRow issue={i} showPriority /></div>}</LiveList>
        </div>
      </section>
      <aside className="space-y-4 lg:sticky lg:top-20">
        <Suspense fallback={<Spinner label="Loading map" />}>
          <IssueMap points={points} hotspots={hotspots.data} highlight={hovered} center={home} zoom={home ? 12.6 : 10.8} onSelect={(id) => navigate(`/reports/${id}`)} className="h-96 overflow-hidden rounded-md border border-line" />
        </Suspense>
        <section className="sheet p-4">
          <h2 className="mb-1">Hotspots</h2>
          <p className="mb-2 text-sm text-muted">Places where one visit could clear several reports.</p>
          {hotspots.isError && <ErrorNote error={hotspots.error} retry={() => hotspots.refetch()} />}
          {hotspots.data?.length === 0 && <p>No clusters right now.</p>}
          <ul className="divide-y divide-line">
            {hotspots.data?.slice(0, 5).map((h) => (
              <li key={h.id} className="flex items-center justify-between py-2"><CategoryTag category={h.topCategory} /><span className="text-sm">{h.count} open within {h.radiusM} m</span></li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}

function FixesTab({ query }: { query: { data?: Claim[]; isPending: boolean; isError: boolean; error: unknown } }) {
  const queries = useQueryClient();
  const review = (id: string, decision: "approved" | "rejected") => async () => {
    await api.post(`/admin/claims/${id}/review`, { decision });
    await queries.invalidateQueries();
  };
  if (query.isPending) return <Spinner />;
  if (query.isError) return <ErrorNote error={query.error} />;
  if (!query.data?.length) return <div className="sheet"><Empty title="No fixes to review">When a volunteer sends proof of a fix, it appears here.</Empty></div>;
  return (
    <ul className="space-y-4">
      {query.data.map((c) => (
        <li key={c.id} className="sheet p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <figure><Photo url={c.issue.photoUrl} alt="The problem as reported" className="aspect-video w-full rounded-sm" /><figcaption className="mt-1 text-sm text-muted">Before</figcaption></figure>
            <figure><Photo url={c.proofUrl} alt="The fix" className="aspect-video w-full rounded-sm" /><figcaption className="mt-1 text-sm text-muted">After</figcaption></figure>
          </div>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div><Link to={`/reports/${c.issue.id}`} className="font-semibold underline">{c.issue.title}</Link><p>{c.message}</p><p className="text-sm text-muted">{c.volunteer}, {ago(c.createdAt)}</p></div>
            <div className="flex gap-2"><ActionButton action={review(c.id, "rejected")}>Not fixed</ActionButton><ActionButton className="btn-primary" action={review(c.id, "approved")}>Approve fix</ActionButton></div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function VolunteersTab({ pending }: { pending: Person[] }) {
  const queries = useQueryClient();
  const active = useQuery({ queryKey: ["volunteers", "approved"], queryFn: () => api.get<Person[]>("/admin/volunteers?status=approved") });
  const set = (id: string, status: "approved" | "rejected") => async () => {
    await api.patch(`/admin/volunteers/${id}`, { status });
    await queries.invalidateQueries({ queryKey: ["volunteers"] });
  };
  const list = (people: Person[], isPending: boolean) => (
    <ul className="sheet divide-y divide-line">
      {people.length === 0 && <li><Empty title={isPending ? "No requests waiting" : "No active volunteers"} /></li>}
      {people.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div><b>{p.fullName}</b><p className="text-sm break-all text-muted">{p.email}, {p.districtName}{!isPending && `, ${p.points} points`}</p></div>
          <div className="flex gap-2">
            {isPending && <ActionButton className="btn-primary" action={set(p.id, "approved")}>Approve</ActionButton>}
            <ActionButton confirm={isPending ? undefined : `Remove ${p.fullName} as a volunteer?`} action={set(p.id, "rejected")}>{isPending ? "Decline" : "Remove"}</ActionButton>
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      <section><h2 className="mb-2">Requests</h2>{list(pending, true)}</section>
      <section><h2 className="mb-2">Active</h2>{active.isPending ? <Spinner /> : list(active.data ?? [], false)}</section>
    </div>
  );
}

function FiguresTab() {
  const { data: s, isPending, error, refetch } = useQuery({ queryKey: ["stats"], queryFn: () => api.get<Stats>("/admin/stats") });
  if (isPending) return <Spinner />;
  if (error) return <ErrorNote error={error} retry={() => refetch()} />;
  const max = Math.max(1, ...s.byCategory.map((c) => c.open + c.resolved));
  const tiles: [string, number | null, ((n: number) => string)?, boolean?][] = [
    ["Open now", s.open],
    ["Overdue", s.overdue, undefined, s.overdue > 0],
    ["Resolved in 30 days", s.resolved30d],
    ["Typical fix", s.medianResolutionHours, duration],
    ["Fixed on time", s.slaHitRate, percent],
  ];
  return (
    <div className="space-y-6">
      <dl className="sheet grid grid-cols-2 divide-line sm:grid-cols-5 sm:divide-x">
        {tiles.map(([label, value, format, bad]) => <div key={label} className="p-4"><dt className="text-sm text-muted">{label}</dt><dd className={`text-2xl font-bold ${bad ? "text-bad" : ""}`}>{value === null ? "No data" : <Count value={value} format={format} />}</dd></div>)}
      </dl>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="sheet p-4"><h2 className="mb-3">Last 30 days</h2><Suspense fallback={<Spinner />}><TrendChart data={s.daily} /></Suspense></section>
        <section className="sheet p-4">
          <h2 className="mb-1">By category</h2>
          <p className="mb-3 text-sm text-muted">Solid is open, pale is resolved.</p>
          <ul className="space-y-3">
            {s.byCategory.map((c) => (
              <li key={c.category}>
                <div className="flex justify-between"><CategoryTag category={c.category} /><span className="font-mono text-sm">{c.open} open, {c.resolved} resolved</span></div>
                <div className="mt-1 flex h-2.5 gap-0.5">
                  <span style={{ width: percent(c.open / max) }}><Bar value={1} className="" color={CATEGORIES[c.category].color} /></span>
                  <span className="opacity-35" style={{ width: percent(c.resolved / max) }}><Bar value={1} className="" color={CATEGORIES[c.category].color} /></span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
