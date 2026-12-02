"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  createDriveImports,
  fetchPickerConfig,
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
  return [...created, ...current.filter((item) => !seen.has(item.id))].slice(0, 30);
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

export function useDriveImports(
  parentId: number | null,
  onDocumentsChanged: () => void,
) {
  const [imports, setImports] = useState<DriveImportRecord[]>([]);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pickerBusy, setPickerBusy] = useState(false);
  const importsRef = useRef<DriveImportRecord[]>([]);
  const onChangedRef = useRef(onDocumentsChanged);
  const ticket = useRef(0);
  onChangedRef.current = onDocumentsChanged;

  useEffect(() => {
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
    const timer = window.setInterval(() => {
      void poll();
    }, IMPORT_POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [parentId]);

  async function openPicker() {
    setPickerBusy(true);
    setActionError(null);
    try {
      const config = await fetchPickerConfig();
      const selected = await openDrivePicker(config);
      if (!selected || selected.length === 0) {
        return;
      }
      const created = await createDriveImports(selected, parentId);
      ticket.current += 1;
      const merged = mergeImports(created, importsRef.current);
      importsRef.current = merged;
      setImports(merged);
    } catch (caught: unknown) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "Could not import from Google Drive.",
      );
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
    "inline-flex h-9 items-center justify-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]";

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

export function DriveImportList({ imports }: { imports: DriveImportRecord[] }) {
  if (imports.length === 0) {
    return null;
  }
  return (
    <section className="mt-4" aria-live="polite">
      <h2 className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
        Google Drive imports
      </h2>
      <ul className="mt-2 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {imports.map((item) => (
          <li
            key={item.id}
            className="flex items-start justify-between gap-3 border-b border-zinc-100 px-4 py-3 last:border-b-0 dark:border-zinc-800"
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
                  : "text-zinc-500 dark:text-zinc-400"
              }`}
            >
              {STATUS_LABEL[item.status] ?? item.status}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
