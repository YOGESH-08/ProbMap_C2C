import { isOpen, type IssueSummary, type Page as PageOf } from "@fixmyjilla/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { useConfig, useSession } from "../lib/session.tsx";
import { ActionButton, Empty, ErrorNote, IssueRow, Page, Spinner } from "../ui/kit.tsx";

export default function Me() {
  const { user, isStaff, signOut } = useSession();
  const navigate = useNavigate();
  const mine = useQuery({ queryKey: ["issues", "mine"], queryFn: () => api.get<PageOf<IssueSummary>>("/issues?mine=true&pageSize=50"), enabled: !isStaff });
  const items = mine.data?.items ?? [];
  const groups = [["Open", items.filter((i) => isOpen(i.status))], ["Closed", items.filter((i) => !isOpen(i.status))]] as const;
  return (
    <Page title={isStaff ? "Account" : "My reports"} aside={<ActionButton action={async () => { await signOut(); navigate("/"); }}>Sign out</ActionButton>}>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[2fr_1fr]">
        {!isStaff && (
          <div className="space-y-5">
            {mine.isPending && <Spinner />}
            {mine.isError && <ErrorNote error={mine.error} retry={() => mine.refetch()} />}
            {mine.data && items.length === 0 && <div className="sheet"><Empty title="You have not reported anything yet"><Link to="/report" className="btn btn-mark mt-3">Report a problem</Link></Empty></div>}
            {groups.map(([label, list]) => list.length > 0 && (
              <section key={label}>
                <h2 className="mb-2">{label} <span className="font-mono text-muted">{list.length}</span></h2>
                <div className="sheet divide-y divide-line overflow-hidden">{list.map((i) => <IssueRow key={i.id} issue={i} />)}</div>
              </section>
            ))}
          </div>
        )}
        <div className="space-y-5">
          <section className="sheet p-4"><h2>{user!.fullName}</h2><p className="break-all text-muted">{user!.email}</p></section>
          {!isStaff && <Volunteering />}
        </div>
      </div>
    </Page>
  );
}

function Volunteering() {
  const { user, reload } = useSession();
  const { data: config } = useConfig();
  const [district, setDistrict] = useState("");
  const name = config?.districts.find((d) => d.id === user!.districtId)?.name;
  if (user!.volunteerStatus === "approved") {
    return (
      <section className="sheet space-y-3 p-4">
        <h2>Volunteering in {name}</h2>
        <p><b className="font-mono text-2xl">{user!.points}</b> points</p>
        <Link to={`/map?district=${user!.districtId}&sort=priority`} className="btn">Find something to fix</Link>
      </section>
    );
  }
  if (user!.volunteerStatus === "pending") return <section className="sheet p-4"><h2>Volunteer request sent</h2><p className="text-muted">The {name} office will review it.</p></section>;
  return (
    <section className="sheet space-y-3 p-4">
      <h2>Volunteer near you</h2>
      <p className="text-muted">Fix small problems yourself, send a photo, and earn points when the city confirms.</p>
      <select className="field" aria-label="District" value={district} onChange={(e) => setDistrict(e.target.value)}>
        <option value="">Choose your district</option>
        {config?.districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      {district && <ActionButton className="btn-primary" action={async () => { await api.post("/volunteer/request", { districtId: Number(district) }); await reload(); }}>Ask to volunteer</ActionButton>}
    </section>
  );
}
