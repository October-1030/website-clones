import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  ...(process.env.BIHUO_DESKTOP_BUILD === "1" ? { output: "standalone" as const } : {}),
  turbopack: { root: process.cwd() },
};

export default nextConfig;
