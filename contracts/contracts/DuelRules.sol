// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {IDuel} from "./interfaces/IDuel.sol";

/**
 * @title DuelRules
 * @notice The rules of the Duel and the party table (docs/DUEL.md) as pure Solidity on plain values, and the
 * one place the Duel's constants live.
 * @dev The rules exist three times on purpose: encrypted in {Duel}, plain here, and in TypeScript in
 * packages/rules/src/duel.ts. This library follows "Settlement, exactly" in docs/DUEL.md step for step, the
 * tests compare all three, and {Duel} replays every opened table through {replay} before it records the result.
 *
 * Every number and every call is raw, 0 to 63 (a player is shown raw + 1). Seat i is bit i of every mask.
 */
library DuelRules {
    // =============================================================================================
    // CONSTANTS. The solver (packages/solver) may change them, in this block and in
    // packages/rules/src/duel.ts at once; {Duel} and every test read them from here.
    // =============================================================================================

    /// @notice Chips (points at a party table) every seat pays at the start of lap 0, 1 and 2.
    uint8 internal constant ANTE_0 = 1;
    uint8 internal constant ANTE_1 = 1;
    uint8 internal constant ANTE_2 = 5;

    /// @notice Chips a seat that stays pays in lap 0, 1 and 2.
    uint8 internal constant STAY_0 = 2;
    uint8 internal constant STAY_1 = 2;
    uint8 internal constant STAY_2 = 8;

    /// @notice What a glance costs, paid once into the pot of the lap that is open.
    uint8 internal constant GLANCE_COST = 4;

    /// @notice A glance tells a seat whether its raw number is at least this ("33 or higher" when shown).
    uint8 internal constant GLANCE_LINE = 32;

    /// @notice Paid by every seat into the call pot after the last lap.
    uint8 internal constant CALL_ANTE = 1;

    /// @notice Seconds after which anyone may close the open lap.
    uint32 internal constant LAP_SECONDS = 600;

    /// @notice Seconds after `open` from which anyone may cancel a table that is not full.
    uint32 internal constant FILL_SECONDS = 3600;

    /// @notice The most a seat can put in: every ante, every stay, one glance and the call ante.
    uint8 internal constant ESCROW = ANTE_0 + ANTE_1 + ANTE_2 + STAY_0 + STAY_1 + STAY_2 + GLANCE_COST + CALL_ANTE;

    // =============================================================================================
    // Shape of the game. Not tuned by the solver.
    // =============================================================================================

    /// @notice Numbers are drawn from this many values: raw 0 to 63. A power of two.
    uint8 internal constant NUMBER_COUNT = 64;

    /// @notice Laps per table.
    uint8 internal constant LAP_COUNT = 3;

    /// @notice The fewest and the most seats at a table.
    uint8 internal constant MIN_SEATS = 2;
    uint8 internal constant MAX_SEATS = 4;

    /// @notice Tables of exactly this many seats are staked in chips; larger ones play for points.
    uint8 internal constant STAKED_SEATS = 2;

    /// @notice The distance given to a seat that sent no call in the last lap. Every real distance is below 64.
    uint8 internal constant MISSING_CALL = 255;

    /// @notice "None" in the public per-seat facts: no glance lap, no Show target.
    uint8 internal constant NONE = 255;

    /// @notice The most a seat can be owed: every chip at a full table. Every encrypted amount fits in 8 bits.
    uint8 internal constant MAX_OWED = MAX_SEATS * ESCROW;

    // =============================================================================================
    // Types
    // =============================================================================================

    /**
     * @notice A table as opened at the flip, with the public facts a verifier reads from `tableInfo`.
     * @dev Only the first `seats` entries of each array are read. A seat's STAY flag in lap k is read only if
     * bit `seat` of `actedMasks[k]` is set, and its call only if it played in lap 2: a seat that did not play
     * passed, and sent no call.
     * @param seats Seats at the table, 2 to 4.
     * @param numbers Each seat's number, raw 0 to 63.
     * @param stays `stays[lap][seat]`: true for STAY.
     * @param calls Each seat's call sent with lap 2, raw 0 to 63.
     * @param actedMasks For each lap, the seats that played in it.
     * @param glanceLap For each seat, the lap in which it glanced, or {NONE}.
     */
    struct Table {
        uint8 seats;
        uint8[4] numbers;
        bool[4][3] stays;
        uint8[4] calls;
        uint8[3] actedMasks;
        uint8[4] glanceLap;
    }

    /**
     * @notice How one lap came out.
     * @param pot The lap's pot: the carry in, the antes, the glances and the stays.
     * @param stayedMask The seats that played STAY.
     * @param winnerMask The stayers with the highest number among the stayers; zero if nobody stayed.
     * @param shares What each seat took from the pot.
     * @param carryOut The pot when nobody stayed, zero otherwise.
     */
    struct LapOutcome {
        uint8 pot;
        uint8 stayedMask;
        uint8 winnerMask;
        uint8[4] shares;
        uint8 carryOut;
    }

    /**
     * @notice How the call pot came out.
     * @param pot The carry left after lap 2 and every seat's call ante.
     * @param distances `|call - number|` for each seat that played lap 2, {MISSING_CALL} for the others.
     * @param winnerMask The seats with the lowest distance; never zero.
     * @param shares What each seat took from the pot.
     */
    struct CallOutcome {
        uint8 pot;
        uint8[4] distances;
        uint8 winnerMask;
        uint8[4] shares;
    }

    /**
     * @notice A settled table.
     * @param laps Each lap.
     * @param call The call pot.
     * @param owed What each seat is owed, escrow included.
     */
    struct Settlement {
        LapOutcome[3] laps;
        CallOutcome call;
        uint8[4] owed;
    }

    /// @notice A lap index outside 0 to 2.
    error InvalidLap(uint256 lap);

    /// @notice A value of the table is outside its range.
    error InvalidTable();

    // =============================================================================================
    // Constants per lap
    // =============================================================================================

    /**
     * @notice The ante of a lap.
     * @param lap The lap, 0 to 2.
     * @return Chips.
     */
    function ante(uint256 lap) internal pure returns (uint8) {
        return _perLap(lap, ANTE_0, ANTE_1, ANTE_2);
    }

    /**
     * @notice The stay of a lap.
     * @param lap The lap, 0 to 2.
     * @return Chips.
     */
    function stay(uint256 lap) internal pure returns (uint8) {
        return _perLap(lap, STAY_0, STAY_1, STAY_2);
    }

    /**
     * @notice Every constant in one value, in the shape of {IDuel.Constants} and of the engine's `DUEL`.
     * @return c The constants block above.
     */
    function constants() internal pure returns (IDuel.Constants memory c) {
        (c.numberCount, c.lapCount, c.minSeats, c.maxSeats) = (NUMBER_COUNT, LAP_COUNT, MIN_SEATS, MAX_SEATS);
        for (uint256 lap; lap < LAP_COUNT; ++lap) {
            (c.ante[lap], c.stay[lap]) = (ante(lap), stay(lap));
        }
        (c.glanceCost, c.glanceLine, c.callAnte, c.escrow) = (GLANCE_COST, GLANCE_LINE, CALL_ANTE, ESCROW);
        (c.lapSeconds, c.fillSeconds, c.missingCall) = (LAP_SECONDS, FILL_SECONDS, MISSING_CALL);
    }

    // =============================================================================================
    // The rules
    // =============================================================================================

    /**
     * @notice Splits a pot between winners: each gets `floor(pot / |W|)` and the lowest-numbered winner also
     * gets the remainder.
     * @param pot The pot.
     * @param winnerMask The winners, bit i for seat i. Zero splits nothing.
     * @param seats Seats at the table.
     * @return shares What each seat takes.
     */
    function split(uint8 pot, uint8 winnerMask, uint8 seats) internal pure returns (uint8[4] memory shares) {
        uint8 count = _count(winnerMask, seats);
        if (count == 0) return shares;

        uint8 share = pot / count;
        bool first = true;
        for (uint256 i; i < seats; ++i) {
            if (!_has(winnerMask, i)) continue;
            shares[i] = first ? pot - (count - 1) * share : share;
            first = false;
        }
    }

    /**
     * @notice What the ledger pays a seat of a two-seat table: what it is owed if both escrows moved, its own
     * escrow back if only its escrow moved, nothing if its escrow did not move.
     * @param owed What the seat is owed.
     * @param funded Whether the seat's escrow moved.
     * @param allFunded Whether every escrow at the table moved.
     * @return Chips.
     */
    function payout(uint8 owed, bool funded, bool allFunded) internal pure returns (uint8) {
        if (allFunded) return owed;
        return funded ? ESCROW : 0;
    }

    /**
     * @notice Whether every value a replay reads is in range: the seat count, each number, each call that
     * counts, each glance lap, and no mask bit past the last seat.
     * @param table The table.
     * @return True if {replay} accepts it.
     */
    function isValid(Table memory table) internal pure returns (bool) {
        uint8 seats = table.seats;
        if (seats < MIN_SEATS || seats > MAX_SEATS) return false;
        for (uint256 lap; lap < LAP_COUNT; ++lap) {
            if (table.actedMasks[lap] >> seats != 0) return false;
        }
        for (uint256 i; i < seats; ++i) {
            if (table.numbers[i] >= NUMBER_COUNT) return false;
            if (table.glanceLap[i] != NONE && table.glanceLap[i] >= LAP_COUNT) return false;
            if (_has(table.actedMasks[LAP_COUNT - 1], i) && table.calls[i] >= NUMBER_COUNT) return false;
        }
        return true;
    }

    /**
     * @notice Settles a table from its opened values and public facts, as "Settlement, exactly" in
     * docs/DUEL.md and `settleDuel` in the rules engine do. Every chip put in comes back out:
     * the owed amounts always add up to `seats * ESCROW`.
     * @dev Reverts with {InvalidTable} on a value out of range, so a malformed reveal never passes as a table.
     * @param table The opened values and the public facts.
     * @return settled Every lap, the call pot and what each seat is owed.
     */
    function replay(Table memory table) internal pure returns (Settlement memory settled) {
        if (!isValid(table)) revert InvalidTable();

        for (uint256 i; i < table.seats; ++i) {
            settled.owed[i] = ESCROW;
        }
        uint8 carry;
        for (uint256 lap; lap < LAP_COUNT; ++lap) {
            settled.laps[lap] = _lap(table, lap, carry, settled.owed);
            carry = settled.laps[lap].carryOut;
        }
        settled.call = _callPot(table, carry, settled.owed);
    }

    // =============================================================================================
    // Helpers
    // =============================================================================================

    /// @dev One lap: every seat pays its ante and its glance, stayers pay the stay, the highest stayers split.
    function _lap(
        Table memory table,
        uint256 lap,
        uint8 carry,
        uint8[4] memory owed
    ) private pure returns (LapOutcome memory outcome) {
        uint8 seats = table.seats;
        uint8 pot = carry;
        uint8 best;
        for (uint256 i; i < seats; ++i) {
            uint8 cost = ante(lap);
            if (table.glanceLap[i] == lap) cost += GLANCE_COST;
            if (_has(table.actedMasks[lap], i) && table.stays[lap][i]) {
                cost += stay(lap);
                best = outcome.stayedMask == 0 ? table.numbers[i] : _max(best, table.numbers[i]);
                outcome.stayedMask |= uint8(1 << i);
            }
            owed[i] -= cost;
            pot += cost;
        }
        for (uint256 i; i < seats; ++i) {
            if (_has(outcome.stayedMask, i) && table.numbers[i] == best) outcome.winnerMask |= uint8(1 << i);
        }

        outcome.pot = pot;
        if (outcome.winnerMask == 0) {
            outcome.carryOut = pot;
        } else {
            outcome.shares = split(pot, outcome.winnerMask, seats);
            _credit(owed, outcome.shares, seats);
        }
    }

    /// @dev The call pot: every seat pays the call ante, the closest calls split the pot and the carry.
    function _callPot(
        Table memory table,
        uint8 carry,
        uint8[4] memory owed
    ) private pure returns (CallOutcome memory outcome) {
        uint8 seats = table.seats;
        uint8 pot = carry;
        uint8 best = MISSING_CALL;
        for (uint256 i; i < seats; ++i) {
            owed[i] -= CALL_ANTE;
            pot += CALL_ANTE;
            uint8 distance = MISSING_CALL;
            if (_has(table.actedMasks[LAP_COUNT - 1], i)) {
                distance = _max(table.calls[i], table.numbers[i]) - _min(table.calls[i], table.numbers[i]);
            }
            outcome.distances[i] = distance;
            best = _min(best, distance);
        }
        for (uint256 i; i < seats; ++i) {
            if (outcome.distances[i] == best) outcome.winnerMask |= uint8(1 << i);
        }

        outcome.pot = pot;
        outcome.shares = split(pot, outcome.winnerMask, seats);
        _credit(owed, outcome.shares, seats);
    }

    function _credit(uint8[4] memory owed, uint8[4] memory shares, uint8 seats) private pure {
        for (uint256 i; i < seats; ++i) {
            owed[i] += shares[i];
        }
    }

    function _count(uint8 mask, uint8 seats) private pure returns (uint8 count) {
        for (uint256 i; i < seats; ++i) {
            if (_has(mask, i)) ++count;
        }
    }

    function _has(uint8 mask, uint256 seat) private pure returns (bool) {
        return (mask >> seat) & 1 == 1;
    }

    function _perLap(uint256 lap, uint8 lap0, uint8 lap1, uint8 lap2) private pure returns (uint8) {
        if (lap == 0) return lap0;
        if (lap == 1) return lap1;
        if (lap == 2) return lap2;
        revert InvalidLap(lap);
    }

    function _max(uint8 a, uint8 b) private pure returns (uint8) {
        return a > b ? a : b;
    }

    function _min(uint8 a, uint8 b) private pure returns (uint8) {
        return a < b ? a : b;
    }
}
