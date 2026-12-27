import { CATEGORIES, CATEGORY_KEYS, type Category, type IssueSummary, type Page } from "@fixmyjilla/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Suspense, lazy, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { api, toQuery } from "../lib/api.ts";
import { useConfig } from "../lib/session.tsx";
import type { MapPoint } from "../ui/IssueMap.tsx";
import { LiveList } from "../ui/motion.tsx";
import { Empty, ErrorNote, IssueRow, Mark, Spinner } from "../ui/kit.tsx";

const IssueMap = lazy(() => import("../ui/IssueMap.tsx").then((m) => ({ default: m.IssueMap })));

/** Filters live in the URL, so a view can be shared and the back button works. */
export function Home() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data: config } = useConfig();
  const get = (k: string) => params.get(k) ?? "";
  const [text, setText] = useState(get("q"));
  const [hovered, setHovered] = useState<IssueSummary | null>(null);
  const page = Number(params.get("page") ?? 1);
  const category = get("category") as Category | "";
  const districtId = get("district");

  const set = (changes: Record<string, string>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!("page" in changes)) next.delete("page");
      for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k);
      return next;
    });

  const filters = { q: get("q"), category, districtId, status: get("status") || "open", sort: get("sort") || "newest", page };
  const list = useQuery({
    queryKey: ["issues", filters],
    queryFn: () => api.get<Page<IssueSummary>>(`/issues${toQuery(filters)}`),
    placeholderData: keepPreviousData,
  });
  const map = useQuery({ queryKey: ["map"], queryFn: () => api.get<MapPoint[]>("/issues/map") });
  const searching = filters.q !== "";
  const points = useMemo(
    () => (searching ? (list.data?.items ?? []) : (map.data ?? [])).filter((p) => !category || p.category === category),
    [searching, list.data, map.data, category],
  );
  const district = config?.districts.find((d) => String(d.id) === districtId);
  const pages = list.data ? Math.ceil(list.data.total / list.data.pageSize) : 1;

  const search = (e: FormEvent) => {
    e.preventDefault();
    set({ q: text.trim() });
  };
  return (
    <main className="grid flex-1 lg:flex-none lg:h-[calc(100dvh-57px)] lg:grid-cols-[minmax(380px,460px)_1fr] lg:grid-rows-[minmax(0,1fr)]">
      <h1 className="sr-only">Street problems in Chennai</h1>
      <section aria-label="Reports" className="order-2 flex min-h-0 flex-col border-line bg-sheet lg:order-none lg:border-r">
        <div className="space-y-3 border-b border-line p-3">
          <form onSubmit={search} role="search" className="flex gap-2">
            <input className="field" type="search" value={text} onChange={(e) => { setText(e.target.value); if (!e.target.value) set({ q: "" }); }}
              placeholder="Try “trash bags near a wall”" aria-label="Search reports by words or by what the photo shows" />
            <button className="btn px-3" aria-label="Search"><Search size={18} aria-hidden /></button>
          </form>
          <div className="grid grid-cols-3 gap-2">
            <select className="field px-2" aria-label="Status" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="open">Open</option>
              <option value="in_progress">In progress</option>
              <option value="resolved">Resolved</option>
            </select>
            <select className="field px-2" aria-label="District" value={districtId} onChange={(e) => set({ district: e.target.value })}>
              <option value="">All districts</option>
              {config?.districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select className="field px-2" aria-label="Sort by" value={filters.sort} disabled={searching} onChange={(e) => set({ sort: e.target.value })}>
              <option value="newest">Newest</option>
              <option value="supported">Most backed</option>
              <option value="priority">Priority</option>
            </select>
          </div>
        </div>
        <div className="min-h-0 flex-1 divide-y divide-line lg:overflow-y-auto" aria-busy={list.isFetching}>
          {list.isPending && <Spinner />}
          {list.isError && <div className="p-3"><ErrorNote error={list.error} retry={() => list.refetch()} /></div>}
          {list.data?.items.length === 0 && <Empty title="No reports match">Clear the search or a filter to see more.</Empty>}
          <LiveList items={list.data?.items ?? []}>
            {(i) => <div onPointerEnter={() => setHovered(i)} onPointerLeave={() => setHovered(null)}><IssueRow issue={i} /></div>}
          </LiveList>
        </div>
        {list.data && list.data.total > 0 && (
          <footer className="flex items-center justify-between border-t border-line px-3 py-2 text-sm text-muted">
            <span>{list.data.total} reports</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <button className="btn min-h-8 px-2" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Previous</button>
                {page} of {pages}
                <button className="btn min-h-8 px-2" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Next</button>
              </span>
            )}
          </footer>
        )}
      </section>
      <section aria-label="Map" className="relative h-[46dvh] lg:h-auto">
        <Suspense fallback={<Spinner label="Loading map" />}>
          <IssueMap points={points} highlight={hovered} center={district} zoom={district ? 13 : 11.3} onSelect={(id) => navigate(`/reports/${id}`)} className="absolute inset-0" />
        </Suspense>
        <div role="group" aria-label="Filter by category" className="absolute inset-x-2 bottom-7 flex gap-1.5 scroll-x pb-1 lg:inset-x-auto lg:bottom-auto lg:top-3 lg:left-3 lg:flex-col lg:overflow-visible">
          {CATEGORY_KEYS.map((c) => (
            <button key={c} aria-pressed={category === c} onClick={() => set({ category: category === c ? "" : c })}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-sm border bg-sheet px-2 text-sm font-semibold whitespace-nowrap ${category === c ? "border-ink ring-1 ring-ink" : "border-line"} ${category && category !== c ? "text-muted" : ""}`}>
              <Mark category={c} /> {CATEGORIES[c].label}
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
