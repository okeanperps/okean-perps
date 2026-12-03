// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TestUSDC
/// @notice USDC stand-in for Elysium testnet margin. Six decimals, like USDC.
///         Anyone can claim a fixed amount from the faucet once per cooldown period. The
///         deployer receives one fixed seed at deployment, for the demo markets.
/// @dev Testnet only. There is no owner, and nothing mints but the constructor's seed and the
///      faucet.
contract TestUSDC is ERC20 {
    /// @notice Amount minted per faucet claim: 25,000 tUSDC, enough for one test-token launch
    ///         (21,000), its market's Guarded stake (2,000) and some margin.
    uint256 public constant FAUCET_AMOUNT = 25_000e6;

    /// @notice Minted once to the deployer at deployment: 69,000 tUSDC, three demo launches of
    ///         21,000 and their Guarded stakes of 2,000.
    uint256 public constant DEPLOYER_SEED = 69_000e6;

    /// @notice Minimum time between two claims from the same address.
    uint256 public constant FAUCET_COOLDOWN = 1 days;

    /// @notice Timestamp of each address's last faucet claim (0 = never claimed).
    mapping(address account => uint256 timestamp) public lastClaimAt;

    /// @notice Raised when an address claims again before its cooldown ends.
    /// @param availableAt Timestamp from which the next claim is allowed.
    error FaucetCooldown(uint256 availableAt);

    /// @notice Emitted on every successful faucet claim.
    event FaucetClaimed(address indexed account, uint256 amount);

    constructor() ERC20("Test USD Coin", "tUSDC") {
        _mint(msg.sender, DEPLOYER_SEED);
    }

    /// @inheritdoc ERC20
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints FAUCET_AMOUNT to the caller, at most once per FAUCET_COOLDOWN.
    function claim() external {
        uint256 availableAt = _availableAt(msg.sender);
        // slither-disable-next-line timestamp
        if (availableAt != 0) revert FaucetCooldown(availableAt);
        lastClaimAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
        emit FaucetClaimed(msg.sender, FAUCET_AMOUNT);
    }

    /// @notice Timestamp from which `account` can claim next (0 = it can claim now).
    function nextClaimAt(address account) external view returns (uint256) {
        return _availableAt(account);
    }

    /// @dev Returns 0 when `account` may claim now, otherwise the timestamp it may claim from.
    ///      The cooldown is one day, far longer than any sequencer timestamp drift.
    function _availableAt(address account) private view returns (uint256) {
        uint256 last = lastClaimAt[account];
        // slither-disable-next-line timestamp
        if (last > 0 && block.timestamp < last + FAUCET_COOLDOWN) return last + FAUCET_COOLDOWN;
        return 0;
    }
}
