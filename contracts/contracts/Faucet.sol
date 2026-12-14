// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/interfaces/IERC7984ERC20Wrapper.sol";
import {IChipLedger} from "./interfaces/IChipLedger.sol";
import {IMintableERC20} from "./interfaces/IMintableERC20.sol";

/**
 * @title Faucet
 * @notice Hands out test chips in one transaction: it mints the freely mintable USDT mock to itself, wraps
 * it into the confidential token and deposits the result into the {ChipLedger} for the beneficiary.
 * @dev Faucet amounts are public by nature: minting and wrapping are cleartext ERC-20 operations. The
 * faucet performs no encrypted computation of its own. It only forwards the handle the wrapper returns,
 * to which the wrapper grants it access for the duration of the transaction.
 */
contract Faucet is Ownable {
    /// @notice How long an address waits between two drips.
    uint256 public constant COOLDOWN = 1 days;

    /// @notice The most chips one call can mint: the USDT mock mints at most 1,000,000 tokens per call.
    uint64 public constant MAX_CHIPS_PER_CALL = 1_000_000;

    /// @notice The freely mintable ERC-20 under the confidential token.
    IMintableERC20 public immutable underlying;

    /// @notice The confidential token the ledger holds.
    IERC7984ERC20Wrapper public immutable token;

    /// @notice The chip bank that receives every deposit.
    IChipLedger public immutable ledger;

    /// @notice The chips one drip gives.
    uint64 public immutable dripChips;

    /// @dev The ledger's token units per chip, read once at deployment.
    uint64 private immutable _unitsPerChip;

    /// @notice The timestamp from which an account may drip again. Zero if it never dripped.
    mapping(address account => uint256 timestamp) public nextDripAt;

    /**
     * @notice An account received chips in its ledger balance.
     * @param account The account that dripped.
     * @param chips The chips it received.
     */
    event Dripped(address indexed account, uint64 chips);

    /**
     * @notice A table's house bankroll received chips.
     * @param table The table that was seeded.
     * @param chips The chips it received.
     */
    event Seeded(address indexed table, uint64 chips);

    /**
     * @notice The account already dripped and must wait.
     * @param account The account that called.
     * @param readyAt The timestamp from which it may drip again.
     */
    error DripTooSoon(address account, uint256 readyAt);

    /**
     * @notice The chip amount is zero or above {MAX_CHIPS_PER_CALL}.
     * @param chips The rejected amount.
     */
    error InvalidChipAmount(uint64 chips);

    /**
     * @notice The address is not a registered table of the ledger.
     * @param table The rejected address.
     */
    error NotATable(address table);

    /// @notice The three contracts do not belong together, or the wrapper does not wrap one to one.
    error TokenMismatch();

    /**
     * @notice Creates a faucet for one ledger.
     * @param underlying_ The mintable ERC-20 (the USDT mock).
     * @param token_ The confidential wrapper of `underlying_`.
     * @param ledger_ The chip ledger holding `token_`.
     * @param dripChips_ The chips one drip gives.
     * @param owner_ The account allowed to seed table bankrolls.
     */
    constructor(
        IMintableERC20 underlying_,
        IERC7984ERC20Wrapper token_,
        IChipLedger ledger_,
        uint64 dripChips_,
        address owner_
    ) Ownable(owner_) {
        require(
            token_.underlying() == address(underlying_) &&
                address(ledger_.token()) == address(token_) &&
                token_.rate() == 1,
            TokenMismatch()
        );
        _checkChips(dripChips_);

        underlying = underlying_;
        token = token_;
        ledger = ledger_;
        dripChips = dripChips_;
        _unitsPerChip = ledger_.CHIP();
    }

    /// @notice Gives the caller {dripChips} chips in their ledger balance, at most once per {COOLDOWN}.
    function drip() external {
        uint256 readyAt = nextDripAt[msg.sender];
        require(block.timestamp >= readyAt, DripTooSoon(msg.sender, readyAt));
        nextDripAt[msg.sender] = block.timestamp + COOLDOWN;

        _fund(msg.sender, dripChips);
        emit Dripped(msg.sender, dripChips);
    }

    /**
     * @notice Adds chips to the house bankroll of a table. Owner only.
     * @param table A registered table of the ledger.
     * @param chips A whole number of chips, at most {MAX_CHIPS_PER_CALL}.
     */
    function seed(address table, uint64 chips) external onlyOwner {
        require(ledger.isTable(table), NotATable(table));
        _checkChips(chips);

        _fund(table, chips);
        emit Seeded(table, chips);
    }

    /// @dev Mints, wraps and deposits `chips` chips for `beneficiary`.
    function _fund(address beneficiary, uint64 chips) private {
        uint256 units = uint256(chips) * _unitsPerChip;

        underlying.mint(address(this), units);
        // USDT refuses to change a non-zero allowance, which forceApprove handles.
        SafeERC20.forceApprove(underlying, address(token), units);
        euint64 wrapped = token.wrap(address(this), units);
        token.confidentialTransferAndCall(address(ledger), wrapped, abi.encode(beneficiary));
    }

    function _checkChips(uint64 chips) private pure {
        require(chips != 0 && chips <= MAX_CHIPS_PER_CALL, InvalidChipAmount(chips));
    }
}
