// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IMarketFactory} from "../factory/IMarketFactory.sol";
import {MarketTiers} from "../market/MarketTiers.sol";
import {TickPrice} from "../pricing/TickPrice.sol";
import {IRuneLauncher} from "./IRuneLauncher.sol";
import {RuneMarketCreator} from "./RuneMarketCreator.sol";
import {RuneNames} from "./RuneNames.sol";
import {RuneSeed} from "./RuneSeed.sol";
import {RuneToken} from "./RuneToken.sol";
import {IRuneDexFactory, IRunePool} from "./interfaces/IRunePool.sol";

/// @title RuneLauncher
/// @notice Runes-style launches that end in a perp market, built on the market factory the way
///         the test-token launcher is: it creates and seeds a Uniswap v3 pool the factory
///         accepts, registers it, and later launches the market through the factory's own
///         checks.
///
///         The raise is held here, per rune, until the seal or a refund. At the seal the raise
///         less the Guarded tier's minimum creator stake seeds one position spanning about 3.7%
///         each side of the mint price, the same fee tier and range as the test-token launcher;
///         the rest is reserved and staked in full when the market opens. The position belongs
///         to this contract, which has no way to remove it or collect from it: the liquidity
///         is locked for good. Each market's creator is a RuneMarketCreator of its own rune,
///         which can never withdraw the stake and passes creator fees only to the etcher.
/// @dev No owner, no admin, no pause, no upgrade, no setter.
contract RuneLauncher is IRuneLauncher, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice 0.3% fee tier, tick spacing 60, as the test-token launcher uses.
    uint24 public constant POOL_FEE = 3000;
    /// @notice TWAP observations the pool is asked to keep, for the 30-minute price window.
    uint16 public constant CARDINALITY_NEXT = 120;
    uint256 public constant MAX_PREMINE_BPS = 1000;
    uint256 internal constant BPS = 10_000;

    IMarketFactory internal immutable MARKET_FACTORY;
    IRuneDexFactory internal immutable DEX_FACTORY;
    IERC20 internal immutable USDC;
    uint8 internal immutable USDC_DECIMALS;

    Rune[] internal _runes;
    mapping(bytes32 nameKey => uint256 runeId) internal _runeIdOf;
    mapping(uint256 runeId => mapping(address account => uint256 mints)) internal _mintsOf;

    /// The seal in progress: the only pool whose callbacks are paid, its token, and the most
    /// USDC its position may take. Cleared before the seal returns.
    address private transient _pool;
    address private transient _token;
    uint256 private transient _budget;

    /// @param marketFactory_ The market factory rune pools register with. The DEX factory and
    ///        the chain's dollar come from it, so no rune gets a pool it would refuse.
    constructor(IMarketFactory marketFactory_) {
        if (address(marketFactory_) == address(0)) revert ZeroAddress();
        MARKET_FACTORY = marketFactory_;
        DEX_FACTORY = IRuneDexFactory(marketFactory_.dexFactory());
        USDC = marketFactory_.usdc();
        USDC_DECIMALS = IERC20Metadata(address(USDC)).decimals();
    }

    // -------------------------------------------------------------- launch

    /// @inheritdoc IRuneLauncher
    function etch(string calldata name, string calldata symbol, Terms calldata terms)
        external
        nonReentrant
        returns (uint256 runeId)
    {
        bytes32 nameKey = RuneNames.key(name);
        if (_runeIdOf[nameKey] != 0) revert NameTaken(_runeIdOf[nameKey]);
        RuneNames.checkSymbol(symbol);
        _checkTerms(terms);

        runeId = _runes.length + 1;
        // The caller and block in the salt, so nobody can create this token's pool in advance
        // but in the same block; the pool is handled either way. A deployment salt, not
        // randomness.
        // forge-lint: disable-next-line(weak-prng)
        bytes32 salt = keccak256(abi.encode(msg.sender, block.number, runeId));
        RuneToken token = new RuneToken{salt: salt}(name, symbol, address(MARKET_FACTORY));
        bool usdcIsToken1 = address(USDC) > address(token);
        RuneSeed.Plan memory plan = _plan(terms, usdcIsToken1);
        uint256 minMoveCost = MARKET_FACTORY.tierParams(MarketTiers.Tier.Guarded).minMoveCost;
        if (plan.moveCost < minMoveCost) revert RaiseTooSmall(plan.moveCost, minMoveCost);

        _runeIdOf[nameKey] = runeId;
        Rune storage r = _runes.push();
        r.token = address(token);
        r.etcher = msg.sender;
        r.terms = terms;

        r.pool = _openPool(token, plan.sqrtPriceX96);
        _emitEtched(runeId, r, name, symbol, plan);
    }

    /// @inheritdoc IRuneLauncher
    function mint(uint256 runeId, uint256 count) external nonReentrant {
        Rune storage r = _rune(runeId);
        _requireStatus(r, Status.Minting);
        if (count == 0) revert ZeroCount();
        Terms memory t = r.terms;
        // Mint windows are hours or days long; a few seconds of drift cannot matter.
        // forge-lint: disable-start(block-timestamp)
        // slither-disable-next-line timestamp
        if (block.timestamp < t.mintStart) revert MintNotStarted(t.mintStart);
        // forge-lint: disable-end(block-timestamp)
        uint256 remaining = t.mintCap - r.minted;
        if (count > remaining) revert MintCapExceeded(remaining);
        uint256 mints = _mintsOf[runeId][msg.sender];
        if (t.maxMintsPerWallet != 0 && mints + count > t.maxMintsPerWallet) {
            revert WalletCapExceeded(t.maxMintsPerWallet - mints);
        }

        uint256 paid = count * t.mintPrice;
        uint256 tokens = count * t.amountPerMint;
        // At most mintCap, a uint64.
        // forge-lint: disable-next-line(unsafe-typecast)
        r.minted += uint64(count);
        _mintsOf[runeId][msg.sender] = mints + count;
        r.usdcHeld += paid;
        emit Minted(runeId, msg.sender, count, tokens, paid, r.minted);

        USDC.safeTransferFrom(msg.sender, address(this), paid);
        RuneToken(r.token).mint(msg.sender, tokens);
    }

    /// @inheritdoc IRuneLauncher
    function refund(uint256 runeId) external nonReentrant returns (uint256 paid) {
        Rune storage r = _rune(runeId);
        _requireStatus(r, Status.Failed);
        RuneToken token = RuneToken(r.token);
        uint256 tokens = token.balanceOf(msg.sender);
        // An empty balance has nothing to refund; any other balance is refunded in full.
        // slither-disable-next-line incorrect-equality
        if (tokens == 0) revert NothingToRefund();
        // Every token in existence came from a paid mint, so the rune holds at least this.
        paid = Math.mulDiv(tokens, r.terms.mintPrice, r.terms.amountPerMint);
        r.usdcHeld -= paid;
        emit Refunded(runeId, msg.sender, tokens, paid);

        token.burn(msg.sender, tokens);
        if (paid > 0) USDC.safeTransfer(msg.sender, paid);
    }

    /// @inheritdoc IRuneLauncher
    function seal(uint256 runeId) external nonReentrant {
        Rune storage r = _rune(runeId);
        _requireStatus(r, Status.MintedOut);
        RuneToken token = RuneToken(r.token);
        uint256 supplyBefore = token.totalSupply();
        (uint128 liquidity, uint256 usdcToPool, uint256 usdcFromSwap) = _seed(r);

        // Every call below goes to the rune's token or the market factory, neither of which
        // calls back into this launcher.
        // slither-disable-start reentrancy-benign,reentrancy-no-eth,reentrancy-events
        // forge-lint: disable-start(reentrancy-no-eth,reentrancy-events)
        Terms memory t = r.terms;
        uint256 premine = Math.mulDiv(uint256(t.mintCap) * t.amountPerMint, t.premineBps, BPS);
        uint256 stake = r.usdcHeld + usdcFromSwap - usdcToPool;
        r.usdcHeld = stake;
        r.stake = stake;
        // UTC seconds fit in 64 bits for billions of years.
        // forge-lint: disable-next-line(unsafe-typecast)
        r.sealedAt = uint64(block.timestamp);
        if (premine > 0) token.mint(r.etcher, premine);
        uint256 supply = token.totalSupply();
        token.seal();
        MARKET_FACTORY.registerPool(r.pool, CARDINALITY_NEXT);
        emit Sealed(
            runeId,
            r.pool,
            liquidity,
            usdcToPool,
            supply - supplyBefore - premine,
            stake,
            premine,
            supply,
            block.timestamp + _minPoolAge()
        );
        // forge-lint: disable-end(reentrancy-no-eth,reentrancy-events)
        // slither-disable-end reentrancy-benign,reentrancy-no-eth,reentrancy-events
    }

    /// @inheritdoc IRuneLauncher
    function openMarket(uint256 runeId) external nonReentrant returns (address market) {
        Rune storage r = _rune(runeId);
        _requireStatus(r, Status.Sealed);
        uint256 stake = r.stake;
        // The creator, its market and the factory's own contracts are all this call creates or
        // reaches; none calls back into this launcher.
        // slither-disable-start reentrancy-benign,reentrancy-no-eth,reentrancy-events
        // forge-lint: disable-start(reentrancy-no-eth,reentrancy-events)
        RuneMarketCreator creator = new RuneMarketCreator(USDC, r.etcher);
        r.creator = address(creator);
        r.usdcHeld = 0;
        USDC.safeTransfer(address(creator), stake);
        address adapter;
        (market, adapter) = creator.open(MARKET_FACTORY, r.pool, stake);
        r.market = market;
        emit MarketOpened(runeId, market, address(creator), r.pool, adapter, stake);
        // forge-lint: disable-end(reentrancy-no-eth,reentrancy-events)
        // slither-disable-end reentrancy-benign,reentrancy-no-eth,reentrancy-events
    }

    /// @inheritdoc IRuneLauncher
    function claimCreatorFees(uint256 runeId) external nonReentrant returns (uint256 amount) {
        Rune storage r = _rune(runeId);
        if (msg.sender != r.etcher) revert NotEtcher(msg.sender);
        _requireStatus(r, Status.Open);
        amount = RuneMarketCreator(r.creator).forwardFees();
        if (amount == 0) revert NoCreatorFees();
        // The amount comes back from the rune's own creator, which calls only its market.
        // forge-lint: disable-next-line(reentrancy-events)
        emit CreatorFeesForwarded(runeId, msg.sender, r.market, amount);
    }

    // ----------------------------------------------------------- callbacks

    /// @notice Pays the sealing pool for the rune's position: dollars from the rune's raise, at
    ///         most its budget, and the rune's token, minted to the pool.
    function uniswapV3MintCallback(uint256 amount0Owed, uint256 amount1Owed, bytes calldata)
        external
    {
        address pool = _checkPool();
        bool usdcIsToken1 = address(USDC) > _token;
        (uint256 usdcOwed, uint256 tokenOwed) =
            usdcIsToken1 ? (amount1Owed, amount0Owed) : (amount0Owed, amount1Owed);
        if (usdcOwed > _budget) revert UsdcAboveBudget(usdcOwed, _budget);
        if (usdcOwed > 0) USDC.safeTransfer(pool, usdcOwed);
        if (tokenOwed > 0) RuneToken(_token).mint(pool, tokenOwed);
    }

    /// @notice Pays the sealing pool for bringing its price back: the rune's token, minted to
    ///         the pool. The way back never buys the token, so no dollars are ever owed.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata)
        external
    {
        address pool = _checkPool();
        bool usdcIsToken1 = address(USDC) > _token;
        (int256 usdcDelta, int256 tokenDelta) =
            usdcIsToken1 ? (amount1Delta, amount0Delta) : (amount0Delta, amount1Delta);
        // A positive delta is what this launcher owes the pool.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (usdcDelta > 0) revert UnexpectedUsdcOwed(uint256(usdcDelta));
        // forge-lint: disable-next-line(unsafe-typecast)
        if (tokenDelta > 0) RuneToken(_token).mint(pool, uint256(tokenDelta));
    }

    // --------------------------------------------------------------- views

    /// @inheritdoc IRuneLauncher
    function rune(uint256 runeId) external view returns (Rune memory) {
        return _rune(runeId);
    }

    /// @inheritdoc IRuneLauncher
    function status(uint256 runeId) external view returns (Status s, uint256 opensAt) {
        Rune storage r = _rune(runeId);
        s = _status(r);
        if (s == Status.Sealed) opensAt = r.sealedAt + _minPoolAge();
    }

    /// @inheritdoc IRuneLauncher
    function runeCount() external view returns (uint256) {
        return _runes.length;
    }

    /// @inheritdoc IRuneLauncher
    function runeAt(uint256 index) external view returns (uint256) {
        if (index >= _runes.length) revert UnknownRune(index + 1);
        return index + 1;
    }

    /// @inheritdoc IRuneLauncher
    function runeIdOf(string calldata name) external view returns (uint256) {
        return _runeIdOf[RuneNames.key(name)];
    }

    /// @inheritdoc IRuneLauncher
    function mintsOf(uint256 runeId, address account) external view returns (uint256) {
        return _mintsOf[runeId][account];
    }

    /// @inheritdoc IRuneLauncher
    function seedPlan(Terms calldata terms, bool usdcIsToken1)
        external
        view
        returns (RuneSeed.Plan memory)
    {
        return _plan(terms, usdcIsToken1);
    }

    /// @inheritdoc IRuneLauncher
    function marketFactory() external view returns (IMarketFactory) {
        return MARKET_FACTORY;
    }

    /// @inheritdoc IRuneLauncher
    function dexFactory() external view returns (address) {
        return address(DEX_FACTORY);
    }

    /// @inheritdoc IRuneLauncher
    function usdc() external view returns (IERC20) {
        return USDC;
    }

    // ----------------------------------------------------------- internals

    function _checkTerms(Terms calldata t) internal view {
        if (t.amountPerMint == 0) revert InvalidAmountPerMint();
        if (t.mintPrice == 0) revert InvalidMintPrice();
        if (t.mintCap == 0) revert InvalidMintCap();
        // A window that has not ended yet; a few seconds of drift cannot matter.
        // forge-lint: disable-start(block-timestamp)
        // slither-disable-next-line timestamp
        if (t.mintStart >= t.mintEnd || t.mintEnd <= block.timestamp) revert InvalidMintWindow();
        // forge-lint: disable-end(block-timestamp)
        if (t.premineBps > MAX_PREMINE_BPS) revert PremineTooHigh(t.premineBps);
        if (t.maxMintsPerWallet > t.mintCap) revert InvalidWalletCap();
    }

    /// @dev The seed for `t`: the raise less the Guarded stake, at the mint price. A raise at
    ///      or below the stake seeds nothing, so its cost is zero.
    function _plan(Terms memory t, bool usdcIsToken1) internal view returns (RuneSeed.Plan memory) {
        uint256 raise = uint256(t.mintCap) * t.mintPrice;
        uint256 minStake = _minStake();
        uint256 budget = raise > minStake ? raise - minStake : 0;
        RuneSeed.Plan memory p = RuneSeed.plan(t.mintPrice, t.amountPerMint, budget, usdcIsToken1);
        // The market's price adapter quotes the token per whole token with 18 decimals and
        // cannot launch on a price that rounds to zero. Checked at the position's cheapest
        // edge, where the price can drift to before the pool reads as empty.
        int24 cheapest = usdcIsToken1 ? p.tickLower : p.tickUpper;
        // A quote rounded to zero is exactly the price the adapter refuses.
        // slither-disable-next-line incorrect-equality
        if (TickPrice.quotePrice(cheapest, usdcIsToken1, 18, USDC_DECIMALS) == 0) {
            revert RuneSeed.PriceOutOfRange();
        }
        return p;
    }

    /// @dev The rune's pool, created if nobody has yet and opened at the mint price if nobody
    ///      has opened it. A pool someone opened first, at any price, is brought back to the
    ///      mint price at the seal.
    function _openPool(RuneToken token, uint160 sqrtPriceX96) internal returns (address pool) {
        // Every call here goes to the Uniswap v3 factory the market factory accepts, the pool
        // it returns or the new token. None of them calls back into this launcher.
        pool = DEX_FACTORY.getPool(address(token), address(USDC), POOL_FEE);
        if (pool == address(0)) {
            pool = DEX_FACTORY.createPool(address(token), address(USDC), POOL_FEE);
        }
        token.bindPool(pool);
        // Only the price is needed: zero means the pool was never opened.
        // forge-lint: disable-start(unused-return)
        // slither-disable-next-line unused-return
        (uint160 current,,,,,,) = IRunePool(pool).slot0();
        // forge-lint: disable-end(unused-return)
        // slither-disable-next-line incorrect-equality
        if (current == 0) IRunePool(pool).initialize(sqrtPriceX96);
    }

    function _emitEtched(
        uint256 runeId,
        Rune storage r,
        string calldata name,
        string calldata symbol,
        RuneSeed.Plan memory plan
    ) internal {
        // Emitted after the pool calls in etch, which never call back into this launcher.
        // forge-lint: disable-start(reentrancy-events)
        emit Etched(
            runeId,
            r.etcher,
            r.token,
            r.pool,
            name,
            symbol,
            r.terms,
            plan.sqrtPriceX96,
            plan.tickLower,
            plan.tickUpper
        );
        // forge-lint: disable-end(reentrancy-events)
    }

    /// @dev Brings the rune's pool back to the mint price if anyone moved it, then adds the
    ///      locked position. Returns its liquidity, the dollars it took and any dollars the way
    ///      back brought in.
    function _seed(Rune storage r)
        internal
        returns (uint128 liquidity, uint256 usdcToPool, uint256 usdcFromSwap)
    {
        Terms memory t = r.terms;
        address pool = r.pool;
        bool usdcIsToken1 = address(USDC) > r.token;
        RuneSeed.Plan memory plan = _plan(t, usdcIsToken1);

        // Every call below goes to the rune's pool or the dollar. Only the pool calls back,
        // into the two callbacks the seal state below allows.
        // slither-disable-start reentrancy-benign,reentrancy-no-eth
        // forge-lint: disable-start(reentrancy-no-eth)
        _pool = pool;
        _token = r.token;
        _budget = uint256(t.mintCap) * t.mintPrice - _minStake();

        // Anyone could move the empty pool's price before now. Bring it back to the mint price:
        // with the token kept out of the pool until the seal, the way back only ever sells
        // the token, which this launcher mints, into dollars someone else put there.
        uint256 usdcBefore = USDC.balanceOf(address(this));
        // Only the price is needed from slot0. What the way back moved is read from balances:
        // dollars in below, tokens minted in the callback.
        // forge-lint: disable-start(unused-return)
        // slither-disable-next-line unused-return
        (uint160 current,,,,,,) = IRunePool(pool).slot0();
        if (current != plan.sqrtPriceX96) {
            // slither-disable-next-line unused-return
            IRunePool(pool)
                .swap(
                    address(this),
                    current > plan.sqrtPriceX96,
                    type(int256).max,
                    plan.sqrtPriceX96,
                    ""
                );
        }
        // forge-lint: disable-end(unused-return)
        usdcFromSwap = USDC.balanceOf(address(this)) - usdcBefore;

        (uint256 amount0, uint256 amount1) =
            IRunePool(pool).mint(address(this), plan.tickLower, plan.tickUpper, plan.liquidity, "");
        usdcToPool = usdcIsToken1 ? amount1 : amount0;
        liquidity = plan.liquidity;
        _pool = address(0);
        _token = address(0);
        _budget = 0;
        // forge-lint: disable-end(reentrancy-no-eth)
        // slither-disable-end reentrancy-benign,reentrancy-no-eth
    }

    function _status(Rune storage r) internal view returns (Status) {
        if (r.market != address(0)) return Status.Open;
        if (r.sealedAt != 0) return Status.Sealed;
        if (r.minted == r.terms.mintCap) return Status.MintedOut;
        // Mint windows are hours or days long; a few seconds of drift cannot matter.
        // forge-lint: disable-start(block-timestamp)
        // slither-disable-next-line timestamp
        if (block.timestamp >= r.terms.mintEnd) return Status.Failed;
        // forge-lint: disable-end(block-timestamp)
        return Status.Minting;
    }

    function _requireStatus(Rune storage r, Status want) internal view {
        Status s = _status(r);
        if (s != want) revert WrongStatus(s);
    }

    function _rune(uint256 runeId) internal view returns (Rune storage) {
        if (runeId == 0 || runeId > _runes.length) revert UnknownRune(runeId);
        return _runes[runeId - 1];
    }

    /// @dev The caller must be the pool of the seal in progress.
    function _checkPool() internal view returns (address pool) {
        pool = _pool;
        if (pool == address(0) || msg.sender != pool) revert NotRunePool(msg.sender);
    }

    function _minStake() internal view returns (uint256) {
        return MARKET_FACTORY.tierParams(MarketTiers.Tier.Guarded).minCreatorStake;
    }

    function _minPoolAge() internal view returns (uint256) {
        return MARKET_FACTORY.tierParams(MarketTiers.Tier.Guarded).minPoolAge;
    }
}
