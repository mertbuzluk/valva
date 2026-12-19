import type { NextConfig } from "next";

const config: NextConfig = {
  // Server-only secrets (AI_GATEWAY_API_KEY, TENDERLY_ADMIN_RPC, TENDERLY_ACCESS_KEY) are read only in
  // app/api/* route handlers. Nothing secret is ever prefixed NEXT_PUBLIC_ (22.5.1, T45).
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default config;
