export type AuthUser = {
  email?: string | null;
  name?: string | null;
  picture?: string | null;
};

export type MeResponse = {
  user: AuthUser | null;
  googleConfigured: boolean;
  driveConnected: boolean;
  pickerConfigured: boolean;
};

export async function fetchMe(signal?: AbortSignal): Promise<MeResponse> {
  const response = await fetch("/api/auth/me", {
    credentials: "include",
    signal,
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return (await response.json()) as MeResponse;
}

export async function signOutRequest(): Promise<void> {
  const response = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) {
    throw new Error("Sign-out failed.");
  }
}
