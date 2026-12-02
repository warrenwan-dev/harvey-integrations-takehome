import { GoogleAuth } from "./google-auth";

export default function Home() {
  return (
    <div className="flex min-h-full flex-1 items-center justify-center bg-zinc-100 px-4 py-16 font-sans dark:bg-zinc-950">
      <div
        role="dialog"
        aria-labelledby="vdr-title"
        aria-describedby="vdr-description"
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-8 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500 dark:text-zinc-400">
          Acme Corp
        </p>
        <h1
          id="vdr-title"
          className="mt-2 text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
        >
          Virtual Data Room
        </h1>
        <p
          id="vdr-description"
          className="mt-3 text-sm leading-6 text-zinc-600 dark:text-zinc-400"
        >
          Confidential deal materials for authorized reviewers. Sign in to
          continue.
        </p>
        <div className="mt-6">
          <GoogleAuth />
        </div>
      </div>
    </div>
  );
}
