"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { fetchMe, signOutRequest, type AuthUser } from "../auth";
import {
  DriveImportButton,
  DriveImportList,
  useDriveImports,
} from "./drive-imports";
import {
  createDirectory,
  deleteDocument,
  downloadDocument,
  listDocuments,
  uploadDocument,
  type DocumentRecord,
} from "./documents";

type Crumb = {
  id: number | null;
  name: string;
};

function UserAvatar({ user }: { user: AuthUser }) {
  if (user.picture) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.picture}
        alt=""
        referrerPolicy="no-referrer"
        className="h-9 w-9 rounded-full"
      />
    );
  }

  const initial = (user.name || user.email || "?").charAt(0).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-zinc-200 text-sm font-medium text-zinc-700 dark:bg-zinc-700 dark:text-zinc-100"
    >
      {initial}
    </span>
  );
}

function ProfileMenu({
  user,
  onSignOut,
}: {
  user: AuthUser;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const displayName = user.name || user.email || "Signed in";

  useEffect(() => {
    if (!open) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={() => setOpen((current) => !current)}
        className="flex min-w-0 max-w-xs items-center gap-3 rounded-full py-1 pl-3 pr-2 text-left transition-colors hover:bg-black/[.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:hover:bg-white/[.06]"
      >
        <span className="min-w-0 text-right">
          <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-50">
            {displayName}
          </span>
          {user.name && user.email ? (
            <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
              {user.email}
            </span>
          ) : null}
        </span>
        <UserAvatar user={user} />
      </button>
      {open ? (
        <div
          ref={menuRef}
          id="account-menu"
          role="menu"
          aria-label="Account"
          className="absolute right-0 z-30 mt-2 min-w-40 overflow-hidden rounded-xl border border-zinc-200 bg-white py-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
            className="flex w-full items-center px-4 py-2 text-left text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-100 focus-visible:bg-zinc-100 focus-visible:outline-none dark:text-zinc-50 dark:hover:bg-zinc-800 dark:focus-visible:bg-zinc-800"
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

function formatBytes(size: number | null): string {
  if (size == null) {
    return "";
  }
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function CreateFolderDialog({
  open,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      setName("");
      setError(null);
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a folder name.");
      return;
    }
    setError(null);
    try {
      await onCreate(trimmed);
    } catch (caught: unknown) {
      setError(
        caught instanceof Error ? caught.message : "Could not create the folder.",
      );
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="create-folder-title"
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current && !busy) {
          onClose();
        }
      }}
      className="m-auto h-fit w-[min(28rem,calc(100%-2rem))] rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-950 shadow-xl backdrop:bg-zinc-950/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50"
    >
      <form onSubmit={(event) => void onSubmit(event)} className="p-6">
        <h2
          id="create-folder-title"
          className="text-base font-semibold tracking-tight"
        >
          Create folder
        </h2>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Enter a name for the new folder.
        </p>
        <label className="mt-4 block text-sm font-medium" htmlFor="folder-name">
          Folder name
        </label>
        <input
          ref={inputRef}
          id="folder-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="New folder"
          disabled={busy}
          className="mt-2 h-10 w-full rounded-lg border border-black/[.08] bg-white px-3 text-sm text-zinc-950 outline-none placeholder:text-zinc-400 focus:border-zinc-400 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-50"
        />
        {error ? (
          <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex h-9 items-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-9 items-center rounded-full bg-zinc-950 px-3 text-sm font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            Create
          </button>
        </div>
      </form>
    </dialog>
  );
}

function DocumentBrowser({
  driveConnected,
  pickerConfigured,
}: {
  driveConnected: boolean;
  pickerConfigured: boolean;
}) {
  const [crumbs, setCrumbs] = useState<Crumb[]>([
    { id: null, name: "All files" },
  ]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const parentId = crumbs[crumbs.length - 1]?.id ?? null;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    listDocuments(parentId, controller.signal)
      .then((payload) => {
        setDocuments(payload.documents);
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
        setDocuments([]);
        setError(
          caught instanceof Error ? caught.message : "Could not load documents.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [parentId]);

  async function refresh() {
    const payload = await listDocuments(parentId);
    setDocuments(payload.documents);
  }

  const drive = useDriveImports(parentId, () => {
    void refresh().catch((caught: unknown) => {
      setError(
        caught instanceof Error ? caught.message : "Could not load documents.",
      );
    });
  });

  async function onCreateFolder(name: string) {
    setBusy(true);
    setError(null);
    try {
      await createDirectory(name, parentId);
      setFolderOpen(false);
      await refresh();
    } catch (caught: unknown) {
      throw caught instanceof Error
        ? caught
        : new Error("Could not create the folder.");
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(file: File) {
    setBusy(true);
    setError(null);
    try {
      await uploadDocument(file, parentId);
      await refresh();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not upload the file.");
    } finally {
      setBusy(false);
    }
  }

  function onOpenDirectory(item: DocumentRecord) {
    if (item.kind !== "directory") {
      return;
    }
    setCrumbs((current) => [...current, { id: item.id, name: item.name }]);
  }

  async function onDownload(item: DocumentRecord) {
    setBusy(true);
    setError(null);
    try {
      await downloadDocument(item);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not download the file.");
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(item: DocumentRecord) {
    const message =
      item.kind === "directory"
        ? `Delete the folder “${item.name}” and everything inside it?`
        : `Delete “${item.name}”?`;
    if (!window.confirm(message)) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await deleteDocument(item.id);
      await refresh();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not delete that document.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-6 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Documents
          </h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Files you upload or import from Google Drive stay on this server
            and are visible only to you.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <button
            type="button"
            disabled={busy}
            onClick={() => setFolderOpen(true)}
            className="inline-flex h-9 items-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
          >
            Create folder
          </button>
          <DriveImportButton
            driveConnected={driveConnected}
            pickerConfigured={pickerConfigured}
            pickerBusy={drive.pickerBusy}
            disabled={busy}
            onImport={() => {
              void drive.openPicker();
            }}
          />
          <label className="inline-flex h-9 cursor-pointer items-center rounded-full bg-zinc-950 px-3 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200">
            Upload file
            <input
              type="file"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) {
                  void onUpload(file);
                }
              }}
            />
          </label>
        </div>
      </div>

      <nav aria-label="Folder path" className="mt-6 flex flex-wrap items-center gap-1 text-sm">
        {crumbs.map((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          return (
            <span key={`${crumb.id ?? "root"}-${index}`} className="flex items-center gap-1">
              {index > 0 ? (
                <span aria-hidden="true" className="text-zinc-400">
                  /
                </span>
              ) : null}
              {isLast ? (
                <span className="font-medium text-zinc-950 dark:text-zinc-50">
                  {crumb.name}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setCrumbs(crumbs.slice(0, index + 1))}
                  className="text-zinc-500 underline-offset-2 hover:underline dark:text-zinc-400"
                >
                  {crumb.name}
                </button>
              )}
            </span>
          );
        })}
      </nav>

      {driveConnected && !pickerConfigured ? (
        <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
          Set GOOGLE_API_KEY and GOOGLE_APP_ID to import from Google Drive.
        </p>
      ) : null}
      {drive.error ? (
        <p className="mt-4 text-sm text-red-600 dark:text-red-400" role="alert">
          {drive.error}
        </p>
      ) : null}
      <DriveImportList imports={drive.imports} />

      {error ? (
        <p className="mt-4 text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mt-4 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {loading ? (
          <p className="px-4 py-8 text-sm text-zinc-500 dark:text-zinc-400">
            Loading documents…
          </p>
        ) : documents.length === 0 ? (
          <p className="px-4 py-8 text-sm text-zinc-500 dark:text-zinc-400">
            This folder is empty.
          </p>
        ) : (
          <ul>
            {documents.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3 last:border-b-0 dark:border-zinc-800"
              >
                {item.kind === "directory" ? (
                  <button
                    type="button"
                    onClick={() => onOpenDirectory(item)}
                    disabled={busy}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-xs font-medium uppercase text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                    >
                      Dir
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-50">
                        {item.name}
                      </span>
                      <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                        Folder
                        {item.updated_at ? ` · ${formatWhen(item.updated_at)}` : ""}
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-xs font-medium uppercase text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                    >
                      File
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-50">
                        {item.name}
                      </span>
                      <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {formatBytes(item.size_bytes) || "File"}
                        {item.updated_at ? ` · ${formatWhen(item.updated_at)}` : ""}
                      </span>
                    </span>
                  </div>
                )}
                {item.kind === "file" ? (
                  <button
                    type="button"
                    onClick={() => void onDownload(item)}
                    disabled={busy}
                    className="inline-flex h-8 items-center rounded-full px-3 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <span className="sr-only">Download {item.name}</span>
                    <span aria-hidden="true">Download</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void onDelete(item)}
                  disabled={busy}
                  className="inline-flex h-8 items-center rounded-full px-3 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <span className="sr-only">Delete {item.name}</span>
                  <span aria-hidden="true">Delete</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <CreateFolderDialog
        open={folderOpen}
        busy={busy}
        onClose={() => {
          if (!busy) {
            setFolderOpen(false);
          }
        }}
        onCreate={onCreateFolder}
      />
    </main>
  );
}

export function DataroomShell() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [pickerConfigured, setPickerConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchMe(controller.signal)
      .then((payload) => {
        if (!payload.user) {
          router.replace("/");
          return;
        }
        setUser(payload.user);
        setDriveConnected(payload.driveConnected);
        setPickerConfigured(payload.pickerConfigured);
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
        router.replace("/");
      })
      .finally(() => {
        setLoading(false);
      });

    return () => controller.abort();
  }, [router]);

  async function signOut() {
    setError(null);
    try {
      await signOutRequest();
      router.replace("/");
    } catch {
      setError("Sign-out failed.");
    }
  }

  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50 font-sans dark:bg-zinc-950">
      <header className="flex h-16 items-center justify-between border-b border-zinc-200 bg-white px-6 dark:border-zinc-800 dark:bg-zinc-900">
        <p className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
          Virtual Data Room
        </p>
        {user ? (
          <ProfileMenu
            user={user}
            onSignOut={() => {
              void signOut();
            }}
          />
        ) : (
          <div className="h-9 w-36" aria-hidden="true" />
        )}
      </header>
      {error ? (
        <p className="px-6 py-3 text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : null}
      {loading ? <span className="sr-only">Loading account</span> : null}
      {user ? (
        <DocumentBrowser
          driveConnected={driveConnected}
          pickerConfigured={pickerConfigured}
        />
      ) : null}
    </div>
  );
}
