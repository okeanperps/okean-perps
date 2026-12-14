// Each chain's margin token symbol for copy, worked out when the site is built.

/**
 * The test tokens the demo networks' deployments files list, with the symbol each contract
 * returns (contracts/src/test-tokens): the margin token of the chain that lists it.
 */
export const TEST_TOKEN_SYMBOLS = { TestUSDC: "tUSDC", TestUSDG: "tUSDG" };

/**
 * Symbols by chain ID: the one the build read from the chain where it has one, else the test token
 * the chain's deployments file lists. A chain with neither is left out, and its pages wait for the
 * live read.
 *
 * @param {Record<string, { contracts?: Record<string, unknown> }>} deployments by chain ID
 * @param {Record<string, unknown>} fromChain symbols read from each chain at build, by chain ID
 * @returns {Record<string, string>}
 */
export function marginSymbols(deployments, fromChain) {
  const symbols = {};
  for (const [chainId, file] of Object.entries(deployments)) {
    const test = Object.keys(file?.contracts ?? {}).find((name) => name in TEST_TOKEN_SYMBOLS);
    if (test) symbols[chainId] = TEST_TOKEN_SYMBOLS[test];
  }
  for (const [chainId, symbol] of Object.entries(fromChain)) {
    if (typeof symbol === "string" && symbol.length > 0) symbols[chainId] = symbol;
  }
  return symbols;
}
