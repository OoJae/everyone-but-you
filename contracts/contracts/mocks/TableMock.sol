// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IChipLedger} from "../interfaces/IChipLedger.sol";

/**
 * @title TableMock
 * @notice Test-only table. It drives the table-side functions of the {IChipLedger} the way a game
 * contract will and keeps the handles it gets back so that tests can decrypt them.
 */
contract TableMock is ZamaEthereumConfig {
    /// @notice The ledger this table plays on.
    IChipLedger public immutable ledger;

    /// @notice The funded bit of the latest escrow. The escrowed player may decrypt it.
    ebool public lastFunded;

    /// @notice The amount moved by the latest payment. The paid player may decrypt it.
    euint64 public lastPaid;

    /**
     * @notice Creates a table for one ledger.
     * @param ledger_ The ledger to play on.
     */
    constructor(IChipLedger ledger_) {
        ledger = ledger_;
    }

    /**
     * @notice Escrows chips from a player and keeps the funded bit.
     * @param player The account to escrow from.
     * @param chips A whole number of chips.
     */
    function escrow(address player, uint64 chips) external {
        _keepFunded(ledger.escrow(player, chips), player);
    }

    /**
     * @notice Pays a player an amount only the caller knows.
     * @param player The account to pay.
     * @param amount The encrypted amount in token units.
     * @param proof The input proof for `amount`.
     */
    function pay(address player, externalEuint64 amount, bytes calldata proof) external {
        _pay(player, FHE.fromExternal(amount, proof));
    }

    /**
     * @notice Pays a player a public amount.
     * @param player The account to pay.
     * @param units The amount in token units.
     */
    function payUnits(address player, uint64 units) external {
        _pay(player, FHE.asEuint64(units));
    }

    /**
     * @notice Forwards a handle this table was never given access to. The ledger must refuse it.
     * @param player The account to pay.
     * @param amount A handle that belongs to somebody else.
     */
    function payForeignHandle(address player, euint64 amount) external {
        ledger.pay(player, amount);
    }

    /**
     * @notice Escrows chips from a player and, in the same transaction, pays back an amount if and only if
     * the escrow was funded. Shows that the funded bit is usable as soon as it is returned.
     * @param player The account to escrow from and to pay.
     * @param chips A whole number of chips to escrow.
     * @param units The token units to pay back when funded.
     */
    function escrowThenPayIfFunded(address player, uint64 chips, uint64 units) external {
        ebool funded = ledger.escrow(player, chips);
        _keepFunded(funded, player);
        _pay(player, FHE.select(funded, FHE.asEuint64(units), FHE.asEuint64(0)));
    }

    function _pay(address player, euint64 amount) private {
        FHE.allowTransient(amount, address(ledger));
        euint64 paid = ledger.pay(player, amount);

        FHE.allowThis(paid);
        FHE.allow(paid, player);
        lastPaid = paid;
    }

    function _keepFunded(ebool funded, address player) private {
        FHE.allowThis(funded);
        FHE.allow(funded, player);
        lastFunded = funded;
    }
}
