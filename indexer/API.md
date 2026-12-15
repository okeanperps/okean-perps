# Indexer API

Read-only HTTP API over everything the Okean Perps contracts emit on one chain, Elysium testnet
(99801), Elysium mainnet (99901), Robinhood Chain mainnet (4663) or Robinhood Chain testnet (46630), as `chainId` in
`GET /v1/health` reports:
markets, pools, trades, liquidations, funding, margin, the vaults and prices. It is history and
overview only. Anything that decides money (equity, withdrawable margin, liquidation price, fees
before signing) is read from the chain, so closing and withdrawing never depend on this API.

## Conventions

- Base path `/v1`. `GET` only. JSON, UTF-8. CORS open to any origin: the data is public.
- **Times:** Unix seconds, UTC, as numbers (`time`, `from`, `to`). Nothing is local time.
- **Amounts:** decimal strings of the on-chain integer, never floats:
  - `Usdc`: USDC units, 6 decimals (`"2500000000"` is 2,500 USDC);
  - `Size`: token units, 18 decimals, signed (positive long, negative short);
  - `Price`: USDC per whole token, 18 decimals;
  - `Shares`: vault shares, 6 decimals (the first deposit mints one share per USDC unit);
  - `Ratio`: 18 decimals, `"1000000000000000000"` is 1.
- **Addresses:** lowercase `0x` hex in responses; any case accepted in paths and queries.
- **Paging:** lists are newest first. `?limit=` (default 100, max 500) and `?cursor=` (the
  opaque `nextCursor` of the previous page; `null` when there is no more).
- **Freshness:** every data response carries `indexedBlock` and `indexedTime`, the last block
  written, so the app can show how fresh it is and fall back to the chain.
- **Errors:** `{ "error": { "code": string, "message": string } }` with:
  - 400 `bad_request`: a malformed address, number, cursor or option;
  - 404 `not_found`: no such market, pool or route;
  - 503 `not_ready`: still indexing from the deploy block (it has not reached the head yet);
  - 503 `halted`: indexing stopped after a reorg deeper than it keeps;
  - 500 `internal`, with that message only: never the underlying error or a stack.
- **Visitors:** the indexer never logs or stores a caller's address, direct or forwarded.
- **Headers:** no `Server`, `X-Powered-By` or version header. The only time in a header is the HTTP
  `Date`, which is UTC.

## Types

```ts
type Address = `0x${string}`;
type Hash = `0x${string}`;
type Usdc = string;   // 6 decimals
type Size = string;   // 18 decimals, signed
type Price = string;  // 18 decimals
type Shares = string; // 6 decimals
type Ratio = string;  // 18 decimals, 1e18 = 1
type Time = number;   // Unix seconds, UTC

type Tier = "guarded" | "standard";
type PriceStatus = "live" | "closeOnly" | "paused";

interface Meta { indexedBlock: number; indexedTime: Time }

interface EventRef { block: number; time: Time; tx: Hash; logIndex: number }

interface MarketStats {
  price: Price;                     // last accepted mark price
  priceTime: Time;                  // time that price refers to
  priceStatus: PriceStatus;
  priceChange24h: Ratio | null;     // signed; null without a price 24 h before indexedTime
  longSize: Size;                   // >= 0
  shortSize: Size;                  // >= 0
  longOpenInterest: Usdc;           // longSize at the mark
  shortOpenInterest: Usdc;
  openInterestCap: Usdc;            // per side, the market's live cap
  skew: Size;                       // longSize - shortSize
  skewNotional: Usdc;               // |skew| at the mark
  skewCap: Usdc;
  fundingRatePerHour: Ratio | null; // the market's fundingRate() view: signed share of price
                                    // per hour, > 0 when longs pay; null where the deployed
                                    // market has no such view
  volume24h: Usdc;                  // every fill (trades, liquidations, expiry closes),
                                    // |size| x fill price
  trades24h: number;                // every fill
  vaultSize: Usdc;                  // backing: creator stake + liquidity
  creatorStake: Usdc;
  liquidity: Usdc;                  // LP assets
  shareValue: Ratio;                // withdrawal NAV per share; 1e18 before the first deposit
  insurance: Usdc;
  insuranceTarget: Usdc;
  badDebt: Usdc;
  haircutRatio: Ratio;              // 1e18 = winners paid in full
  asOf: Time;                       // time of the block these were read at
}

interface WindDown {
  startedAt: Time;                  // from then on the market is close-only
  closeExpiredOpensAt: Time;        // from then on anyone may close any position
  closeExpiredOpen: boolean;        // indexedTime >= closeExpiredOpensAt
}

interface Market {
  address: Address;
  pool: Address;
  token: Address;
  adapter: Address;
  tier: Tier;
  creator: Address;
  maxOpenInterest: Usdc;            // cap set at launch
  createdAt: Time;
  created: EventRef;
  replacedBy: Address | null;       // a later market on the same pool
  active: boolean;                  // false once replaced
  windDown: WindDown | null;        // null until its creator starts the wind-down
  stats: MarketStats | null;        // null only before its state was first read
}

interface Pool {
  address: Address;
  token: Address;
  registeredAt: Time;
  registered: EventRef;
  market: Address | null;           // current market, if any
  markets: Address[];               // every market launched on it, oldest first
}

interface Trade extends EventRef {
  market: Address;
  account: Address;
  kind: "trade" | "liquidation" | "expiry"; // expiry: closed by anyone after the wind-down
  sizeDelta: Size;
  newSize: Size;
  entryPrice: Price;                // average entry after the trade
  fillPrice: Price;
  notional: Usdc;                   // |sizeDelta| x fillPrice
  realizedPnl: string;              // signed Usdc
  tradingFee: Usdc;
  skewFee: Usdc;
}

interface Liquidation extends EventRef {
  market: Address;
  account: Address;
  liquidator: Address;
  sizeClosed: Size;
  sizeLeft: Size;
  partial: boolean;                 // sizeLeft != 0
  price: Price;
  realizedPnl: string;              // signed Usdc
  fee: Usdc;
  bounty: Usdc;                     // paid to the liquidator in total
  insuranceBounty: Usdc;            // the part paid from insurance when no fee could be
                                    // charged: as the event reports it, at most 5 USDC and
                                    // at most 1% of the closed notional; otherwise "0"
}

interface Candle {
  time: Time;                       // bucket start, aligned to UTC
  open: Price; high: Price; low: Price; close: Price; // accepted mark price
  volume: Usdc;
  trades: number;
}

interface Position {
  market: Address;
  size: Size;
  entryPrice: Price;
  margin: Usdc;                     // as last read from the market
  marginAsOf: Time;
  realizedPnl: string;              // signed Usdc, lifetime on this market
  feesPaid: Usdc;                   // trading + skew + liquidation fees, lifetime
  fundingPaid: string;              // signed Usdc, > 0 paid, lifetime
  opened: EventRef;                 // the trade that opened the current position
}

type AccountEventType =
  | "trade" | "liquidation" | "expiry" | "funding" | "marginDeposit" | "marginWithdraw"
  | "lpDeposit" | "lpWithdrawRequest" | "lpWithdraw" | "haircut" | "badDebt";

interface AccountEvent extends EventRef {
  market: Address;
  type: AccountEventType;
  data: Record<string, string | number | boolean>; // the event's fields, in the units above
}

interface VaultPoint {
  time: Time;                       // bucket start; values from the last read in the bucket
  vaultSize: Usdc; creatorStake: Usdc; liquidity: Usdc;
  totalShares: Shares;
  shareValue: Ratio;
  insurance: Usdc;
  badDebt: Usdc;
}

type VaultFlowType =
  | "lpDeposit" | "lpWithdrawRequest" | "lpWithdraw" | "stakeDeposit" | "stakeWithdrawRequest"
  | "stakeWithdraw" | "feeDistribution" | "insuranceUsed" | "remainderToInsurance"
  | "stakeCoveredLiquidity" | "badDebt" | "haircut" | "treasuryClaim" | "creatorFeesClaim"
  | "sharesWrittenOff";

interface VaultFlow extends EventRef {
  market: Address;
  type: VaultFlowType;
  data: Record<string, string | number | boolean>;
}

interface LpPosition {
  market: Address;
  shares: Shares;                   // "0" after a write-off
  value: Usdc;                      // shares x shareValue
  deposited: Usdc;                  // lifetime
  withdrawn: Usdc;                  // lifetime
  pendingWithdrawal: { shares: Shares; availableAt: Time; expiresAt: Time } | null;
}

// One item of the activity feed. Unlike EventRef, it names the transaction `txHash`.
interface ActivityBase { market: Address; block: number; time: Time; txHash: Hash; logIndex: number }
// Rune items carry the rune; their market is null until the rune's market opens.
interface RuneActivityBase { block: number; time: Time; txHash: Hash; logIndex: number; runeId: number; name: string; symbol: string }
type Activity =
  | (ActivityBase & { kind: "launch"; token: Address; pool: Address; tier: "guarded" | "standard"; creator: Address })
  | (ActivityBase & { kind: "trade"; account: Address; sizeDelta: Size; price: Price; notional: Usdc })
  | (ActivityBase & {
      kind: "liquidation";
      account: Address;
      liquidator: Address;
      sizeClosed: Size;
      price: Price;
      fee: Usdc;
      bounty: Usdc;
      insuranceBounty: Usdc;
    })
  | (RuneActivityBase & { kind: "etch"; market: null; etcher: Address; token: Address; pool: Address })
  | (RuneActivityBase & { kind: "mintOut"; market: null; minter: Address; mints: string })   // the mint that reached the cap
  | (RuneActivityBase & { kind: "perpOpen"; market: Address; pool: Address });

// A rune of the rune launcher (testnets). Mint prices and dollars are Usdc; tokens 18 decimals.
type RuneStatus = "minting" | "mintedOut" | "sealed" | "open" | "failed";  // at indexedTime, as the launcher's status
interface RuneTerms {
  amountPerMint: string; mintPrice: Usdc; mintCap: string; mintStart: Time; mintEnd: Time;
  premineBps: number; maxMintsPerWallet: string;   // "0": no limit per wallet
}
interface Rune {
  id: number; name: string; symbol: string; token: Address; pool: Address; etcher: Address;
  terms: RuneTerms;
  mints: string;          // mints sold
  minters: number;        // distinct accounts that minted
  status: RuneStatus;
  opensAt: Time | null;   // once sealed: when its market can open
  market: Address | null; // once open
  etched: { block: number; time: Time; txHash: Hash; logIndex: number };
}
interface RuneMint { block: number; time: Time; txHash: Hash; logIndex: number; minter: Address; count: string; tokens: string; paid: Usdc; totalMinted: string }
interface RuneDetail extends Rune {
  sealedInfo: { block: number; time: Time; txHash: Hash; logIndex: number; liquidity: string; usdcToPool: Usdc; tokensToPool: string; stake: Usdc; premine: string; totalSupply: string; opensAt: Time } | null;
  marketInfo: { block: number; time: Time; txHash: Hash; logIndex: number; market: Address; creator: Address; adapter: Address; stake: Usdc } | null;
  refunds: { count: number; paid: Usdc };
  creatorFeesForwarded: Usdc;   // summed CreatorFeesForwarded
  recentMints: RuneMint[];      // the latest 20, newest first
}

// Trading fees as TradingFeeDistributed splits them, summed; claims from CreatorFeesClaimed.
interface FeeSplit { toVault: Usdc; toInsurance: Usdc; toTreasury: Usdc; toCreator: Usdc }
interface Earnings extends FeeSplit {
  creatorClaimed: Usdc;
  creatorUnclaimed: Usdc;           // toCreator - creatorClaimed
  last24h: FeeSplit;                // the 24 hours up to indexedTime
}
interface MarketEarnings extends Earnings { market: Address; token: Address; creator: Address }
```

A liquidation's own fill is in the activity feed once, as the `liquidation`; an expiry close
(`Trade` with `kind: "expiry"`) is not a trade there.

A liquidation is one `Liquidation`, one `Trade` with `kind: "liquidation"` (its fill, counted
once in volume) and one `liquidation` entry in the account's history. `expiresAt` is
`availableAt` plus the vault's `WITHDRAWAL_WINDOW`, read from the contract.

Once a market's creator starts the wind-down, the market is close-only: no opens, no size
increases and no liquidity deposits. From `closeExpiredOpensAt` on, anyone may close any
position; each such close is one `Trade` with `kind: "expiry"`, without fees, and one `expiry`
entry in the account's history whose `data` holds the fill's fields plus `caller`, who closed it.

When a market's liquidity has fallen to zero with shares still outstanding, the next deposit
writes every share off first (a `sharesWrittenOff` vault flow, `data.shares` the total): from
then on every earlier provider holds `"0"` shares and has no pending withdrawal.

## Routes

| Route | Returns |
| --- | --- |
| `GET /v1/health` | `{ chainId, deployBlock, indexedBlock, indexedTime, headBlock, lagBlocks, status: "syncing" \| "live" \| "halted" }`. Always 200. |
| `GET /v1/markets?active=` | `{ markets: Market[] } & Meta`, newest first. `active=true` lists current markets, `active=false` replaced ones, no filter all. |
| `GET /v1/markets/:market` | `{ market: Market } & Meta` |
| `GET /v1/markets/:market/trades?account=&limit=&cursor=` | `{ trades: Trade[], nextCursor } & Meta` |
| `GET /v1/markets/:market/candles?interval=&from=&to=` | `{ interval, candles: Candle[] } & Meta`. `interval`: `1m`, `5m`, `15m`, `1h` (default), `4h`, `1d`. `to` defaults to `indexedTime`, `from` to 200 buckets earlier. At most 1000 candles, the latest kept. Empty buckets carry the previous close with zero volume; buckets before the market's first price are left out. |
| `GET /v1/markets/:market/liquidations?limit=&cursor=` | `{ liquidations: Liquidation[], nextCursor } & Meta` |
| `GET /v1/markets/:market/funding?from=&to=` | `{ points: { time, fundingRatePerHour, longFundingIndex, shortFundingIndex }[] } & Meta`, oldest first, each state read in the window (default the last 7 days), at most the latest 1000. The indexes are the market's cumulative funding per token (USDC, 18 decimals). |
| `GET /v1/markets/:market/vault/history?interval=&from=&to=` | `{ interval, points: VaultPoint[] } & Meta`, oldest first. `interval`: `1h` (default), `1d`; window as for candles. |
| `GET /v1/markets/:market/vault/flows?type=&limit=&cursor=` | `{ flows: VaultFlow[], nextCursor } & Meta` |
| `GET /v1/liquidations?limit=&cursor=` | `{ liquidations: Liquidation[], nextCursor } & Meta`, all markets. |
| `GET /v1/activity?limit=&before=` | `{ activity: Activity[], next } & Meta`, all markets, newest first. `limit`: default 50, at most 100. `before`: the `next` of the previous page; `next` is `null` on the last one. |
| `GET /v1/earnings` | `{ markets: MarketEarnings[], totals: Earnings } & Meta`: every market, the creator's share (`toCreator`) largest first; `totals` sums them. |
| `GET /v1/markets/:market/earnings` | `{ earnings: MarketEarnings } & Meta`; 404 `not_found` for an unknown market. |
| `GET /v1/runes?limit=&before=` | `{ launcher: Address \| null, runes: Rune[], next } & Meta`, newest first, paged as `/v1/activity`. `launcher` is `null`, with no runes, on a chain without a rune launcher. |
| `GET /v1/runes/:id` | `{ rune: RuneDetail } & Meta`; 404 `not_found` for an unknown rune, 400 for an id that is not a whole number from 1. |
| `GET /v1/pools` | `{ pools: Pool[] } & Meta`, newest first. |
| `GET /v1/pools/:pool` | `{ pool: Pool } & Meta` |
| `GET /v1/accounts/:account/positions` | `{ positions: Position[] } & Meta`, open positions only. |
| `GET /v1/accounts/:account/history?market=&type=&limit=&cursor=` | `{ events: AccountEvent[], nextCursor } & Meta` |
| `GET /v1/accounts/:account/vault` | `{ lp: LpPosition[] } & Meta`, every market the account has provided liquidity to. |

Every route except `/v1/health` answers 503 until the indexer has reached the chain head once.
The rune routes also answer 503 (`not_ready`) while the rune launcher's events are being read
from the deploy block, after a launcher is added to the deployments file.
