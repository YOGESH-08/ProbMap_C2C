import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, Suspense, lazy, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import type { Role } from "@fixmyjilla/shared";
import "./index.css";
import { ApiError } from "./lib/api.ts";
import { SessionProvider, useSession } from "./lib/session.tsx";
import { Layout } from "./ui/Layout.tsx";
import { Empty, Page, Spinner } from "./ui/kit.tsx";
import { MotionRoot } from "./ui/motion.tsx";

const Landing = lazy(() => import("./pages/Landing.tsx"));
const Home = lazy(() => import("./pages/Home.tsx").then((m) => ({ default: m.Home })));
const NewReport = lazy(() => import("./pages/NewReport.tsx"));
const Report = lazy(() => import("./pages/Report.tsx"));
const Ask = lazy(() => import("./pages/Ask.tsx"));
const Scorecards = lazy(() => import("./pages/Scorecards.tsx"));
const SignIn = lazy(() => import("./pages/SignIn.tsx"));
const Me = lazy(() => import("./pages/Me.tsx"));
const Desk = lazy(() => import("./pages/Desk.tsx"));
const Staff = lazy(() => import("./pages/Staff.tsx"));

const client = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) },
  },
});

function Guard({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, ready } = useSession();
  const location = useLocation();
  if (!ready) return <Spinner />;
  if (!user) return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  if (roles && !roles.includes(user.role)) return <Page title="No access"><Empty title="This page is for city staff" /></Page>;
  return children;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <SessionProvider><MotionRoot>
          <Suspense fallback={<Spinner />}>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<Landing />} />
                <Route path="map" element={<Home />} />
                <Route path="report" element={<Guard><NewReport /></Guard>} />
                <Route path="reports/:id" element={<Report />} />
                <Route path="ask" element={<Ask />} />
                <Route path="districts" element={<Scorecards />} />
                <Route path="sign-in" element={<SignIn />} />
                <Route path="me" element={<Guard><Me /></Guard>} />
                <Route path="desk" element={<Guard roles={["admin", "superadmin"]}><Desk /></Guard>} />
                <Route path="staff" element={<Guard roles={["superadmin"]}><Staff /></Guard>} />
                <Route path="*" element={<Page title="Page not found"><Empty title="Nothing is mapped here" /></Page>} />
              </Route>
            </Routes>
          </Suspense>
        </MotionRoot></SessionProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
