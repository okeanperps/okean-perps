import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TradeAlias, { metadata } from "@/app/trade/page";
import { marketsUrl } from "@/components/MovedToMarkets";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the old /trade address", () => {
  it("keeps the query and hash on the way to /markets", () => {
    expect(marketsUrl("?market=0xabc", "")).toBe("/markets/?market=0xabc");
    expect(marketsUrl("", "#order")).toBe("/markets/#order");
    expect(marketsUrl("", "")).toBe("/markets/");
  });

  it("sends the visitor on without keeping the old page in history", () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { search: "?market=0x1234", hash: "", replace });
    render(<TradeAlias />);
    expect(replace).toHaveBeenCalledWith("/markets/?market=0x1234");
    expect(screen.getByRole("status").textContent).toMatch(/moved to Markets/);
    expect(screen.getByRole("link", { name: "Markets" }).getAttribute("href")).toMatch(
      /^\/markets\/?$/,
    );
  });

  it("is not indexed, and points search engines at /markets", () => {
    expect(metadata.robots).toEqual({ index: false });
    expect(metadata.alternates?.canonical).toBe("/markets/");
  });
});
