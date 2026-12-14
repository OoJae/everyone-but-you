// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {IChipLedger} from "./interfaces/IChipLedger.sol";

/**
 * @title ChipLedger
 * @notice The encrypted chip bank every table uses. It holds one confidential token and keeps an encrypted
 * balance per account, so that a table can move chips between a player and itself without a token
 * transfer per move.
 * @dev Design rules, each enforced by the code below and by the tests:
 *
 * - Nothing encrypted decides control flow. Every function runs the same operations and emits the same
 *   events whatever the ciphertexts hold: a short balance moves an encrypted zero, it never reverts.
 *   Reverts depend on public facts only (the caller, the calldata, the access list).
 * - Solvency. Tokens enter through the token's transfer-and-call callback only, which credits exactly the
 *   amount the token reports as moved, and leave through {withdraw} only, which debits exactly the amount
 *   the token reports as sent. {escrow} and {pay} move balances inside the ledger. The balances therefore
 *   never add up to more than the tokens held, and since the token's supply fits in 64 bits, no balance
 *   can overflow.
 * - Access. An account can decrypt its own balance and nobody else's. The ledger keeps access to every
 *   balance so that it can compute on it.
 *
 * Trust: a registered table can escrow any player's chips. Tables must be immutable contracts that the
 * owner has reviewed, and players trust the owner accordingly.
 */
contract ChipLedger is IChipLedger, Ownable, ReentrancyGuard, ZamaEthereumConfig {
    /// @inheritdoc IChipLedger
    uint64 public constant override CHIP = 1e6;

    /// @inheritdoc IChipLedger
    IERC7984 public immutable override token;

    mapping(address account => euint64 balance) private _balances;
    mapping(address table => bool registered) private _tables;

    modifier onlyTable() {
        require(_tables[msg.sender], OnlyTable(msg.sender));
        _;
    }

    /**
     * @notice Creates a ledger for one confidential token.
     * @param token_ The confidential token the ledger holds. Its units define the balance units.
     * @param owner_ The account allowed to register tables.
     */
    constructor(IERC7984 token_, address owner_) Ownable(owner_) {
        require(address(token_) != address(0), ZeroAddress());
        token = token_;
    }

    /**
     * @notice Deposit entry point, called by the token during `confidentialTransferAndCall`.
     * @dev `amount` is what the token actually moved: an encrypted zero when the sender tried to send more
     * than they hold. The ledger always accepts, so the token never refunds.
     * @param from The account the tokens came from.
     * @param amount The encrypted amount received, in token units.
     * @param data Empty to credit `from`, or `abi.encode(beneficiary)` to credit another account.
     * @return An encrypted true, readable by the token for the rest of the transaction.
     */
    function onConfidentialTransferReceived(
        address /* operator */,
        address from,
        euint64 amount,
        bytes calldata data
    ) external override(IERC7984Receiver) nonReentrant returns (ebool) {
        require(msg.sender == address(token), OnlyToken(msg.sender));
        address beneficiary = _beneficiary(from, data);

        _setBalance(beneficiary, FHE.add(_balances[beneficiary], amount));
        emit Deposited(from, beneficiary, euint64.unwrap(amount));

        ebool accepted = FHE.asEbool(true);
        FHE.allowTransient(accepted, msg.sender);
        return accepted;
    }

    /// @inheritdoc IChipLedger
    function withdraw(
        externalEuint64 amount,
        bytes calldata proof
    ) external override nonReentrant returns (euint64 sent) {
        euint64 requested = FHE.fromExternal(amount, proof);
        euint64 balance = _balances[msg.sender];

        // All or nothing, decided under encryption.
        euint64 payout = FHE.select(FHE.le(requested, balance), requested, FHE.asEuint64(0));

        // The token is the only external call the ledger makes, and plain transfers carry no receiver
        // hook. The guard still keeps every balance frozen while the call is in flight.
        FHE.allowTransient(payout, address(token));
        sent = token.confidentialTransfer(msg.sender, payout);

        // Debit what the token reports as sent: at most `payout`, hence at most the balance.
        _setBalance(msg.sender, FHE.sub(balance, sent));
        emit Withdrawn(msg.sender, euint64.unwrap(sent));
    }

    /// @inheritdoc IChipLedger
    function escrow(address player, uint64 chips) external override onlyTable nonReentrant returns (ebool funded) {
        require(chips <= type(uint64).max / CHIP, EscrowTooLarge(chips));
        uint64 units = chips * CHIP;
        euint64 balance = _balances[player];

        funded = FHE.ge(balance, units);
        euint64 moved = FHE.select(funded, FHE.asEuint64(units), FHE.asEuint64(0));

        _setBalance(player, FHE.sub(balance, moved));
        _setBalance(msg.sender, FHE.add(_balances[msg.sender], moved));

        FHE.allowTransient(funded, msg.sender);
        emit Escrowed(msg.sender, player, ebool.unwrap(funded));
    }

    /// @inheritdoc IChipLedger
    function pay(address player, euint64 amount) external override onlyTable nonReentrant returns (euint64 paid) {
        require(player != address(0), ZeroAddress());
        require(FHE.isAllowed(amount, msg.sender), UnauthorizedUseOfEncryptedAmount(amount, msg.sender));
        euint64 bankroll = _balances[msg.sender];

        paid = FHE.min(amount, bankroll);

        _setBalance(msg.sender, FHE.sub(bankroll, paid));
        _setBalance(player, FHE.add(_balances[player], paid));

        FHE.allowTransient(paid, msg.sender);
        emit Paid(msg.sender, player, euint64.unwrap(paid));
    }

    /// @inheritdoc IChipLedger
    function registerTable(address table) external override onlyOwner {
        require(table.code.length != 0, NotAContract(table));
        require(!_tables[table], TableAlreadyRegistered(table));

        _tables[table] = true;
        emit TableRegistered(table);
    }

    /// @inheritdoc IChipLedger
    function unregisterTable(address table) external override onlyOwner {
        require(_tables[table], TableNotRegistered(table));

        _tables[table] = false;
        emit TableUnregistered(table);
    }

    /// @inheritdoc IChipLedger
    function balanceOf(address account) external view override returns (euint64) {
        return _balances[account];
    }

    /// @inheritdoc IChipLedger
    function isTable(address table) external view override returns (bool) {
        return _tables[table];
    }

    /// @dev Stores `balance` for `account` and lets the ledger and the account, nobody else, use it.
    function _setBalance(address account, euint64 balance) private {
        _balances[account] = balance;
        FHE.allowThis(balance);
        FHE.allow(balance, account);
    }

    /// @dev Decodes the deposit beneficiary: the sender for empty data, else one ABI-encoded address.
    function _beneficiary(address from, bytes calldata data) private pure returns (address beneficiary) {
        if (data.length == 0) return from;
        require(data.length == 32, InvalidDepositData(data.length));

        beneficiary = abi.decode(data, (address));
        require(beneficiary != address(0), ZeroAddress());
    }
}
