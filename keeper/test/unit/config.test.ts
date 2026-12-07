import {mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {generatePrivateKey} from "viem/accounts";
import {describe, expect, it} from "vitest";
import {keeperChain} from "../../src/chain.js";
import {loadConfig} from "../../src/config.js";
import {readDeployments} from "../../src/deployments.js";
import {randomAddress} from "../random.js";

const base = {
  RPC_URL: "https://rpc.example.com",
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
    expect(() => loadConfig({RPC_URL: base.RPC_URL}, ["--dry-run"])).toThrow(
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
    const {config} = loadConfig({...base, RPC_URL: mainnetRpc, CHAIN_ID: "99901"}, ["--dry-run"]);
    expect(config.chainId).toBe(99901);
    expect(config.rpcUrl).toBe(mainnetRpc);
    expect(config.deploymentsFile.endsWith(join("deployments", "99901.json"))).toBe(true);
  });

  it("reads Robinhood Chain mainnet's deployments file for its chain ID", () => {
    const {config} = loadConfig({...base, CHAIN_ID: "4663"}, ["--dry-run"]);
    expect(config.chainId).toBe(4663);
    expect(config.deploymentsFile.endsWith(join("deployments", "4663.json"))).toBe(true);
  });

  it("reads Robinhood Chain testnet's deployments file for its chain ID", () => {
    const {config} = loadConfig({...base, CHAIN_ID: "46630"}, ["--dry-run"]);
    expect(config.chainId).toBe(46630);
    expect(config.deploymentsFile.endsWith(join("deployments", "46630.json"))).toBe(true);
  });

  it("runs only on the chains it supports", () => {
    expect(() => loadConfig({...base, CHAIN_ID: "1"}, ["--dry-run"])).toThrow(
      /CHAIN_ID must be one of 99801, 99901, 4663, 46630/,
    );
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
    const chain = keeperChain(99801, base.RPC_URL);
    expect(chain.id).toBe(99801);
    expect(chain.name).toBe("Elysium Testnet");
    expect(chain.testnet).toBe(true);
    expect(chain.nativeCurrency.symbol).toBe("HYPE");
    expect(chain.rpcUrls.default.http).toEqual([base.RPC_URL]);
  });

  it("defines Elysium mainnet itself", () => {
    const chain = keeperChain(99901, base.RPC_URL);
    expect(chain.id).toBe(99901);
    expect(chain.name).toBe("Elysium");
    expect(chain.testnet).toBe(false);
    expect(chain.nativeCurrency.symbol).toBe("HYPE");
    expect(chain.rpcUrls.default.http).toEqual([base.RPC_URL]);
  });

  it("defines Robinhood Chain mainnet itself, with ETH for gas", () => {
    const chain = keeperChain(4663, base.RPC_URL);
    expect(chain.id).toBe(4663);
    expect(chain.name).toBe("Robinhood Chain");
    expect(chain.testnet).toBe(false);
    expect(chain.nativeCurrency).toEqual({name: "Ether", symbol: "ETH", decimals: 18});
    expect(chain.rpcUrls.default.http).toEqual([base.RPC_URL]);
  });

  it("defines Robinhood Chain testnet itself, with ETH for gas", () => {
    const chain = keeperChain(46630, base.RPC_URL);
    expect(chain.id).toBe(46630);
    expect(chain.name).toBe("Robinhood Chain Testnet");
    expect(chain.testnet).toBe(true);
    expect(chain.nativeCurrency).toEqual({name: "Ether", symbol: "ETH", decimals: 18});
    expect(chain.rpcUrls.default.http).toEqual([base.RPC_URL]);
  });

  it("refuses any other chain", () => {
    expect(() => keeperChain(1, base.RPC_URL)).toThrow(/Chain 1 is not supported/);
  });
});

describe("readDeployments", () => {
  const dir = mkdtempSync(join(tmpdir(), "keeper-deployments-"));
  const valid = {
    chainId: 99801,
    deployBlock: 1234,
    contracts: {
      MarketFactory: randomAddress(),
      MarketDeployer: randomAddress(),
      TestUSDC: randomAddress(),
      TestTokenLauncher: randomAddress(),
    },
    external: {UniswapV3Factory: randomAddress()},
  };
  const write = (name: string, body: unknown) => {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(body));
    return file;
  };

  it("reads the factory and deploy block", () => {
    const d = readDeployments(write("ok.json", valid), 99801);
    expect(d.factory.toLowerCase()).toBe(valid.contracts.MarketFactory.toLowerCase());
    expect(d.deployBlock).toBe(1234n);
  });

  it("reads the mainnet layout from deployments/README.md, which has no test contracts", () => {
    const [factory, deployer, uniswap] = [randomAddress(), randomAddress(), randomAddress()];
    const file = join(dir, "99901.json");
    writeFileSync(
      file,
      `{
  "chainId": 99901,
  "deployBlock": 0,
  "contracts": {
    "MarketFactory": "${factory}",
    "MarketDeployer": "${deployer}"
  },
  "external": {
    "UniswapV3Factory": "${uniswap}"
  }
}
`,
    );
    const d = readDeployments(file, 99901);
    expect(d).toEqual({factory, deployBlock: 0n});
  });

  it("reads Robinhood Chain mainnet's file, which has no test contracts", () => {
    const [factory, deployer, uniswap] = [randomAddress(), randomAddress(), randomAddress()];
    const file = join(dir, "4663.json");
    writeFileSync(
      file,
      `{
  "chainId": 4663,
  "deployBlock": 0,
  "contracts": {
    "MarketFactory": "${factory}",
    "MarketDeployer": "${deployer}"
  },
  "external": {
    "UniswapV3Factory": "${uniswap}"
  }
}
`,
    );
    const d = readDeployments(file, 4663);
    expect(d).toEqual({factory, deployBlock: 0n});
    expect(() => readDeployments(file, 99901)).toThrow(/chain 4663, not 99901/);
  });

  it("accepts the test contracts on Robinhood Chain mainnet without needing them", () => {
    const withTestContracts = {
      chainId: 4663,
      deployBlock: 77,
      contracts: {
        MarketFactory: randomAddress(),
        MarketDeployer: randomAddress(),
        TestUSDC: randomAddress(),
        TestTokenLauncher: randomAddress(),
      },
      external: {UniswapV3Factory: randomAddress()},
    };
    expect(readDeployments(write("4663-with-tests.json", withTestContracts), 4663).deployBlock).toBe(77n);
    const onlyUsdc = {...withTestContracts, contracts: {...withTestContracts.contracts, TestTokenLauncher: undefined}};
    expect(readDeployments(write("4663-usdc-only.json", onlyUsdc), 4663).deployBlock).toBe(77n);
  });

  it("requires TestUSDC on testnet", () => {
    const file = write("no-usdc.json", {...valid, contracts: {...valid.contracts, TestUSDC: undefined}});
    expect(() => readDeployments(file, 99801)).toThrow(/contracts\.TestUSDC: required on testnet/);
  });

  it("requires the launcher on testnet", () => {
    const file = write("no-launcher.json", {...valid, contracts: {...valid.contracts, TestTokenLauncher: undefined}});
    expect(() => readDeployments(file, 99801)).toThrow(/contracts\.TestTokenLauncher: required on testnet/);
  });

  it("reads Robinhood Chain testnet's file, with tUSDG and wrapped ETH", () => {
    const rh = {
      chainId: 46630,
      deployBlock: 162229704,
      contracts: {
        MarketFactory: randomAddress(),
        MarketDeployer: randomAddress(),
        TestUSDG: randomAddress(),
        TestTokenLauncher: randomAddress(),
      },
      external: {UniswapV3Factory: randomAddress(), UniswapV3SwapRouter: randomAddress(), WrappedETH: randomAddress()},
    };
    const d = readDeployments(write("46630.json", rh), 46630);
    expect(d.factory.toLowerCase()).toBe(rh.contracts.MarketFactory.toLowerCase());
    expect(d.deployBlock).toBe(162229704n);
    expect(() => readDeployments(write("46630.json", rh), 99801)).toThrow(/chain 46630, not 99801/);
  });

  it("requires TestUSDG and the launcher on Robinhood Chain testnet, not TestUSDC", () => {
    const rh = {
      chainId: 46630,
      deployBlock: 1,
      contracts: {MarketFactory: randomAddress(), MarketDeployer: randomAddress(), TestTokenLauncher: randomAddress()},
      external: {UniswapV3Factory: randomAddress()},
    };
    expect(() => readDeployments(write("46630-no-usdg.json", rh), 46630)).toThrow(
      /contracts.TestUSDG: required on testnet/,
    );
    const noLauncher = {...rh, contracts: {...rh.contracts, TestUSDG: randomAddress(), TestTokenLauncher: undefined}};
    expect(() => readDeployments(write("46630-no-launcher.json", noLauncher), 46630)).toThrow(
      /contracts.TestTokenLauncher: required on testnet/,
    );
  });

  it("reads the repository's testnet files", () => {
    const deployments = join(import.meta.dirname, "..", "..", "..", "deployments");
    expect(readDeployments(join(deployments, "99801.json"), 99801).deployBlock).toBeGreaterThan(0n);
    expect(readDeployments(join(deployments, "46630.json"), 46630).deployBlock).toBeGreaterThan(0n);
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
