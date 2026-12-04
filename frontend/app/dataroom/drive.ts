export type DriveImportStatus =
  | "queued"
  | "importing"
  | "completed"
  | "failed";

export type DriveImportRecord = {
  id: number;
  parent_id: number | null;
  google_file_id: string;
  name: string;
  mime_type: string | null;
  status: DriveImportStatus;
  error: string | null;
  document_id: number | null;
  created_at: string;
  updated_at: string;
};

export type DriveSelection = {
  id: string;
  name: string;
  mimeType: string;
};

export const DRIVE_IMPORT_LIST_LIMIT = 10;

export type PickerConfig = {
  accessToken: string;
  apiKey: string;
  appId: string;
};

const PICKER_SCRIPT = "https://apis.google.com/js/api.js";

type DocsView = {
  setIncludeFolders: (include: boolean) => DocsView;
  setSelectFolderEnabled: (enabled: boolean) => DocsView;
};

type PickerBuilder = {
  enableFeature: (feature: string) => PickerBuilder;
  addView: (view: DocsView) => PickerBuilder;
  setOAuthToken: (token: string) => PickerBuilder;
  setDeveloperKey: (key: string) => PickerBuilder;
  setAppId: (appId: string) => PickerBuilder;
  setTitle: (title: string) => PickerBuilder;
  setCallback: (callback: (data: Record<string, unknown>) => void) => PickerBuilder;
  build: () => { setVisible: (visible: boolean) => void };
};

declare global {
  interface Window {
    gapi?: {
      load: (api: string, callback: () => void) => void;
    };
    google?: {
      picker: {
        Action: { PICKED: string; CANCEL: string };
        DocsView: new (viewId?: string) => DocsView;
        ViewId: { DOCS: string };
        Feature: { MULTISELECT_ENABLED: string; SUPPORT_DRIVES?: string };
        PickerBuilder: new () => PickerBuilder;
        Response: { ACTION: string; DOCUMENTS: string };
        Document: { ID: string; NAME: string; MIME_TYPE: string };
      };
    };
  }
}

async function errorFromResponse(response: Response): Promise<Error> {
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

export async function fetchPickerConfig(): Promise<PickerConfig> {
  const response = await fetch("/api/drive/picker", {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  return (await response.json()) as PickerConfig;
}

export async function listDriveImports(): Promise<DriveImportRecord[]> {
  const response = await fetch("/api/drive/imports", {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  const payload = (await response.json()) as { imports?: DriveImportRecord[] };
  return payload.imports ?? [];
}

export async function createDriveImports(
  files: DriveSelection[],
  parentId: number | null,
): Promise<DriveImportRecord[]> {
  const response = await fetch("/api/drive/imports", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parent_id: parentId,
      files: files.map((file) => ({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
      })),
    }),
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  const payload = (await response.json()) as { imports?: DriveImportRecord[] };
  return payload.imports ?? [];
}

function loadPickerScript(): Promise<void> {
  if (window.gapi) {
    return Promise.resolve();
  }
  const existing = document.querySelector<HTMLScriptElement>(
    `script[src="${PICKER_SCRIPT}"]`,
  );
  if (existing?.dataset.loaded === "true") {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const script = existing ?? document.createElement("script");
    const finish = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    const fail = () => {
      reject(new Error("Could not load the Google Picker."));
    };
    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", fail, { once: true });
    if (!existing) {
      script.src = PICKER_SCRIPT;
      script.async = true;
      document.head.appendChild(script);
    }
  });
}

async function loadPickerApi(): Promise<void> {
  await loadPickerScript();
  const gapi = window.gapi;
  if (!gapi) {
    throw new Error("Could not load the Google Picker.");
  }
  await new Promise<void>((resolve) => {
    gapi.load("picker", () => resolve());
  });
  if (!window.google?.picker) {
    throw new Error("Could not load the Google Picker.");
  }
}

function readSelections(data: Record<string, unknown>): DriveSelection[] {
  const picker = window.google?.picker;
  if (!picker) {
    return [];
  }
  const raw = data[picker.Response.DOCUMENTS];
  if (!Array.isArray(raw)) {
    return [];
  }
  const selected: DriveSelection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    const id = record[picker.Document.ID];
    if (typeof id !== "string" || !id) {
      continue;
    }
    const name = record[picker.Document.NAME];
    const mimeType = record[picker.Document.MIME_TYPE];
    selected.push({
      id,
      name: typeof name === "string" && name ? name : "Drive item",
      mimeType: typeof mimeType === "string" ? mimeType : "",
    });
  }
  return selected;
}

export async function openDrivePicker(
  config: PickerConfig,
): Promise<DriveSelection[] | null> {
  await loadPickerApi();
  const pickerApi = window.google?.picker;
  if (!pickerApi) {
    throw new Error("Could not load the Google Picker.");
  }
  return new Promise((resolve) => {
    const view = new pickerApi.DocsView(pickerApi.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true);
    let builder = new pickerApi.PickerBuilder()
      .addView(view)
      .enableFeature(pickerApi.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(config.accessToken)
      .setDeveloperKey(config.apiKey)
      .setAppId(config.appId)
      .setTitle("Import from Google Drive")
      .setCallback((data) => {
        const action = data[pickerApi.Response.ACTION];
        if (action === pickerApi.Action.CANCEL) {
          resolve(null);
          return;
        }
        if (action !== pickerApi.Action.PICKED) {
          return;
        }
        resolve(readSelections(data));
      });
    if (pickerApi.Feature.SUPPORT_DRIVES) {
      builder = builder.enableFeature(pickerApi.Feature.SUPPORT_DRIVES);
    }
    builder.build().setVisible(true);
  });
}
