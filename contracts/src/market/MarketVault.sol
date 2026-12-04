// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {SignedMath} from "@openzeppelin/contracts/utils/math/SignedMath.sol";
import {PriceStatus} from "../pricing/IPriceAdapter.sol";
import {IMarketVault} from "./IMarketVault.sol";
import {MarketMath} from "./MarketMath.sol";

/// @title MarketVault
/// @notice The capital side of one market, kept in the market contract itself so each market
///         holds its own USDC and nothing else can touch it.
///
///         Balances: the creator's first-loss stake, liquidity (owned by non-transferable
///         shares), insurance, and fees owed to the treasury and the creator. Vault gains are
///         shared between stake and liquidity in proportion to their size; vault losses take
///         the stake first.
/// @dev The trading engine provides prices, trader claims and open interest through the
///      internal hooks below.
abstract contract MarketVault is IMarketVault, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // Withdrawal cooldowns and windows compare block timestamps a day or more apart; a few
    // seconds of sequencer drift cannot matter. Values derived from funding (which grows with
    // time) are marked by taint analysis too. USDC transfers always come last.
    // slither-disable-start timestamp,incorrect-equality,reentrancy-benign
    // forge-lint: disable-start(block-timestamp,reentrancy-events,reentrancy-no-eth)

    /// @notice Time between a withdrawal request and the moment it can be taken.
    uint256 public constant WITHDRAWAL_COOLDOWN = 24 hours;
    /// @notice How long a matured request can be taken before it expires.
    uint256 public constant WITHDRAWAL_WINDOW = 48 hours;
    /// @notice Insurance takes its fee share until it holds 5% of open interest.
    uint256 public constant INSURANCE_TARGET_BPS = 500;
    /// @dev Time from the start of the wind-down until anyone may close any position.
    uint256 internal constant WIND_DOWN_PERIOD = 7 days;

    struct Prices {
        uint256 mark;
        PriceStatus status;
        bool band;
        bool refOk;
        uint256 ref;
        /// Mark and reference are below the market's maximum price.
        bool inRange;
    }

    struct Request {
        /// Shares for a liquidity request, USDC for a stake request.
        uint256 amount;
        uint256 availableAt;
    }

    IERC20 internal immutable USDC;
    address internal immutable CREATOR;
    address internal immutable TREASURY;
    uint256 internal immutable MIN_CREATOR_STAKE;
    address internal immutable DEPLOYER;

    /// @notice The creator's first-loss stake.
    uint256 public creatorStake;
    /// @notice USDC owned by liquidity providers' shares.
    uint256 public lpAssets;
    uint256 public totalShares;
    /// @notice Insurance fund: pays bad debt first, and winners after the vault.
    uint256 public insurance;
    uint256 public treasuryOwed;
    uint256 public creatorFeesOwed;
    /// @notice Losses and funding debts that exceeded the payer's margin, cumulative.
    uint256 public badDebt;
    /// @notice Everything credited to stake and liquidity, and everything they paid traders.
    uint256 public vaultIncome;
    uint256 public vaultPaid;

    /// @inheritdoc IMarketVault
    uint256 public windDownStartedAt;

    /// @dev Shares are counted per write-off epoch: a provider's balance from an earlier epoch
    ///      was written off and reads as zero.
    uint256 internal _shareEpoch;
    mapping(address provider => uint256 shares) internal _shares;
    mapping(address provider => uint256 epoch) internal _sharesEpoch;
    /// @notice Accounts that have provided liquidity. They can never trade this market.
    mapping(address account => bool backer) public isBacker;

    mapping(address provider => Request request) internal _lpRequests;
    Request internal _stakeRequest;

    modifier onlyCreator() {
        if (msg.sender != CREATOR) revert NotCreator(msg.sender);
        _;
    }

    constructor(IERC20 usdc_, address creator_, address treasury_, uint256 minCreatorStake_) {
        if (address(usdc_) == address(0) || creator_ == address(0) || treasury_ == address(0)) {
            revert ZeroAddress();
        }
        USDC = usdc_;
        CREATOR = creator_;
        TREASURY = treasury_;
        MIN_CREATOR_STAKE = minCreatorStake_;
        DEPLOYER = msg.sender;
    }

    // -------------------------------------------------------------- hooks

    /// @dev Refreshes the price and funding; returns the prices read.
    function _sync() internal virtual returns (Prices memory);

    /// @dev Traders' net unrealized claim on the vault, after pending funding. For withdrawals
    ///      at the price better for traders (rounded up), for deposits at the price worse for
    ///      them (rounded down).
    function _traderClaim(bool forWithdrawal) internal view virtual returns (int256);

    /// @dev Traders' net unrealized claim at the mark, after pending funding, rounded up.
    function _claimAtMark() internal view virtual returns (int256);

    /// @dev Backing needed for the current skew to sit within the skew cap.
    function _requiredBacking() internal view virtual returns (uint256);

    /// @dev Long plus short notional at the mark.
    function _openInterestNotional() internal view virtual returns (uint256);

    function _hasOpenInterest() internal view virtual returns (bool);

    /// @dev True for an account with margin or a position.
    function _isTrader(address account) internal view virtual returns (bool);

    // ------------------------------------------------------- creator stake

    /// @inheritdoc IMarketVault
    function depositCreatorStake(uint256 amount) external nonReentrant onlyCreator {
        if (amount == 0) revert ZeroAmount();
        _sync();
        creatorStake += amount;
        emit CreatorStakeDeposited(amount);
        USDC.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @inheritdoc IMarketVault
    function seedCreatorStake(uint256 amount) external nonReentrant {
        if (msg.sender != DEPLOYER) revert NotDeployer(msg.sender);
        if (amount == 0) revert ZeroAmount();
        _sync();
        creatorStake += amount;
        emit CreatorStakeDeposited(amount);
        USDC.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @inheritdoc IMarketVault
    function requestStakeWithdrawal(uint256 amount) external onlyCreator {
        if (amount == 0) revert ZeroAmount();
        if (amount > creatorStake) revert InsufficientStake(amount, creatorStake);
        uint256 availableAt = block.timestamp + WITHDRAWAL_COOLDOWN;
        _stakeRequest = Request(amount, availableAt);
        emit StakeWithdrawalRequested(amount, availableAt);
    }

    /// @inheritdoc IMarketVault
    function withdrawCreatorStake() external nonReentrant onlyCreator {
        Request memory req = _stakeRequest;
        _checkWindow(req);
        _sync();
        if (_hasOpenInterest()) revert OpenInterestNotZero();
        uint256 amount = Math.min(req.amount, creatorStake);
        delete _stakeRequest;
        creatorStake -= amount;
        emit CreatorStakeWithdrawn(amount);
        USDC.safeTransfer(CREATOR, amount);
    }

    // ------------------------------------------------------------ liquidity

    /// @inheritdoc IMarketVault
    function depositLiquidity(uint256 amount) external nonReentrant returns (uint256 shares) {
        if (amount == 0) revert ZeroAmount();
        if (windDownStartedAt != 0) revert WindingDown();
        if (_isTrader(msg.sender)) revert SelfTrade(msg.sender);
        Prices memory p = _sync();
        if (p.status != PriceStatus.Live || !p.refOk) revert DepositsPaused();
        // Liquidity at zero stays at zero until a deposit: gains then go to the stake and bad
        // debt cannot move stake into it. Shares left over are worth nothing, so they are
        // written off and the deposit is priced as the first one.
        if (lpAssets == 0 && totalShares != 0) {
            emit SharesWrittenOff(totalShares);
            totalShares = 0;
            ++_shareEpoch;
        }
        if (totalShares == 0) {
            shares = amount;
        } else {
            uint256 nav = navForDeposit();
            if (nav == 0) revert VaultEmpty();
            shares = Math.mulDiv(amount, totalShares, nav);
        }
        if (shares == 0) revert ZeroShares();

        isBacker[msg.sender] = true;
        if (_sharesEpoch[msg.sender] != _shareEpoch) {
            // Written-off shares and any request for them go before new shares arrive.
            _sharesEpoch[msg.sender] = _shareEpoch;
            _shares[msg.sender] = 0;
            delete _lpRequests[msg.sender];
        }
        _shares[msg.sender] += shares;
        totalShares += shares;
        lpAssets += amount;
        emit LiquidityDeposited(msg.sender, amount, shares);
        USDC.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @inheritdoc IMarketVault
    function requestWithdrawal(uint256 shares) external {
        if (shares == 0) revert ZeroAmount();
        uint256 held = sharesOf(msg.sender);
        if (shares > held) revert InsufficientShares(shares, held);
        uint256 availableAt = block.timestamp + WITHDRAWAL_COOLDOWN;
        _lpRequests[msg.sender] = Request(shares, availableAt);
        emit WithdrawalRequested(msg.sender, shares, availableAt);
    }

    /// @inheritdoc IMarketVault
    function withdrawLiquidity() external nonReentrant returns (uint256 amount) {
        Request memory req = _lpRequests[msg.sender];
        _checkWindow(req);
        // A request for shares since written off has nothing left to redeem.
        if (_sharesEpoch[msg.sender] != _shareEpoch) revert InsufficientShares(req.amount, 0);
        _sync();

        uint256 value = Math.mulDiv(req.amount, navForWithdrawal(), totalShares);
        uint256 burned = req.amount;
        if (value > 0) {
            uint256 free = freeCapital();
            if (free == 0) revert NoFreeCapital();
            amount = Math.min(value, free);
            // A partial payout burns shares in proportion, rounded against the provider;
            // the rest of the request stays queued in the same window.
            if (amount < value) {
                burned = Math.mulDiv(req.amount, amount, value, Math.Rounding.Ceil);
            }
        }
        if (burned == req.amount) delete _lpRequests[msg.sender];
        else _lpRequests[msg.sender].amount = req.amount - burned;

        _shares[msg.sender] -= burned;
        totalShares -= burned;
        lpAssets -= amount;
        // When the last shares leave below the liquidity they held, the remainder goes to
        // insurance as backing for the open claims rather than passing to the next depositor.
        if (totalShares == 0 && lpAssets > 0) {
            uint256 remainder = lpAssets;
            lpAssets = 0;
            insurance += remainder;
            emit LiquidityRemainderToInsurance(remainder);
        }
        emit LiquidityWithdrawn(msg.sender, burned, amount);
        if (amount > 0) USDC.safeTransfer(msg.sender, amount);
    }

    // ------------------------------------------------------------- wind-down

    /// @inheritdoc IMarketVault
    function startWindDown() external onlyCreator {
        if (windDownStartedAt != 0) revert WindDownAlreadyStarted();
        windDownStartedAt = block.timestamp;
        emit WindDownStarted(block.timestamp, block.timestamp + WIND_DOWN_PERIOD);
    }

    /// @inheritdoc IMarketVault
    function closeExpiredOpensAt() public view returns (uint256) {
        uint256 started = windDownStartedAt;
        return started == 0 ? 0 : started + WIND_DOWN_PERIOD;
    }

    // ----------------------------------------------------------------- fees

    /// @inheritdoc IMarketVault
    function claimTreasury() external nonReentrant {
        uint256 amount = treasuryOwed;
        if (amount == 0) revert ZeroAmount();
        treasuryOwed = 0;
        emit TreasuryClaimed(amount);
        USDC.safeTransfer(TREASURY, amount);
    }

    /// @inheritdoc IMarketVault
    function claimCreatorFees() external nonReentrant {
        uint256 amount = creatorFeesOwed;
        if (amount == 0) revert ZeroAmount();
        creatorFeesOwed = 0;
        emit CreatorFeesClaimed(amount);
        USDC.safeTransfer(CREATOR, amount);
    }

    // ---------------------------------------------------------------- views

    function treasury() external view returns (address) {
        return TREASURY;
    }

    /// @inheritdoc IMarketVault
    function deployer() external view returns (address) {
        return DEPLOYER;
    }

    function minCreatorStake() external view returns (uint256) {
        return MIN_CREATOR_STAKE;
    }

    /// @inheritdoc IMarketVault
    function sharesOf(address provider) public view returns (uint256) {
        return _sharesEpoch[provider] == _shareEpoch ? _shares[provider] : 0;
    }

    function withdrawalRequest(address provider)
        external
        view
        returns (uint256 shares, uint256 availableAt)
    {
        Request memory req = _lpRequests[provider];
        return (req.amount, req.availableAt);
    }

    function stakeWithdrawalRequest() external view returns (uint256 amount, uint256 availableAt) {
        return (_stakeRequest.amount, _stakeRequest.availableAt);
    }

    /// @inheritdoc IMarketVault
    function backing() public view returns (uint256) {
        return creatorStake + lpAssets;
    }

    /// @inheritdoc IMarketVault
    function navForDeposit() public view returns (uint256) {
        return _lpNav(_traderClaim(false), true);
    }

    /// @inheritdoc IMarketVault
    function navForWithdrawal() public view returns (uint256) {
        return _lpNav(_traderClaim(true), false);
    }

    /// @inheritdoc IMarketVault
    function freeCapital() public view returns (uint256) {
        uint256 b = backing();
        uint256 required = _requiredBacking();
        if (b <= required) return 0;
        return Math.min(b - required, lpAssets);
    }

    /// @inheritdoc IMarketVault
    function insuranceTarget() public view returns (uint256) {
        return Math.mulDiv(_openInterestNotional(), INSURANCE_TARGET_BPS, MarketMath.BPS);
    }

    /// @inheritdoc IMarketVault
    function traderClaims() public view returns (uint256) {
        int256 c = _claimAtMark();
        return c > 0 ? SignedMath.abs(c) : 0;
    }

    /// @inheritdoc IMarketVault
    function haircutRatio() external view returns (uint256) {
        uint256 b = backing() + insurance;
        uint256 c = traderClaims();
        if (c <= b) return 1e18;
        return Math.mulDiv(b, 1e18, c);
    }

    // ------------------------------------------------------------ accounting

    /// @dev Liquidity value given traders' net claim `c`. Trader profits come out of the
    ///      stake first, so only the part beyond it lowers liquidity value. Trader losses count
    ///      for the vault only when pricing deposits.
    function _lpNav(int256 c, bool forDeposit) internal view returns (uint256) {
        if (c >= 0) {
            uint256 loss = SignedMath.abs(c);
            uint256 beyond = loss > creatorStake ? loss - creatorStake : 0;
            return lpAssets > beyond ? lpAssets - beyond : 0;
        }
        if (!forDeposit) return lpAssets;
        uint256 v = backing();
        if (v == 0) return lpAssets;
        return lpAssets + Math.mulDiv(SignedMath.abs(c), lpAssets, v, Math.Rounding.Ceil);
    }

    /// @dev Credits the vault: shared between stake and liquidity by size.
    function _vaultGain(uint256 amount) internal {
        if (amount == 0) return;
        vaultIncome += amount;
        uint256 v = creatorStake + lpAssets;
        uint256 toStake = v == 0 ? amount : Math.mulDiv(amount, creatorStake, v);
        creatorStake += toStake;
        lpAssets += amount - toStake;
    }

    /// @dev Pays up to `amount` to a trader: stake first, then liquidity, then insurance.
    function _vaultPay(uint256 amount) internal returns (uint256 paid) {
        uint256 fromStake = Math.min(amount, creatorStake);
        creatorStake -= fromStake;
        uint256 fromLp = Math.min(amount - fromStake, lpAssets);
        lpAssets -= fromLp;
        uint256 fromInsurance = Math.min(amount - fromStake - fromLp, insurance);
        insurance -= fromInsurance;
        vaultPaid += fromStake + fromLp;
        return fromStake + fromLp + fromInsurance;
    }

    /// @dev Pays a winner `owed`, scaled down by backing / claims when claims exceed what
    ///      stake, liquidity and insurance hold together.
    function _payProfit(address account, uint256 owed) internal returns (uint256 paid) {
        uint256 b = creatorStake + lpAssets + insurance;
        paid = _vaultPay(MarketMath.haircutPayout(owed, b, traderClaims()));
        if (paid < owed) emit HaircutApplied(account, owed, paid);
    }

    /// @dev A trader could not pay `amount`. Insurance pays it to the vault first; what is
    ///      left falls on the creator stake, which makes liquidity whole for its share before
    ///      liquidity bears anything.
    function _absorbBadDebt(address account, uint256 amount) internal {
        badDebt += amount;
        emit BadDebt(account, amount);
        uint256 fromInsurance = Math.min(amount, insurance);
        if (fromInsurance > 0) {
            insurance -= fromInsurance;
            _vaultGain(fromInsurance);
            emit InsuranceUsed(fromInsurance);
        }
        uint256 rest = amount - fromInsurance;
        uint256 v = creatorStake + lpAssets;
        if (rest == 0 || v == 0 || lpAssets == 0) return;
        uint256 lpShare = Math.mulDiv(rest, lpAssets, v, Math.Rounding.Ceil);
        uint256 moved = Math.min(lpShare, creatorStake);
        if (moved == 0) return;
        creatorStake -= moved;
        lpAssets += moved;
        emit StakeCoveredLiquidity(moved);
    }

    /// @dev Credits insurance with a liquidation fee's share, not limited by the target.
    function _creditInsurance(uint256 amount) internal {
        insurance += amount;
    }

    /// @dev Takes `amount` from insurance only if it holds all of it; returns what was taken.
    function _takeFromInsurance(uint256 amount) internal returns (uint256) {
        if (insurance < amount) return 0;
        insurance -= amount;
        return amount;
    }

    /// @dev Splits a trading fee: insurance up to its target, treasury, creator, and the rest
    ///      to the vault.
    function _distributeTradingFee(uint256 fee) internal {
        if (fee == 0) return;
        uint256 target = insuranceTarget();
        uint256 room = target > insurance ? target - insurance : 0;
        (uint256 toVault, uint256 toInsurance, uint256 toTreasury, uint256 toCreator) =
            MarketMath.splitTradingFee(fee, room);
        insurance += toInsurance;
        treasuryOwed += toTreasury;
        creatorFeesOwed += toCreator;
        _vaultGain(toVault);
        emit TradingFeeDistributed(toVault, toInsurance, toTreasury, toCreator);
    }

    function _checkWindow(Request memory req) internal view {
        if (req.amount == 0) revert NoWithdrawalRequest();
        if (block.timestamp < req.availableAt) revert WithdrawalNotReady(req.availableAt);
        uint256 expiresAt = req.availableAt + WITHDRAWAL_WINDOW;
        if (block.timestamp > expiresAt) revert WithdrawalExpired(expiresAt);
    }

    /// @dev Signed amount scaled by 1e30, divided down to USDC, rounded up or down.
    function _toUsdc(int256 num, bool roundUp) internal pure returns (int256) {
        uint256 a = SignedMath.abs(num);
        bool up = num >= 0 ? roundUp : !roundUp;
        uint256 q =
            Math.mulDiv(a, 1, MarketMath.SCALE, up ? Math.Rounding.Ceil : Math.Rounding.Floor);
        return num >= 0 ? SafeCast.toInt256(q) : -SafeCast.toInt256(q);
    }

    // forge-lint: disable-end(block-timestamp,reentrancy-events,reentrancy-no-eth)
    // slither-disable-end timestamp,incorrect-equality,reentrancy-benign
}
