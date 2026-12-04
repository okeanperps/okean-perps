import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  getContractAddress,
  http,
  parseEther,
  type Abi,
  type Account,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ELYSIUM_TESTNET_ID, elysiumChain } from "../src/chain.js";

/** The chain the tests run as: Elysium testnet's id on a local node. */
export const testnet = elysiumChain(ELYSIUM_TESTNET_ID);

const OUT = resolve(import.meta.dirname, "..", "..", "contracts", "out");

type LinkReferences = Record<string, Record<string, { start: number; length: number }[]>>;

export interface Artifact {
  abi: Abi;
  bytecode: Hex;
  linkReferences: LinkReferences;
}

/** ABI, creation code and library link slots from the Foundry build output. */
export function artifact(file: string, name = file.replace(/\.sol$/, "")): Artifact {
  const json = JSON.parse(readFileSync(join(OUT, file, `${name}.json`), "utf8")) as {
    abi: Abi;
    bytecode: { object: Hex; linkReferences?: LinkReferences };
  };
  return { abi: json.abi, bytecode: json.bytecode.object, linkReferences: json.bytecode.linkReferences ?? {} };
}

/** Writes deployed library addresses into every link slot; fails on a library left unlinked. */
export function link(a: Artifact, libraries: Record<string, Address>): Artifact {
  let code = a.bytecode.slice(2);
  for (const libs of Object.values(a.linkReferences)) {
    for (const [name, slots] of Object.entries(libs)) {
      const address = libraries[name];
      if (address === undefined) throw new Error(`library ${name} not deployed`);
      for (const { start, length } of slots) {
        code = code.slice(0, start * 2) + address.slice(2).toLowerCase() + code.slice((start + length) * 2);
      }
    }
  }
  return { ...a, bytecode: `0x${code}`, linkReferences: {} };
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? done(address.port) : fail(new Error("no port"))));
    });
  });
}

/**
 * A local chain with Elysium testnet's chain id. Its mnemonic is random on every run and its
 * own accounts are never used: every key here is generated at runtime.
 */
export class TestChain {
  readonly client: PublicClient;
  readonly test;

  private constructor(
    readonly url: string,
    private readonly process: ChildProcess,
  ) {
    this.client = createPublicClient({ chain: testnet, transport: http(url), cacheTime: 0 });
    this.test = createTestClient({ chain: testnet, mode: "anvil", transport: http(url) });
  }

  static async start(): Promise<TestChain> {
    const port = await freePort();
    const child = spawn(
      "anvil",
      ["--port", String(port), "--chain-id", String(testnet.id), "--mnemonic-random", "--accounts", "1"],
      { stdio: "ignore" },
    );
    const chain = new TestChain(`http://127.0.0.1:${port}`, child);
    for (let i = 0; i < 100; i++) {
      try {
        await chain.client.getChainId();
        return chain;
      } catch {
        await sleep(100);
      }
    }
    child.kill();
    throw new Error("anvil did not start");
  }

  stop(): void {
    this.process.kill();
  }

  /** A fresh account with a random key, funded with gas. */
  async account(): Promise<Account> {
    const account = privateKeyToAccount(generatePrivateKey());
    await this.test.setBalance({ address: account.address, value: parseEther("100") });
    return account;
  }

  async deploy(from: Account, a: Artifact, args: unknown[] = []): Promise<Address> {
    const wallet = createWalletClient({ account: from, chain: testnet, transport: http(this.url) });
    const hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
    const receipt = await this.client.waitForTransactionReceipt({ hash });
    if (receipt.contractAddress === null || receipt.contractAddress === undefined) {
      throw new Error("deployment failed");
    }
    return receipt.contractAddress;
  }

  /** Sends a call and waits for it; throws if it reverts. */
  async send(from: Account, address: Address, abi: Abi, functionName: string, args: unknown[] = []): Promise<bigint> {
    const wallet = createWalletClient({ account: from, chain: testnet, transport: http(this.url) });
    const { request } = await this.client.simulateContract({ account: from, address, abi, functionName, args });
    const hash = await wallet.writeContract(request);
    const receipt = await this.client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
    return receipt.blockNumber;
  }

  async read<T>(address: Address, abi: Abi, functionName: string, args: unknown[] = []): Promise<T> {
    return (await this.client.readContract({ address, abi, functionName, args })) as T;
  }

  /** Moves time forward and mines a block. */
  async wait(seconds: number): Promise<void> {
    await this.test.increaseTime({ seconds });
    await this.test.mine({ blocks: 1 });
  }

  async nextAddress(from: Address, offset = 0): Promise<Address> {
    const nonce = await this.client.getTransactionCount({ address: from });
    return getContractAddress({ from, nonce: BigInt(nonce + offset) });
  }
}
