import { describeTx, type TxState } from "@/hooks/useTransaction";
import styles from "./ui.module.css";

/** Live line for a transaction's progress, read out by screen readers as it changes. */
export function TxStatus({
  state,
  steps,
  doneText,
}: {
  state: TxState;
  steps: number;
  doneText: string;
}) {
  const text = describeTx(state, steps, doneText);
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={state.status === "error" ? styles.error : styles.status}
    >
      {text}
    </p>
  );
}
