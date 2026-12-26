import { AnimatePresence, LazyMotion, MotionConfig, animate, domMax, useInView, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useRef, type ReactNode } from "react";

/** Two springs for the whole app: one that settles quickly, one with a little bounce for arrivals. */
export const SETTLE = { type: "spring", stiffness: 420, damping: 36 } as const;
export const DROP = { type: "spring", stiffness: 380, damping: 20 } as const;

/** `reducedMotion="user"` turns movement into plain fades for anyone who asked their system for less. */
export const MotionRoot = ({ children }: { children: ReactNode }) => (
  <LazyMotion features={domMax} strict>
    <MotionConfig reducedMotion="user" transition={SETTLE}>{children}</MotionConfig>
  </LazyMotion>
);

export const PageIn = ({ id, children }: { id: string; children: ReactNode }) => (
  <m.div key={id} className="flex flex-1 flex-col" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>{children}</m.div>
);

/** Rows slide to their new place when a live update reorders the queue, so the change can be followed. */
export function LiveList<T extends { id: string }>({ items, children }: { items: T[]; children: (item: T) => ReactNode }) {
  return (
    <AnimatePresence initial mode="popLayout">
      {items.map((item, i) => (
        <m.div
          key={item.id}
          layout="position"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0, transition: { ...SETTLE, delay: Math.min(i, 8) * 0.03 } }}
          exit={{ opacity: 0, transition: { duration: 0.12 } }}
        >
          {children(item)}
        </m.div>
      ))}
    </AnimatePresence>
  );
}

/** Something that arrives because of what the person just did: a suggestion, a duplicate, a menu. */
export const Arrive = ({ show, className, children }: { show: boolean; className?: string; children: ReactNode }) => (
  <AnimatePresence initial={false}>
    {show && (
      <m.div className={className} initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }} transition={DROP}>
        {children}
      </m.div>
    )}
  </AnimatePresence>
);

/** The active-tab line. One element shared by every tab in a group, so it travels between them. */
export const TabLine = ({ group }: { group: string }) => <m.span layoutId={group} className="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-mark" />;

/** A bar that grows to `value` (0 to 1). Scaling rather than resizing keeps it off the layout path. */
export const Bar = ({ value, className = "bg-ink", color }: { value: number; className?: string; color?: string }) => (
  <m.span
    className={`block h-full w-full origin-left rounded-full ${className}`}
    style={{ background: color }}
    initial={{ scaleX: 0 }}
    animate={{ scaleX: value }}
    transition={{ type: "spring", stiffness: 120, damping: 22 }}
  />
);

/** Counts to its value. The real number is in the markup from the start for screen readers and no-motion users. */
export function Count({ value, format = (n) => String(Math.round(n)) }: { value: number; format?: (n: number) => string }) {
  const box = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const visible = useInView(box, { once: true });
  const still = useReducedMotion();
  const print = useRef(format);
  useEffect(() => {
    print.current = format;
  });
  useEffect(() => {
    if (!visible || still) return;
    const run = animate(shown.current, value, {
      type: "spring", stiffness: 140, damping: 24, restDelta: Math.max(Math.abs(value) / 200, 1e-4),
      onUpdate: (n) => {
        shown.current = n;
        if (box.current) box.current.textContent = print.current(n);
      },
      onComplete: () => {
        if (box.current) box.current.textContent = print.current(value);
      },
    });
    return () => run.stop();
  }, [value, visible, still]);
  return <span ref={box}>{format(value)}</span>;
}

/** Real particle physics, kept for two moments: your report is filed, and yours is the confirmation that verifies one. */
export async function celebrate() {
  const { default: confetti } = await import("canvas-confetti");
  void confetti({ particleCount: 70, spread: 75, startVelocity: 38, gravity: 1.1, origin: { y: 0.35 }, colors: ["#c4176a", "#ff6fab", "#1769d2", "#14804a", "#b98900"], disableForReducedMotion: true });
}

export { m };
