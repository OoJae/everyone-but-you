// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {IDuel} from "../interfaces/IDuel.sol";
import {DuelRules} from "../DuelRules.sol";

/**
 * @title DuelRulesHarness
 * @notice Test-only. Exposes the internal functions of {DuelRules} so that the tests can compare them with
 * the TypeScript rules engine and with the encrypted {Duel}, one table at a time or in batches.
 */
contract DuelRulesHarness {
    /**
     * @notice The constants block of {DuelRules}.
     * @return The constants.
     */
    function constants() external pure returns (IDuel.Constants memory) {
        return DuelRules.constants();
    }

    /**
     * @notice {DuelRules.ante}.
     * @param lap The lap.
     * @return Chips.
     */
    function ante(uint256 lap) external pure returns (uint8) {
        return DuelRules.ante(lap);
    }

    /**
     * @notice {DuelRules.stay}.
     * @param lap The lap.
     * @return Chips.
     */
    function stay(uint256 lap) external pure returns (uint8) {
        return DuelRules.stay(lap);
    }

    /**
     * @notice {DuelRules.split}.
     * @param pot The pot.
     * @param winnerMask The winners.
     * @param seats Seats at the table.
     * @return Each seat's share.
     */
    function split(uint8 pot, uint8 winnerMask, uint8 seats) external pure returns (uint8[4] memory) {
        return DuelRules.split(pot, winnerMask, seats);
    }

    /**
     * @notice {DuelRules.payout}.
     * @param owed What the seat is owed.
     * @param funded Whether its escrow moved.
     * @param allFunded Whether every escrow moved.
     * @return Chips.
     */
    function payout(uint8 owed, bool funded, bool allFunded) external pure returns (uint8) {
        return DuelRules.payout(owed, funded, allFunded);
    }

    /**
     * @notice {DuelRules.isValid}.
     * @param table The table.
     * @return Whether {DuelRules.replay} accepts it.
     */
    function isValid(DuelRules.Table calldata table) external pure returns (bool) {
        return DuelRules.isValid(table);
    }

    /**
     * @notice {DuelRules.replay}.
     * @param table The table.
     * @return The settlement.
     */
    function replay(DuelRules.Table calldata table) external pure returns (DuelRules.Settlement memory) {
        return DuelRules.replay(table);
    }

    /**
     * @notice {DuelRules.replay} over a batch, returning only what each seat is owed.
     * @param tables The tables.
     * @return owed One row per table, in order.
     */
    function replayOwed(DuelRules.Table[] calldata tables) external pure returns (uint8[4][] memory owed) {
        owed = new uint8[4][](tables.length);
        for (uint256 i; i < tables.length; ++i) {
            owed[i] = DuelRules.replay(tables[i]).owed;
        }
    }
}
