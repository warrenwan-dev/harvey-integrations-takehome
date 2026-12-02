"use client";

import { useEffect, useState } from "react";

type HealthResponse = {
  status: string;
  service: string;
  database?: string;
};

export function BackendStatus() {
  const [text, setText] = useState("Connecting to Flask…");

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/health", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Request failed (${response.status})`);
        }
        return (await response.json()) as HealthResponse;
      })
      .then((health) => {
        const database = health.database ? ` · db ${health.database}` : "";
        setText(`${health.service} is ${health.status}${database}`);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setText("Flask API is unreachable");
      });

    return () => controller.abort();
  }, []);

  return <p className="text-sm text-zinc-600 dark:text-zinc-400">{text}</p>;
}
