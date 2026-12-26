import {
  CATEGORIES,
  STATUS_LABELS,
  VERIFY_AT,
  isOpen,
  type Category,
  type IssueSummary,
  type Status,
} from "@fixmyjilla/shared";
import { BadgeCheck, ImageOff, LoaderCircle } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ApiError } from "../lib/api.ts";
import { ago } from "../lib/format.ts";

/** The crosshair a survey crew sprays on the ground, in the category's paint colour. */
export function Mark({ category, size = 16 }: { category: Category; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden className="shrink-0">
      <g stroke={CATEGORIES[category].color} strokeLinecap="round" fill="none">
        <circle cx="10" cy="10" r="7.5" strokeWidth="2" />
        <path d="M6 6l8 8M14 6l-8 8" strokeWidth="2.6" />
      </g>
    </svg>
  );
}

export const CategoryTag = ({ category }: { category: Category }) => (
  <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
    <Mark category={category} />
    {CATEGORIES[category].label}
  </span>
);

const STATUS_STYLE: Record<Status, string> = {
  reported: "border-line text-ink",
  acknowledged: "border-ink text-ink",
  in_progress: "border-ink bg-ink text-sheet",
  resolved: "border-good text-good",
  rejected: "border-line text-muted line-through",
};
export const StatusTag = ({ status }: { status: Status }) => (
  <span className={`inline-block rounded-sm border px-1.5 text-xs leading-5 font-semibold whitespace-nowrap ${STATUS_STYLE[status]}`}>{STATUS_LABELS[status]}</span>
);

export function Backing({ supporters }: { supporters: number }) {
  if (supporters >= VERIFY_AT) {
    return (
      <span className="inline-flex items-center gap-1 text-sm font-semibold text-good">
        <BadgeCheck size={16} aria-hidden /> Verified by {supporters}
      </span>
    );
  }
  return <span className="text-sm text-muted">{supporters} of {VERIFY_AT} confirmations</span>;
}

export function Photo({ url, alt, className = "" }: { url: string | null; alt: string; className?: string }) {
  if (url) return <img src={url} alt={alt} loading="lazy" className={`bg-line object-cover ${className}`} />;
  return (
    <div className={`flex flex-col items-center justify-center gap-1 bg-line p-2 text-center text-xs text-muted ${className}`}>
      <ImageOff size={18} aria-hidden />
      Blurring faces
    </div>
  );
}

export const isOverdue = (i: Pick<IssueSummary, "status" | "dueAt">) => isOpen(i.status) && new Date(i.dueAt) < new Date();

export function IssueRow({ issue, showPriority }: { issue: IssueSummary; showPriority?: boolean }) {
  return (
    <Link to={`/reports/${issue.id}`} className="flex gap-3 p-3 hover:bg-paper">
      <Photo url={issue.photoUrl} alt="" className="size-20 rounded-sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate text-[15px]">{issue.title}</h3>
          {showPriority ? (
            <span className="font-mono text-lg leading-5 font-bold" title="Priority out of 100">{Math.round(issue.priority)}</span>
          ) : (
            <StatusTag status={issue.status} />
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <CategoryTag category={issue.category} />
          <Backing supporters={issue.supporters} />
        </div>
        <p className="mt-0.5 flex flex-wrap gap-x-2 text-sm text-muted">
          {showPriority && <StatusTag status={issue.status} />}
          <span>{issue.districtName}, {ago(issue.createdAt)}</span>
          {isOverdue(issue) && <span className="font-semibold text-bad">Overdue</span>}
        </p>
      </div>
    </Link>
  );
}

export const Spinner = ({ label = "Loading" }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 p-8 text-muted">
    <LoaderCircle size={18} className="animate-spin" aria-hidden /> {label}
  </div>
);

export const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Try again.");

export const ErrorNote = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-bad p-3 text-bad">
    <span>{messageOf(error)}</span>
    {retry && <button className="btn" onClick={retry}>Try again</button>}
  </div>
);

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="p-8 text-center text-muted">
    <p className="font-semibold text-ink">{title}</p>
    {children}
  </div>
);

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (p: { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": note ? `${id}-note` : undefined })}
      {note && <p id={`${id}-note`} className={`mt-1 text-sm ${error ? "text-bad" : "text-muted"}`}>{note}</p>}
    </div>
  );
}

/** Disables itself while its action runs and shows a failure next to the button that caused it. */
export function ActionButton({ action, children, className = "", confirm }: { action: () => Promise<unknown>; children: ReactNode; className?: string; confirm?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" className={`btn ${className}`} disabled={busy} onClick={run}>{children}</button>
      {error !== null && <span role="alert" className="text-sm text-bad">{messageOf(error)}</span>}
    </span>
  );
}

export const Page = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <main className="mx-auto w-full max-w-6xl px-4 py-6">
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1>{title}</h1>
      {aside}
    </header>
    {children}
  </main>
);
