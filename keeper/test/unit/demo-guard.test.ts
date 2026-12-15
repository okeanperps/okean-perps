import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {
  assertDemoPricesChain,
  ELYSIUM_MAINNET_ID,
  ELYSIUM_TESTNET_ID,
  ROBINHOOD_MAINNET_ID,
  ROBINHOOD_TESTNET_ID,
} from "../../src/chain.js";
import {loadConfig} from "../../src/config.js";
import {createContext} from "../../src/context.js";
import {DemoPrices} from "../../src/demo/prices.js";
import {createLogger} from "../../src/log.js";
import {randomAddress} from "../random.js";

const base = {RPC_URL: "https://rpc.example.com", MAX_FEE_GWEI: "1"};

function demoEnv(chainId: number, extra: Record<string, string> = {}) {
  return {
    ...base,
    CHAIN_ID: String(chainId),
    KEEPER_PRIVATE_KEY: generatePrivateKey(),
    DEMO_PRICES: "1",
    DEMO_PRICES_PRIVATE_KEY: generatePrivateKey(),
    ...extra,
  };
}

describe("demo prices guard", () => {
  it("refuses to start on the mainnets", () => {
    for (const id of [ROBINHOOD_MAINNET_ID, ELYSIUM_MAINNET_ID]) {
      expect(() => loadConfig(demoEnv(id))).toThrow(/DEMO_PRICES runs only on the testnets/);
      expect(() => loadConfig(demoEnv(id), ["--dry-run"])).toThrow(/refused on chain/);
      expect(() => assertDemoPricesChain(id)).toThrow(new RegExp(`refused on chain ${id}`));
    }
  });

  it("refuses any chain but the two testnets", () => {
    for (const id of [1, 31337, 4663, 99901, 46631, 99800]) {
      expect(() => assertDemoPricesChain(id)).toThrow(/refused/);
    }
    expect(() => assertDemoPricesChain(ROBINHOOD_TESTNET_ID)).not.toThrow();
    expect(() => assertDemoPricesChain(ELYSIUM_TESTNET_ID)).not.toThrow();
  });

  it("refuses again where the mode is built, whatever the settings said", () => {
    const {config} = loadConfig(demoEnv(ROBINHOOD_TESTNET_ID));
    const log = createLogger({write: () => {}});
    for (const id of [ROBINHOOD_MAINNET_ID, ELYSIUM_MAINNET_ID]) {
      const ctx = createContext({} as never, {} as never, {...config, chainId: id}, log);
      expect(
        () =>
          new DemoPrices({
            ctx,
            sender: {} as never,
            account: randomAddress(),
            deployments: {
              factory: randomAddress(),
              launcher: randomAddress(),
              testDollar: randomAddress(),
              swapRouter: randomAddress(),
            },
            intervalS: 600,
          }),
      ).toThrow(/refused on chain/);
    }
  });

  it("is off unless asked for, on every chain", () => {
    for (const id of [ROBINHOOD_MAINNET_ID, ELYSIUM_MAINNET_ID, ROBINHOOD_TESTNET_ID, ELYSIUM_TESTNET_ID]) {
      const loaded = loadConfig({...base, CHAIN_ID: String(id), KEEPER_PRIVATE_KEY: generatePrivateKey()});
      expect(loaded.config.demoPrices).toBeUndefined();
      expect(loaded.demoPricesKey).toBeUndefined();
    }
    expect(() => loadConfig({...base, DEMO_PRICES: "yes"}, ["--dry-run"])).toThrow(/DEMO_PRICES must be 0 or 1/);
  });

  it("runs every 10 minutes on Robinhood Chain testnet and 15 on Elysium testnet by default", () => {
    expect(loadConfig(demoEnv(ROBINHOOD_TESTNET_ID)).config.demoPrices).toEqual({intervalS: 600});
    expect(loadConfig(demoEnv(ELYSIUM_TESTNET_ID)).config.demoPrices).toEqual({intervalS: 900});
    const custom = loadConfig(demoEnv(ELYSIUM_TESTNET_ID, {DEMO_PRICE_INTERVAL_S: "1200"}));
    expect(custom.config.demoPrices).toEqual({intervalS: 1200});
    expect(() => loadConfig(demoEnv(ELYSIUM_TESTNET_ID, {DEMO_PRICE_INTERVAL_S: "10"}))).toThrow(
      /DEMO_PRICE_INTERVAL_S/,
    );
  });

  it("needs the deployer key, and keeps it out of the config", () => {
    expect(() => loadConfig(demoEnv(ROBINHOOD_TESTNET_ID, {DEMO_PRICES_PRIVATE_KEY: ""}))).toThrow(
      /DEMO_PRICES_PRIVATE_KEY is required/,
    );
    const env = demoEnv(ROBINHOOD_TESTNET_ID);
    const {config, demoPricesKey} = loadConfig(env);
    expect(demoPricesKey).toBe(env.DEMO_PRICES_PRIVATE_KEY);
    const text = JSON.stringify(config, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    expect(text).not.toContain(env.DEMO_PRICES_PRIVATE_KEY.slice(2));
  });
});
