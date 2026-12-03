import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// The deployments file the deploy script writes; DEPLOYMENTS_FILE points elsewhere, such as a
// local chain. It is baked into the build and checked against the app's schema when pages load,
// so a build without it fails there; tools that only load this config, such as the route type
// generator, do not need it.
const deploymentsPath = resolve(
  process.env.DEPLOYMENTS_FILE ?? resolve(import.meta.dirname, "../deployments/99801.json"),
);

function readDeployments(): string {
  if (!existsSync(deploymentsPath)) return "";
  try {
    return JSON.stringify(JSON.parse(readFileSync(deploymentsPath, "utf8")));
  } catch (error) {
    throw new Error("The deployments file is not valid JSON.", { cause: error });
  }
}

// A static site: no server and no API routes, so any static host can serve a copy.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  env: { OKEAN_DEPLOYMENTS: readDeployments() },
};

export default nextConfig;
