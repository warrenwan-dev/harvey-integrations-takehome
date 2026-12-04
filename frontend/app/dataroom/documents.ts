export type DocumentKind = "directory" | "file";

export type DocumentRecord = {
  id: number;
  parent_id: number | null;
  name: string;
  kind: DocumentKind;
  content_type: string | null;
  size_bytes: number | null;
  created_by: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export const DOCUMENT_PAGE_SIZE = 10;
export const MAX_DOCUMENT_NAME_LENGTH = 255;
export const MAX_FOLDER_NAME_LENGTH = 80;

export type DocumentList = {
  parent: DocumentRecord | null;
  documents: DocumentRecord[];
  has_more: boolean;
};

async function errorFromResponse(response: Response): Promise<Error> {
  if (response.status === 413) {
    return new Error("That file is larger than 50 MB.");
  }
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === "string" && payload.error) {
      return new Error(payload.error);
    }
  } catch {
    // The body was not JSON.
  }
  return new Error(`Request failed (${response.status}).`);
}

export async function listDocuments(
  parentId: number | null,
  options: {
    offset?: number;
    limit?: number;
    search?: string;
    signal?: AbortSignal;
  } = {},
): Promise<DocumentList> {
  const params = new URLSearchParams();
  if (parentId != null) {
    params.set("parent_id", String(parentId));
  }
  const search = options.search?.trim();
  if (search) {
    params.set("q", search);
  }
  params.set("limit", String(options.limit ?? DOCUMENT_PAGE_SIZE));
  params.set("offset", String(options.offset ?? 0));
  const response = await fetch(`/api/documents?${params.toString()}`, {
    credentials: "include",
    signal: options.signal,
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  return (await response.json()) as DocumentList;
}

export async function createDirectory(
  name: string,
  parentId: number | null,
): Promise<void> {
  const response = await fetch("/api/documents/directories", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, parent_id: parentId }),
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
}

export async function uploadDocument(
  file: File,
  parentId: number | null,
): Promise<void> {
  const body = new FormData();
  body.append("file", file);
  if (parentId != null) {
    body.append("parent_id", String(parentId));
  }
  const response = await fetch("/api/documents", {
    method: "POST",
    credentials: "include",
    body,
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
}

export async function fetchDocumentContent(
  item: DocumentRecord,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(`/api/documents/${item.id}/content`, {
    credentials: "include",
    signal,
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  return response.blob();
}

export async function downloadDocument(item: DocumentRecord): Promise<void> {
  const blob = await fetchDocumentContent(item);
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = item.name;
  link.click();
  URL.revokeObjectURL(url);
}

export async function deleteDocument(id: number): Promise<void> {
  const response = await fetch(`/api/documents/${id}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
}
