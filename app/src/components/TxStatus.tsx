import { describeTx, type TxState } from "@/hooks/useTransaction";
import styles from "./ui.module.css";

/**
 * Live line for a transaction's progress, read out by screen readers as it changes. With
 * `onRetry`, a failed step can be tried again from where it stopped.
 */
export function TxStatus({
  state,
  doneText,
  onRetry,
  chain,
}: {
  state: TxState;
  doneText: string;
  onRetry?: () => void;
  /** The chain the transactions go to, when not the selected network's. */
  chain?: string;
}) {
  const text = describeTx(state, doneText, chain);
  const failed = state.status === "error";
  return (
    <>
      <p role={failed ? "alert" : "status"} className={failed ? styles.error : styles.status}>
        {text}
      </p>
      {failed && onRetry && (
        <div className={styles.actions}>
          <button type="button" className={styles.buttonQuiet} onClick={onRetry}>
            Try &ldquo;{state.label}&rdquo; again
          </button>
        </div>
      )}
    </>
  );
}
