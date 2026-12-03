import { parseDeployments } from "./deployments";

function load() {
  // Inlined at build time from deployments/99801.json by next.config.ts.
  const raw = process.env.OKEAN_DEPLOYMENTS;
  if (!raw) {
    throw new Error(
      "No deployments file in this build. Run the deploy script first, or set DEPLOYMENTS_FILE.",
    );
  }
  return parseDeployments(JSON.parse(raw));
}

/** Addresses of our contracts on Elysium testnet, checked when the app loads. */
export const deployments = load();
