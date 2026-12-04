import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { parseDeployments } from "@/lib/deployments";

function randomAddress() {
  return privateKeyToAddress(generatePrivateKey());
}

function validFile() {
  return {
    chainId: 99801,
    deployBlock: 1234,
    contracts: {
      MarketFactory: randomAddress(),
      MarketDeployer: randomAddress(),
      TestUSDC: randomAddress(),
      TestTokenLauncher: randomAddress(),
    },
    external: {
      UniswapV3Factory: randomAddress(),
      UniswapV3SwapRouter: randomAddress(),
      WrappedHYPE: randomAddress(),
    },
  };
}

describe("parseDeployments", () => {
  it("accepts a complete file and checksums every address", () => {
    const file = validFile();
    file.contracts.MarketFactory = file.contracts.MarketFactory.toLowerCase() as `0x${string}`;
    const parsed = parseDeployments(file);
    expect(parsed.deployBlock).toBe(1234);
    expect(parsed.contracts.MarketFactory).toMatch(/[A-F]/);
    expect(parsed.contracts.MarketFactory.toLowerCase()).toBe(file.contracts.MarketFactory);
  });

  it("rejects the mainnet chain in a testnet build", () => {
    expect(() => parseDeployments({ ...validFile(), chainId: 99901 })).toThrow(/chainId/);
  });

  it("rejects another chain", () => {
    expect(() => parseDeployments({ ...validFile(), chainId: 1 })).toThrow(/chainId/);
  });

  it.each(["MarketFactory", "MarketDeployer", "TestUSDC", "TestTokenLauncher"] as const)(
    "rejects a missing contract %s",
    (name) => {
      const file = validFile();
      const contracts: Partial<typeof file.contracts> = { ...file.contracts };
      delete contracts[name];
      expect(() => parseDeployments({ ...file, contracts })).toThrow(new RegExp(name));
    },
  );

  it.each(["UniswapV3Factory", "UniswapV3SwapRouter", "WrappedHYPE"] as const)(
    "rejects a missing external %s",
    (name) => {
      const file = validFile();
      const external: Partial<typeof file.external> = { ...file.external };
      delete external[name];
      expect(() => parseDeployments({ ...file, external })).toThrow(new RegExp(name));
    },
  );

  it("rejects the mainnet file layout in a testnet build", () => {
    const file = validFile();
    expect(() =>
      parseDeployments({
        ...file,
        contracts: { MarketFactory: randomAddress(), MarketDeployer: randomAddress() },
        external: { UniswapV3Factory: randomAddress() },
      }),
    ).toThrow(/TestUSDC[\s\S]*TestTokenLauncher[\s\S]*UniswapV3SwapRouter[\s\S]*WrappedHYPE/);
  });

  it("rejects a malformed address", () => {
    const file = validFile();
    expect(() =>
      parseDeployments({ ...file, contracts: { ...file.contracts, MarketFactory: "0x1234" } }),
    ).toThrow(/MarketFactory/);
  });

  it("rejects unknown keys such as an account address", () => {
    const file = validFile();
    expect(() =>
      parseDeployments({ ...file, contracts: { ...file.contracts, Deployer: randomAddress() } }),
    ).toThrow(/Deployer/);
    expect(() => parseDeployments({ ...file, keeper: randomAddress() })).toThrow(/keeper/);
  });

  it("rejects a negative deploy block", () => {
    expect(() => parseDeployments({ ...validFile(), deployBlock: -1 })).toThrow(/deployBlock/);
  });
});
