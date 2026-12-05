import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// next/font runs inside the Next.js compiler only; here each face is a class with no styles.
vi.mock("next/font/local", () => ({
  default: () => ({ className: "", variable: "", style: { fontFamily: "" } }),
}));

afterEach(() => {
  if (typeof window === "undefined") return;
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});
