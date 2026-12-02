"use client";

import { useEffect, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000";

type HealthResponse = {
  status: string;
  service: string;
};

export function BackendStatus() {
  const [text, setText] = useState("Connecting to Flask…");

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API_URL}/api/health`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Request failed (${response.status})`);
        }
        return (await response.json()) as HealthResponse;
      })
      .then((health) => {
        setText(`${health.service} is ${health.status}`);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setText(`Flask API is unreachable at ${API_URL}`);
      });

    return () => controller.abort();
  }, []);

  return <p className="text-sm text-zinc-600 dark:text-zinc-400">{text}</p>;
}
