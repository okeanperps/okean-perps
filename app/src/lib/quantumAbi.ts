/**
 * The quantum account, as the account contracts declare it (OQA1 rev 3); the factory is reached
 * through the SDK's helpers in ./oqa1.
 * Written out here until the account contracts are built in contracts/, when the generated ABIs
 * replace it.
 */
import { parseAbi } from "viem";

export const quantumAccountAbi = parseAbi([
  "error WrongLeaf(uint256 expected, uint256 given)",
  "error TreeUsedUp()",
  "error LastLeafIsForRotate()",
  "error InvalidSignature()",
  "error NotEnoughGas()",
  "error MarketNotAllowed(address market)",
  "error OnlySelf(address caller)",
  "error NotEverydayKey(address caller)",
  "error NotAMarket(address target)",
  "error CallNotAllowed(address target, bytes4 selector)",
  "error DailyCapExceeded(uint256 amount, uint256 left)",
  "error InvalidRotate()",
  "error CallGasTooHigh()",
  "event Executed(uint256 indexed leaf, address indexed target, uint256 value, bool success)",
  "event MarketAllowed(address indexed market)",
  "event Rotated(bytes32 pubSeed, bytes32 root)",
  "function execute(address target, uint256 value, bytes data, uint256 gas, bytes pqSig)",
  "function everyday(address target, bytes data) returns (bytes result)",
  "function allowMarket(address market)",
  "function setEverydayKey(address newEverydayKey)",
  "function setDailyCap(uint256 newDailyCap)",
  "function rotate(bytes32 newPubSeed, bytes32 newRoot)",
  "function isMarketAllowed(address market) view returns (bool)",
  "function nextLeaf() view returns (uint256)",
  "function root() view returns (bytes32)",
  "function pubSeed() view returns (bytes32)",
  "function everydayKey() view returns (address)",
  "function dailyCap() view returns (uint256)",
  "function spentToday() view returns (uint256)",
]);
