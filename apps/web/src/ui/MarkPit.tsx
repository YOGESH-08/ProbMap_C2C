import { CATEGORIES, CATEGORY_KEYS } from "@fixmyjilla/shared";
import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { Mark } from "./kit.tsx";

/**
 * The kinds of problem as tags that fall, pile up and can be thrown around.
 * They are ordinary links laid out by CSS first; physics only moves them, so the
 * list works without it, with a keyboard, and for people who prefer less motion.
 */
export function MarkPit() {
  const box = useRef<HTMLUListElement>(null);
  const still = useReducedMotion();

  useEffect(() => {
    const pit = box.current;
    if (!pit || still) return;
    let stop = () => {};
    let cancelled = false;

    const start = async () => {
      const { default: Matter } = await import("matter-js");
      if (cancelled) return;
      const { Bodies, Body, Composite, Constraint, Engine } = Matter;
      const engine = Engine.create({ gravity: { x: 0, y: 1.1 } });
      const items = [...pit.children] as HTMLElement[];
      const width = pit.clientWidth;
      const height = pit.clientHeight;
      const homes = items.map((el) => ({ x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 }));
      const wall = { isStatic: true };
      const bodies = items.map((el, i) =>
        Bodies.rectangle(homes[i]!.x, -60 - i * 55, el.offsetWidth, el.offsetHeight, {
          chamfer: { radius: 8 }, restitution: 0.35, friction: 0.4, angle: (i % 2 ? 1 : -1) * 0.25,
        }),
      );
      Composite.add(engine.world, [
        ...bodies,
        Bodies.rectangle(width / 2, height + 50, width * 2, 100, wall),
        Bodies.rectangle(-50, 0, 100, height * 6, wall),
        Bodies.rectangle(width + 50, 0, 100, height * 6, wall),
      ]);

      let grip: Matter.Constraint | null = null;
      let travelled = 0;
      const at = (e: PointerEvent) => {
        const r = pit.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };
      const down = (e: PointerEvent) => {
        const i = items.findIndex((el) => el.contains(e.target as Node));
        if (i < 0) return;
        const p = at(e);
        travelled = 0;
        grip = Constraint.create({ pointA: p, bodyB: bodies[i]!, pointB: { x: p.x - bodies[i]!.position.x, y: p.y - bodies[i]!.position.y }, stiffness: 0.15, damping: 0.1, length: 0 });
        Composite.add(engine.world, grip);
      };
      const move = (e: PointerEvent) => {
        if (!grip) return;
        const p = at(e);
        travelled += Math.hypot(p.x - grip.pointA.x, p.y - grip.pointA.y);
        grip.pointA = p;
      };
      const up = () => {
        if (grip) Composite.remove(engine.world, grip);
        grip = null;
      };
      // Letting go after a throw must not count as following the link.
      const click = (e: MouseEvent) => {
        if (travelled > 6) e.preventDefault();
        travelled = 0;
      };
      pit.addEventListener("pointerdown", down);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      pit.addEventListener("click", click, true);

      let frame = 0;
      let last = performance.now();
      const tick = (now: number) => {
        Engine.update(engine, Math.min(now - last, 1000 / 30));
        last = now;
        bodies.forEach((b, i) => {
          if (b.position.y > height + 200) Body.setPosition(b, { x: width / 2, y: -40 });
          items[i]!.style.transform = `translate(${b.position.x - homes[i]!.x}px, ${b.position.y - homes[i]!.y}px) rotate(${b.angle}rad)`;
        });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      stop = () => {
        cancelAnimationFrame(frame);
        pit.removeEventListener("pointerdown", down);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        pit.removeEventListener("click", click, true);
        items.forEach((el) => (el.style.transform = ""));
        Engine.clear(engine);
      };
    };

    // Runs only while visible. A resize changes every measurement, so it starts over.
    const seen = new IntersectionObserver(([entry]) => {
      stop();
      stop = () => {};
      if (entry?.isIntersecting) void start();
    }, { threshold: 0.35 });
    seen.observe(pit);
    let width = pit.clientWidth;
    const resized = new ResizeObserver(() => {
      if (pit.clientWidth === width) return;
      width = pit.clientWidth;
      seen.unobserve(pit);
      seen.observe(pit);
    });
    resized.observe(pit);
    return () => {
      cancelled = true;
      stop();
      seen.disconnect();
      resized.disconnect();
    };
  }, [still]);

  return (
    <ul ref={box} className="relative flex h-72 flex-wrap content-end items-end justify-center gap-2 overflow-hidden border-b-4 border-ink sm:h-64">
      {CATEGORY_KEYS.map((c) => (
        <li key={c} className="touch-none select-none">
          <Link to={`/map?category=${c}`} draggable={false} className="sheet flex cursor-grab items-center gap-2 px-4 py-2.5 text-lg font-bold active:cursor-grabbing">
            <Mark category={c} size={22} /> {CATEGORIES[c].label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
