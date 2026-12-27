import { VERIFY_AT, type IssueSummary, type Page, type Scorecard } from "@fixmyjilla/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, Check } from "lucide-react";
import { useInView, useScroll, useSpring, useTransform } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../lib/api.ts";
import { duration } from "../lib/format.ts";
import { CategoryTag, Mark, Photo } from "../ui/kit.tsx";
import { MarkPit } from "../ui/MarkPit.tsx";
import { Count, DROP, SETTLE, m } from "../ui/motion.tsx";
import { Wordmark } from "../ui/Wordmark.tsx";
import { SprayMark } from "../ui/SprayMark.tsx";

export default function Landing() {
  return (
    <main>
      <div className="street">
        <Hero />
        <Journey />
      </div>
      <Fixed />
      <section className="border-t border-line bg-sheet">
        <div className="mx-auto max-w-6xl px-4 pt-16">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <h2 className="text-4xl font-black sm:text-5xl">What did you walk past today?</h2>
              <p className="mt-3 text-lg text-muted">Pick one to see it on the map. Or throw it, that works too.</p>
            </div>
            <Link to="/report" className="btn btn-mark min-h-12 px-5 text-base">Report a problem</Link>
          </div>
          <MarkPit />
        </div>
      </section>
      <footer className="street overflow-hidden">
        <div className="mx-auto max-w-6xl px-4 pt-14 pb-8">
          <m.div initial={{ opacity: 0, y: 60 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={DROP}>
            <Wordmark className="text-[min(17.5vw,13.2rem)]" />
          </m.div>
        <nav aria-label="Footer" className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 font-semibold text-[var(--dust)]">
          <span className="mr-auto">Chennai</span>
          <Link to="/ask" className="hover:text-[var(--paint)]">Ask a question</Link>
          <Link to="/me" className="hover:text-[var(--paint)]">Volunteer</Link>
          <Link to="/sign-in" className="hover:text-[var(--paint)]">City staff</Link>
          <a href="/api/v1/docs" className="hover:text-[var(--paint)]">API</a>
        </nav>
        </div>
      </footer>
    </main>
  );
}

function Hero() {
  const cards = useQuery({ queryKey: ["scorecards"], queryFn: () => api.get<Scorecard[]>("/scorecards") });
  const sum = (k: "open" | "closed") => cards.data?.reduce((n, d) => n + d[k], 0) ?? 0;
  const { scrollY } = useScroll();
  const drift = useTransform(scrollY, [0, 800], [0, 110]);
  const words = (text: string, from: number) =>
    text.split(" ").map((w, i) => (
      <m.span key={w + i} className="mr-[0.22em] inline-block" initial={{ opacity: 0, y: 46 }} animate={{ opacity: 1, y: 0 }} transition={{ ...DROP, delay: from + i * 0.07 }}>{w}</m.span>
    ));
  return (
    <section className="relative isolate overflow-hidden lg:min-h-[calc(100dvh-57px)]">
      <m.div style={{ y: drift }} className="relative -z-10 h-[36dvh] lg:absolute lg:inset-y-0 lg:right-0 lg:h-auto lg:w-[62%]">
        <img src="/pothole.jpg" alt="A water-filled pothole in a narrow lane" className="hero-photo h-full w-full object-cover object-[50%_58%]" />
        <SprayMark delay={0.7} className="absolute top-[22%] left-[38%] w-32 -rotate-6 sm:w-52 lg:top-[27%] lg:left-[45%] lg:w-80" />
        <m.div
          className="absolute top-[76%] left-[34%] flex items-center gap-2 rounded-md bg-[var(--paint)] px-3 py-2 font-bold text-[var(--tar)] shadow-xl sm:top-[78%] lg:top-[74%] lg:left-[56%]"
          initial={{ opacity: 0, y: -24, rotate: -5 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ ...DROP, delay: 2.1 }}
        >
          <Mark category="pothole" size={20} /> Pothole <span className="font-mono text-sm font-medium">89% sure</span>
        </m.div>
      </m.div>
      <div className="mx-auto flex max-w-6xl flex-col justify-center px-4 pt-6 pb-14 lg:min-h-[calc(100dvh-57px)] lg:pt-20 lg:pb-10">
        <h1 className="road-type worn text-[clamp(3.2rem,min(8.4vw,13dvh),7.6rem)]">
          <span className="block">{words("Broken", 0.05)}</span>
          <span className="block">{words("street?", 0.14)}</span>
          <span className="block">{words("Put it on", 0.3)}</span>
          <span className="block">{words("the map.", 0.5)}</span>
        </h1>
        <m.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SETTLE, delay: 0.75 }}>
          <p className="mt-7 max-w-md text-xl text-[var(--dust)]">Take one photo. Neighbours back it, the city gets a deadline, and you see the moment it is fixed.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/report" className="btn btn-paint min-h-13 px-6 text-lg">Report a problem</Link>
            <Link to="/map" className="btn btn-line min-h-13 px-6 text-lg">See the map</Link>
          </div>
          <p className="mt-7 min-h-6 text-[var(--dust)]">
            {cards.data && <><b className="font-mono text-[var(--paint)]"><Count value={sum("closed")} /></b> fixed, <b className="font-mono text-[var(--paint)]"><Count value={sum("open")} /></b> still open</>}
          </p>
        </m.div>
      </div>
    </section>
  );
}

/** One report travels down the centre line. The line is painted as far as you have read. */
function Journey() {
  const road = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: road, offset: ["start 65%", "end 65%"] });
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 26 });
  const top = useTransform(progress, (v) => `${v * 100}%`);
  const hidden = useTransform(progress, (v) => `inset(0 0 ${(1 - v) * 100}% 0)`);
  return (
    <section className="mx-auto max-w-6xl px-4 pt-10 pb-24">
      <h2 className="road-type mb-16 text-5xl sm:text-6xl lg:text-center">Then it moves.</h2>
      <div ref={road} className="relative">
        <div className="centre-line absolute inset-y-0 left-3 w-1.5 opacity-15 lg:left-1/2 lg:-ml-[3px]" />
        <m.div style={{ clipPath: hidden }} className="centre-line absolute inset-y-0 left-3 w-1.5 lg:left-1/2 lg:-ml-[3px]" />
        <m.div style={{ top }} className="absolute left-3 z-10 -mt-5 -ml-[17px] rounded-full bg-[var(--paint)] p-1 shadow-lg lg:left-1/2 lg:-ml-5"><Mark category="pothole" size={32} /></m.div>
        <Stop title="You send it" text="Mark the spot and press send. The photo fills in what kind of problem it is. Faces are blurred before anyone else sees it."><SendScene /></Stop>
        <Stop flip title="Neighbours back it" text={`Everyone who has seen it too can say so, and each one moves it up the queue. After ${VERIFY_AT}, it counts as verified.`}><BackScene /></Stop>
        <Stop title="The city is on the clock" text="Your district gets a deadline. If it is late, everyone can see that. When it is fixed, you are the first to know."><ClockScene /></Stop>
      </div>
    </section>
  );
}

function Stop({ title, text, flip, children }: { title: string; text: string; flip?: boolean; children: ReactNode }) {
  return (
    <div className="grid items-center gap-6 pb-20 pl-12 last:pb-4 lg:grid-cols-2 lg:gap-28 lg:pb-32 lg:pl-0">
      <div className={flip ? "lg:order-2" : "lg:text-right"}>
        <h3 className="mb-3 text-3xl font-black sm:text-4xl">{title}</h3>
        <p className={`max-w-md text-lg text-[var(--dust)] ${flip ? "" : "lg:ml-auto"}`}>{text}</p>
      </div>
      <div>{children}</div>
    </div>
  );
}

/** Steps through `count` stages once the scene is on screen. */
function useStages(count: number, every: number) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box, { once: true, amount: 0.5 });
  const [stage, setStage] = useState(0);
  useEffect(() => {
    if (!seen || stage >= count) return;
    const t = setTimeout(() => setStage(stage + 1), every);
    return () => clearTimeout(t);
  }, [seen, stage, count, every]);
  return [box, stage] as const;
}

const scene = "max-w-sm rounded-md bg-[var(--paint)] p-4 text-[var(--tar)] shadow-2xl";

function SendScene() {
  const [box, stage] = useStages(2, 900);
  return (
    <div ref={box} className={scene} aria-hidden>
      <div className="relative mb-3 overflow-hidden rounded-sm">
        <img src="/pothole.jpg" alt="" className="aspect-[2/1] w-full object-cover object-[50%_60%]" />
        {stage === 0 && <span className="scan" />}
      </div>
      <div className="flex min-h-9 items-center justify-between">
        <m.span key={String(stage > 0)} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={DROP} className="flex items-center gap-2 font-bold">
          {stage > 0 ? <><Mark category="pothole" size={20} /> Pothole</> : "Looking at the photo"}
        </m.span>
        {stage > 1 && <m.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={DROP} className="flex items-center gap-1 rounded-sm bg-[var(--tar)] px-2.5 py-1 font-bold text-[var(--paint)]"><Check size={16} /> Sent</m.span>}
      </div>
    </div>
  );
}

const NEIGHBOURS = [["A", "#1769d2"], ["K", "#14804a"], ["M", "#8e3fbf"], ["I", "#b98900"], ["D", "#d9480f"]] as const;

function BackScene() {
  const [box, stage] = useStages(VERIFY_AT, 420);
  return (
    <div ref={box} className={`${scene} lg:ml-auto`} aria-hidden>
      <div className="mb-4 flex h-12 -space-x-2">
        {NEIGHBOURS.slice(0, stage).map(([initial, color]) => (
          <m.span key={initial} initial={{ y: -50, opacity: 0, rotate: -30 }} animate={{ y: 0, opacity: 1, rotate: 0 }} transition={DROP} style={{ background: color }} className="grid size-12 place-items-center rounded-full border-3 border-[var(--paint)] text-lg font-black text-white">{initial}</m.span>
        ))}
      </div>
      <div className="mb-2 h-2 overflow-hidden rounded-full bg-black/15"><m.div className="h-full origin-left rounded-full bg-[#14733f]" initial={{ scaleX: 0 }} animate={{ scaleX: stage / VERIFY_AT }} /></div>
      <p className="flex items-center gap-1.5 font-bold">{stage >= VERIFY_AT ? <><BadgeCheck size={19} className="text-[#14733f]" /> Verified by {VERIFY_AT}</> : `${stage} of ${VERIFY_AT} confirmations`}</p>
    </div>
  );
}

const STATES = ["Reported", "Acknowledged", "In progress", "Resolved"];

function ClockScene() {
  const [box, stage] = useStages(STATES.length - 1, 750);
  return (
    <div ref={box} className={scene} aria-hidden>
      <ol className="space-y-2.5">
        {STATES.map((s, i) => (
          <li key={s} className={`flex items-center gap-3 font-bold ${i <= stage ? "" : "opacity-35"}`}>
            <m.span animate={{ scale: i === stage ? [1, 1.35, 1] : 1 }} transition={{ duration: 0.35 }} className={`grid size-6 place-items-center rounded-full border-2 ${i < stage || (i === stage && i === 3) ? (i === 3 ? "border-[#14733f] bg-[#14733f] text-white" : "border-[var(--tar)] bg-[var(--tar)] text-white") : "border-[var(--tar)]"}`}>
              {(i < stage || (i === stage && i === 3)) && <Check size={14} strokeWidth={3} />}
            </m.span>
            {s}
            {i === 3 && stage === 3 && <m.span initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={DROP} className="ml-auto text-sm text-[#14733f]">Before the deadline</m.span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Fixed() {
  const { data } = useQuery({ queryKey: ["issues", "fixed"], queryFn: () => api.get<Page<IssueSummary>>("/issues?status=resolved&sort=supported&pageSize=30") });
  // One of each kind, so the row shows range rather than three of the same.
  const shown = data ? [...new Map(data.items.filter((i) => i.photoUrl).reverse().map((i) => [i.category, i])).values()].reverse().slice(0, 3) : [];
  if (shown.length === 0) return null;
  return (
    <section className="mx-auto max-w-6xl px-4 py-20">
      <div className="mb-7 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-4xl font-black sm:text-5xl">Fixed, and how long it took</h2>
        <Link to="/districts" className="inline-flex items-center gap-1 text-lg font-semibold underline">Compare districts <ArrowRight size={18} aria-hidden /></Link>
      </div>
      <ul className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {shown.map((i) => (
          <m.li key={i.id} whileHover={{ y: -6 }} transition={DROP} className="sheet overflow-hidden">
            <Link to={`/reports/${i.id}`} className="block">
              <div className="relative">
                <Photo url={i.photoUrl} alt="" className="aspect-[4/3] w-full" />
                <b className="absolute bottom-3 left-3 rounded-sm bg-good px-2.5 py-1 font-mono text-xl text-sheet">{duration((+new Date(i.resolvedAt!) - +new Date(i.createdAt)) / 3_600_000)}</b>
              </div>
              <div className="p-4">
                <h3 className="mb-1 truncate text-lg">{i.title}</h3>
                <div className="flex items-center justify-between gap-2"><CategoryTag category={i.category} /><span className="text-sm text-muted">{i.districtName}</span></div>
              </div>
            </Link>
          </m.li>
        ))}
      </ul>
    </section>
  );
}
