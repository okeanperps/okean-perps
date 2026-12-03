"use client";

import { useId, useState } from "react";
import { isAddress } from "viem";
import styles from "./ui.module.css";

/** Look up any address, read only. */
export function AccountPicker({ onView }: { onView: (address: string) => void }) {
  const inputId = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className={styles.inlineForm}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const value = text.trim();
        if (!isAddress(value, { strict: false })) {
          setError("Enter an address: 0x followed by 40 hexadecimal characters.");
          return;
        }
        setError(null);
        onView(value);
      }}
    >
      <label htmlFor={inputId}>View any address, read only</label>
      <div className={styles.inputRow}>
        <input
          id={inputId}
          className={styles.input}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={error !== null}
        />
        <button type="submit" className={styles.buttonQuiet}>
          View
        </button>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </form>
  );
}
