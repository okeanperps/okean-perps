import type { ReactNode } from "react";
import ui from "./ui.module.css";

/**
 * Empty state for a section that reads our contracts, in a build made before the testnet
 * deployment. It says what will show there; it never shows figures.
 */
export function PreviewEmpty({ children }: { children: ReactNode }) {
  return (
    <div className={ui.empty}>
      <p>{children}</p>
    </div>
  );
}
