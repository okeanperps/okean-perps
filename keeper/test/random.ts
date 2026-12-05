import type {Address} from "viem";
import {generatePrivateKey, privateKeyToAddress} from "viem/accounts";

/** A fresh address for each call, so no test carries a fixed one. */
export function randomAddress(): Address {
  return privateKeyToAddress(generatePrivateKey());
}
