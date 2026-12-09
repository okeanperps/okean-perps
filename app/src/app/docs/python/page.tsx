import type { Metadata } from "next";
import { DocsPython } from "@/components/docs/DocsPython";
import { pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata(
  "Using Okean Perps from Python",
  "Use the Okean Perps contracts from Python with web3.py: the deployments files, connecting to the testnets, reading markets, and opening and closing a position.",
  "/docs/python/",
);

export default function DocsPythonPage() {
  return <DocsPython />;
}
