import type { NextConfig } from "next";

const staticExport = process.env.NEXT_STATIC_EXPORT === "1";
const apiOrigin = process.env.API_PROXY_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Agent instructions live in .cursor/rules/frontend-architecture.mdc.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  ...(staticExport
    ? { output: "export" as const, images: { unoptimized: true } }
    : {
        output: "standalone" as const,
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination: `${apiOrigin}/api/:path*`,
            },
          ];
        },
      }),
  cacheComponents: !staticExport,
  partialPrefetching: !staticExport,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
