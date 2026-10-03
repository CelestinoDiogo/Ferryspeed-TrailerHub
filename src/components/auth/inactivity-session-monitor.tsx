"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  INACTIVITY_LOGOUT_FLAG,
  LAST_ACTIVITY_STORAGE_KEY,
  isTrustedUserActivity,
  readInactivityDecision,
  type InactivityPhase,
} from "@/lib/auth/inactivity-session";
import { supabase } from "@/lib/supabase";

const RECHECK_INTERVAL_MS = 1000;

type InactivitySessionMonitorProps = {
  children: ReactNode;
};

export function InactivitySessionMonitor({ children }: InactivitySessionMonitorProps) {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const expiringRef = useRef(false);
  const [phase, setPhase] = useState<InactivityPhase | "pending">("pending");

  useEffect(() => {
    const expireSession = async () => {
      if (expiringRef.current) {
        return;
      }

      expiringRef.current = true;
      setPhase("expired");
      window.sessionStorage.setItem(INACTIVITY_LOGOUT_FLAG, "1");
      window.localStorage.removeItem(LAST_ACTIVITY_STORAGE_KEY);

      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch {
        // signOut still removes the local session for ordinary failures.
        // Leave the authenticated screen either way.
      }

      routerRef.current.replace("/login?reason=inactivity");
      routerRef.current.refresh();
    };

    const evaluate = (allowInitialize: boolean) => {
      if (expiringRef.current) {
        return;
      }

      const now = Date.now();
      const decision = readInactivityDecision(
        window.localStorage.getItem(LAST_ACTIVITY_STORAGE_KEY),
        now,
        allowInitialize,
      );

      if (decision.persist) {
        window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(decision.timestamp));
      }

      if (decision.phase === "expired") {
        void expireSession();
        return;
      }

      setPhase((current) => (current === decision.phase ? current : decision.phase));
    };

    const recordActivity = (now: number) => {
      if (expiringRef.current) {
        return;
      }

      window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(now));
      setPhase("active");
    };

    const recheckWithoutReset = () => {
      evaluate(false);
    };

    const onActivity = (event: Event) => {
      if (!isTrustedUserActivity(event)) {
        return;
      }

      recordActivity(Date.now());
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== LAST_ACTIVITY_STORAGE_KEY) {
        return;
      }

      evaluate(false);
    };

    evaluate(true);

    const intervalId = window.setInterval(() => {
      evaluate(false);
    }, RECHECK_INTERVAL_MS);

    window.addEventListener("visibilitychange", recheckWithoutReset);
    window.addEventListener("pageshow", recheckWithoutReset);
    window.addEventListener("focus", recheckWithoutReset);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pointerdown", onActivity, true);
    window.addEventListener("keydown", onActivity, true);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("visibilitychange", recheckWithoutReset);
      window.removeEventListener("pageshow", recheckWithoutReset);
      window.removeEventListener("focus", recheckWithoutReset);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pointerdown", onActivity, true);
      window.removeEventListener("keydown", onActivity, true);
    };
  }, []);

  const staySignedIn = () => {
    if (expiringRef.current) {
      return;
    }

    window.localStorage.setItem(LAST_ACTIVITY_STORAGE_KEY, String(Date.now()));
    setPhase("active");
  };

  if (phase === "pending" || phase === "expired") {
    return null;
  }

  return (
    <>
      {children}
      {phase === "warning" ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 px-4 py-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="inactivity-session-title"
            className="w-full max-w-md rounded-3xl border border-amber-200 bg-white p-8 text-slate-900 shadow-sm"
          >
            <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-700">Ferryspeed TrailerHub</p>
            <h2 id="inactivity-session-title" className="mt-3 text-2xl font-semibold text-slate-950">
              Session expiring
            </h2>
            <p className="mt-3 text-sm text-slate-700">Your session will expire in 1 minute due to inactivity.</p>
            <div className="mt-6">
              <button
                type="button"
                autoFocus
                onClick={staySignedIn}
                className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Stay signed in
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
