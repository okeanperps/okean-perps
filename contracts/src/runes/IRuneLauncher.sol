// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {RuneSeed} from "./RuneSeed.sol";

/// @title IRuneLauncher
/// @notice Runes-style launches that end in a perp market. Anyone etches a rune with fixed
///         terms; anyone mints it at the mint price, in the chain's dollar, until the mint cap is
///         reached or the mint window ends. Minted out, anyone seals it: the raise, less the
///         Guarded tier's creator stake, seeds a Uniswap v3 pool at the mint price with
///         liquidity locked for good, and the pool is registered with the market factory. Once
///         the factory's watch period is over, anyone opens the rune's Guarded market with the
///         reserved stake; the market's creator fees go to the etcher. If the window ends
///         before the mint-out, every holder can burn their tokens for their dollars back and
///         the etcher's premine never exists.
interface IRuneLauncher {
    enum Status {
        /// Etched; mints open between mintStart and mintEnd.
        Minting,
        /// Every mint sold; waiting for the seal.
        MintedOut,
        /// Pool seeded and registered; the market factory's watch period runs until opensAt.
        Sealed,
        /// The market is open.
        Open,
        /// The window ended before the mint-out: holders refund.
        Failed
    }

    struct Terms {
        /// Tokens (18 decimals) each mint gives.
        uint128 amountPerMint;
        /// Dollars (the market factory's USDC, raw units) each mint costs.
        uint128 mintPrice;
        /// How many mints there are; the raise is mintCap * mintPrice.
        uint64 mintCap;
        /// First second mints are open (UTC).
        uint64 mintStart;
        /// First second mints are closed (UTC).
        uint64 mintEnd;
        /// The etcher's premine, in basis points of the minted supply (mintCap *
        /// amountPerMint), 0 to 1000. Minted to the etcher at the seal, never before.
        uint16 premineBps;
        /// Most mints one wallet may make; zero for no limit.
        uint64 maxMintsPerWallet;
    }

    struct Rune {
        address token;
        address pool;
        address etcher;
        Terms terms;
        /// Mints sold.
        uint64 minted;
        /// When the rune was sealed (UTC); zero before.
        uint64 sealedAt;
        /// The rune's market creator, and its market; zero before the market opens.
        address creator;
        address market;
        /// Dollars the launcher holds for this rune: the raise while minting, what is left
        /// to refund after a failed mint, the reserved stake after the seal, zero once open.
        uint256 usdcHeld;
        /// The creator stake reserved at the seal, which openMarket stakes in full.
        uint256 stake;
    }

    error ZeroAddress();
    error InvalidAmountPerMint();
    error InvalidMintPrice();
    error InvalidMintCap();
    error InvalidMintWindow();
    error PremineTooHigh(uint256 premineBps);
    error InvalidWalletCap();
    error RaiseTooSmall(uint256 moveCost, uint256 minMoveCost);
    error NameTaken(uint256 runeId);
    error UnknownRune(uint256 runeId);
    error WrongStatus(Status status);
    error ZeroCount();
    error MintNotStarted(uint256 mintStart);
    error MintCapExceeded(uint256 remaining);
    error WalletCapExceeded(uint256 remaining);
    error NothingToRefund();
    error NotEtcher(address caller);
    error NoCreatorFees();
    error NotRunePool(address caller);
    error UsdcAboveBudget(uint256 owed, uint256 budget);
    error UnexpectedUsdcOwed(uint256 owed);

    /// @param name The name as etched, spacers included.
    /// @param sqrtPriceX96 The pool's open price: the mint price.
    event Etched(
        uint256 indexed runeId,
        address indexed etcher,
        address indexed token,
        address pool,
        string name,
        string symbol,
        Terms terms,
        uint160 sqrtPriceX96,
        int24 tickLower,
        int24 tickUpper
    );

    /// @param tokens Tokens received: count * amountPerMint.
    /// @param paid Dollars paid: count * mintPrice.
    /// @param totalMinted Mints sold so far, this one included.
    event Minted(
        uint256 indexed runeId,
        address indexed minter,
        uint256 count,
        uint256 tokens,
        uint256 paid,
        uint256 totalMinted
    );

    /// @param usdcToPool Dollars in the locked position.
    /// @param tokensToPool Tokens in the locked position, plus any used to bring a moved pool
    ///        back to the mint price.
    /// @param stake Dollars reserved as the market's creator stake.
    /// @param premine Tokens minted to the etcher.
    /// @param opensAt When the market factory's watch period ends (UTC).
    event Sealed(
        uint256 indexed runeId,
        address indexed pool,
        uint128 liquidity,
        uint256 usdcToPool,
        uint256 tokensToPool,
        uint256 stake,
        uint256 premine,
        uint256 totalSupply,
        uint256 opensAt
    );

    event Refunded(
        uint256 indexed runeId, address indexed account, uint256 tokensBurned, uint256 paid
    );

    event MarketOpened(
        uint256 indexed runeId,
        address indexed market,
        address indexed creator,
        address pool,
        address adapter,
        uint256 stake
    );

    event CreatorFeesForwarded(
        uint256 indexed runeId, address indexed etcher, address indexed market, uint256 amount
    );

    /// @notice Etches a rune: checks the name, symbol and terms, deploys its token, and creates
    ///         its Uniswap v3 pool, opened at the mint price.
    /// @return runeId The new rune, numbered from 1.
    function etch(string calldata name, string calldata symbol, Terms calldata terms)
        external
        returns (uint256 runeId);

    /// @notice Buys `count` mints at the mint price, with an allowance to this launcher.
    function mint(uint256 runeId, uint256 count) external;

    /// @notice For a failed rune: burns all the caller's tokens and pays back the mint price
    ///         for them, rounded down.
    /// @return paid Dollars paid back.
    function refund(uint256 runeId) external returns (uint256 paid);

    /// @notice For a minted-out rune: seeds and locks its pool, reserves the creator stake,
    ///         mints the premine, fixes the supply and registers the pool. Anyone may call it.
    function seal(uint256 runeId) external;

    /// @notice For a sealed rune: opens its Guarded market with the reserved stake, once the
    ///         market factory accepts the pool. Anyone may call it.
    function openMarket(uint256 runeId) external returns (address market);

    /// @notice Sends the rune's market creator fees, those claimed now and any claimed on the
    ///         market directly before, to the etcher. Etcher only.
    /// @return amount Dollars forwarded.
    function claimCreatorFees(uint256 runeId) external returns (uint256 amount);

    function rune(uint256 runeId) external view returns (Rune memory);

    /// @notice The rune's status; for a sealed rune, also when its market can open (UTC).
    function status(uint256 runeId) external view returns (Status, uint256 opensAt);

    function runeCount() external view returns (uint256);

    /// @notice The id of the rune at `index`, oldest first: index + 1.
    function runeAt(uint256 index) external view returns (uint256 runeId);

    /// @notice The rune etched under `name`'s letters, spacers ignored; zero if none.
    function runeIdOf(string calldata name) external view returns (uint256);

    /// @notice Mints `account` has made of `runeId`.
    function mintsOf(uint256 runeId, address account) external view returns (uint256);

    /// @notice The pool seed `terms` would get, for either token order; etch requires its
    ///         moveCost to reach the Guarded tier's minimum for the order the token lands in.
    function seedPlan(Terms calldata terms, bool usdcIsToken1)
        external
        view
        returns (RuneSeed.Plan memory);

    function marketFactory() external view returns (IMarketFactory);

    function dexFactory() external view returns (address);

    /// @notice The chain's dollar, read from the market factory.
    function usdc() external view returns (IERC20);
}
