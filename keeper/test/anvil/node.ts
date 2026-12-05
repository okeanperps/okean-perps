import {type ChildProcess, spawn} from "node:child_process";
import {createServer} from "node:net";
import {
  type Chain,
  createPublicClient,
  createTestClient,
  http,
  type PublicClient,
  type TestClient,
} from "viem";
import {ELYSIUM_TESTNET_ID, keeperChain} from "../../src/chain.js";

/** A local anvil node for one test file. */
export interface LocalNode {
  url: string;
  chain: Chain;
  publicClient: PublicClient;
  testClient: TestClient;
  /** Moves chain time forward and mines a block. */
  advance(seconds: number): Promise<void>;
  stop(): Promise<void>;
}

/** The local node runs under the Elysium testnet ID, because the keeper refuses any chain it does not run on. */
export const LOCAL_CHAIN_ID = ELYSIUM_TESTNET_ID;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForRpc(client: PublicClient, child: ChildProcess): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`anvil exited with code ${child.exitCode}`);
    try {
      await client.getBlockNumber();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("anvil did not start");
}

/** Starts anvil on a free port. Accounts are never taken from it: tests make their own keys. */
export async function startNode(): Promise<LocalNode> {
  const port = await freePort();
  const child = spawn(
    "anvil",
    ["--port", String(port), "--chain-id", String(LOCAL_CHAIN_ID), "--accounts", "1", "--silent"],
    {stdio: "ignore"},
  );
  const url = `http://127.0.0.1:${port}`;
  const chain = keeperChain(LOCAL_CHAIN_ID, url);
  const publicClient = createPublicClient({chain, transport: http(url), pollingInterval: 20}) as PublicClient;
  const testClient = createTestClient({chain, transport: http(url), mode: "anvil"});
  await waitForRpc(publicClient, child);

  return {
    url,
    chain,
    publicClient,
    testClient,
    advance: async (seconds) => {
      await testClient.increaseTime({seconds});
      await testClient.mine({blocks: 1});
    },
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}
