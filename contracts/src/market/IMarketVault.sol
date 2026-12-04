// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IMarketVault
/// @notice The capital side of one market: the creator's first-loss stake, liquidity providers'
///         shares, the insurance fund, and fees owed to the treasury and the creator.
///
///         Loss order: a trader's margin, then insurance, then the creator stake, then
///         liquidity providers, then a haircut on winners (payout scaled by backing / claims,
///         readable on-chain as haircutRatio()).
interface IMarketVault {
    error ZeroAddress();
    error ZeroAmount();
    error SelfTrade(address account);
    error NotCreator(address caller);
    error NotDeployer(address caller);
    error DepositsPaused();
    error VaultEmpty();
    error ZeroShares();
    error InsufficientShares(uint256 requested, uint256 held);
    error InsufficientStake(uint256 requested, uint256 held);
    error NoWithdrawalRequest();
    error WithdrawalNotReady(uint256 availableAt);
    error WithdrawalExpired(uint256 expiredAt);
    error NoFreeCapital();
    error OpenInterestNotZero();
    error WindingDown();
    error WindDownAlreadyStarted();

    event CreatorStakeDeposited(uint256 amount);
    event StakeWithdrawalRequested(uint256 amount, uint256 availableAt);
    event CreatorStakeWithdrawn(uint256 amount);
    event LiquidityDeposited(address indexed provider, uint256 amount, uint256 shares);
    event WithdrawalRequested(address indexed provider, uint256 shares, uint256 availableAt);
    event LiquidityWithdrawn(address indexed provider, uint256 shares, uint256 amount);
    event LiquidityRemainderToInsurance(uint256 amount);
    event TradingFeeDistributed(
        uint256 toVault, uint256 toInsurance, uint256 toTreasury, uint256 toCreator
    );
    event BadDebt(address indexed account, uint256 amount);
    event InsuranceUsed(uint256 amount);
    event StakeCoveredLiquidity(uint256 amount);
    event HaircutApplied(address indexed account, uint256 owed, uint256 paid);
    event TreasuryClaimed(uint256 amount);
    event CreatorFeesClaimed(uint256 amount);
    /// Every liquidity share was written off: liquidity had fallen to zero, so they were worth
    /// nothing. Every holder's balance reads zero from here on.
    event SharesWrittenOff(uint256 shares);
    event WindDownStarted(uint256 startedAt, uint256 closeExpiredOpensAt);

    /// @notice Adds to the creator's first-loss stake. Creator only.
    function depositCreatorStake(uint256 amount) external;

    /// @notice Adds `amount`, pulled from the caller, to the creator's stake. Only the
    ///         contract that deployed the market may call it, so a market factory can take the
    ///         creator's stake in the launch transaction. It can only add to the stake.
    function seedCreatorStake(uint256 amount) external;

    /// @notice The contract that deployed this market: the only caller of seedCreatorStake.
    function deployer() external view returns (address);

    /// @notice Starts the cooldown to take `amount` of stake out. Creator only.
    function requestStakeWithdrawal(uint256 amount) external;

    /// @notice Pays out the requested stake, within its window, while no position is open.
    function withdrawCreatorStake() external;

    /// @notice Adds liquidity for shares priced at the deposit NAV. Needs a live price and a
    ///         readable entry reference, and is refused once the wind-down has started.
    ///         Accounts with margin or a position cannot provide it. When liquidity has fallen
    ///         to zero with shares still outstanding, those shares are written off first, and
    ///         the deposit gets one share per USDC, as the first deposit does.
    function depositLiquidity(uint256 amount) external returns (uint256 shares);

    /// @notice Starts the cooldown to redeem `shares`. Replaces any earlier request.
    function requestWithdrawal(uint256 shares) external;

    /// @notice Redeems the requested shares at the withdrawal NAV at this moment, within the
    ///         window, up to the capital not needed to back the current skew.
    function withdrawLiquidity() external returns (uint256 amount);

    /// @notice Starts the wind-down, once; it cannot be undone. Creator only. From then on the
    ///         market is close-only: no opens, no size increases and no liquidity deposits,
    ///         while closes, margin withdrawals, liquidations and liquidity withdrawals keep
    ///         working. Seven days later anyone may close any position with closeExpired, so
    ///         the creator can take the stake out once open interest is zero.
    function startWindDown() external;

    /// @notice When the wind-down started; zero before it has.
    function windDownStartedAt() external view returns (uint256);

    /// @notice When closeExpired opens: seven days after the wind-down started. Zero before
    ///         the wind-down has started.
    function closeExpiredOpensAt() external view returns (uint256);

    /// @notice Shares `provider` holds. Zero for shares written off when liquidity fell to zero.
    function sharesOf(address provider) external view returns (uint256);

    /// @notice Pays the treasury what it is owed. Anyone may call it.
    function claimTreasury() external;

    /// @notice Pays the creator the fees it is owed. Anyone may call it.
    function claimCreatorFees() external;

    /// @notice Creator stake plus liquidity: the capital that backs the skew.
    function backing() external view returns (uint256);

    /// @notice Liquidity value used to price new shares: traders' unrealized PnL at the price
    ///         worse for them, their unrealized losses counted for the vault.
    function navForDeposit() external view returns (uint256);

    /// @notice Liquidity value used to redeem shares: traders' unrealized PnL at the price
    ///         better for them, their unrealized losses not counted.
    function navForWithdrawal() external view returns (uint256);

    /// @notice Liquidity that can leave now without leaving the skew unbacked.
    function freeCapital() external view returns (uint256);

    /// @notice Insurance stops taking fees once it holds this much: 5% of open interest.
    function insuranceTarget() external view returns (uint256);

    /// @notice Traders' net unrealized profit at the mark, after pending funding.
    function traderClaims() external view returns (uint256);

    /// @notice Share of a winner's profit that would be paid now, 1e18 = in full.
    function haircutRatio() external view returns (uint256);
}
