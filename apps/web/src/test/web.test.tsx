import type { AssistResult, IssueSummary } from "@fixmyjilla/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, setAccessToken } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { SessionProvider } from "../lib/session.tsx";
import { Layout } from "../ui/Layout.tsx";
import { MotionRoot } from "../ui/motion.tsx";
import NewReport from "../pages/NewReport.tsx";
import { IssueRow } from "../ui/kit.tsx";

vi.mock("../ui/IssueMap.tsx", () => ({
  IssueMap: ({ onPick }: { onPick?: (p: object) => void }) => <button type="button" onClick={() => onPick?.({ lat: 13, lng: 80.2 })}>map</button>,
}));

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><MotionRoot>{ui}</MotionRoot></MemoryRouter></QueryClientProvider>);
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setAccessToken(null);
});

describe("api client", () => {
  it("shares one refresh between calls that expire together, then retries them", async () => {
    setAccessToken("old");
    let refreshes = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/auth/refresh")) {
        refreshes++;
        return reply(200, { accessToken: "new", user: {} });
      }
      return new Headers(init?.headers).get("authorization") === "Bearer new" ? reply(200, { ok: true }) : reply(401, {});
    });
    expect(await Promise.all([api.get("/a"), api.get("/b"), api.get("/c")])).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshes).toBe(1);
  });
});

describe("report form", () => {
  const assist = (over: Partial<AssistResult>): AssistResult => ({ available: true, district: { id: 1, name: "Adyar", lat: 0, lng: 0 }, suggestion: null, scores: [], duplicates: [], ...over });
  const fill = async (result: AssistResult, before?: () => Promise<void>) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply(200, result));
    wrap(<NewReport />);
    await before?.();
    await userEvent.upload(screen.getByLabelText("Photo"), new File(["x"], "p.jpg", { type: "image/jpeg" }));
    await userEvent.click(await screen.findByText("map"));
  };

  it("fills in the suggested category", async () => {
    await fill(assist({ suggestion: { category: "garbage", confidence: 0.93 } }));
    await waitFor(() => expect((screen.getByLabelText("Garbage") as HTMLInputElement).checked).toBe(true));
  });
  it("never overrules a category the person already chose", async () => {
    await fill(assist({ suggestion: { category: "garbage", confidence: 0.93 } }), () => userEvent.click(screen.getByLabelText("Drainage")));
    await screen.findByText(/Looks like/);
    expect((screen.getByLabelText("Drainage") as HTMLInputElement).checked).toBe(true);
  });
  it("says so when the model has no answer", async () => {
    await fill(assist({ available: false }));
    expect(await screen.findByText(/suggestions are unavailable/)).toBeTruthy();
  });
});

it("keeps the app standing when a page crashes, and moves between pages when scrollTo returns a promise", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("EventSource", class { close() {} });
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  window.scrollTo = (() => Promise.resolve()) as unknown as typeof window.scrollTo;
  const Broken = () => { throw new Error("boom"); };
  render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/map"]}><SessionProvider><MotionRoot><Routes>
      <Route element={<Layout />}><Route path="map" element={<p>map page</p>} /><Route path="districts" element={<Broken />} /></Route>
    </Routes></MotionRoot></SessionProvider></MemoryRouter></QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("link", { name: "Districts" }));
  expect(await screen.findByText("This page stopped working")).toBeTruthy();
  await userEvent.click(screen.getByRole("link", { name: "Map" }));
  expect(await screen.findByText("map page")).toBeTruthy();
});

it("marks an open report past its deadline as overdue, but not a resolved one", () => {
  const issue = { id: "1", title: "T", category: "pothole", status: "reported", supporters: 5, dueAt: "2020-01-01", createdAt: "2020-01-01", photoUrl: null, districtName: "Adyar" } as IssueSummary;
  wrap(<><IssueRow issue={issue} /><IssueRow issue={{ ...issue, id: "2", status: "resolved" }} /></>);
  expect(screen.getAllByText("Overdue")).toHaveLength(1);
  expect(screen.getAllByText(/Verified by 5/)).toHaveLength(2);
});

it("formats relative time in both directions", () => {
  const now = Date.parse("2026-01-10T00:00:00Z");
  expect(ago("2026-01-08T00:00:00Z", now)).toBe("2 days ago");
  expect(ago("2026-01-10T03:00:00Z", now)).toBe("in 3 hours");
});
