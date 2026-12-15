import {parseAbi} from "viem";

/**
 * The calls demo price moves make on the testnets' Uniswap v3 pools and SwapRouter: the
 * official, unmodified v3-core 1.0.0 and v3-periphery 1.0.0 contracts (see
 * contracts/script/UniswapV3Artifacts.sol). Their build output is not part of the Foundry
 * build, so these few signatures are written out here.
 */
export const uniswapPoolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
]);

export const swapRouterAbi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
  "function factory() view returns (address)",
]);

const Q96 = 2n ** 96n;
const FEE_UNITS = 1_000_000n;

/**
 * The pool's sqrt price at `tick`, as a Q64.96 number. Computed in floating point: close
 * enough for a swap's price limit, which only needs to sit on the right side of the price.
 */
export function sqrtPriceAtTick(tick: number): bigint {
  return BigInt(Math.round(Math.sqrt(1.0001 ** tick) * 2 ** 96));
}

/**
 * Input needed to move the price from `from` to `to` (sqrt prices) through in-range liquidity
 * `liquidity`, fee included, with 1% to spare. Token1 goes in when the price rises, token0
 * when it falls.
 */
export function amountToMove(liquidity: bigint, from: bigint, to: bigint, fee: number): bigint {
  if (from === to || liquidity === 0n) return 0n;
  const net =
    to > from
      ? (liquidity * (to - from)) / Q96
      : (liquidity * Q96 * (from - to)) / (from * to);
  const gross = (net * FEE_UNITS) / (FEE_UNITS - BigInt(fee)) + 1n;
  return (gross * 101n) / 100n;
}

/**
 * The token's price in test dollars at pool tick `tick`, as a decimal string with six places.
 * When the test dollar is token0 the pool's price is the inverse, so the tick is negated.
 */
export function tokenPrice(
  tick: number,
  dollarIsToken1: boolean,
  tokenDecimals: number,
  dollarDecimals: number,
): string {
  const oriented = dollarIsToken1 ? tick : -tick;
  return (1.0001 ** oriented * 10 ** (tokenDecimals - dollarDecimals)).toFixed(6);
}
