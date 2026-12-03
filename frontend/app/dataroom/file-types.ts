export type PreviewKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "docx"
  | "xlsx"
  | "pptx"
  | "text"
  | "csv"
  | "archive"
  | "download";

export type FileIconKind = "directory" | "image" | "video" | "audio" | "pdf" | "file";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "avif",
  "svg",
  "heic",
  "heif",
  "tif",
  "tiff",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v"]);

const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "m4a", "aac", "flac"]);

const TEXT_EXTENSIONS = new Set(["txt", "md", "json", "log", "xml"]);

const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "tbz2",
  "xz",
  "txz",
  "zst",
  "cab",
  "iso",
]);

const DOWNLOAD_EXTENSIONS = new Set(["html", "htm", "xhtml", "doc", "xls", "ppt"]);

const ARCHIVE_MIME_TYPES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-gtar",
  "application/x-7z-compressed",
  "application/x-rar-compressed",
  "application/vnd.rar",
  "application/x-bzip2",
  "application/x-xz",
  "application/zstd",
  "application/x-zstd",
  "application/vnd.ms-cab-compressed",
  "application/x-iso9660-image",
]);

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) {
    return "";
  }
  return name.slice(dot + 1).toLowerCase();
}

export function mediaType(contentType: string | null | undefined): string {
  if (!contentType) {
    return "";
  }
  return contentType.split(";", 1)[0].trim().toLowerCase();
}

function kindFromExtension(extension: string): PreviewKind | null {
  if (ARCHIVE_EXTENSIONS.has(extension)) {
    return "archive";
  }
  if (DOWNLOAD_EXTENSIONS.has(extension)) {
    return "download";
  }
  if (IMAGE_EXTENSIONS.has(extension)) {
    return "image";
  }
  if (VIDEO_EXTENSIONS.has(extension)) {
    return "video";
  }
  if (AUDIO_EXTENSIONS.has(extension)) {
    return "audio";
  }
  if (extension === "pdf") {
    return "pdf";
  }
  if (extension === "docx") {
    return "docx";
  }
  if (extension === "xlsx") {
    return "xlsx";
  }
  if (extension === "pptx") {
    return "pptx";
  }
  if (extension === "csv") {
    return "csv";
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return "text";
  }
  return null;
}

function kindFromMime(mime: string): PreviewKind | null {
  if (!mime || mime === "application/octet-stream") {
    return null;
  }
  if (ARCHIVE_MIME_TYPES.has(mime)) {
    return "archive";
  }
  if (
    mime === "text/html" ||
    mime === "application/xhtml+xml" ||
    mime === "application/msword" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.ms-powerpoint"
  ) {
    return "download";
  }
  if (mime.startsWith("image/")) {
    return "image";
  }
  if (mime.startsWith("video/")) {
    return "video";
  }
  if (mime.startsWith("audio/")) {
    return "audio";
  }
  if (mime === "application/pdf") {
    return "pdf";
  }
  if (mime === DOCX_MIME) {
    return "docx";
  }
  if (mime === XLSX_MIME) {
    return "xlsx";
  }
  if (mime === PPTX_MIME) {
    return "pptx";
  }
  if (mime === "text/csv" || mime === "application/csv") {
    return "csv";
  }
  if (mime.startsWith("text/") || mime === "application/json" || mime === "application/xml") {
    return "text";
  }
  return null;
}

export function previewKind(name: string, contentType: string | null): PreviewKind {
  const extension = extensionOf(name);
  const mime = mediaType(contentType);
  if (extension === "ogg") {
    return mime.startsWith("video/") ? "video" : "audio";
  }
  const fromExtension = extension ? kindFromExtension(extension) : null;
  if (fromExtension) {
    return fromExtension;
  }
  return kindFromMime(mime) ?? "download";
}

export function fileIconKind(item: {
  kind: string;
  name: string;
  content_type: string | null;
}): FileIconKind {
  if (item.kind === "directory") {
    return "directory";
  }
  const kind = previewKind(item.name, item.content_type);
  if (kind === "image" || kind === "video" || kind === "audio" || kind === "pdf") {
    return kind;
  }
  return "file";
}
