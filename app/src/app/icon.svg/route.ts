import { tabIconSvg } from "@/lib/icons";

// The browser-tab icon at /icon.svg, drawn from the logo mark and written out once at build time.
export const dynamic = "force-static";

export function GET() {
  return new Response(tabIconSvg(), { headers: { "content-type": "image/svg+xml" } });
}
