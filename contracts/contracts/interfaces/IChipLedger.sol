// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";

/**
 * @title IChipLedger
 * @notice The encrypted chip bank every table uses. Balances are `euint64` amounts in token units, and one
 * chip is `CHIP` token units.
 * @dev Events carry addresses and ciphertext handles only, never an amount in the clear.
 *
 * Deposits have no function of their own. They arrive through the token:
 * `token.confidentialTransferAndCall(ledger, amount, data)`, where `data` is empty to credit the sender or
 * `abi.encode(beneficiary)` to credit someone else, such as a table's house bankroll.
 */
interface IChipLedger is IERC7984Receiver {
    /**
     * @notice Tokens were deposited.
     * @param from The account the tokens came from.
     * @param beneficiary The account whose balance was credited.
     * @param amount Handle of the encrypted amount credited, in token units.
     */
    event Deposited(address indexed from, address indexed beneficiary, bytes32 amount);

    /**
     * @notice An account asked to withdraw.
     * @param account The account that withdrew.
     * @param amount Handle of the encrypted amount sent: the request, or zero if it exceeded the balance.
     */
    event Withdrawn(address indexed account, bytes32 amount);

    /**
     * @notice A table tried to escrow chips from a player.
     * @param table The table that asked.
     * @param player The account the chips were to come from.
     * @param funded Handle of the encrypted outcome: true if the chips moved.
     */
    event Escrowed(address indexed table, address indexed player, bytes32 funded);

    /**
     * @notice A table paid a player out of its own balance.
     * @param table The table that paid.
     * @param player The account that was credited.
     * @param amount Handle of the encrypted amount moved, in token units.
     */
    event Paid(address indexed table, address indexed player, bytes32 amount);

    /**
     * @notice A table gained the right to escrow from players and to pay them.
     * @param table The registered table.
     */
    event TableRegistered(address indexed table);

    /**
     * @notice A table lost the right to escrow and to pay.
     * @param table The unregistered table.
     */
    event TableUnregistered(address indexed table);

    /**
     * @notice The deposit callback was called by something other than the token.
     * @param caller The offending caller.
     */
    error OnlyToken(address caller);

    /**
     * @notice A table-only function was called by an address that is not a registered table.
     * @param caller The offending caller.
     */
    error OnlyTable(address caller);

    /**
     * @notice The deposit callback data is neither empty nor one ABI-encoded address.
     * @param length The length of the data received.
     */
    error InvalidDepositData(uint256 length);

    /// @notice An address argument was zero.
    error ZeroAddress();

    /**
     * @notice A table must be a deployed contract.
     * @param table The address without code.
     */
    error NotAContract(address table);

    /**
     * @notice The table is already registered.
     * @param table The table.
     */
    error TableAlreadyRegistered(address table);

    /**
     * @notice The table is not registered.
     * @param table The table.
     */
    error TableNotRegistered(address table);

    /**
     * @notice The escrow does not fit in a 64-bit amount of token units.
     * @param chips The chips requested.
     */
    error EscrowTooLarge(uint64 chips);

    /**
     * @notice The caller passed an encrypted amount it has no right to use.
     * @param amount The encrypted amount.
     * @param caller The offending caller.
     */
    error UnauthorizedUseOfEncryptedAmount(euint64 amount, address caller);

    /**
     * @notice Withdraws tokens to the caller: the whole encrypted `amount` if the caller's balance covers
     * it, nothing otherwise. Never reverts on the comparison.
     * @param amount The encrypted amount in token units, encrypted for this contract and the caller.
     * @param proof The input proof for `amount`.
     * @return sent The encrypted amount that left the ledger. The caller may decrypt it through the token.
     */
    function withdraw(externalEuint64 amount, bytes calldata proof) external returns (euint64 sent);

    /**
     * @notice Moves `chips` chips from `player` to the calling table if and only if `player` has them.
     * @dev Table only. The comparison happens under encryption and the transaction looks the same either
     * way. The caller gets transient access to `funded` and must persist that access itself if it wants
     * to use the bit in a later transaction.
     * @param player The account whose chips are escrowed.
     * @param chips A whole number of chips.
     * @return funded Encrypted true if the chips moved, encrypted false if nothing moved.
     */
    function escrow(address player, uint64 chips) external returns (ebool funded);

    /**
     * @notice Moves the encrypted `amount` from the calling table's balance to `player`, capped at the
     * table's balance.
     * @dev Table only. The caller must hold access to `amount` and must first grant this contract
     * transient access to it with `FHE.allowTransient(amount, ledger)`.
     * @param player The account to credit.
     * @param amount The encrypted amount in token units.
     * @return paid The encrypted amount actually moved. The caller gets transient access to it.
     */
    function pay(address player, euint64 amount) external returns (euint64 paid);

    /**
     * @notice Lets a table contract escrow from players and pay them. Owner only.
     * @param table The table contract to register.
     */
    function registerTable(address table) external;

    /**
     * @notice Takes the table rights away from a table. Owner only.
     * @param table The table to unregister.
     */
    function unregisterTable(address table) external;

    // solhint-disable func-name-mixedcase
    /**
     * @notice Returns the token units in one chip.
     * @return The token units in one chip.
     */
    function CHIP() external view returns (uint64);
    // solhint-enable func-name-mixedcase

    /**
     * @notice Returns the confidential token the ledger holds.
     * @return The ERC-7984 token.
     */
    function token() external view returns (IERC7984);

    /**
     * @notice Returns the handle of an account's encrypted balance.
     * @param account The account to look up.
     * @return The balance handle, in token units. Zero if the account never had a balance.
     */
    function balanceOf(address account) external view returns (euint64);

    /**
     * @notice Returns whether an address is a registered table.
     * @param table The address to look up.
     * @return True if `table` may escrow and pay.
     */
    function isTable(address table) external view returns (bool);
}
