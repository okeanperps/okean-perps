import {mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {keeperChain} from "../../src/chain.js";
import {loadConfig} from "../../src/config.js";
import {readDeployments} from "../../src/deployments.js";

const base = {
  ELYSIUM_RPC_URL: "https://rpc.example.com",
  MAX_FEE_GWEI: "2.5",
};

describe("loadConfig", () => {
  it("applies the defaults", () => {
    const key = generatePrivateKey();
    const {config, privateKey} = loadConfig({...base, KEEPER_PRIVATE_KEY: key});
    expect(privateKey).toBe(key);
    expect(config.chainId).toBe(99801);
    expect(config.maxFeePerGas).toBe(2_500_000_000n);
    expect(config.pollIntervalMs).toBe(5000);
    expect(config.priceActiveAge).toBe(60n);
    expect(config.priceIdleAge).toBe(300n);
    expect(config.fundingSettleBps).toBe(2000n);
    expect(config.dryRun).toBe(false);
    expect(config.deploymentsFile.endsWith(join("deployments", "99801.json"))).toBe(true);
  });

  it("never puts the key in the config", () => {
    const key = generatePrivateKey();
    const {config} = loadConfig({...base, KEEPER_PRIVATE_KEY: key});
    const text = JSON.stringify(config, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    expect(text).not.toContain(key.slice(2));
  });

  it("requires a fee cap", () => {
    expect(() => loadConfig({ELYSIUM_RPC_URL: base.ELYSIUM_RPC_URL}, ["--dry-run"])).toThrow(
      /MAX_FEE_GWEI/,
    );
    expect(() => loadConfig({...base, MAX_FEE_GWEI: "0"}, ["--dry-run"])).toThrow(/MAX_FEE_GWEI/);
  });

  it("requires a key unless it is a dry run", () => {
    expect(() => loadConfig(base)).toThrow(/KEEPER_PRIVATE_KEY/);
    expect(loadConfig({...base, KEEPER_PRIVATE_KEY: ""}, ["--dry-run"]).config.dryRun).toBe(true);
  });

  it("rejects a malformed key without echoing it", () => {
    const bad = "0x1234";
    let message = "";
    try {
      loadConfig({...base, KEEPER_PRIVATE_KEY: bad});
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/KEEPER_PRIVATE_KEY/);
    expect(message).not.toContain(bad);
  });

  it("takes the chain ID and RPC from the environment, with the matching deployments file", () => {
    const mainnetRpc = "https://rpc.mainnet.example.com";
    const {config} = loadConfig({...base, ELYSIUM_RPC_URL: mainnetRpc, CHAIN_ID: "99901"}, ["--dry-run"]);
    expect(config.chainId).toBe(99901);
    expect(config.rpcUrl).toBe(mainnetRpc);
    expect(config.deploymentsFile.endsWith(join("deployments", "99901.json"))).toBe(true);
  });

  it("runs on Elysium chains only", () => {
    expect(() => loadConfig({...base, CHAIN_ID: "1"}, ["--dry-run"])).toThrow(/CHAIN_ID must be one of 99801, 99901/);
    expect(() => loadConfig({...base, CHAIN_ID: "31337"}, ["--dry-run"])).toThrow(/CHAIN_ID/);
  });

  it("rejects unknown options and out-of-range settings", () => {
    expect(() => loadConfig(base, ["--dry-run", "--fast"])).toThrow(/--fast/);
    expect(() => loadConfig({...base, FUNDING_SETTLE_BPS: "10001"}, ["--dry-run"])).toThrow();
    expect(loadConfig({...base, FUNDING_SETTLE_BPS: "0"}, ["--dry-run"]).config.fundingSettleBps).toBe(0n);
  });
});

describe("keeperChain", () => {
  it("defines Elysium testnet itself", () => {
    const chain = keeperChain(99801, base.ELYSIUM_RPC_URL);
    expect(chain.id).toBe(99801);
    expect(chain.name).toBe("Elysium Testnet");
    expect(chain.testnet).toBe(true);
    expect(chain.nativeCurrency.symbol).toBe("HYPE");
    expect(chain.rpcUrls.default.http).toEqual([base.ELYSIUM_RPC_URL]);
  });

  it("defines Elysium mainnet itself", () => {
    const chain = keeperChain(99901, base.ELYSIUM_RPC_URL);
    expect(chain.id).toBe(99901);
    expect(chain.name).toBe("Elysium");
    expect(chain.testnet).toBe(false);
    expect(chain.nativeCurrency.symbol).toBe("HYPE");
    expect(chain.rpcUrls.default.http).toEqual([base.ELYSIUM_RPC_URL]);
  });

  it("refuses any other chain", () => {
    expect(() => keeperChain(1, base.ELYSIUM_RPC_URL)).toThrow(/not an Elysium chain/);
  });
});

describe("readDeployments", () => {
  const dir = mkdtempSync(join(tmpdir(), "keeper-deployments-"));
  const valid = {
    chainId: 99801,
    deployBlock: 1234,
    contracts: {
      MarketFactory: "0x00000000000000000000000000000000000000a1",
      MarketDeployer: "0x00000000000000000000000000000000000000a2",
      TestUSDC: "0x00000000000000000000000000000000000000a3",
      TestTokenLauncher: "0x00000000000000000000000000000000000000a4",
    },
    external: {UniswapV3Factory: "0x00000000000000000000000000000000000000a5"},
  };
  const write = (name: string, body: unknown) => {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(body));
    return file;
  };

  it("reads the factory and deploy block", () => {
    const d = readDeployments(write("ok.json", valid), 99801);
    expect(d.factory.toLowerCase()).toBe(valid.contracts.MarketFactory);
    expect(d.deployBlock).toBe(1234n);
  });

  it("reads the mainnet layout from deployments/README.md, which has no test contracts", () => {
    const file = join(dir, "99901.json");
    writeFileSync(
      file,
      `{
  "chainId": 99901,
  "deployBlock": 0,
  "contracts": {
    "MarketFactory": "0x04a28AAeE4929C3f1278b8eBEaCfC5607aB95495",
    "MarketDeployer": "0x99bf7b961923667D6197242c5872326be66c380c"
  },
  "external": {
    "UniswapV3Factory": "0x957E9c01dC4d9De0AA019C22FD4A261381d6002B"
  }
}
`,
    );
    const d = readDeployments(file, 99901);
    expect(d).toEqual({factory: "0x04a28AAeE4929C3f1278b8eBEaCfC5607aB95495", deployBlock: 0n});
  });

  it("requires TestUSDC on testnet", () => {
    const file = write("no-usdc.json", {...valid, contracts: {...valid.contracts, TestUSDC: undefined}});
    expect(() => readDeployments(file, 99801)).toThrow(/contracts\.TestUSDC: required on testnet/);
  });

  it("requires the launcher on testnet", () => {
    const file = write("no-launcher.json", {...valid, contracts: {...valid.contracts, TestTokenLauncher: undefined}});
    expect(() => readDeployments(file, 99801)).toThrow(/contracts\.TestTokenLauncher: required on testnet/);
  });

  it("rejects another chain's file", () => {
    expect(() => readDeployments(write("other.json", {...valid, chainId: 1}), 99801)).toThrow(/chain 1/);
  });

  it("rejects a file that breaks the schema", () => {
    const broken = {...valid, contracts: {...valid.contracts, MarketFactory: "0x12"}};
    expect(() => readDeployments(write("broken.json", broken), 99801)).toThrow(/MarketFactory/);
    expect(() => readDeployments(join(dir, "missing.json"), 99801)).toThrow(/Cannot read/);
  });
});
