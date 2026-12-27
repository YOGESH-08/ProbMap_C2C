import type { AppConfig, LoginInput, RegisterInput, SessionUser } from "@fixmyjilla/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, onSessionEnd, refresh, setAccessToken } from "./api.ts";

interface Session {
  user: SessionUser | null;
  /** false until the first refresh attempt has settled. */
  ready: boolean;
  isStaff: boolean;
  signIn: (input: LoginInput) => Promise<SessionUser>;
  register: (input: RegisterInput) => Promise<SessionUser>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
}

const Context = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const queries = useQueryClient();

  const reload = useCallback(async () => {
    setUser(await refresh());
    setReady(true);
  }, []);
  useEffect(() => {
    onSessionEnd(() => setUser(null));
    void reload();
  }, [reload]);

  const value = useMemo<Session>(() => {
    const begin = async (path: string, input: LoginInput | RegisterInput) => {
      const session = await api.post<{ accessToken: string; user: SessionUser }>(path, input);
      setAccessToken(session.accessToken);
      // Answers fetched while signed out differ (isMine, contact details), so drop them.
      queries.clear();
      setUser(session.user);
      return session.user;
    };
    return {
      user,
      ready,
      reload,
      isStaff: user?.role === "admin" || user?.role === "superadmin",
      signIn: (input) => begin("/auth/login", input),
      register: (input) => begin("/auth/register", input),
      signOut: async () => {
        await api.post("/auth/logout");
        setAccessToken(null);
        setUser(null);
        queries.clear();
      },
    };
  }, [user, ready, reload, queries]);
  return <Context value={value}>{children}</Context>;
}

export function useSession() {
  const session = useContext(Context);
  if (!session) throw new Error("useSession needs SessionProvider");
  return session;
}

export const useConfig = () =>
  useQuery({ queryKey: ["config"], queryFn: () => api.get<AppConfig>("/config"), staleTime: Infinity });
