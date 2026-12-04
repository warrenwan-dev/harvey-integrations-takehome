"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  createDriveImports,
  fetchPickerConfig,
  DRIVE_IMPORT_LIST_LIMIT,
  listDriveImports,
  openDrivePicker,
  type DriveImportRecord,
  type DriveImportStatus,
} from "./drive";

const IMPORT_POLL_INTERVAL_MS = 5000;

const STATUS_LABEL: Record<DriveImportStatus, string> = {
  queued: "Queued",
  importing: "Importing",
  completed: "Completed",
  failed: "Failed",
};

function mergeImports(
  created: DriveImportRecord[],
  current: DriveImportRecord[],
): DriveImportRecord[] {
  const seen = new Set(created.map((item) => item.id));
  return [...created, ...current.filter((item) => !seen.has(item.id))].slice(
    0,
    DRIVE_IMPORT_LIST_LIMIT,
  );
}

function importsFinished(
  previous: DriveImportRecord[],
  next: DriveImportRecord[],
  parentId: number | null,
): boolean {
  const before = new Map(previous.map((item) => [item.id, item.status]));
  return next.some((item) => {
    const prior = before.get(item.id);
    return (
      prior !== undefined &&
      prior !== item.status &&
      (item.status === "completed" || item.status === "failed") &&
      (item.parent_id ?? null) === parentId
    );
  });
}

function hasPendingImports(imports: DriveImportRecord[]): boolean {
  return imports.some(
    (item) => item.status === "queued" || item.status === "importing",
  );
}

export function useDriveImports(
  parentId: number | null,
  onDocumentsChanged: () => void,
  enabled = true,
) {
  const [imports, setImports] = useState<DriveImportRecord[]>([]);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);
  const importsRef = useRef<DriveImportRecord[]>([]);
  const onChangedRef = useRef(onDocumentsChanged);
  const ticket = useRef(0);
  const pending = hasPendingImports(imports);
  onChangedRef.current = onDocumentsChanged;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let stopped = false;

    async function poll() {
      const mine = ++ticket.current;
      try {
        const next = await listDriveImports();
        if (stopped || mine !== ticket.current) {
          return;
        }
        const previous = importsRef.current;
        importsRef.current = next;
        setImports(next);
        setPollError(null);
        if (importsFinished(previous, next, parentId)) {
          onChangedRef.current();
        }
      } catch (caught: unknown) {
        if (stopped || mine !== ticket.current) {
          return;
        }
        setPollError(
          caught instanceof Error
            ? caught.message
            : "Could not load Google Drive imports.",
        );
      }
    }

    void poll();
    if (!pending) {
      return () => {
        stopped = true;
      };
    }

    const timer = window.setInterval(() => {
      void poll();
    }, IMPORT_POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [enabled, parentId, pending]);

  async function openPicker(): Promise<"imported" | "cancelled" | "error"> {
    setPickerBusy(true);
    setActionError(null);
    try {
      const config = await fetchPickerConfig();
      const selected = await openDrivePicker(config);
      if (!selected || selected.length === 0) {
        return "cancelled";
      }
      const created = await createDriveImports(selected, parentId);
      ticket.current += 1;
      const merged = mergeImports(created, importsRef.current);
      importsRef.current = merged;
      setImports(merged);
      return "imported";
    } catch (caught: unknown) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not import from Google Drive.",
      );
      return "error";
    } finally {
      setPickerBusy(false);
    }
  }

  return {
    imports,
    error: actionError ?? pollError,
    pickerBusy,
    openPicker,
  };
}

export function DriveImportButton({
  driveConnected,
  pickerConfigured,
  pickerBusy,
  disabled,
  onImport,
}: {
  driveConnected: boolean;
  pickerConfigured: boolean;
  pickerBusy: boolean;
  disabled: boolean;
  onImport: () => void;
}) {
  const connectHref = useMemo(() => {
    if (typeof window === "undefined") {
      return "/api/auth/google";
    }
    const params = new URLSearchParams({ origin: window.location.origin });
    return `/api/auth/google?${params.toString()}`;
  }, []);
  const className =
    "inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]";

  if (!driveConnected) {
    return (
      <a href={connectHref} className={className}>
        Connect Google Drive
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={onImport}
      disabled={disabled || pickerBusy || !pickerConfigured}
      className={className}
    >
      {pickerBusy ? "Opening Drive…" : "Import from Drive"}
    </button>
  );
}

function pendingCount(imports: DriveImportRecord[]): number {
  return imports.filter((item) =>
    item.status === "queued" || item.status === "importing",
  ).length;
}

function failedCount(imports: DriveImportRecord[]): number {
  return imports.filter((item) => item.status === "failed").length;
}

function importSummary(imports: DriveImportRecord[]): string {
  const pending = pendingCount(imports);
  if (imports.length === 0) {
    return "Files you import from Google Drive show up here.";
  }
  if (pending === 1) {
    return "1 import in progress.";
  }
  if (pending > 1) {
    return `${pending} imports in progress.`;
  }
  return "Recent imports.";
}

function ImportIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path
        d="M12 3v12m0 0-4-4m4 4 4-4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DriveImportNotifications({
  imports,
  error,
  openSignal,
}: {
  imports: DriveImportRecord[];
  error: string | null;
  openSignal: number;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const seenSignal = useRef(openSignal);
  const pending = pendingCount(imports);
  const failed = failedCount(imports);
  const badge = pending > 0 ? pending : failed;
  const buttonLabel =
    pending > 0
      ? `Google Drive imports, ${pending} in progress`
      : failed > 0
        ? `Google Drive imports, ${failed} failed`
        : error
          ? "Google Drive imports, could not refresh"
          : "Google Drive imports";

  useEffect(() => {
    if (openSignal === seenSignal.current) {
      return;
    }
    seenSignal.current = openSignal;
    setOpen(true);
  }, [openSignal]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    return () => dialog?.close();
  }, []);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={buttonLabel}
        onClick={() => setOpen(true)}
        className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-solid border-black/[.08] text-zinc-700 transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:text-zinc-200 dark:hover:bg-[#1a1a1a]"
      >
        <ImportIcon />
        {badge > 0 ? (
          <span
            className={`absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none text-white ${
              pending > 0 ? "bg-zinc-950 dark:bg-zinc-50 dark:text-zinc-950" : "bg-red-600"
            }`}
          >
            {badge > 9 ? "9+" : badge}
          </span>
        ) : error ? (
          <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-600" />
        ) : null}
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby="drive-imports-title"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialogRef.current) {
            setOpen(false);
          }
        }}
        className="m-auto h-fit max-h-[min(32rem,calc(100%-2rem))] w-[min(32rem,calc(100%-2rem))] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-950 shadow-xl backdrop:bg-zinc-950/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div>
            <h2
              id="drive-imports-title"
              className="text-base font-semibold tracking-tight"
            >
              Google Drive imports
            </h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              {importSummary(imports)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lg leading-none text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            ×
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {error ? (
            <p className="px-6 py-3 text-sm text-red-600 dark:text-red-400" role="alert">
              {error}
            </p>
          ) : null}
          {imports.length === 0 ? (
            <p className="px-6 py-8 text-sm text-zinc-500 dark:text-zinc-400">
              No imports yet.
            </p>
          ) : (
            <ul aria-live="polite">
              {imports.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 border-b border-zinc-100 px-6 py-3 last:border-b-0 dark:border-zinc-800"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-50">
                      {item.name}
                    </span>
                    {item.error ? (
                      <span className="mt-0.5 block text-xs text-red-600 dark:text-red-400">
                        {item.error}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`shrink-0 text-xs font-medium ${
                      item.status === "failed"
                        ? "text-red-600 dark:text-red-400"
                        : item.status === "completed"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-zinc-500 dark:text-zinc-400"
                    }`}
                  >
                    {STATUS_LABEL[item.status] ?? item.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </dialog>
    </>
  );
}
