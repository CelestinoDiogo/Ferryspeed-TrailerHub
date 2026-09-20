"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { resolveRoleAwareEntryPath } from "@/lib/auth/app-entry-path";
import {
  canCompletePasswordSetup,
  clearPasswordSetupPending,
  hasPasswordSetupPending,
  isPasswordSetupAuthEvent,
  isPasswordSetupCallbackUrl,
  markPasswordSetupPending,
  validatePasswordSetup,
} from "@/lib/auth/password-setup";
import { isStandaloneDisplay } from "@/lib/pwa/install-state";
import { supabase } from "@/lib/supabase";

const AUTH_SETUP_TIMEOUT_MS = 10_000;
const INVALID_LINK_MESSAGE =
  "This password link is invalid or has expired. Request a new invitation or password reset from an Administrator.";

type SetupStatus = "checking" | "ready" | "invalid" | "success";

const withTimeout = async <T,>(promise: PromiseLike<T>, timeoutMs: number, label: string): Promise<T> => {
  return await Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error(`${label} timed out.`)), timeoutMs);
    }),
  ]);
};

function SetPasswordContent() {
  const router = useRouter();
  const [status, setStatus] = useState<SetupStatus>("checking");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [initialHref] = useState(() => (typeof window === "undefined" ? "" : window.location.href));

  const standalone = useMemo(
    () =>
      typeof window !== "undefined"
        ? isStandaloneDisplay({
            matchMediaStandalone: window.matchMedia("(display-mode: standalone)").matches,
            navigatorStandalone: (window.navigator as Navigator & { standalone?: boolean }).standalone,
          })
        : false,
    [],
  );

  const continueToApp = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    let roleKey: string | null = null;
    let isActive: boolean | null = null;

    if (user?.id) {
      const { data: roleRow } = await supabase
        .from("app_user_roles")
        .select("role_key, is_active")
        .eq("user_id", user.id)
        .maybeSingle();

      roleKey = typeof roleRow?.role_key === "string" ? roleRow.role_key : null;
      isActive = typeof roleRow?.is_active === "boolean" ? roleRow.is_active : null;
    }

    const targetPath = resolveRoleAwareEntryPath({
      roleKey,
      isActive,
      returnTo: null,
      standalone,
    });

    router.replace(targetPath);
    router.refresh();
  }, [router, standalone]);

  useEffect(() => {
    let active = true;
    let becameReady = false;
    const fromCallback = isPasswordSetupCallbackUrl(initialHref);
    if (fromCallback) {
      markPasswordSetupPending();
    }

    const settle = (nextStatus: SetupStatus, nextError?: string | null) => {
      if (!active) {
        return;
      }

      if (nextStatus === "ready") {
        becameReady = true;
      }

      if (nextStatus === "invalid" && becameReady) {
        return;
      }

      setStatus(nextStatus);
      if (nextStatus === "invalid") {
        clearPasswordSetupPending();
        setError(nextError ?? INVALID_LINK_MESSAGE);
      }
    };

    const evaluateSession = async (authEvent: string | null) => {
      try {
        const { data, error: sessionError } = await withTimeout(
          supabase.auth.getSession(),
          AUTH_SETUP_TIMEOUT_MS,
          "Supabase auth.getSession",
        );

        if (!active) {
          return;
        }

        const hasSession = Boolean(!sessionError && data.session?.access_token);
        const pending = fromCallback || hasPasswordSetupPending() || isPasswordSetupAuthEvent(authEvent);
        if (canCompletePasswordSetup({ href: initialHref, authEvent, hasSession, pending })) {
          markPasswordSetupPending();
          settle("ready");
          return;
        }

        if (pending) {
          return;
        }

        settle("invalid");
      } catch {
        if (!fromCallback && !hasPasswordSetupPending()) {
          settle("invalid");
        }
      }
    };

    const timeoutId = window.setTimeout(() => {
      if (!becameReady) {
        settle("invalid");
      }
    }, AUTH_SETUP_TIMEOUT_MS);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) {
        return;
      }

      if (isPasswordSetupAuthEvent(event) && session?.access_token) {
        markPasswordSetupPending();
        settle("ready");
        return;
      }

      if (event === "SIGNED_IN" && session?.access_token && (fromCallback || hasPasswordSetupPending())) {
        markPasswordSetupPending();
        settle("ready");
      }
    });

    void evaluateSession(null);

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      subscription.unsubscribe();
    };
  }, [initialHref]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSubmitting || status !== "ready") {
      return;
    }

    const validationError = validatePasswordSetup(password, confirmPassword);
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message || "Unable to update your password. Please request a new link.");
        return;
      }

      setPassword("");
      setConfirmPassword("");
      clearPasswordSetupPending();
      setStatus("success");
    } catch {
      setError("Unable to update your password. Please request a new link.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10 text-slate-900 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-xl rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-700">Ferryspeed TrailerHub</p>
        <h1 className="mt-3 text-2xl font-semibold text-slate-950">
          {status === "success" ? "Password updated successfully" : "Set your password"}
        </h1>
        <p className="mt-3 text-sm text-slate-600">
          {status === "success"
            ? "Your password has been saved. Continue to TrailerHub, or sign in with your new password."
            : "Choose a new password for your TrailerHub account. You will not see this password again after you continue."}
        </p>

        {status === "checking" ? <p className="mt-6 text-sm text-slate-600">Checking your password link...</p> : null}

        {status === "invalid" ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">{error}</div>
            <button
              type="button"
              onClick={() => router.replace("/login")}
              className="rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50"
            >
              Go to Sign In
            </button>
          </div>
        ) : null}

        {status === "ready" ? (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="new-password" className="mb-1 block text-sm font-medium text-slate-700">
                New Password
              </label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={isSubmitting}
                className="w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-cyan-600"
                required
              />
            </div>
            <div>
              <label htmlFor="confirm-password" className="mb-1 block text-sm font-medium text-slate-700">
                Confirm Password
              </label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                disabled={isSubmitting}
                className="w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-cyan-600"
                required
              />
            </div>
            {error ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">{error}</div>
            ) : null}
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Setting Password..." : "Set Password"}
            </button>
          </form>
        ) : null}

        {status === "success" ? (
          <div className="mt-6 space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              Password updated successfully.
            </div>
            <button
              type="button"
              onClick={() => {
                void continueToApp();
              }}
              className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Continue to TrailerHub
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export default function SetPasswordPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-slate-100 px-4 py-10 text-slate-900 sm:px-6 lg:px-8" />}>
      <SetPasswordContent />
    </Suspense>
  );
}
