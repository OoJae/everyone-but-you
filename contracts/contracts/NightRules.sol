// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

/**
 * @title NightRules
 * @notice The rules of the Night (docs/RULES.md) as pure Solidity on plain values, and the one place the
 * Night's constants live.
 * @dev The rules exist three times on purpose: encrypted in {Night}, plain here, and in TypeScript in
 * packages/rules/src/index.ts. This library follows that engine's `settleNight` step for step, the tests
 * compare all three, and {Night} replays every opened night through {replay} before it records the result.
 *
 * Every number is raw, 0 to 63 (a player is shown raw + 1). A nerve is on the shown scale, so a seen
 * number beats a nerve when `raw >= nerve`.
 */
library NightRules {
    // =============================================================================================
    // CONSTANTS. The solver (packages/solver) freezes these values; see "Frozen constants" in
    // docs/RULES.md. This block is the only place to change them: {Night} and every test read them
    // from here, and packages/rules/src/index.ts must carry the same values (a test compares them).
    // =============================================================================================

    /// @notice Chips the room costs to see, room 0, 1 and 2.
    uint8 internal constant ANTE_0 = 1;
    uint8 internal constant ANTE_1 = 1;
    uint8 internal constant ANTE_2 = 8;

    /// @notice Chips a STAY adds to the ante at risk, room 0, 1 and 2.
    uint8 internal constant STAY_0 = 1;
    uint8 internal constant STAY_1 = 1;
    uint8 internal constant STAY_2 = 2;

    /// @notice Ghost A's nerve, room 0, 1 and 2, on the shown scale.
    uint8 internal constant NERVE_A_0 = 24;
    uint8 internal constant NERVE_A_1 = 32;
    uint8 internal constant NERVE_A_2 = 40;

    /// @notice Ghost B's nerve, room 0, 1 and 2, on the shown scale.
    uint8 internal constant NERVE_B_0 = 56;
    uint8 internal constant NERVE_B_1 = 56;
    uint8 internal constant NERVE_B_2 = 56;

    /// @notice A ghost's coin is drawn from this many values: steady on 0, skittish otherwise. A power of two.
    uint8 internal constant COIN_COUNT = 4;

    /// @notice Chips the call costs, chips it pays when exact, chips it pays when near, and how far is near.
    uint8 internal constant CALL_FEE = 6;
    uint8 internal constant CALL_EXACT = 12;
    uint8 internal constant CALL_NEAR = 4;
    uint8 internal constant CALL_NEAR_RANGE = 4;

    /// @notice Seconds a night may sit idle before anyone may expire it.
    uint256 internal constant EXPIRY = 10 minutes;

    /// @notice Chips escrowed on entry, the most a night can cost: every ante, every stay and the call fee.
    uint8 internal constant ESCROW = ANTE_0 + ANTE_1 + ANTE_2 + STAY_0 + STAY_1 + STAY_2 + CALL_FEE;

    // =============================================================================================
    // Shape of the game. Not tuned by the solver.
    // =============================================================================================

    /// @notice Numbers are drawn from this many values: raw 0 to 63. A power of two.
    uint8 internal constant NUMBER_COUNT = 64;

    /// @notice Rooms in a night.
    uint8 internal constant ROOM_COUNT = 3;

    /// @notice Ghosts in a room.
    uint8 internal constant GHOST_COUNT = 2;

    /// @notice The most a night can pay back, escrow included: every room won against two holders and an
    /// exact call. Every encrypted amount of the Night fits in 8 bits because this does.
    uint8 internal constant MAX_OWED =
        ESCROW + GHOST_COUNT * (ANTE_0 + ANTE_1 + ANTE_2 + STAY_0 + STAY_1 + STAY_2) + CALL_EXACT - CALL_FEE;

    // =============================================================================================
    // Types
    // =============================================================================================

    /// @notice What the player learns about a room after acting. The values are the Night's result codes.
    enum Result {
        Passed,
        Lost,
        Tied,
        Won
    }

    /// @notice What the contract draws at the start of a room.
    struct Deal {
        uint8 ghostA;
        uint8 ghostB;
        uint8 coinA;
        uint8 coinB;
    }

    /// @notice One `act`: the sealed choice (true for STAY) and the sealed call.
    struct Move {
        bool stay;
        uint8 call;
    }

    /**
     * @notice A night as opened at the flip. Only the first `dealt` deals and the first `acted` moves are
     * real; the rest are ignored.
     */
    struct Revealed {
        uint8 number;
        Deal[3] deals;
        Move[3] moves;
        uint8 dealt;
        uint8 acted;
    }

    /// @notice How one room came out for the player.
    struct RoomOutcome {
        bool boltA;
        bool boltB;
        uint8 carry;
        Result result;
        int256 delta;
    }

    /// @notice A settled night: each room, the call, and the chips owed to the player.
    struct Replay {
        RoomOutcome[3] rooms;
        int256 callDelta;
        uint8 owed;
    }

    /// @notice Every constant of the Night, in the shape of the rules engine's `NightRules` type.
    struct Constants {
        uint8[3] ante;
        uint8[3] stay;
        uint8[3] nerveA;
        uint8[3] nerveB;
        uint8 coinCount;
        uint8 callFee;
        uint8 callExact;
        uint8 callNear;
        uint8 callNearRange;
        uint8 escrow;
        uint8 maxOwed;
        uint256 expiry;
    }

    /// @notice A room index outside 0 to 2.
    error InvalidRoom(uint256 room);

    /// @notice A revealed value is outside its range, or the counters are impossible.
    error InvalidReveal();

    // =============================================================================================
    // Constants per room
    // =============================================================================================

    /**
     * @notice The ante of a room.
     * @param room The room, 0 to 2.
     * @return Chips.
     */
    function ante(uint256 room) internal pure returns (uint8) {
        return _perRoom(room, ANTE_0, ANTE_1, ANTE_2);
    }

    /**
     * @notice The stay of a room.
     * @param room The room, 0 to 2.
     * @return Chips.
     */
    function stay(uint256 room) internal pure returns (uint8) {
        return _perRoom(room, STAY_0, STAY_1, STAY_2);
    }

    /**
     * @notice Ghost A's nerve in a room.
     * @param room The room, 0 to 2.
     * @return The nerve on the shown scale.
     */
    function nerveA(uint256 room) internal pure returns (uint8) {
        return _perRoom(room, NERVE_A_0, NERVE_A_1, NERVE_A_2);
    }

    /**
     * @notice Ghost B's nerve in a room.
     * @param room The room, 0 to 2.
     * @return The nerve on the shown scale.
     */
    function nerveB(uint256 room) internal pure returns (uint8) {
        return _perRoom(room, NERVE_B_0, NERVE_B_1, NERVE_B_2);
    }

    /**
     * @notice Every constant in one value, for verifiers and tests.
     * @return c The constants block above.
     */
    function constants() internal pure returns (Constants memory c) {
        for (uint256 room; room < ROOM_COUNT; ++room) {
            (c.ante[room], c.stay[room]) = (ante(room), stay(room));
            (c.nerveA[room], c.nerveB[room]) = (nerveA(room), nerveB(room));
        }
        (c.coinCount, c.callFee, c.callExact) = (COIN_COUNT, CALL_FEE, CALL_EXACT);
        (c.callNear, c.callNearRange) = (CALL_NEAR, CALL_NEAR_RANGE);
        (c.escrow, c.maxOwed, c.expiry) = (ESCROW, MAX_OWED, EXPIRY);
    }

    /**
     * @notice The antes an expiry charges: the ante of the current room, a PASS, and of every room not yet
     * dealt, each a PASS against nobody.
     * @param room The current room, 0 to 2.
     * @return chips The sum of those antes.
     */
    function antesFrom(uint256 room) internal pure returns (uint8 chips) {
        if (room >= ROOM_COUNT) revert InvalidRoom(room);
        for (uint256 later = room; later < ROOM_COUNT; ++later) {
            chips += ante(later);
        }
    }

    /**
     * @notice Everything an expiry in `room` charges: {antesFrom} and the missing call, which scores as a
     * miss (`-CALL_FEE`). A night that is left to expire therefore never costs less than playing it out with
     * a PASS and a missed call, so walking away cannot dodge the call fee.
     * @param room The current room, 0 to 2.
     * @return chips The chips taken from `owed`.
     */
    function expiryCost(uint256 room) internal pure returns (uint8 chips) {
        return antesFrom(room) + CALL_FEE;
    }

    // =============================================================================================
    // The rules
    // =============================================================================================

    /**
     * @notice Which ghosts bolt at a deal. Each ghost looks at the highest number it can see, which never
     * includes its own, and bolts when that beats its nerve and its coin makes it skittish.
     * @param room The room, 0 to 2.
     * @param number The player's number.
     * @param deal The room's deal.
     * @return boltA Whether ghost A bolts.
     * @return boltB Whether ghost B bolts.
     */
    function bolts(uint256 room, uint8 number, Deal memory deal) internal pure returns (bool boltA, bool boltB) {
        boltA = _max(number, deal.ghostB) >= nerveA(room) && deal.coinA != 0;
        boltB = _max(number, deal.ghostA) >= nerveB(room) && deal.coinB != 0;
    }

    /**
     * @notice Resolves one room: the row of the room table in docs/RULES.md that applies.
     * @param room The room, 0 to 2.
     * @param number The player's number.
     * @param deal The room's deal.
     * @param stayed True for STAY, false for PASS.
     * @param carry Chips rolled over from earlier rooms.
     * @return outcome The bolts, the result, the chips the room adds and the carry after it.
     */
    function resolveRoom(
        uint256 room,
        uint8 number,
        Deal memory deal,
        bool stayed,
        uint8 carry
    ) internal pure returns (RoomOutcome memory outcome) {
        (outcome.boltA, outcome.boltB) = bolts(room, number, deal);
        (uint8 holders, uint8 best) = _table(deal, outcome.boltA, outcome.boltB);
        int256 roomAnte = int256(uint256(ante(room)));
        int256 roomStay = int256(uint256(stay(room)));

        if (!stayed) {
            // With nobody left to take them, the player's ante and both ghosts' antes roll over.
            outcome.result = Result.Passed;
            outcome.delta = -roomAnte;
            outcome.carry = holders == 0 ? carry + (GHOST_COUNT + 1) * ante(room) : 0;
            return outcome;
        }

        outcome.result = _standing(number, holders, best);
        if (outcome.result == Result.Won) {
            outcome.delta = int256(uint256(GHOST_COUNT)) * roomAnte + int256(uint256(holders)) * roomStay;
            outcome.delta += int256(uint256(carry));
        } else if (outcome.result == Result.Tied) {
            outcome.carry = carry;
        } else {
            outcome.delta = -(roomAnte + roomStay);
        }
    }

    /**
     * @notice A room the night never reached: no ghosts, and the missing choice is a PASS.
     * @param room The room, 0 to 2.
     * @return outcome A passed room that costs its ante and carries nothing.
     */
    function undealtRoom(uint256 room) internal pure returns (RoomOutcome memory outcome) {
        outcome.result = Result.Passed;
        outcome.delta = -int256(uint256(ante(room)));
    }

    /**
     * @notice Scores the call sent with the last room.
     * @param number The player's number.
     * @param call The call.
     * @return delta `CALL_EXACT - CALL_FEE` when exact, `CALL_NEAR - CALL_FEE` when it misses by at most
     * `CALL_NEAR_RANGE`, `-CALL_FEE` otherwise.
     */
    function scoreCall(uint8 number, uint8 call) internal pure returns (int256 delta) {
        uint8 miss = _max(number, call) - _min(number, call);
        int256 prize =
            miss == 0
                ? int256(uint256(CALL_EXACT))
                : miss <= CALL_NEAR_RANGE
                    ? int256(uint256(CALL_NEAR))
                    : int256(0);
        return prize - int256(uint256(CALL_FEE));
    }

    /**
     * @notice Settles a night from its opened values, as `settleNight` in the rules engine does: rooms not
     * dealt and choices not made count as a PASS, the call sent with the third move is scored and a missing
     * call scores as a miss (`-CALL_FEE`), and any carry left after the last room is lost.
     * @dev Reverts with {InvalidReveal} on a value out of range, so a malformed reveal never passes as a night.
     * @param night The opened values and the public counters.
     * @return replayed Every room, the call and the chips owed.
     */
    function replay(Revealed memory night) internal pure returns (Replay memory replayed) {
        _check(night);

        int256 net;
        uint8 carry;
        for (uint256 room; room < ROOM_COUNT; ++room) {
            RoomOutcome memory outcome =
                room < night.dealt
                    ? resolveRoom(
                        room,
                        night.number,
                        night.deals[room],
                        room < night.acted && night.moves[room].stay,
                        carry
                    )
                    : undealtRoom(room);
            replayed.rooms[room] = outcome;
            net += outcome.delta;
            carry = outcome.carry;
        }

        // A night that expired before the third move has no call: it scores as a miss.
        replayed.callDelta = night.acted == ROOM_COUNT
            ? scoreCall(night.number, night.moves[ROOM_COUNT - 1].call)
            : -int256(uint256(CALL_FEE));
        net += replayed.callDelta;
        // Never negative and never above MAX_OWED: the escrow covers every loss.
        replayed.owed = uint8(uint256(int256(uint256(ESCROW)) + net));
    }

    // =============================================================================================
    // Helpers
    // =============================================================================================

    /// @dev How many ghosts hold and the highest number among them (meaningless when none holds).
    function _table(Deal memory deal, bool boltA, bool boltB) private pure returns (uint8 holders, uint8 best) {
        if (!boltA) (holders, best) = (holders + 1, deal.ghostA);
        if (!boltB) (holders, best) = (holders + 1, _max(best, deal.ghostB));
    }

    /// @dev How a number stands against the ghosts that hold when its wearer stays.
    function _standing(uint8 number, uint8 holders, uint8 best) private pure returns (Result) {
        if (holders == 0 || number > best) return Result.Won;
        return number == best ? Result.Tied : Result.Lost;
    }

    /// @dev Checks every value a replay reads, as the rules engine's `checkNight` does.
    function _check(Revealed memory night) private pure {
        if (night.dealt > ROOM_COUNT || night.acted > night.dealt || night.number >= NUMBER_COUNT) {
            revert InvalidReveal();
        }
        for (uint256 room; room < night.dealt; ++room) {
            Deal memory deal = night.deals[room];
            if (
                deal.ghostA >= NUMBER_COUNT ||
                deal.ghostB >= NUMBER_COUNT ||
                deal.coinA >= COIN_COUNT ||
                deal.coinB >= COIN_COUNT ||
                (room < night.acted && night.moves[room].call >= NUMBER_COUNT)
            ) revert InvalidReveal();
        }
    }

    function _perRoom(uint256 room, uint8 room0, uint8 room1, uint8 room2) private pure returns (uint8) {
        if (room == 0) return room0;
        if (room == 1) return room1;
        if (room == 2) return room2;
        revert InvalidRoom(room);
    }

    function _max(uint8 a, uint8 b) private pure returns (uint8) {
        return a > b ? a : b;
    }

    function _min(uint8 a, uint8 b) private pure returns (uint8) {
        return a < b ? a : b;
    }
}
