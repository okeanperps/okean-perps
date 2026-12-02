import type { NextConfig } from "next";

// A static site: no server and no API routes, so any static host can serve a copy.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
};

export default nextConfig;
