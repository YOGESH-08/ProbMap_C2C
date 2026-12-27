import { CATEGORIES, STATUS_LABELS, TRANSITIONS, VERIFY_AT, isOpen, type IssueDetail, type IssueEvent, type SimilarIssue, type Status } from "@fixmyjilla/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, ThumbsUp } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { api, toForm } from "../lib/api.ts";
import { ago, fullDate, metres, percent } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { Bar, celebrate } from "../ui/motion.tsx";
import { ActionButton, Backing, CategoryTag, ErrorNote, Field, Page, Photo, Spinner, StatusTag, isOverdue } from "../ui/kit.tsx";

const IssueMap = lazy(() => import("../ui/IssueMap.tsx").then((m) => ({ default: m.IssueMap })));

const VERB: Record<Status, string> = { reported: "Reopen", acknowledged: "Acknowledge", in_progress: "Start work", resolved: "Mark resolved", rejected: "Reject" };

const describe = (e: IssueEvent) =>
  e.type === "created" ? "Reported" : e.type === "status" ? STATUS_LABELS[e.toStatus!] : (e.note ?? e.type);

export default function Report() {
  const { id } = useParams();
  const { user, ready } = useSession();
  const { state } = useLocation() as { state: { filed?: boolean } | null };
  const navigate = useNavigate();
  const queries = useQueryClient();
  const key = ["issue", id, user?.id];
  const { data: issue, error, isPending, refetch } = useQuery({ queryKey: key, queryFn: () => api.get<IssueDetail>(`/issues/${id}`), enabled: ready });
  const points = useMemo(() => (issue ? [issue] : []), [issue]);
  const filed = !!state?.filed;
  useEffect(() => {
    if (filed) void celebrate();
  }, [filed]);
  if (isPending) return <Spinner />;
  if (error) return <Page title="Report"><ErrorNote error={error} retry={() => refetch()} /></Page>;

  const update = async (run: Promise<IssueDetail>) => {
    const next = await run;
    queries.setQueryData(["issue", next.id, user?.id], next);
    void queries.invalidateQueries({ queryKey: ["issues"] });
    return next;
  };
  const support = async () => {
    const next = await update(issue.supportedByMe ? api.delete(`/issues/${issue.id}/support`) : api.post(`/issues/${issue.id}/support`));
    if (issue.supporters < VERIFY_AT && next.supporters >= VERIFY_AT) void celebrate();
  };
  const manages = user?.role === "superadmin" || (user?.role === "admin" && user.districtId === issue.districtId);
  const canFix = user?.volunteerStatus === "approved" && user.districtId === issue.districtId && isOpen(issue.status);

  return (
    <Page title={issue.title} aside={<span className="font-mono text-muted">{issue.ref}</span>}>
      {state?.filed && (
        <p role="status" className="mb-4 flex items-center gap-2 rounded-md border border-good p-3 text-good"><CircleCheck size={18} aria-hidden /> Report sent to {issue.districtName}. You will be notified when it moves.</p>
      )}
      {issue.duplicateOf && <p className="sheet mb-4 p-3">This was merged into <Link className="font-semibold underline" to={`/reports/${issue.duplicateOf.id}`}>{issue.duplicateOf.ref}</Link>.</p>}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <Photo url={issue.photoUrl} alt={`${CATEGORIES[issue.category].label} reported at ${issue.districtName}`} className="aspect-[4/3] w-full rounded-md" />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <StatusTag status={issue.status} /> <CategoryTag category={issue.category} /> <Backing supporters={issue.supporters} />
          </div>
          <p className="max-w-prose whitespace-pre-line">{issue.description}</p>
          <p className="text-sm text-muted">
            {issue.reporter}, {ago(issue.createdAt)} in {issue.districtName}.{" "}
            {issue.resolvedAt ? `Resolved ${ago(issue.resolvedAt)}.` : isOpen(issue.status) && <span className={isOverdue(issue) ? "font-semibold text-bad" : ""}>{isOverdue(issue) ? "Was due" : "Due"} {ago(issue.dueAt)}.</span>}
          </p>
          <div className="flex flex-wrap gap-2">
            {isOpen(issue.status) && !issue.isMine && !issue.duplicateOf && (user ? (
              <ActionButton className={issue.supportedByMe ? "" : "btn-mark"} action={support}>
                <ThumbsUp size={17} aria-hidden /> {issue.supportedByMe ? "Confirmed by you" : "I have seen this too"}
              </ActionButton>
            ) : (
              <Link to="/sign-in" state={{ from: `/reports/${issue.id}` }} className="btn btn-mark">Sign in to confirm this</Link>
            ))}
            {issue.isMine && issue.status === "reported" && (
              <ActionButton confirm="Withdraw this report? This cannot be undone." action={async () => { await api.delete(`/issues/${issue.id}`); void queries.invalidateQueries({ queryKey: ["issues"] }); navigate("/me"); }}>Withdraw report</ActionButton>
            )}
          </div>
          {canFix && (issue.hasOpenClaim ? <p className="sheet p-3">A fix for this report is waiting for review.</p> : <ClaimForm issue={issue} done={() => refetch()} />)}
          <Comments issue={issue} signedIn={!!user} post={(body) => update(api.post(`/issues/${issue.id}/comments`, { body }))} />
        </div>

        <aside className="space-y-5">
          {manages && !issue.duplicateOf && <Triage key={issue.version} issue={issue} update={update} />}
          <Suspense fallback={<Spinner label="Loading map" />}>
            <IssueMap points={points} center={issue} zoom={15} className="h-56 overflow-hidden rounded-md border border-line" />
          </Suspense>
          <Priority issue={issue} />
          <section className="sheet p-4">
            <h2 className="mb-3">Timeline</h2>
            <ol className="space-y-3 border-l-2 border-line pl-4">
              {issue.events.map((e) => (
                <li key={e.id} className="relative before:absolute before:top-1.5 before:-left-[21px] before:size-2 before:rounded-full before:bg-ink">
                  <b>{describe(e)}</b>
                  {e.type === "status" && e.note && <p>{e.note}</p>}
                  <p className="text-sm text-muted" title={fullDate(e.createdAt)}>{e.actor}, {ago(e.createdAt)}</p>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </Page>
  );
}

function Priority({ issue }: { issue: IssueDetail }) {
  const b = issue.priorityBreakdown;
  const parts: [string, number, number][] = [["Severity", b.severity, 40], ["People confirming", b.support, 25], ["Time against deadline", b.urgency, 20], ["Other problems nearby", b.density, 15]];
  return (
    <section className="sheet p-4">
      <h2 className="mb-3 flex justify-between">Priority <span className="font-mono">{Math.round(b.total)}/100</span></h2>
      <dl className="space-y-2">
        {parts.map(([label, value, max]) => (
          <div key={label}>
            <div className="flex justify-between text-sm"><dt>{label}</dt><dd className="font-mono">{Math.round(value)}/{max}</dd></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line"><Bar value={value / max} /></div>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Triage({ issue, update }: { issue: IssueDetail; update: (p: Promise<IssueDetail>) => Promise<IssueDetail> }) {
  const navigate = useNavigate();
  const [note, setNote] = useState("");
  const { data: similar = [] } = useQuery({ queryKey: ["similar", issue.id], queryFn: () => api.get<SimilarIssue[]>(`/issues/${issue.id}/similar`), enabled: isOpen(issue.status) });
  return (
    <section className="sheet space-y-3 p-4">
      <h2>Update this report</h2>
      <Field label="Note to the reporter" hint="Optional. Shown on the public timeline.">
        {(p) => <textarea {...p} className="field min-h-20" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <div className="flex flex-wrap gap-2">
        {TRANSITIONS[issue.status].map((to, i) => (
          <ActionButton key={to} className={i === 0 ? "btn-primary" : ""} action={() => update(api.patch(`/issues/${issue.id}/status`, { status: to, version: issue.version, note: note || undefined }))}>{VERB[to]}</ActionButton>
        ))}
      </div>
      <p className="text-sm text-muted">
        {issue.reporterEmail && <>Reporter: {issue.reporter}, {issue.reporterEmail}<br /></>}
        {issue.aiStatus === "pending" ? "Photo check in progress." : issue.aiStatus === "failed" ? "Photo check failed and will be retried." : issue.aiCategory ? `Photo model says ${CATEGORIES[issue.aiCategory].label.toLowerCase()} (${percent(issue.aiConfidence!)}).` : "The photo model was not confident enough to suggest a category."}
      </p>
      {similar.length > 0 && (
        <div className="border-t border-line pt-3">
          <h3 className="mb-2">Possible duplicates</h3>
          {similar.map((s) => (
            <div key={s.id} className="mb-2 flex items-center gap-2">
              <Photo url={s.photoUrl} alt="" className="size-12 rounded-sm" />
              <div className="min-w-0 flex-1 text-sm">
                <Link to={`/reports/${s.id}`} className="block truncate font-semibold underline">{s.ref} {s.title}</Link>
                {metres(s.distanceM)} away, {percent(s.similarity)} alike
              </div>
              <ActionButton confirm={`Merge ${issue.ref} into ${s.ref}?`} action={async () => { const kept = await update(api.post(`/issues/${issue.id}/merge`, { duplicateOf: s.id })); navigate(`/reports/${kept.id}`); }}>Merge</ActionButton>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ClaimForm({ issue, done }: { issue: IssueDetail; done: () => void }) {
  const [message, setMessage] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  return (
    <section className="sheet space-y-3 p-4">
      <h2>Fixed this yourself?</h2>
      <Field label="Photo of the fix">{(p) => <input {...p} type="file" accept="image/jpeg,image/png,image/webp" className="field py-2" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />}</Field>
      <Field label="What you did">{(p) => <textarea {...p} className="field min-h-20" value={message} onChange={(e) => setMessage(e.target.value)} />}</Field>
      <ActionButton className="btn-primary" action={async () => { await api.post(`/issues/${issue.id}/claims`, toForm({ message }, photo ?? new Blob())); done(); }}>Submit fix for review</ActionButton>
    </section>
  );
}

function Comments({ issue, signedIn, post }: { issue: IssueDetail; signedIn: boolean; post: (body: string) => Promise<unknown> }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<unknown>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post(body);
      setBody("");
      setError(null);
    } catch (err) {
      setError(err);
    }
  };
  return (
    <section>
      <h2 className="mb-3">Comments</h2>
      {issue.comments.length === 0 && <p className="text-muted">No comments yet.</p>}
      <ul className="space-y-3">
        {issue.comments.map((c) => (
          <li key={c.id} className={c.isStaff ? "border-l-3 border-ink pl-3" : ""}>
            <b>{c.author}</b> <span className="text-sm text-muted">{ago(c.createdAt)}</span>
            <p className="whitespace-pre-line">{c.body}</p>
          </li>
        ))}
      </ul>
      {signedIn && (
        <form onSubmit={send} className="mt-4 space-y-2">
          <textarea className="field min-h-20" aria-label="Write a comment" placeholder="Add something the crew or your neighbours should know" value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} />
          {error !== null && <ErrorNote error={error} />}
          <button className="btn" disabled={!body.trim()}>Post comment</button>
        </form>
      )}
    </section>
  );
}
