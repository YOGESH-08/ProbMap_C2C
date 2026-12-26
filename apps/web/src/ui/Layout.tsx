import type { Notification } from "@fixmyjilla/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Moon, Plus, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { useLiveUpdates } from "../lib/live.ts";
import { useSession } from "../lib/session.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { Arrive, PageIn, TabLine } from "./motion.tsx";

function useTheme() {
  const [theme, setTheme] = useState(
    () => localStorage.getItem("theme") ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return [
    theme,
    () => {
      const next = theme === "dark" ? "light" : "dark";
      localStorage.setItem("theme", next);
      setTheme(next);
    },
  ] as const;
}

function Notifications() {
  const queries = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ["notifications"], queryFn: () => api.get<Notification[]>("/notifications") });
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const unread = data.filter((n) => !n.readAt).length;

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const toggle = async () => {
    setOpen(!open);
    if (!open && unread) {
      await api.post("/notifications/read").catch(() => {});
      void queries.invalidateQueries({ queryKey: ["notifications"] });
    }
  };
  return (
    <div ref={box} className="relative">
      <button className="btn btn-quiet relative px-2" onClick={toggle} aria-expanded={open} aria-label={`Notifications, ${unread} unread`}>
        <Bell size={19} aria-hidden />
        {unread > 0 && <span className="absolute top-1 right-0.5 min-w-4 rounded-full bg-mark px-1 text-[11px] leading-4 text-sheet">{unread}</span>}
      </button>
      <Arrive show={open} className="sheet absolute right-0 z-30 mt-1 max-h-96 w-80 max-w-[calc(100vw-2rem)] origin-top-right overflow-auto shadow-lg">
          {data.length === 0 && <p className="p-4 text-muted">Updates on your reports will appear here.</p>}
          {data.map((n) => (
            <Link key={n.id} to={`/reports/${n.issueId}`} onClick={() => setOpen(false)} className="block border-b border-line p-3 last:border-0 hover:bg-paper">
              {n.message}
              <span className="block text-sm text-muted">{ago(n.createdAt)}</span>
            </Link>
          ))}
      </Arrive>
    </div>
  );
}

export function Layout() {
  const { user, ready, isStaff } = useSession();
  const [theme, toggleTheme] = useTheme();
  const { pathname } = useLocation();
  useLiveUpdates();
  useEffect(() => {
    // Braces matter: newer Chrome returns a promise here, and React would call it as a cleanup.
    window.scrollTo(0, 0);
  }, [pathname]);
  const nav = ({ isActive }: { isActive: boolean }) =>
    `relative px-1 py-4 font-semibold whitespace-nowrap ${isActive ? "" : "text-muted hover:text-ink"}`;
  const tab = (to: string, label: string) => (
    <NavLink to={to} className={nav}>{({ isActive }) => <>{label}{isActive && <TabLine group="nav" />}</>}</NavLink>
  );
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-sheet focus:p-3">Skip to content</a>
      <header className="sticky top-0 z-20 border-b border-line bg-sheet">
        <div className="flex flex-wrap items-center gap-x-2 px-4 sm:gap-x-5">
          <Link to="/" className="flex items-center gap-2 py-2.5 text-[1.2rem] sm:text-[1.4rem]">
            <img src="/favicon.svg" alt="" className="size-6 sm:size-7" /> <Wordmark />
          </Link>
          <nav aria-label="Main" className="order-last -mx-4 flex w-screen gap-5 scroll-x px-4 sm:order-none sm:mx-0 sm:w-auto sm:px-0">
            {tab("/map", "Map")}
            {tab("/ask", "Ask")}
            {tab("/districts", "Districts")}
            {user && !isStaff && tab("/me", "My reports")}
            {isStaff && tab("/desk", "Desk")}
            {user?.role === "superadmin" && tab("/staff", "Staff")}
          </nav>
          <div className="ml-auto flex items-center py-2 sm:gap-1">
            <button className="btn btn-quiet px-2" onClick={toggleTheme} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}>
              {theme === "dark" ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
            </button>
            {user && <Notifications />}
            {ready && !user && <Link to="/sign-in" className="btn btn-quiet px-2.5">Sign in</Link>}
            {isStaff && <Link to="/me" className="btn btn-quiet">Account</Link>}
            {!isStaff && pathname !== "/report" && (
              <Link to="/report" className="btn btn-mark"><Plus size={18} className="max-sm:hidden" aria-hidden /> Report</Link>
            )}
          </div>
        </div>
      </header>
      <div id="content" className="flex flex-1 flex-col"><PageIn id={pathname}><ErrorBoundary><Outlet /></ErrorBoundary></PageIn></div>
    </div>
  );
}
