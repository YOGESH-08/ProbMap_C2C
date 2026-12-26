import type { SessionUser } from "@fixmyjilla/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

// Held in memory only. A script injected into the page finds nothing in storage to steal.
let accessToken: string | null = null;
let refreshing: Promise<SessionUser | null> | null = null;
let onSignedOut = () => {};

export const setAccessToken = (t: string | null) => void (accessToken = t);
export const onSessionEnd = (fn: () => void) => void (onSignedOut = fn);

/** Calls that expire together share one refresh; a second would look like token theft to the server. */
export function refresh(): Promise<SessionUser | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch("/api/v1/auth/refresh", { method: "POST" });
      if (res.status !== 200) return null;
      const session = (await res.json()) as { accessToken: string; user: SessionUser };
      accessToken = session.accessToken;
      return session.user;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function send(path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  try {
    return await fetch(`/api/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "Could not reach FixMyJilla. Check your connection and try again.");
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let res = await send(path, init);
  if (res.status === 401 && accessToken) {
    if (await refresh()) res = await send(path, init);
    else {
      accessToken = null;
      onSignedOut();
    }
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string; details?: { field: string; message: string }[] };
  } | null;
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  throw new ApiError(
    res.status,
    body?.error?.message ?? "Something went wrong. Try again.",
    Object.fromEntries(details.map((d) => [d.field, d.message])),
  );
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const res = await request(path, {
    method,
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    headers: form || body === undefined ? undefined : { "content-type": "application/json" },
  });
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => call<T>("GET", path),
  post: <T>(path: string, body?: unknown) => call<T>("POST", path, body),
  patch: <T>(path: string, body?: unknown) => call<T>("PATCH", path, body),
  delete: <T>(path: string) => call<T>("DELETE", path),
  blob: async (path: string) => (await request(path)).blob(),
};

export function toQuery(params: Record<string, string | number | boolean | undefined | null>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  return q.size ? `?${q}` : "";
}

export function toForm(fields: Record<string, string | number>, photo: Blob) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
  form.set("photo", photo, "photo.jpg");
  return form;
}
