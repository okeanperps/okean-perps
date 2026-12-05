"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { useTransaction } from "@/hooks/useTransaction";
import { clientFor } from "@/lib/client";
import { useNetwork } from "@/hooks/useNetwork";
import { describeError } from "@/lib/errors";
import { formatBps, formatPrice, formatSignedUsdc, formatUsdc } from "@/lib/format";
import { CLOSE_SLIPPAGE_BPS, closePosition, previewClose } from "@/lib/tx";
import { TxStatus } from "./TxStatus";
import styles from "./ui.module.css";
import { useMarginSymbol } from "@/hooks/useMarginToken";

/** Close in full: what the market would pay, from its own simulation, then the wallet step. */
export function ClosePanel({
  market,
  account,
  size,
  canAct,
}: {
  market: Address;
  account: Address;
  size: bigint;
  canAct: boolean;
}) {
  const m = useMarginSymbol();
  const network = useNetwork().KEY;
  const publicClient = clientFor(network);
  const tx = useTransaction();
  const preview = useQuery({
    queryKey: ["chain", network, "closePreview", market, account, size.toString()],
    queryFn: () => previewClose(publicClient, market, account, size),
    refetchInterval: 5_000,
    enabled: !tx.busy,
  });
  const selling = size > 0n;

  return (
    <div className={styles.panel}>
      {preview.isPending ? (
        <p role="status" className={styles.hint}>
          Asking the market what this close would pay&hellip;
        </p>
      ) : preview.isError ? (
        <p role="alert" className={styles.error}>
          {describeError(preview.error)}
        </p>
      ) : (
        <>
          <dl className={styles.stats}>
            <div>
              <dt>Fill price</dt>
              <dd>{formatPrice(preview.data.fillPrice)}</dd>
            </div>
            <div>
              <dt>Realized PnL</dt>
              <dd>
                {formatSignedUsdc(preview.data.realizedPnl)} {m}
              </dd>
            </div>
            {preview.data.profitPaid < preview.data.realizedPnl && (
              <div>
                <dt>Profit paid after haircut</dt>
                <dd>
                  {formatUsdc(preview.data.profitPaid)} {m}
                </dd>
              </div>
            )}
            <div>
              <dt>Trading fee</dt>
              <dd>
                {formatUsdc(preview.data.tradingFee)} {m}
              </dd>
            </div>
            <div>
              <dt>Skew fee</dt>
              <dd>
                {formatUsdc(preview.data.skewFee)} {m}
              </dd>
            </div>
          </dl>
          <p className={styles.hint}>
            Fills {selling ? "no lower" : "no higher"} than{" "}
            <span className="num">{formatPrice(preview.data.limitPrice)}</span>, within{" "}
            <span className="num">{formatBps(CLOSE_SLIPPAGE_BPS)}</span> of the price above. Figures
            come from the market itself and refresh every few seconds.
          </p>
          {canAct && (
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.button}
                disabled={tx.busy}
                onClick={() =>
                  void tx.run([
                    {
                      label: "Close position",
                      send: () => closePosition(market, preview.data.limitPrice),
                    },
                  ])
                }
              >
                Close position
              </button>
            </div>
          )}
        </>
      )}
      <TxStatus state={tx.state} steps={1} doneText="Position closed." />
    </div>
  );
}
