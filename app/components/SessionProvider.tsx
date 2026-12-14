"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  startTransition,
  type ReactNode,
} from "react";
import { getHealth, getMe, login as apiLogin, logout as apiLogout } from "@/lib/api";
import type { SessionUser } from "@/lib/types";
import { clearOfflineData } from "@/components/Pwa";

interface SessionValue {
  /** Whether the engine enforces authentication (COOKIE_SECRET set). */
  authEnabled: boolean;
  /** The logged-in user, or null when not authenticated. */
  user: SessionUser | null;
  /** True when access is allowed (open mode, or a valid session). */
  authenticated: boolean;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [authEnabled, setAuthEnabled] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let enabled = false;
      let me: SessionUser | null = null;
      try {
        const health = await getHealth();
        enabled = health.auth_enabled;
        if (enabled) {
          try {
            me = (await getMe()).user;
          } catch {
            me = null;
          }
        }
      } catch {
        enabled = false;
      }
      if (cancelled) return;
      // A transition, so a fast reply can't update the session context while
      // the app shell's Suspense boundary is still hydrating on a cold first
      // load (that forced a client re-render and React error #418).
      startTransition(() => {
        setAuthEnabled(enabled);
        setUser(me);
        setLoading(false);
      });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const u = await apiLogin(email, password);
    setUser(u);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      /* ignore */
    }
    clearOfflineData();
    setUser(null);
  }, []);

  const authenticated = !authEnabled || user !== null;

  return (
    <Ctx.Provider value={{ authEnabled, user, authenticated, loading, login, logout }}>
      {children}
    </Ctx.Provider>
  );
}

export function useSession(): SessionValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSession must be used within SessionProvider");
  return ctx;
}
