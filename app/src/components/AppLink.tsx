import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * A page link without background prefetching. The site is small and static, so a click loads
 * the next page quickly, and the browser never warns about prefetched styles left unused.
 */
export function AppLink(props: ComponentProps<typeof Link>) {
  return <Link prefetch={false} {...props} />;
}
