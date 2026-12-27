import type { AskResult } from "@fixmyjilla/shared";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { api } from "../lib/api.ts";
import { Arrive, LiveList, m } from "../ui/motion.tsx";
import { Empty, ErrorNote, IssueRow, Page, Spinner } from "../ui/kit.tsx";

const EXAMPLES = ["What is overdue in Adyar?", "Most urgent potholes", "How many garbage reports are open?", "Trash bags beside a fence"];

/** Turns [2] into a link to the second source. */
function cited(answer: string): ReactNode[] {
  return answer.split(/(\[\d+\])/).map((part, i) => {
    const n = /^\[(\d+)\]$/.exec(part)?.[1];
    return n ? <a key={i} href={`#source-${n}`} className="mx-0.5 rounded-sm bg-mark-soft px-1 font-mono text-sm font-bold text-mark no-underline" aria-label={`Source ${n}`}>{n}</a> : part;
  });
}

export default function Ask() {
  const [question, setQuestion] = useState("");
  const elaborate = useMutation({ mutationFn: (q: string) => api.post<AskResult>("/ask/elaborate", { question: q }) });
  // The facts arrive at once; a worded answer replaces them if an LLM is set up.
  const ask = useMutation({
    mutationFn: (q: string) => api.post<AskResult>("/ask", { question: q }),
    onMutate: () => elaborate.reset(),
    onSuccess: (r, q) => {
      if (r.canElaborate) elaborate.mutate(q);
    },
  });
  const result = elaborate.data ?? ask.data;
  const go = (q: string) => {
    setQuestion(q);
    ask.mutate(q);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim().length >= 3) ask.mutate(question.trim());
  };
  return (
    <Page title="Ask about the reports">
      <div className="mx-auto max-w-3xl space-y-5">
        <form onSubmit={submit} className="flex gap-2">
          <input className="field text-base" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} aria-label="Your question" placeholder="What is overdue in Adyar?" />
          <button className="btn btn-primary" disabled={ask.isPending} aria-label="Ask"><ArrowRight size={18} aria-hidden /></button>
        </form>
        {!result && !ask.isPending && (
          <div className="flex flex-wrap gap-2">{EXAMPLES.map((q) => <button key={q} className="btn" onClick={() => go(q)}>{q}</button>)}</div>
        )}
        {ask.isPending && <Spinner label="Looking through the reports" />}
        {ask.isError && <ErrorNote error={ask.error} />}
        <div aria-live="polite">
          <Arrive show={!!result && !ask.isPending}>
            {result && (
              <section className="sheet p-4">
                <m.p key={result.answer} className="text-lg" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{cited(result.answer)}</m.p>
                <p className="mt-3 text-sm text-muted">
                  {result.understoodAs.length > 0 ? `Read as: ${result.understoodAs.join(", ")}. ` : "Looked at all reports. "}
                  {elaborate.isPending ? "Writing a fuller answer." : result.writtenBy === "model" ? "Worded by a language model from the reports below." : ""}
                </p>
              </section>
            )}
          </Arrive>
        </div>
        {result && !ask.isPending && (result.sources.length === 0 ? <Empty title="Nothing to show">Try naming a district or a kind of problem.</Empty> : (
          <ol className="sheet divide-y divide-line overflow-hidden">
            <LiveList items={result.sources.map((s, i) => ({ ...s, n: i + 1 }))}>
              {(s) => <li id={`source-${s.n}`} className="flex scroll-mt-20 items-start target:bg-mark-soft"><span className="w-9 shrink-0 pt-3 text-center font-mono font-bold text-muted">{s.n}</span><div className="min-w-0 flex-1"><IssueRow issue={s} /></div></li>}
            </LiveList>
          </ol>
        ))}
      </div>
    </Page>
  );
}
