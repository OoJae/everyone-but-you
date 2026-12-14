// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {NightRules} from "../NightRules.sol";

/**
 * @title NightRulesHarness
 * @notice Test-only. Exposes the internal functions of {NightRules} so that the tests can compare them with
 * the TypeScript rules engine, one value at a time or in packed batches of thousands per call.
 */
contract NightRulesHarness {
    /// @dev Bytes per packed room, per packed outcome and per packed night.
    uint256 private constant ROOM_BYTES = 8;
    uint256 private constant OUTCOME_BYTES = 4;
    uint256 private constant NIGHT_BYTES = 21;

    /// @notice One room to resolve.
    struct RoomCase {
        uint8 room;
        uint8 number;
        bool stay;
        uint8 carry;
        NightRules.Deal deal;
    }

    /**
     * @notice The constants block of {NightRules}.
     * @return The constants.
     */
    function constants() external pure returns (NightRules.Constants memory) {
        return NightRules.constants();
    }

    /**
     * @notice {NightRules.bolts}.
     * @param room The room.
     * @param number The player's number.
     * @param deal The deal.
     * @return boltA Whether ghost A bolts.
     * @return boltB Whether ghost B bolts.
     */
    function bolts(
        uint8 room,
        uint8 number,
        NightRules.Deal calldata deal
    ) external pure returns (bool boltA, bool boltB) {
        return NightRules.bolts(room, number, deal);
    }

    /**
     * @notice {NightRules.resolveRoom} over a batch of rooms.
     * @param cases The rooms.
     * @return outcomes One outcome per room, in order.
     */
    function resolveRooms(RoomCase[] calldata cases) external pure returns (NightRules.RoomOutcome[] memory outcomes) {
        outcomes = new NightRules.RoomOutcome[](cases.length);
        for (uint256 i; i < cases.length; ++i) {
            RoomCase calldata c = cases[i];
            outcomes[i] = NightRules.resolveRoom(c.room, c.number, c.deal, c.stay, c.carry);
        }
    }

    /**
     * @notice {NightRules.undealtRoom}.
     * @param room The room.
     * @return The outcome.
     */
    function undealtRoom(uint8 room) external pure returns (NightRules.RoomOutcome memory) {
        return NightRules.undealtRoom(room);
    }

    /**
     * @notice {NightRules.scoreCall} for every pair of a number and a call, 64 times 64 values.
     * @return deltas `deltas[number * 64 + call]`.
     */
    function scoreEveryCall() external pure returns (int256[] memory deltas) {
        uint256 count = NightRules.NUMBER_COUNT;
        deltas = new int256[](count * count);
        for (uint256 number; number < count; ++number) {
            for (uint256 call; call < count; ++call) {
                deltas[number * count + call] = NightRules.scoreCall(uint8(number), uint8(call));
            }
        }
    }

    /**
     * @notice {NightRules.replay}.
     * @param night The opened night.
     * @return The replay.
     */
    function replay(NightRules.Revealed calldata night) external pure returns (NightRules.Replay memory) {
        return NightRules.replay(night);
    }

    /**
     * @notice {NightRules.resolveRoom} over rooms packed 8 bytes each, so that tens of thousands of rooms cost
     * little to encode: room, number, ghost A, ghost B, coin A, coin B, stay (0 or 1), carry.
     * @param cases The packed rooms.
     * @return outcomes 4 bytes per room, in order: the bolts (bit 0 ghost A, bit 1 ghost B), the result code,
     * the carry after the room and the delta as a two's complement byte.
     */
    function resolvePacked(bytes calldata cases) external pure returns (bytes memory outcomes) {
        uint256 count = cases.length / ROOM_BYTES;
        outcomes = new bytes(count * OUTCOME_BYTES);
        for (uint256 i; i < count; ++i) {
            bytes calldata c = cases[i * ROOM_BYTES:(i + 1) * ROOM_BYTES];
            NightRules.Deal memory deal = NightRules.Deal(uint8(c[2]), uint8(c[3]), uint8(c[4]), uint8(c[5]));
            NightRules.RoomOutcome memory o = NightRules.resolveRoom(
                uint8(c[0]),
                uint8(c[1]),
                deal,
                c[6] != 0,
                uint8(c[7])
            );
            _writeOutcome(outcomes, i * OUTCOME_BYTES, o);
        }
    }

    /**
     * @notice {NightRules.replay} over nights packed 21 bytes each, owed amounts only: number, dealt, acted,
     * then ghost A, ghost B, coin A and coin B of rooms 0 to 2, then stay (0 or 1) and call of rooms 0 to 2.
     * @param nights The packed nights.
     * @return owed One byte per night, in order.
     */
    function replayOwedPacked(bytes calldata nights) external pure returns (bytes memory owed) {
        uint256 count = nights.length / NIGHT_BYTES;
        owed = new bytes(count);
        for (uint256 i; i < count; ++i) {
            owed[i] = bytes1(NightRules.replay(_unpackNight(nights[i * NIGHT_BYTES:(i + 1) * NIGHT_BYTES])).owed);
        }
    }

    function _writeOutcome(bytes memory out, uint256 at, NightRules.RoomOutcome memory o) private pure {
        out[at] = bytes1((o.boltA ? 1 : 0) | (o.boltB ? 2 : 0));
        out[at + 1] = bytes1(uint8(o.result));
        out[at + 2] = bytes1(o.carry);
        out[at + 3] = bytes1(uint8(int8(o.delta)));
    }

    function _unpackNight(bytes calldata p) private pure returns (NightRules.Revealed memory night) {
        (night.number, night.dealt, night.acted) = (uint8(p[0]), uint8(p[1]), uint8(p[2]));
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            uint256 at = 3 + 4 * room;
            night.deals[room] = NightRules.Deal(uint8(p[at]), uint8(p[at + 1]), uint8(p[at + 2]), uint8(p[at + 3]));
            night.moves[room] = NightRules.Move(p[15 + 2 * room] != 0, uint8(p[16 + 2 * room]));
        }
    }

    /**
     * @notice {NightRules.antesFrom}.
     * @param room The current room.
     * @return The antes an expiry in that room charges.
     */
    function antesFrom(uint8 room) external pure returns (uint8) {
        return NightRules.antesFrom(room);
    }

    /**
     * @notice {NightRules.expiryCost}.
     * @param room The current room.
     * @return The chips an expiry in that room costs: its antes and the missed call.
     */
    function expiryCost(uint8 room) external pure returns (uint8) {
        return NightRules.expiryCost(room);
    }

    /**
     * @notice {NightRules.ante}, {NightRules.stay}, {NightRules.nerveA} and {NightRules.nerveB} of one room.
     * @param room The room. Anything above 2 reverts.
     * @return ante The ante.
     * @return stay The stay.
     * @return nerveA Ghost A's nerve.
     * @return nerveB Ghost B's nerve.
     */
    function roomConstants(uint256 room) external pure returns (uint8 ante, uint8 stay, uint8 nerveA, uint8 nerveB) {
        return (NightRules.ante(room), NightRules.stay(room), NightRules.nerveA(room), NightRules.nerveB(room));
    }
}
