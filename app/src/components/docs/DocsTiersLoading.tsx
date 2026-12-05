import ui from "../ui.module.css";

/** Shown while the tier table and its chain read load. */
export function TiersLoading() {
  return (
    <p className={ui.hint} role="status">
      Reading the tiers from the market factory&hellip;
    </p>
  );
}
