"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

import { fetchMe, signOutRequest, type AuthUser } from "../auth";
import {
  DriveImportButton,
  DriveImportNotifications,
  useDriveImports,
} from "./drive-imports";
import {
  createDirectory,
  deleteDocument,
  DOCUMENT_PAGE_SIZE,
  downloadDocument,
  listDocuments,
  MAX_FOLDER_NAME_LENGTH,
  uploadDocument,
  type DocumentRecord,
} from "./documents";
import { DownloadPromptDialog, FilePreviewDialog } from "./file-preview";
import { fileIconKind, previewKind } from "./file-types";

const SEARCH_DEBOUNCE_MS = 300;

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

function ProfileIdentity({ user }: { user: AuthUser }) {
  const displayName = user.name || user.email || "Signed in";
  return (
    <>
      <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-50">
        {displayName}
      </span>
      {user.name && user.email ? (
        <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
          {user.email}
        </span>
      ) : null}
    </>
  );
}

function ProfileMenu({
  user,
  onSignOut,
  compact,
}: {
  user: AuthUser;
  onSignOut: () => void;
  compact: boolean;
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
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label={compact ? displayName : undefined}
        onClick={() => setOpen((current) => !current)}
        className={`flex items-center rounded-full text-left transition-colors hover:bg-black/[.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:hover:bg-white/[.06] ${
          compact
            ? "p-0.5"
            : "min-w-0 max-w-xs gap-3 py-1 pl-3 pr-2"
        }`}
      >
        {compact ? null : (
          <span className="min-w-0 text-right">
            <ProfileIdentity user={user} />
          </span>
        )}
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
    if (trimmed.length > MAX_FOLDER_NAME_LENGTH) {
      setError(
        `Folder name must be at most ${MAX_FOLDER_NAME_LENGTH} characters.`,
      );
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
          type="text"
          value={name}
          onChange={(event) =>
            setName(event.target.value.slice(0, MAX_FOLDER_NAME_LENGTH))
          }
          placeholder="New folder"
          maxLength={MAX_FOLDER_NAME_LENGTH}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="folder-name-count"
          className="mt-2 h-10 w-full rounded-lg border border-black/[.08] bg-white px-3 text-sm text-zinc-950 outline-none placeholder:text-zinc-400 focus:border-zinc-400 dark:border-white/[.145] dark:bg-zinc-950 dark:text-zinc-50"
        />
        <p
          id="folder-name-count"
          className="mt-1 text-xs text-zinc-500 dark:text-zinc-400"
        >
          {name.length} / {MAX_FOLDER_NAME_LENGTH}
        </p>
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

type FailedUpload = {
  file: File;
  message: string;
};

function sameFile(left: File, right: File): boolean {
  return (
    left.name === right.name &&
    left.size === right.size &&
    left.lastModified === right.lastModified
  );
}

function filesFromDataTransfer(dataTransfer: DataTransfer): File[] {
  const items = Array.from(dataTransfer.items ?? []);
  if (items.length === 0) {
    return Array.from(dataTransfer.files);
  }
  const files: File[] = [];
  for (const item of items) {
    if (item.kind !== "file") {
      continue;
    }
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => { isDirectory: boolean } | null;
    };
    const entry = withEntry.webkitGetAsEntry?.() ?? null;
    if (entry?.isDirectory) {
      continue;
    }
    const file = item.getAsFile();
    if (file) {
      files.push(file);
    }
  }
  return files;
}

function UploadFilesDialog({
  open,
  busy,
  onClose,
  onUpload,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onUpload: (files: File[]) => Promise<FailedUpload[]>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const browseRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      setFiles([]);
      setErrors([]);
      setDragging(false);
      dragDepth.current = 0;
      dialog.showModal();
      browseRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function addFiles(incoming: File[]) {
    if (incoming.length === 0) {
      setErrors(["Add files to upload. Folders cannot be dropped here."]);
      return;
    }
    setErrors([]);
    setFiles((current) => {
      const next = [...current];
      for (const file of incoming) {
        if (!next.some((item) => sameFile(item, file))) {
          next.push(file);
        }
      }
      return next;
    });
  }

  function openFilePicker() {
    if (!busy) {
      fileInputRef.current?.click();
    }
  }

  function onDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragging(false);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (busy) {
      return;
    }
    addFiles(filesFromDataTransfer(event.dataTransfer));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (files.length === 0) {
      setErrors(["Add at least one file."]);
      return;
    }
    setErrors([]);
    const failed = await onUpload(files);
    if (failed.length > 0) {
      setFiles(failed.map((item) => item.file));
      setErrors(failed.map((item) => `${item.file.name}: ${item.message}`));
    }
  }

  const uploadLabel =
    files.length === 1 ? "Upload 1 file" : `Upload ${files.length} files`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="upload-files-title"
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
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => event.preventDefault()}
      className="m-auto h-fit w-[min(32rem,calc(100%-2rem))] rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-950 shadow-xl backdrop:bg-zinc-950/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50"
    >
      <form onSubmit={(event) => void onSubmit(event)} className="p-6">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          disabled={busy}
          className="sr-only"
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            const selected = Array.from(event.target.files ?? []);
            event.target.value = "";
            addFiles(selected);
          }}
        />
        <h2 id="upload-files-title" className="text-base font-semibold tracking-tight">
          Upload files
        </h2>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Drag and drop one or more files, or pick them from your computer.
        </p>
        <div
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={(event) => {
            if (busy) {
              return;
            }
            const target = event.target;
            if (target instanceof Element && target.closest("button")) {
              return;
            }
            openFilePicker();
          }}
          className={`mt-4 rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${
            dragging
              ? "border-zinc-950 bg-zinc-50 dark:border-zinc-50 dark:bg-zinc-800"
              : "border-zinc-300 dark:border-zinc-700"
          } ${busy ? "opacity-60" : "cursor-pointer"}`}
        >
          <p className="text-sm font-medium">
            {dragging ? "Drop to add files" : "Drag and drop files here"}
          </p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            You can drop several files at once.
          </p>
          <button
            ref={browseRef}
            type="button"
            onClick={openFilePicker}
            disabled={busy}
            className="mt-4 inline-flex h-9 items-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
          >
            Pick from local disk
          </button>
        </div>
        {files.length > 0 ? (
          <ul
            aria-label="Files to upload"
            className="mt-4 max-h-48 space-y-1 overflow-y-auto"
          >
            {files.map((file, index) => (
              <li
                key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                className="flex items-center gap-3 rounded-lg px-2 py-1.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{file.name}</span>
                  <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {formatBytes(file.size) || "File"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
                  }}
                  disabled={busy}
                  className="inline-flex h-8 items-center rounded-full px-3 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <span className="sr-only">Remove {file.name}</span>
                  <span aria-hidden="true">Remove</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {errors.length > 0 ? (
          <ul className="mt-3 space-y-1" role="alert">
            {errors.map((message, index) => (
              <li key={`${message}-${index}`} className="text-sm text-red-600 dark:text-red-400">
                {message}
              </li>
            ))}
          </ul>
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
            disabled={busy || files.length === 0}
            className="inline-flex h-9 items-center rounded-full bg-zinc-950 px-3 text-sm font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {busy ? "Uploading…" : files.length === 0 ? "Upload" : uploadLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function IconShell({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        {children}
      </svg>
    </span>
  );
}

function DocumentTypeIcon({ item }: { item: DocumentRecord }) {
  const kind = fileIconKind(item);
  if (kind === "directory") {
    return (
      <IconShell>
        <path
          d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </IconShell>
    );
  }
  if (kind === "image") {
    return (
      <IconShell>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="9" cy="10" r="1.5" fill="currentColor" stroke="none" />
        <path
          d="m21 15-4.5-4.5L8 19"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </IconShell>
    );
  }
  if (kind === "video") {
    return (
      <IconShell>
        <rect x="3" y="6" width="13" height="12" rx="2" />
        <path d="m16 10 5-3v10l-5-3v-4z" strokeLinejoin="round" />
      </IconShell>
    );
  }
  if (kind === "audio") {
    return (
      <IconShell>
        <path
          d="M9 18V6l10-2v12"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="7" cy="18" r="2" />
        <circle cx="17" cy="16" r="2" />
      </IconShell>
    );
  }
  if (kind === "pdf") {
    return (
      <IconShell>
        <path
          d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"
          strokeLinejoin="round"
        />
        <path d="M14 3v5h5" strokeLinejoin="round" />
        <path d="M9 14h6M9 17h4" strokeLinecap="round" />
      </IconShell>
    );
  }
  return (
    <IconShell>
      <path
        d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"
        strokeLinejoin="round"
      />
      <path d="M14 3v5h5" strokeLinejoin="round" />
    </IconShell>
  );
}

function DocumentBrowser({
  driveConnected,
  pickerConfigured,
  drive,
  onParentIdChange,
  registerRefresh,
  onDriveImportActivity,
}: {
  driveConnected: boolean;
  pickerConfigured: boolean;
  drive: ReturnType<typeof useDriveImports>;
  onParentIdChange: (parentId: number | null) => void;
  registerRefresh: (refresh: () => void) => void;
  onDriveImportActivity: () => void;
}) {
  const [crumbs, setCrumbs] = useState<Crumb[]>([
    { id: null, name: "All files" },
  ]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const listEpoch = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [previewItem, setPreviewItem] = useState<DocumentRecord | null>(null);
  const [downloadPrompt, setDownloadPrompt] = useState<DocumentRecord | null>(null);
  const parentId = crumbs[crumbs.length - 1]?.id ?? null;

  useEffect(() => {
    const trimmed = query.trim();
    const handle = window.setTimeout(
      () => {
        setDebouncedQuery(trimmed);
      },
      trimmed ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => window.clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    const epoch = ++listEpoch.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadingMore(false);
    setHasMore(false);
    setError(null);
    listDocuments(parentId, {
      search: debouncedQuery,
      signal: controller.signal,
    })
      .then((payload) => {
        if (listEpoch.current !== epoch) {
          return;
        }
        setDocuments(payload.documents);
        setHasMore(payload.has_more);
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
        if (listEpoch.current !== epoch) {
          return;
        }
        setDocuments([]);
        setHasMore(false);
        setError(
          caught instanceof Error ? caught.message : "Could not load documents.",
        );
      })
      .finally(() => {
        if (listEpoch.current === epoch && !controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [debouncedQuery, parentId]);

  const refresh = useCallback(async () => {
    const epoch = ++listEpoch.current;
    const target = Math.max(documents.length, DOCUMENT_PAGE_SIZE);
    const collected: DocumentRecord[] = [];
    let offset = 0;
    let more = true;
    while (collected.length < target && more) {
      const payload = await listDocuments(parentId, {
        offset,
        limit: DOCUMENT_PAGE_SIZE,
        search: debouncedQuery,
      });
      if (listEpoch.current !== epoch) {
        return;
      }
      collected.push(...payload.documents);
      offset += payload.documents.length;
      more = payload.has_more && payload.documents.length > 0;
    }
    if (listEpoch.current !== epoch) {
      return;
    }
    setDocuments(collected);
    setHasMore(more);
  }, [debouncedQuery, documents.length, parentId]);

  useEffect(() => {
    onParentIdChange(parentId);
  }, [onParentIdChange, parentId]);

  useEffect(() => {
    registerRefresh(() => {
      void refresh().catch((caught: unknown) => {
        setError(
          caught instanceof Error ? caught.message : "Could not load documents.",
        );
      });
    });
  }, [refresh, registerRefresh]);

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

  async function onUpload(files: File[]): Promise<FailedUpload[]> {
    setBusy(true);
    setError(null);
    const failed: FailedUpload[] = [];
    try {
      for (const file of files) {
        try {
          await uploadDocument(file, parentId);
        } catch (caught: unknown) {
          failed.push({
            file,
            message:
              caught instanceof Error ? caught.message : "Could not upload the file.",
          });
        }
      }
      try {
        await refresh();
      } catch (caught: unknown) {
        setError(
          caught instanceof Error ? caught.message : "Could not load documents.",
        );
      }
      if (failed.length === 0) {
        setUploadOpen(false);
      }
      return failed;
    } finally {
      setBusy(false);
    }
  }

  async function onViewMore() {
    const epoch = listEpoch.current;
    const offset = documents.length;
    setLoadingMore(true);
    setError(null);
    try {
      const payload = await listDocuments(parentId, {
        offset,
        search: debouncedQuery,
      });
      if (listEpoch.current !== epoch) {
        return;
      }
      setDocuments((current) => {
        const seen = new Set(current.map((item) => item.id));
        const added = payload.documents.filter((item) => !seen.has(item.id));
        return added.length === 0 ? current : [...current, ...added];
      });
      setHasMore(payload.has_more);
    } catch (caught: unknown) {
      if (listEpoch.current !== epoch) {
        return;
      }
      setError(
        caught instanceof Error ? caught.message : "Could not load documents.",
      );
    } finally {
      if (listEpoch.current === epoch) {
        setLoadingMore(false);
      }
    }
  }

  function onOpenDirectory(item: DocumentRecord) {
    if (item.kind !== "directory") {
      return;
    }
    setQuery("");
    setDebouncedQuery("");
    setCrumbs((current) => [...current, { id: item.id, name: item.name }]);
  }

  function onOpenFile(item: DocumentRecord) {
    const kind = previewKind(item.name, item.content_type);
    if (kind === "archive" || kind === "download") {
      setDownloadPrompt(item);
      return;
    }
    setPreviewItem(item);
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
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Documents
          </h1>
          <p className="mt-1 max-w-xl text-sm text-zinc-500 dark:text-zinc-400">
            Files you upload or import from Google Drive stay on this server
            and are visible only to you.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setFolderOpen(true)}
            className="inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
          >
            Create folder
          </button>
          <DriveImportButton
            driveConnected={driveConnected}
            pickerConfigured={pickerConfigured}
            pickerBusy={drive.pickerBusy}
            disabled={busy}
            onImport={() => {
              void drive.openPicker().then((result) => {
                if (result !== "cancelled") {
                  onDriveImportActivity();
                }
              });
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => setUploadOpen(true)}
            className="inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full bg-zinc-950 px-3 text-sm font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            Upload file
          </button>
        </div>
      </div>

      <div className="mt-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
        <nav
          aria-label="Folder path"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm"
        >
          {crumbs.map((crumb, index) => {
            const isLast = index === crumbs.length - 1;
            return (
              <span
                key={`${crumb.id ?? "root"}-${index}`}
                className="flex min-w-0 max-w-full items-center gap-1"
              >
                {index > 0 ? (
                  <span aria-hidden="true" className="shrink-0 text-zinc-400">
                    /
                  </span>
                ) : null}
                {isLast ? (
                  <span
                    className="min-w-0 truncate font-medium text-zinc-950 dark:text-zinc-50"
                    title={crumb.name}
                  >
                    {crumb.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    title={crumb.name}
                    onClick={() => {
                      setQuery("");
                      setDebouncedQuery("");
                      setCrumbs(crumbs.slice(0, index + 1));
                    }}
                    className="min-w-0 truncate text-zinc-500 underline-offset-2 hover:underline dark:text-zinc-400"
                  >
                    {crumb.name}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
        <label className="relative block w-full sm:ml-auto sm:w-56 sm:shrink-0">
          <span className="sr-only">Search files in this folder</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <circle cx="11" cy="11" r="6" />
            <path d="m20 20-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search files"
            autoComplete="off"
            spellCheck={false}
            aria-controls="folder-file-list"
            className="file-search h-9 w-full rounded-full border border-solid border-black/[.08] bg-white pr-8 pl-9 text-sm text-zinc-950 outline-none placeholder:text-zinc-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:border-white/[.145] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500"
          />
        </label>
      </div>

      {driveConnected && !pickerConfigured ? (
        <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
          Set GOOGLE_API_KEY and GOOGLE_APP_ID to import from Google Drive.
        </p>
      ) : null}

      {error ? (
        <p className="mt-4 text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      <div
        id="folder-file-list"
        className="mt-4 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
      >
        <p className="sr-only" aria-live="polite">
          {loading || !debouncedQuery
            ? ""
            : documents.length === 0
              ? "No matches"
              : hasMore
                ? "Matching files"
                : `${documents.length} ${documents.length === 1 ? "match" : "matches"}`}
        </p>
        {loading ? (
          <p className="px-4 py-8 text-sm text-zinc-500 dark:text-zinc-400">
            Loading documents…
          </p>
        ) : documents.length === 0 ? (
          <p className="px-4 py-8 text-sm text-zinc-500 dark:text-zinc-400">
            {debouncedQuery
              ? `No files match “${debouncedQuery}”.`
              : "This folder is empty."}
          </p>
        ) : (
          <ul>
            {documents.map((item) => (
              <li
                key={item.id}
                className="flex min-w-0 items-center gap-2 border-b border-zinc-100 px-3 py-3 last:border-b-0 transition-colors hover:bg-zinc-50 sm:gap-3 sm:px-4 dark:border-zinc-800 dark:hover:bg-zinc-800/60"
              >
                {item.kind === "directory" ? (
                  <button
                    type="button"
                    onClick={() => onOpenDirectory(item)}
                    disabled={busy}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <DocumentTypeIcon item={item} />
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
                  <button
                    type="button"
                    data-file-id={item.id}
                    onClick={() => onOpenFile(item)}
                    disabled={busy}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <DocumentTypeIcon item={item} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-zinc-950 dark:text-zinc-50">
                        {item.name}
                      </span>
                      <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {formatBytes(item.size_bytes) || "File"}
                        {item.updated_at ? ` · ${formatWhen(item.updated_at)}` : ""}
                      </span>
                    </span>
                  </button>
                )}
                {item.kind === "file" ? (
                  <button
                    type="button"
                    onClick={() => void onDownload(item)}
                    disabled={busy}
                    className="inline-flex h-8 shrink-0 items-center rounded-full px-2 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 sm:px-3 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <span className="sr-only">Download {item.name}</span>
                    <span aria-hidden="true">Download</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void onDelete(item)}
                  disabled={busy}
                  className="inline-flex h-8 shrink-0 items-center rounded-full px-2 text-sm text-zinc-600 hover:bg-zinc-100 disabled:opacity-50 sm:px-3 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <span className="sr-only">Delete {item.name}</span>
                  <span aria-hidden="true">Delete</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!loading && hasMore ? (
          <div className="flex justify-center border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => void onViewMore()}
              disabled={busy || loadingMore}
              className="inline-flex h-9 items-center rounded-full px-3 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {loadingMore ? "Loading…" : "View more"}
            </button>
          </div>
        ) : null}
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
      <UploadFilesDialog
        open={uploadOpen}
        busy={busy}
        onClose={() => {
          if (!busy) {
            setUploadOpen(false);
          }
        }}
        onUpload={onUpload}
      />
      <FilePreviewDialog
        item={previewItem}
        onClose={() => setPreviewItem(null)}
        onDownload={(file) => {
          void onDownload(file);
        }}
      />
      <DownloadPromptDialog
        item={downloadPrompt}
        busy={busy}
        onClose={() => setDownloadPrompt(null)}
        onDownload={(file) => {
          void onDownload(file);
        }}
      />
    </main>
  );
}

function reloadDataroom(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  window.location.reload();
}

function DataroomHeader({
  user,
  onSignOut,
  drive,
  importNotice,
}: {
  user: AuthUser | null;
  onSignOut: () => void;
  drive: ReturnType<typeof useDriveImports>;
  importNotice: number;
}) {
  const headerRef = useRef<HTMLElement>(null);
  const identityMeasureRef = useRef<HTMLSpanElement>(null);
  const [compactAccount, setCompactAccount] = useState(false);

  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header || !user) {
      return;
    }

    const identityExtra = 32;

    function update() {
      const node = headerRef.current;
      if (!node) {
        return;
      }
      const identityWidth = identityMeasureRef.current?.scrollWidth ?? 0;
      const { scrollWidth, clientWidth } = node;
      setCompactAccount((isCompact) => {
        if (isCompact) {
          return scrollWidth + identityWidth + identityExtra > clientWidth;
        }
        return scrollWidth > clientWidth;
      });
    }

    const observer = new ResizeObserver(update);
    observer.observe(header);
    if (identityMeasureRef.current) {
      observer.observe(identityMeasureRef.current);
    }
    update();
    return () => observer.disconnect();
  }, [user]);

  return (
    <header
      ref={headerRef}
      className="relative flex min-h-16 flex-nowrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-3 sm:px-6 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <a
        href="/dataroom"
        onClick={reloadDataroom}
        className="shrink-0 whitespace-nowrap text-sm font-semibold tracking-tight text-zinc-950 no-underline dark:text-zinc-50"
      >
        Virtual Data Room
      </a>
      {user ? (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-px w-px overflow-hidden"
          >
            <span ref={identityMeasureRef} className="inline-block w-max">
              <ProfileIdentity user={user} />
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <DriveImportNotifications
              imports={drive.imports}
              error={drive.error}
              openSignal={importNotice}
            />
            <ProfileMenu
              user={user}
              compact={compactAccount}
              onSignOut={onSignOut}
            />
          </div>
        </>
      ) : (
        <div className="h-9 w-9 shrink-0" aria-hidden="true" />
      )}
    </header>
  );
}

export function DataroomShell() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [pickerConfigured, setPickerConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [parentId, setParentId] = useState<number | null>(null);
  const [importNotice, setImportNotice] = useState(0);
  const refreshDocumentsRef = useRef<() => void>(() => {});
  const registerRefresh = useCallback((refresh: () => void) => {
    refreshDocumentsRef.current = refresh;
  }, []);
  const drive = useDriveImports(
    parentId,
    () => {
      refreshDocumentsRef.current();
    },
    user !== null,
  );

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
      <DataroomHeader
        user={user}
        drive={drive}
        importNotice={importNotice}
        onSignOut={() => {
          void signOut();
        }}
      />
      {error ? (
        <p className="px-4 py-3 text-sm text-red-600 sm:px-6 dark:text-red-400">{error}</p>
      ) : null}
      {loading ? <span className="sr-only">Loading account</span> : null}
      {user ? (
        <DocumentBrowser
          driveConnected={driveConnected}
          pickerConfigured={pickerConfigured}
          drive={drive}
          onParentIdChange={setParentId}
          registerRefresh={registerRefresh}
          onDriveImportActivity={() => {
            setImportNotice((current) => current + 1);
          }}
        />
      ) : null}
    </div>
  );
}
