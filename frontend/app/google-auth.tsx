"use client";

import { useEffect, useMemo, useState } from "react";

type AuthUser = {
  email?: string | null;
  name?: string | null;
  picture?: string | null;
};

type MeResponse = {
  user: AuthUser | null;
  googleConfigured: boolean;
};

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google sign-in was cancelled.",
  auth_failed: "Google sign-in failed. Check the callback URL in Google Cloud.",
  not_configured: "Google OAuth is not configured on the server.",
};

function GoogleLogo() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 48 48"
      className="h-5 w-5"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function GoogleAuth() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const signInHref = useMemo(() => {
    if (typeof window === "undefined") {
      return "/api/auth/google";
    }
    const params = new URLSearchParams({ origin: window.location.origin });
    return `/api/auth/google?${params.toString()}`;
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error");
    if (authError) {
      setError(AUTH_ERROR_MESSAGES[authError] ?? "Google sign-in failed.");
      window.history.replaceState({}, "", window.location.pathname);
    }

    const controller = new AbortController();
    fetch("/api/auth/me", { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Request failed (${response.status})`);
        }
        return (await response.json()) as MeResponse;
      })
      .then((payload) => {
        setUser(payload.user);
        setConfigured(payload.googleConfigured);
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
        setError("Could not load sign-in status.");
      })
      .finally(() => {
        setLoading(false);
      });

    return () => controller.abort();
  }, []);

  async function signOut() {
    setError(null);
    const response = await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
    if (!response.ok) {
      setError("Sign-out failed.");
      return;
    }
    setUser(null);
  }

  return (
    <div className="flex w-full flex-col gap-2">
      {loading ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Checking Google sign-in…
        </p>
      ) : user ? (
        <div className="flex flex-wrap items-center gap-3">
          {user.picture ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={user.picture}
              alt=""
              referrerPolicy="no-referrer"
              className="h-9 w-9 rounded-full"
            />
          ) : null}
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-black dark:text-zinc-50">
              {user.name || user.email || "Signed in"}
            </p>
            {user.name && user.email ? (
              <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">
                {user.email}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              void signOut();
            }}
            className="inline-flex h-10 items-center rounded-full border border-solid border-black/[.08] px-4 text-sm font-medium transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
          >
            Sign out
          </button>
        </div>
      ) : configured ? (
        <a
          href={signInHref}
          className="inline-flex h-12 w-full items-center justify-center gap-3 rounded-full border border-solid border-black/[.08] bg-white px-5 text-sm font-medium text-[#1f1f1f] transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-50 dark:hover:bg-[#1a1a1a] md:w-auto"
        >
          <GoogleLogo />
          Sign in with Google
        </a>
      ) : (
        <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
          Google sign-in is not configured. Add{" "}
          <code className="rounded bg-black/[.06] px-1.5 py-0.5 font-mono text-[0.9em] dark:bg-white/[.08]">
            GOOGLE_CLIENT_ID
          </code>{" "}
          and{" "}
          <code className="rounded bg-black/[.06] px-1.5 py-0.5 font-mono text-[0.9em] dark:bg-white/[.08]">
            GOOGLE_CLIENT_SECRET
          </code>{" "}
          as described in the README.
        </p>
      )}
      {error ? (
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}
    </div>
  );
}
