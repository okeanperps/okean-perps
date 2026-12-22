import {mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {
  type Abi,
  type Address,
  createWalletClient,
  getContractAddress,
  type Hex,
  http,
  maxUint256,
  parseEther,
  parseEventLogs,
  type TransactionReceipt,
  type Transport,
  zeroAddress,
} from "viem";
import {generatePrivateKey, privateKeyToAccount} from "viem/accounts";
import {marketFactoryAbi, perpMarketAbi, priceAdapterAbi} from "../../src/abi/index.js";
import {loadConfig} from "../../src/config.js";
import {createLogger} from "../../src/log.js";
import {createKeeper, type KeeperSetup} from "../../src/setup.js";
import {LOCAL_CHAIN_ID, type LocalNode} from "./node.js";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "contracts", "out");

type LinkReferences = Record<string, Record<string, {start: number; length: number}[]>>;

interface Artifact {
  abi: Abi;
  bytecode: Hex;
  linkReferences: LinkReferences;
}

/** ABI, creation code and library link slots from the Foundry build output. */
function artifact(name: string): Artifact {
  const raw = JSON.parse(readFileSync(join(outDir, `${name}.sol`, `${name}.json`), "utf8")) as {
    abi: Abi;
    bytecode: {object: Hex; linkReferences?: LinkReferences};
  };
  return {abi: raw.abi, bytecode: raw.bytecode.object, linkReferences: raw.bytecode.linkReferences ?? {}};
}

/** Writes deployed library addresses into every link slot; fails on a library left unlinked. */
function link(a: Artifact, libraries: Record<string, Address>): Artifact {
  let code = a.bytecode.slice(2);
  for (const libs of Object.values(a.linkReferences)) {
    for (const [name, slots] of Object.entries(libs)) {
      const address = libraries[name];
      if (address === undefined) throw new Error(`library ${name} not deployed`);
      for (const {start, length} of slots) {
        code = code.slice(0, start * 2) + address.slice(2).toLowerCase() + code.slice((start + length) * 2);
      }
    }
  }
  return {...a, bytecode: `0x${code}`, linkReferences: {}};
}

const art = {
  testUsdc: artifact("TestUSDC"),
  dexFactory: artifact("MockDexFactory"),
  token: artifact("MockERC20Decimals"),
  pool: artifact("MockLaunchPool"),
  poolBand: artifact("PoolBand"),
  deployer: artifact("MarketDeployer"),
  factory: artifact("MarketFactory"),
};

/** About 1 USDC per token for an 18-decimal token with USDC as token1. */
export const ONE_USDC_TICK = -276_324;
/** In-range liquidity deep enough to launch on the Guarded tier. */
const DEEP_LIQUIDITY = 20_000_000_000_000_000_000n;
const POOL_FEE = 3000;
const GUARDED = 0;
const CREATOR_STAKE = 2_000_000_000n;
const FAUCET_AMOUNT = 10_000_000_000n;
const LPS_PER_MARKET = 2;

export interface TestAccount {
  address: Address;
  deploy(a: Artifact, args?: readonly unknown[]): Promise<Address>;
  write(address: Address, abi: Abi, functionName: string, args?: readonly unknown[]): Promise<TransactionReceipt>;
}

export interface TestMarket {
  address: Address;
  adapter: Address;
  pool: Address;
  /** The account that launched the market and holds its stake. */
  creator: TestAccount;
}

export interface TestSystem {
  node: LocalNode;
  factory: Address;
  usdc: Address;
  deployBlock: bigint;
  deploymentsFile: string;
  markets: TestMarket[];
  poolAbi: Abi;
  /** A fresh account with a random key, funded with gas. */
  newAccount(): Promise<TestAccount>;
}

async function newAccount(node: LocalNode): Promise<TestAccount> {
  const signer = privateKeyToAccount(generatePrivateKey());
  await node.testClient.setBalance({address: signer.address, value: parseEther("100")});
  const wallet = createWalletClient({account: signer, chain: node.chain, transport: http(node.url)});
  return {
    address: signer.address,
    deploy: async (a, args = []) => {
      const hash = await wallet.deployContract({abi: a.abi, bytecode: a.bytecode, args});
      const receipt = await node.publicClient.waitForTransactionReceipt({hash});
      if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("deploy failed");
      return receipt.contractAddress;
    },
    write: async (address, abi, functionName, args = []) => {
      const hash = await wallet.writeContract({address, abi, functionName, args});
      const receipt = await node.publicClient.waitForTransactionReceipt({hash});
      if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
      return receipt;
    },
  };
}

/**
 * Deploys the real factory, market deployer and test USDC, with the contracts' own test
 * stand-ins for the DEX (there is no DEX on a local node), and launches `count` Guarded markets,
 * each backed by its creator's stake and two liquidity providers.
 */
export async function deploySystem(node: LocalNode, count: number): Promise<TestSystem> {
  const deployBlock = await node.publicClient.getBlockNumber();
  const deployer = await newAccount(node);
  const usdc = await deployer.deploy(art.testUsdc);
  const dex = await deployer.deploy(art.dexFactory);
  const treasury = privateKeyToAccount(generatePrivateKey()).address;
  const poolBand = await deployer.deploy(art.poolBand);
  const factoryCode = link(art.factory, {PoolBand: poolBand});

  const nonce = await node.publicClient.getTransactionCount({address: deployer.address});
  const predicted = getContractAddress({from: deployer.address, nonce: BigInt(nonce + 1)});
  const marketDeployer = await deployer.deploy(art.deployer, [predicted]);
  const factory = await deployer.deploy(factoryCode, [usdc, treasury, dex, marketDeployer]);
  if (factory.toLowerCase() !== predicted.toLowerCase()) throw new Error("factory address moved");

  const pools: Address[] = [];
  for (let i = 0; i < count; i++) {
    const token = await deployer.deploy(art.token, [`Token ${i}`, `TK${i}`, 18]);
    const pool = await deployer.deploy(art.pool, [
      token,
      usdc,
      dex,
      POOL_FEE,
      ONE_USDC_TICK,
      DEEP_LIQUIDITY,
    ]);
    await deployer.write(dex, art.dexFactory.abi, "setPool", [token, usdc, POOL_FEE, pool]);
    await deployer.write(factory, marketFactoryAbi, "registerPool", [pool, 0]);
    pools.push(pool);
  }
  await node.advance(24 * 3600 + 60);

  const markets: TestMarket[] = [];
  for (const pool of pools) {
    const creator = await newAccount(node);
    await creator.write(usdc, art.testUsdc.abi, "claim");
    await creator.write(usdc, art.testUsdc.abi, "approve", [factory, maxUint256]);
    const receipt = await creator.write(factory, marketFactoryAbi, "createMarket", [
      pool,
      GUARDED,
      CREATOR_STAKE,
    ]);
    const [created] = parseEventLogs({abi: marketFactoryAbi, eventName: "MarketCreated", logs: receipt.logs});
    if (created === undefined) throw new Error("no MarketCreated event");
    const market = {address: created.args.market, adapter: created.args.adapter, pool, creator};
    for (let i = 0; i < LPS_PER_MARKET; i++) {
      const lp = await newAccount(node);
      await lp.write(usdc, art.testUsdc.abi, "claim");
      await lp.write(usdc, art.testUsdc.abi, "approve", [market.address, maxUint256]);
      await lp.write(market.address, perpMarketAbi, "depositLiquidity", [FAUCET_AMOUNT]);
    }
    markets.push(market);
  }

  const dir = mkdtempSync(join(tmpdir(), "keeper-chain-"));
  const deploymentsFile = join(dir, `${LOCAL_CHAIN_ID}.json`);
  writeFileSync(
    deploymentsFile,
    JSON.stringify({
      chainId: LOCAL_CHAIN_ID,
      deployBlock: Number(deployBlock),
      contracts: {
        MarketFactory: factory,
        MarketDeployer: marketDeployer,
        TestUSDC: usdc,
        TestTokenLauncher: zeroAddress,
      },
      external: {UniswapV3Factory: dex},
    }),
  );

  return {
    node,
    factory,
    usdc,
    deployBlock,
    deploymentsFile,
    markets,
    poolAbi: art.pool.abi,
    newAccount: () => newAccount(node),
  };
}

/** Opens a long of `size` whole tokens on `margin` USDC (6 decimals) for a fresh trader. */
export function openLong(sys: TestSystem, market: TestMarket, margin: bigint, size: bigint) {
  return openPosition(sys, market, margin, size);
}

/** Opens a short of `size` whole tokens on `margin` USDC (6 decimals) for a fresh trader. */
export function openShort(sys: TestSystem, market: TestMarket, margin: bigint, size: bigint) {
  return openPosition(sys, market, margin, -size);
}

async function openPosition(sys: TestSystem, market: TestMarket, margin: bigint, size: bigint) {
  const trader = await sys.newAccount();
  await trader.write(sys.usdc, art.testUsdc.abi, "claim");
  await trader.write(sys.usdc, art.testUsdc.abi, "approve", [market.address, maxUint256]);
  await trader.write(market.address, perpMarketAbi, "depositMargin", [margin]);
  const limit = size > 0n ? maxUint256 : 0n;
  await trader.write(market.address, perpMarketAbi, "trade", [parseEther(size.toString()), limit]);
  return trader.address;
}

/** Moves the pool's tick: every later price reading follows it. */
export async function setPoolTick(sys: TestSystem, market: TestMarket, tick: number, by: TestAccount) {
  await by.write(market.pool, sys.poolAbi, "setTick", [tick]);
}

/**
 * Pushes `market`'s price from an outside account every 30 seconds until `account` is below
 * maintenance, so a keeper's first pass starts from an account it should act on.
 */
export async function pushUntilLiquidatable(
  sys: TestSystem,
  market: TestMarket,
  account: Address,
  by: TestAccount,
): Promise<void> {
  for (let i = 0; i < 200; i++) {
    await sys.node.advance(30);
    await by.write(market.adapter, priceAdapterAbi, "update");
    const below = await sys.node.publicClient.readContract({
      address: market.address,
      abi: perpMarketAbi,
      functionName: "isLiquidatable",
      args: [account],
    });
    if (below) return;
  }
  throw new Error("account never fell below maintenance");
}

/** The account's position size, in whole tokens with 18 decimals. */
export async function positionSize(sys: TestSystem, market: TestMarket, account: Address) {
  const [size] = await sys.node.publicClient.readContract({
    address: market.address,
    abi: perpMarketAbi,
    functionName: "positions",
    args: [account],
  });
  return size;
}

export interface TestKeeper extends KeeperSetup {
  lines: Record<string, unknown>[];
  events(name: string): Record<string, unknown>[];
}

/** A keeper on a fresh random key, configured as an operator would, through loadConfig. */
export async function startKeeper(
  sys: TestSystem,
  opts: {dryRun?: boolean; transport?: Transport; env?: Record<string, string>} = {},
): Promise<TestKeeper> {
  const key = generatePrivateKey();
  const signer = privateKeyToAccount(key);
  await sys.node.testClient.setBalance({address: signer.address, value: parseEther("10")});
  const {config, privateKey} = loadConfig(
    {
      RPC_URL: sys.node.url,
      CHAIN_ID: String(LOCAL_CHAIN_ID),
      DEPLOYMENTS_FILE: sys.deploymentsFile,
      MAX_FEE_GWEI: "100",
      PRICE_ACTIVE_AGE: "30",
      RECEIPT_TIMEOUT_MS: "20000",
      RPC_RETRIES: "1",
      RPC_RETRY_BASE_MS: "10",
      RPC_RETRY_MAX_MS: "20",
      // Each keeper keeps its scan progress in a file of its own, outside the repository.
      SCAN_CACHE_FILE: join(mkdtempSync(join(tmpdir(), "okean-keeper-scan-")), "scan.json"),
      SCAN_PAUSE_MS: "0",
      KEEPER_PRIVATE_KEY: opts.dryRun ? undefined : key,
      KEEPER_ADDRESS: opts.dryRun ? signer.address : undefined,
      ...opts.env,
    },
    opts.dryRun ? ["--dry-run"] : [],
  );
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>)});
  const setup = await createKeeper({
    config,
    privateKey,
    log,
    ...(opts.transport === undefined ? {} : {transport: opts.transport}),
    pollingIntervalMs: 20,
  });
  return {...setup, lines, events: (name) => lines.filter((l) => l.event === name)};
}
