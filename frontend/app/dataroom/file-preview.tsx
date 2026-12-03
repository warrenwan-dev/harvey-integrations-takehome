"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { fetchDocumentContent, type DocumentRecord } from "./documents";
import {
  extensionOf,
  mediaType,
  previewKind,
  type PreviewKind,
} from "./file-types";

const TEXT_PREVIEW_BYTES = 1024 * 1024;
const TABLE_ROW_CAP = 500;

type SheetTable = {
  name: string;
  rows: string[][];
  truncated: boolean;
};

type PreviewState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "media"; url: string; media: "image" | "video" | "audio" | "pdf" }
  | { status: "text"; text: string; truncated: boolean }
  | { status: "table"; rows: string[][]; truncated: boolean }
  | { status: "xlsx"; sheets: SheetTable[] }
  | { status: "docx"; blob: Blob }
  | { status: "pptx"; blob: Blob };

const KIND_LABEL: Record<PreviewKind, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  pdf: "PDF",
  docx: "Word document",
  xlsx: "Spreadsheet",
  pptx: "Presentation",
  text: "Text",
  csv: "CSV",
  archive: "Compressed file",
  download: "File",
};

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

function restoreFileFocus(id: number | undefined) {
  if (id == null) {
    return;
  }
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-file-id="${id}"]`)?.focus();
  });
}

function blobWithType(blob: Blob, type: string): Blob {
  if (blob.type === type) {
    return blob;
  }
  return new Blob([blob], { type });
}

function mimeFor(
  kind: "image" | "video" | "audio" | "pdf",
  item: DocumentRecord,
): string {
  const mime = mediaType(item.content_type);
  const extension = extensionOf(item.name);
  if (kind === "pdf") {
    return "application/pdf";
  }
  if (kind === "image") {
    if (mime.startsWith("image/")) {
      return mime;
    }
    if (extension === "jpg" || extension === "jpeg") {
      return "image/jpeg";
    }
    if (extension === "svg") {
      return "image/svg+xml";
    }
    if (extension === "tif" || extension === "tiff") {
      return "image/tiff";
    }
    if (extension === "ico") {
      return "image/x-icon";
    }
    return extension ? `image/${extension}` : "application/octet-stream";
  }
  if (kind === "video") {
    if (mime.startsWith("video/")) {
      return mime;
    }
    if (extension === "mov") {
      return "video/quicktime";
    }
    if (extension === "webm") {
      return "video/webm";
    }
    if (extension === "ogg") {
      return "video/ogg";
    }
    return "video/mp4";
  }
  if (mime.startsWith("audio/")) {
    return mime;
  }
  if (extension === "wav") {
    return "audio/wav";
  }
  if (extension === "m4a" || extension === "aac") {
    return "audio/mp4";
  }
  if (extension === "ogg") {
    return "audio/ogg";
  }
  if (extension === "flac") {
    return "audio/flac";
  }
  return "audio/mpeg";
}

function cellText(value: unknown): string {
  if (value == null) {
    return "";
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toLocaleString();
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "string") {
    return value;
  }
  return "";
}

function parseCsv(
  text: string,
  maxRows: number,
): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let truncated = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      if (rows.length >= maxRows) {
        truncated = index < text.length - 1;
        break;
      }
      continue;
    }
    field += char;
  }

  if (!truncated && (field.length > 0 || row.length > 0)) {
    row.push(field);
    rows.push(row);
  }
  return { rows, truncated };
}

function isInlineSrc(src: string): boolean {
  return src.startsWith("data:") || src.startsWith("blob:");
}

function neutralizeExternalContent(root: ParentNode) {
  root.querySelectorAll("img, image").forEach((node) => {
    const src = node.getAttribute("src") ?? "";
    const href = node.getAttribute("href") ?? "";
    if (src && !isInlineSrc(src)) {
      node.removeAttribute("src");
    }
    if (href && !isInlineSrc(href) && !href.startsWith("#")) {
      node.removeAttribute("href");
    }
  });
  root.querySelectorAll("a").forEach((anchor) => {
    const href = anchor.getAttribute("href") ?? "";
    if (!href || href.startsWith("#")) {
      return;
    }
    if (/^https?:\/\//i.test(href)) {
      if (anchor.target !== "_blank") {
        anchor.target = "_blank";
      }
      if (anchor.rel !== "noopener noreferrer") {
        anchor.rel = "noopener noreferrer";
      }
      return;
    }
    anchor.removeAttribute("href");
  });
}

function watchExternalContent(root: HTMLElement): () => void {
  const observer = new MutationObserver(() => {
    neutralizeExternalContent(root);
  });
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["src", "href"],
  });
  return () => observer.disconnect();
}

function PartialNote() {
  return (
    <p className="px-4 py-3 text-sm text-zinc-500 dark:text-zinc-400">
      Showing part of this file. Download it for the rest.
    </p>
  );
}

function DataTable({ rows }: { rows: string[][] }) {
  if (rows.length === 0) {
    return (
      <p className="p-4 text-sm text-zinc-500 dark:text-zinc-400">This file is empty.</p>
    );
  }
  return (
    <table className="w-max min-w-full border-collapse text-left text-sm">
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr
            key={rowIndex}
            className="odd:bg-white even:bg-zinc-50 dark:odd:bg-zinc-900 dark:even:bg-zinc-950"
          >
            {row.map((cell, cellIndex) => (
              <td
                key={cellIndex}
                className="border border-zinc-200 px-2 py-1 align-top whitespace-pre-wrap text-zinc-950 dark:border-zinc-700 dark:text-zinc-50"
              >
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PreviewMessage({
  message,
  onDownload,
}: {
  message: string;
  onDownload?: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-zinc-600 dark:text-zinc-300">{message}</p>
      {onDownload ? (
        <button
          type="button"
          onClick={onDownload}
          className="inline-flex h-9 items-center rounded-full bg-zinc-950 px-3 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          Download
        </button>
      ) : null}
    </div>
  );
}

function DocxView({
  blob,
  onError,
}: {
  blob: Blob;
  onError: (message: string) => void;
}) {
  const styleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const style = styleRef.current;
    const body = bodyRef.current;
    if (!style || !body) {
      return;
    }
    let cancelled = false;
    const stopWatching = watchExternalContent(body);
    style.replaceChildren();
    body.replaceChildren();

    (async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        if (cancelled) {
          return;
        }
        await renderAsync(blob, body, style, {
          inWrapper: true,
          breakPages: true,
          useBase64URL: true,
          renderAltChunks: false,
          renderComments: false,
        });
        if (cancelled) {
          return;
        }
        neutralizeExternalContent(body);
      } catch {
        if (!cancelled) {
          onError("This document could not be previewed.");
        }
      }
    })();

    return () => {
      cancelled = true;
      stopWatching();
      style.replaceChildren();
      body.replaceChildren();
    };
  }, [blob, onError]);

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-zinc-100 dark:bg-zinc-950">
      <div ref={styleRef} />
      <div ref={bodyRef} />
    </div>
  );
}

function PptxView({
  blob,
  onError,
}: {
  blob: Blob;
  onError: (message: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    let cancelled = false;
    let destroy = () => {};
    const stopWatching = watchExternalContent(host);

    (async () => {
      try {
        const { init } = await import("pptx-preview");
        if (cancelled) {
          return;
        }
        const width = Math.max(320, Math.min(window.innerWidth - 64, 960));
        const previewer = init(host, {
          width,
          height: Math.round((width * 9) / 16),
          mode: "slide",
        });
        destroy = () => previewer.destroy();
        if (cancelled) {
          previewer.destroy();
          return;
        }
        await previewer.preview(await blob.arrayBuffer());
        if (cancelled) {
          return;
        }
        neutralizeExternalContent(host);
      } catch {
        if (!cancelled) {
          onError("This presentation could not be previewed.");
        }
      }
    })();

    return () => {
      cancelled = true;
      stopWatching();
      destroy();
      host.replaceChildren();
    };
  }, [blob, onError]);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div ref={hostRef} className="flex justify-center p-4" />
    </div>
  );
}

function dialogClassName(large: boolean): string {
  const width = large
    ? "h-[min(90vh,56rem)] w-[min(64rem,calc(100%-2rem))]"
    : "h-fit w-[min(28rem,calc(100%-2rem))]";
  return `m-auto ${width} overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-950 shadow-xl backdrop:bg-zinc-950/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-50`;
}

export function FilePreviewDialog({
  item,
  onClose,
  onDownload,
}: {
  item: DocumentRecord | null;
  onClose: () => void;
  onDownload: (item: DocumentRecord) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const objectUrl = useRef<string | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ status: "loading" });
  const [sheetIndex, setSheetIndex] = useState(0);
  const [shownId, setShownId] = useState<number | null>(null);
  const itemId = item?.id ?? null;
  if (itemId !== shownId) {
    setShownId(itemId);
    setPreview({ status: "loading" });
    setSheetIndex(0);
  }

  const reportError = useCallback((message: string) => {
    setPreview({ status: "error", message });
  }, []);

  const revokeUrl = useCallback(() => {
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (item && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    } else if (!item && dialog.open) {
      dialog.close();
    }
  }, [item]);

  useEffect(() => {
    if (!item) {
      revokeUrl();
      return;
    }
    const controller = new AbortController();
    const current = item;
    let cancelled = false;

    (async () => {
      try {
        const blob = await fetchDocumentContent(current, controller.signal);
        if (cancelled || controller.signal.aborted) {
          return;
        }
        const kind = previewKind(current.name, current.content_type);
        if (blob.size === 0) {
          setPreview({ status: "error", message: "This file is empty." });
          return;
        }
        if (kind === "image" || kind === "video" || kind === "audio" || kind === "pdf") {
          const url = URL.createObjectURL(blobWithType(blob, mimeFor(kind, current)));
          if (cancelled || controller.signal.aborted) {
            URL.revokeObjectURL(url);
            return;
          }
          revokeUrl();
          objectUrl.current = url;
          setPreview({ status: "media", url, media: kind });
          return;
        }
        if (kind === "text") {
          const truncated = blob.size > TEXT_PREVIEW_BYTES;
          const text = await blob.slice(0, TEXT_PREVIEW_BYTES).text();
          if (cancelled || controller.signal.aborted) {
            return;
          }
          setPreview({ status: "text", text, truncated });
          return;
        }
        if (kind === "csv") {
          const truncatedBySize = blob.size > TEXT_PREVIEW_BYTES;
          const text = await blob.slice(0, TEXT_PREVIEW_BYTES).text();
          if (cancelled || controller.signal.aborted) {
            return;
          }
          const parsed = parseCsv(text, TABLE_ROW_CAP);
          setPreview({
            status: "table",
            rows: parsed.rows,
            truncated: truncatedBySize || parsed.truncated,
          });
          return;
        }
        if (kind === "xlsx") {
          const { default: readXlsxFile } = await import("read-excel-file/browser");
          if (cancelled || controller.signal.aborted) {
            return;
          }
          const sheets = await readXlsxFile(blob);
          if (cancelled || controller.signal.aborted) {
            return;
          }
          if (sheets.length === 0) {
            setPreview({
              status: "error",
              message: "This spreadsheet could not be previewed.",
            });
            return;
          }
          setPreview({
            status: "xlsx",
            sheets: sheets.map((sheet, index) => ({
              name: sheet.sheet || `Sheet ${index + 1}`,
              rows: sheet.data
                .slice(0, TABLE_ROW_CAP)
                .map((row) => row.map((cell) => cellText(cell))),
              truncated: sheet.data.length > TABLE_ROW_CAP,
            })),
          });
          return;
        }
        if (kind === "docx") {
          setPreview({ status: "docx", blob });
          return;
        }
        if (kind === "pptx") {
          setPreview({ status: "pptx", blob });
          return;
        }
        setPreview({
          status: "error",
          message: "This file cannot be previewed in the browser.",
        });
      } catch (caught: unknown) {
        if (cancelled || controller.signal.aborted) {
          return;
        }
        if (caught instanceof DOMException && caught.name === "AbortError") {
          return;
        }
        setPreview({
          status: "error",
          message:
            caught instanceof Error ? caught.message : "Could not load this file.",
        });
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      revokeUrl();
    };
  }, [item, revokeUrl]);

  function closeDialog() {
    dialogRef.current?.close();
  }

  function download() {
    if (item) {
      onDownload(item);
    }
  }

  const kind = item ? previewKind(item.name, item.content_type) : "download";
  const detail = item
    ? [KIND_LABEL[kind], formatBytes(item.size_bytes)].filter(Boolean).join(" · ")
    : "";
  const visiblePreview: PreviewState =
    shownId === itemId ? preview : { status: "loading" };
  const activeSheetIndex = shownId === itemId ? sheetIndex : 0;
  const sheet =
    visiblePreview.status === "xlsx"
      ? visiblePreview.sheets[Math.min(activeSheetIndex, visiblePreview.sheets.length - 1)]
      : null;

  let body = <PreviewMessage message="Loading preview…" />;
  if (visiblePreview.status === "error") {
    body = <PreviewMessage message={visiblePreview.message} onDownload={download} />;
  } else if (visiblePreview.status === "media" && visiblePreview.media === "image") {
    body = (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
        {/* User content is a blob URL; next/image does not render those. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={visiblePreview.url}
          alt={item?.name ?? ""}
          className="max-h-full max-w-full object-contain"
          onError={() => reportError("This image cannot be shown in the browser.")}
        />
      </div>
    );
  } else if (visiblePreview.status === "media" && visiblePreview.media === "video") {
    body = (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
        <video
          src={visiblePreview.url}
          controls
          playsInline
          className="max-h-full max-w-full"
          onError={() => reportError("This video cannot be played in the browser.")}
        />
      </div>
    );
  } else if (visiblePreview.status === "media" && visiblePreview.media === "audio") {
    body = (
      <div className="flex min-h-0 flex-1 items-center p-6">
        <audio
          src={visiblePreview.url}
          controls
          className="w-full"
          onError={() => reportError("This audio cannot be played in the browser.")}
        />
      </div>
    );
  } else if (visiblePreview.status === "media" && visiblePreview.media === "pdf") {
    body = (
      <iframe
        title={item?.name ?? "PDF preview"}
        src={visiblePreview.url}
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    );
  } else if (visiblePreview.status === "text") {
    body = (
      <div className="min-h-0 flex-1 overflow-auto">
        <pre className="whitespace-pre-wrap break-words p-4 font-mono text-sm text-zinc-950 dark:text-zinc-50">
          {visiblePreview.text}
        </pre>
        {visiblePreview.truncated ? <PartialNote /> : null}
      </div>
    );
  } else if (visiblePreview.status === "table") {
    body = (
      <div className="min-h-0 flex-1 overflow-auto">
        <DataTable rows={visiblePreview.rows} />
        {visiblePreview.truncated ? <PartialNote /> : null}
      </div>
    );
  } else if (visiblePreview.status === "xlsx" && sheet) {
    body = (
      <div className="flex min-h-0 flex-1 flex-col">
        {visiblePreview.sheets.length > 1 ? (
          <div
            role="tablist"
            aria-label="Sheets"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-200 px-2 py-2 dark:border-zinc-800"
          >
            {visiblePreview.sheets.map((entry, index) => (
              <button
                key={`${entry.name}-${index}`}
                type="button"
                role="tab"
                aria-selected={index === activeSheetIndex}
                onClick={() => setSheetIndex(index)}
                className={`inline-flex h-8 shrink-0 items-center rounded-full px-3 text-sm ${
                  index === activeSheetIndex
                    ? "bg-zinc-950 text-white dark:bg-zinc-50 dark:text-zinc-950"
                    : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                {entry.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-auto">
          <DataTable rows={sheet.rows} />
          {sheet.truncated ? <PartialNote /> : null}
        </div>
      </div>
    );
  } else if (visiblePreview.status === "docx") {
    body = (
      <DocxView key={itemId ?? "docx"} blob={visiblePreview.blob} onError={reportError} />
    );
  } else if (visiblePreview.status === "pptx") {
    body = (
      <PptxView key={itemId ?? "pptx"} blob={visiblePreview.blob} onError={reportError} />
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="file-preview-title"
      onClose={() => {
        const id = item?.id;
        revokeUrl();
        onClose();
        restoreFileFocus(id);
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          closeDialog();
        }
      }}
      className={dialogClassName(true)}
    >
      <div className="flex h-full max-h-[min(90vh,56rem)] flex-col">
        <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <div className="min-w-0">
            <h2 id="file-preview-title" className="truncate text-base font-semibold tracking-tight">
              {item?.name ?? "Preview"}
            </h2>
            {detail ? (
              <p className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">{detail}</p>
            ) : null}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={download}
              disabled={!item}
              className="inline-flex h-9 items-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
            >
              Download
            </button>
            <button
              ref={closeRef}
              type="button"
              onClick={closeDialog}
              className="inline-flex h-9 items-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
            >
              Close
            </button>
          </div>
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col"
          aria-busy={visiblePreview.status === "loading"}
        >
          {body}
        </div>
      </div>
    </dialog>
  );
}

export function DownloadPromptDialog({
  item,
  busy,
  onClose,
  onDownload,
}: {
  item: DocumentRecord | null;
  busy: boolean;
  onClose: () => void;
  onDownload: (item: DocumentRecord) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const open = item != null;
  const archive = item != null && previewKind(item.name, item.content_type) === "archive";

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
      cancelRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="download-prompt-title"
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onClose={() => {
        const id = item?.id;
        onClose();
        restoreFileFocus(id);
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current && !busy) {
          dialogRef.current?.close();
        }
      }}
      className={dialogClassName(false)}
    >
      <div className="p-6">
        <h2 id="download-prompt-title" className="text-base font-semibold tracking-tight">
          {archive ? "Download compressed file" : "Download file"}
        </h2>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
          {archive
            ? `“${item?.name ?? "This file"}” is compressed, so it cannot be previewed. Download it instead?`
            : `“${item?.name ?? "This file"}” cannot be previewed in the browser. Download it instead?`}
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => dialogRef.current?.close()}
            disabled={busy}
            className="inline-flex h-9 items-center rounded-full border border-solid border-black/[.08] px-3 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-[#1a1a1a]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!item || busy}
            onClick={() => {
              if (!item) {
                return;
              }
              onDownload(item);
              dialogRef.current?.close();
            }}
            className="inline-flex h-9 items-center rounded-full bg-zinc-950 px-3 text-sm font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            Download
          </button>
        </div>
      </div>
    </dialog>
  );
}
