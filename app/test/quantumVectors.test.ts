import { keccak256, stringToHex, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { quantumDigest, signQuantumCall } from "@/lib/oqa1/account";
import { buildQuantumTree, oqa1Digits, quantumKeysFor } from "@/lib/oqa1/oqa1";
import vectors from "./fixtures/oqa1-vectors.json";

// The shared OQA1 rev 2 test vectors (unchanged since), as the SDK writes them and the contract tests verify them:
// the signer the app uses must give the same bytes.
describe("the shared OQA1 test vectors", () => {
  it("give the same tree, digests, signatures and auth paths", () => {
    expect(vectors.revision).toBe(2);
    const master = keccak256(stringToHex(vectors.masterLabel));
    const tree = buildQuantumTree(quantumKeysFor(master, vectors.chainId, vectors.rotation));
    expect(tree.root).toBe(vectors.root);
    for (const v of vectors.vectors) {
      const leaf = Number(v.leaf);
      const call = {
        target: v.target as Address,
        value: BigInt(v.value),
        data: v.data as Hex,
        gas: BigInt(v.gas),
      };
      const p = { chainId: Number(v.chainId), account: v.account as Address, leaf, call };
      expect(quantumDigest({ ...p, root: v.root as Hex }), `digest at leaf ${leaf}`).toBe(v.digest);
      expect(oqa1Digits(v.digest as Hex)).toEqual(v.digits);
      // Limits as the account and a test chain set them; the vectors' gas is well within.
      const limits = { maxCallGas: 10_000_000n, blockGasLimit: 30_000_000n };
      // The last leaf's rotate() also needs the account's record of earlier trees: none here.
      const rotateHistory = { hadRoot: false, hadPubSeed: false };
      const { signature, pqSig } = signQuantumCall({ ...p, tree, limits, rotateHistory });
      expect(signature.sig).toEqual(v.sig);
      expect(signature.authPath).toEqual(v.authPath);
      expect(pqSig).toBe(v.pqSig);
    }
  }, 240_000);
});
