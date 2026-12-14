// Types for scripts/margin-symbols.mjs, which next.config.ts runs as plain JavaScript at build.

/** The demo networks' test tokens, by deployments-file name, with each contract's symbol. */
export const TEST_TOKEN_SYMBOLS: Readonly<Record<string, string>>;

/** Each chain's margin token symbol: read from the chain at build, else its listed test token's. */
export function marginSymbols(
  deployments: Record<string, { contracts?: Record<string, unknown> }>,
  fromChain: Record<string, unknown>,
): Record<string, string>;
