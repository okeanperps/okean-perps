import { createPublicClient, defineChain, http, type Chain, type EIP1193RequestFn, type PublicClient, type Transport } from "viem";

export const ELYSIUM_TESTNET_ID = 99801;
export const ELYSIUM_MAINNET_ID = 99901;
export const ROBINHOOD_MAINNET_ID = 4663;
export const ROBINHOOD_TESTNET_ID = 46630;

/** The chains the indexer runs on, by chain id. Elysium testnet is the default. */
export const CHAIN_IDS = [ELYSIUM_TESTNET_ID, ELYSIUM_MAINNET_ID, ROBINHOOD_MAINNET_ID, ROBINHOOD_TESTNET_ID] as const;
export type ChainId = (typeof CHAIN_IDS)[number];

const HYPE = { name: "HYPE", symbol: "HYPE", decimals: 18 };
const ETH = { name: "Ether", symbol: "ETH", decimals: 18 };

const NETWORKS: Record<ChainId, { name: string; rpc: string; currency: typeof ETH; testnet: boolean }> = {
  [ELYSIUM_TESTNET_ID]: {
    name: "Elysium Testnet",
    rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
    currency: HYPE,
    testnet: true,
  },
  [ELYSIUM_MAINNET_ID]: { name: "Elysium Mainnet", rpc: "https://rpc.elysium.kinetiq.xyz", currency: HYPE, testnet: false },
  [ROBINHOOD_MAINNET_ID]: {
    name: "Robinhood Chain",
    rpc: "https://rpc.mainnet.chain.robinhood.com",
    currency: ETH,
    testnet: false,
  },
  [ROBINHOOD_TESTNET_ID]: {
    name: "Robinhood Chain Testnet",
    rpc: "https://rpc.testnet.chain.robinhood.com",
    currency: ETH,
    testnet: true,
  },
};

export function isChainId(id: number): id is ChainId {
  return (CHAIN_IDS as readonly number[]).includes(id);
}

/**
 * The chain with this id. Every chain is defined here on purpose: the "elysiumTestnet" some
 * libraries ship is a different chain.
 */
export function chainById(id: ChainId): Chain {
  const network = NETWORKS[id];
  return defineChain({
    id,
    name: network.name,
    nativeCurrency: network.currency,
    rpcUrls: { default: { http: [network.rpc] } },
    testnet: network.testnet,
  });
}

/**
 * Block numbers are the chain's own, as its RPC gives them in logs and headers. On Robinhood
 * Chain a contract's `block.number` is the parent chain's instead; the indexer never reads it, and
 * the deploy scripts record the chain's own block (read from its system contract) as deployBlock.
 */
export function isRobinhood(id: ChainId): boolean {
  return id === ROBINHOOD_MAINNET_ID || id === ROBINHOOD_TESTNET_ID;
}

/** At most `calls` RPC calls every `everyMs`, for an RPC that refuses faster callers. */
export interface RpcPace {
  calls: number;
  everyMs: number;
}

/**
 * Lets calls through at most `calls` at a time, `everyMs` apart; the calls let through together
 * leave as one batch. A long catch-up then never sends more than the RPC accepts.
 */
export class Pacer {
  private readonly waiting: (() => void)[] = [];
  private lastAt = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly pace: RpcPace) {}

  /** Resolves when the call may go. */
  take(): Promise<void> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this.drain();
    });
  }

  private drain(): void {
    if (this.timer !== null || this.waiting.length === 0) return;
    const wait = Math.max(this.lastAt + this.pace.everyMs - Date.now(), 0);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.lastAt = Date.now();
      for (const go of this.waiting.splice(0, this.pace.calls)) go();
      this.drain();
    }, wait);
  }
}

/**
 * Read-only client. Calls made together go out as one JSON-RPC batch; with a pace, a batch holds
 * no more calls than the pace lets through at once, and batches leave `everyMs` apart.
 */
export function createClient(chain: Chain, rpcUrl: string, pace?: RpcPace): PublicClient {
  const inner = http(rpcUrl, {
    batch: { batchSize: pace?.calls ?? 100, wait: 0 },
    retryCount: 3,
    retryDelay: 250,
  });
  let transport: Transport = inner;
  if (pace !== undefined) {
    const pacer = new Pacer(pace);
    transport = (config) => {
      const t = inner(config);
      const request = (async (args: Parameters<EIP1193RequestFn>[0], options?: object) => {
        await pacer.take();
        return t.request(args, options);
      }) as EIP1193RequestFn;
      return { ...t, request };
    };
  }
  return createPublicClient({ chain, transport });
}
