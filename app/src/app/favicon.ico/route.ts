import { FAVICON_SIZES, packIco, tabIconPng } from "@/lib/icons";

// /favicon.ico for browsers and search engines that ask for it: the tab icon at 16, 32 and
// 48 px in one file, drawn from the logo mark and written out once at build time.
export const dynamic = "force-static";

export async function GET() {
  const images = await Promise.all(
    FAVICON_SIZES.map(async (size) => ({ size, png: await tabIconPng(size) })),
  );
  return new Response(new Uint8Array(packIco(images)), {
    headers: { "content-type": "image/x-icon" },
  });
}
