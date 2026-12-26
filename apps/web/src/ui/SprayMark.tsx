import { useId } from "react";
import { m } from "./motion.tsx";

/** A crew's survey mark, sprayed in the order a hand would do it: ring, then one stroke, then the other. */
export function SprayMark({ className = "", delay = 0 }: { className?: string; delay?: number }) {
  const id = useId();
  const stroke = (at: number, duration: number) => ({
    initial: { pathLength: 0, opacity: 0 },
    animate: { pathLength: 1, opacity: 1 },
    transition: { pathLength: { delay: delay + at, duration, ease: [0.5, 0, 0.3, 1] as const }, opacity: { delay: delay + at, duration: 0.05 } },
  });
  return (
    <svg viewBox="0 0 240 240" className={className} aria-hidden>
      <filter id={id} x="-20%" y="-20%" width="140%" height="140%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" result="grain" />
        <feDisplacementMap in="SourceGraphic" in2="grain" scale="9" />
        <feGaussianBlur stdDeviation="0.7" />
      </filter>
      <g filter={`url(#${id})`} fill="none" stroke="#ff4f9a" strokeWidth="15" strokeLinecap="round">
        <m.path d="M118 26 C176 22 216 66 214 120 C212 176 170 216 118 214 C64 212 24 172 27 118 C30 66 66 30 126 27" {...stroke(0, 0.7)} />
        <m.path d="M78 80 L164 164" {...stroke(0.8, 0.18)} />
        <m.path d="M163 77 L79 163" {...stroke(1.05, 0.18)} />
      </g>
      <m.g fill="#ff4f9a" initial={{ opacity: 0 }} animate={{ opacity: 0.85 }} transition={{ delay: delay + 0.75, duration: 0.2 }}>
        {[[222, 58, 3], [231, 74, 1.8], [18, 176, 2.6], [10, 160, 1.5], [196, 216, 2.2], [208, 208, 3.2], [60, 14, 2], [120, 232, 1.8]].map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}
      </m.g>
    </svg>
  );
}
