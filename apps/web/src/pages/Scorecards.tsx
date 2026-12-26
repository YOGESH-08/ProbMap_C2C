import { MIN_SCORECARD_SAMPLE, type Leader, type Scorecard } from "@fixmyjilla/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../lib/api.ts";
import { duration, percent } from "../lib/format.ts";
import { Bar, Count } from "../ui/motion.tsx";
import { Empty, ErrorNote, Page, Spinner } from "../ui/kit.tsx";

export default function Scorecards() {
  const cards = useQuery({ queryKey: ["scorecards"], queryFn: () => api.get<Scorecard[]>("/scorecards") });
  const leaders = useQuery({ queryKey: ["leaders"], queryFn: () => api.get<Leader[]>("/leaderboard") });
  return (
    <Page title="How each district is doing">
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <section>
          <p className="mb-4 max-w-prose text-muted">
            On time means fixed before its deadline, which depends on the problem and how serious it is. A district needs {MIN_SCORECARD_SAMPLE} resolved reports before it gets a score, so nobody is judged on a handful.
          </p>
          {cards.isPending && <Spinner />}
          {cards.isError && <ErrorNote error={cards.error} retry={() => cards.refetch()} />}
          {cards.data && (
            <div className="sheet overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-line text-sm text-muted">
                  <tr><th className="p-3">District</th><th className="p-3">Fixed on time</th><th className="p-3 text-right">Typical fix</th><th className="p-3 text-right">Open</th><th className="p-3 text-right">Overdue</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {cards.data.map((d) => (
                    <tr key={d.districtId}>
                      <th className="p-3 font-semibold"><Link className="hover:underline" to={`/map?district=${d.districtId}`}>{d.name}</Link></th>
                      <td className="min-w-44 p-3">
                        {d.onTimeRate === null ? <span className="text-sm text-muted">{d.closed} of {MIN_SCORECARD_SAMPLE} fixes needed</span> : (
                          <span className="flex items-center gap-2">
                            <span className="h-2 flex-1 overflow-hidden rounded-full bg-line"><Bar value={d.onTimeRate} className="bg-good" /></span>
                            <b className="w-10 text-right font-mono"><Count value={d.onTimeRate} format={percent} /></b>
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right font-mono whitespace-nowrap">{d.medianHours === null ? "" : duration(d.medianHours)}</td>
                      <td className="p-3 text-right font-mono">{d.open}</td>
                      <td className={`p-3 text-right font-mono ${d.overdue ? "text-bad" : ""}`}>{d.overdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="sheet p-4">
          <h2 className="mb-1">Volunteers</h2>
          <p className="mb-3 text-sm text-muted">10 points for each fix the city confirms.</p>
          {leaders.data?.length === 0 && <Empty title="No volunteers yet" />}
          <ol className="divide-y divide-line">
            {leaders.data?.map((l, i) => (
              <li key={l.id} className="flex items-baseline gap-3 py-2">
                <span className="w-5 font-mono text-muted">{i + 1}</span>
                <span className="flex-1"><b>{l.name}</b> <span className="text-sm text-muted">{l.districtName}</span></span>
                <span className="font-mono font-bold">{l.points}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </Page>
  );
}
