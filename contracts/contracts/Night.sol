// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEbool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IChipLedger} from "./interfaces/IChipLedger.sol";
import {INight} from "./interfaces/INight.sol";
import {NightRules} from "./NightRules.sol";

/**
 * @title Night
 * @notice The solo game. A player wears a number that no account can decrypt until the night is over, and
 * reads it off the behaviour of the house's ghosts over three rooms. The rules are in docs/RULES.md; the
 * encrypted formulas below are the ones in docs/ARCHITECTURE.md, line for line.
 * @dev Design rules, each enforced by the code below and by the tests:
 *
 * - Access. The player's number is on no account's access list while the night is in progress: only this
 *   contract may compute on it. The player may decrypt each room's ghost numbers and bolt flags once dealt
 *   and the room result once acted. Coins, choices, calls, the carry, the owed amount and the funded bit
 *   are this contract's alone. When the night finishes, the 21 values of {handlesToOpen} become publicly
 *   decryptable.
 * - Uniform shape. Every `act` runs the same encrypted operations and emits the same events whatever the
 *   ciphertexts hold. Branches, reverts and events depend on public facts only: the caller, the room
 *   index, the clock.
 * - Order of draws. A value is drawn in a transaction that is mined after the stake is locked and before
 *   the choice that depends on it, so nobody can look first and decide whether to play.
 * - Settlement. The player is credited `owed` chips through the {IChipLedger} if the escrow was funded,
 *   nothing otherwise, capped by the house bankroll. {proveNight} replays the opened values with
 *   {NightRules} and accepts them only if the replay gives the opened `owed`.
 */
contract Night is INight, ZamaEthereumConfig {
    /// @notice Chips escrowed on entry, the most a night can cost. Read from {NightRules}.
    uint8 public constant ESCROW = NightRules.ESCROW;

    /// @notice Seconds a night may sit idle before anyone may expire it. Read from {NightRules}.
    uint256 public constant EXPIRY = NightRules.EXPIRY;

    /// @dev The last room. Acting in it scores the call and finishes the night.
    uint8 private constant LAST_ROOM = NightRules.ROOM_COUNT - 1;

    /// @dev How many values a finished night opens.
    uint256 private constant OPENED_VALUES = 21;

    /// @dev A call is taken modulo the number range, so every opened call is a number the rules accept.
    uint8 private constant CALL_MASK = NightRules.NUMBER_COUNT - 1;

    /// @notice The chip bank: escrows the stake on entry and pays the player at the end.
    IChipLedger public immutable ledger;

    /// @dev Token units per chip, read from the ledger once.
    uint64 private immutable _unitsPerChip;

    /// @dev One room's handles.
    struct Room {
        euint8 ghostA; // player
        euint8 ghostB; // player
        euint8 coinA; // contract
        euint8 coinB; // contract
        ebool boltA; // player
        ebool boltB; // player
        ebool stay; // contract: the sealed choice, true for STAY
        euint8 call; // contract: the sealed call
        euint8 result; // player: 0 passed, 1 lost, 2 tied, 3 won
    }

    /// @dev One night: the public facts in one slot, then the hidden values.
    struct NightState {
        NightInfo info;
        ebool funded; // contract: the escrow actually moved
        euint8 number; // contract only, raw 0 to 63
        euint8 carry; // contract: chips rolled over
        euint8 owed; // contract: starts at ESCROW, moves with each room
        Room[3] rooms;
    }

    /// @dev How the player's number stands against one room's ghosts, under encryption.
    struct Standing {
        ebool holdA;
        ebool holdB;
        ebool won;
        ebool lost;
        ebool tied;
    }

    /**
     * @notice A sealed move from an earlier room of the night was sent again. Every room takes a fresh one.
     * @param id The night.
     * @param room The room the move was sent for.
     */
    error SealedMoveReused(uint256 id, uint8 room);

    uint256 private _nightCount;
    mapping(uint256 id => NightState night) private _nights;
    mapping(address player => uint256 id) private _inProgress;
    mapping(address player => uint256 id) private _lastNight;

    /**
     * @notice Creates the Night on a chip ledger. The ledger's owner must then register it as a table and
     * seed its house bankroll.
     * @param ledger_ The chip bank to escrow from and pay through.
     */
    constructor(IChipLedger ledger_) {
        ledger = ledger_;
        _unitsPerChip = ledger_.CHIP();
    }

    // =============================================================================================
    // Playing
    // =============================================================================================

    /// @inheritdoc INight
    function enter() external override returns (uint256 id) {
        uint256 current = _inProgress[msg.sender];
        require(current == 0, NightInProgress(current));

        id = ++_nightCount;
        _inProgress[msg.sender] = id;
        _lastNight[msg.sender] = id;
        NightState storage night = _nights[id];
        night.info.player = msg.sender;
        night.info.lastActionAt = uint40(block.timestamp);

        // 1. Lock the stake. Nothing is drawn before it, so a night cannot be seen first and declined.
        night.funded = FHE.allowThis(ledger.escrow(msg.sender, ESCROW));

        // 2. Draw the number. Only this contract may compute on it; no account may decrypt it.
        euint8 number = FHE.allowThis(_draw(NightRules.NUMBER_COUNT));
        night.number = number;
        night.carry = FHE.allowThis(FHE.asEuint8(0));
        night.owed = FHE.allowThis(FHE.asEuint8(ESCROW));
        emit NightOpened(id, msg.sender, euint8.unwrap(number));

        // 3. Deal room 0.
        _deal(id, night, 0);
    }

    /// @inheritdoc INight
    function act(externalEbool stay, externalEuint8 call, bytes calldata proof) external override {
        uint256 id = _inProgress[msg.sender];
        require(id != 0, NoNightInProgress(msg.sender));
        NightState storage night = _nights[id];
        uint8 room = night.info.acted;

        // Seal the choice for this room. The next room is drawn only after it.
        ebool stayed = FHE.allowThis(FHE.fromExternal(stay, proof));
        euint8 called = FHE.allowThis(FHE.and(FHE.fromExternal(call, proof), CALL_MASK));
        _requireFresh(id, night, room, stayed, called);
        night.rooms[room].stay = stayed;
        night.rooms[room].call = called;

        euint8 zero = FHE.asEuint8(0);
        euint8 result = _show(_resolveRoom(night, room, stayed, zero), msg.sender);
        night.rooms[room].result = result;
        night.info.acted = room + 1;
        night.info.lastActionAt = uint40(block.timestamp);
        emit Acted(id, room, euint8.unwrap(result));

        if (room < LAST_ROOM) {
            _deal(id, night, room + 1);
        } else {
            night.owed = _scoreCall(night.owed, night.number, called, zero);
            _finish(id, night, zero, false);
        }
    }

    /// @inheritdoc INight
    function expire(uint256 id) external override {
        NightState storage night = _existing(id);
        require(!night.info.finished, NightAlreadyFinished(id));
        uint256 at = uint256(night.info.lastActionAt) + EXPIRY;
        require(block.timestamp >= at, NotExpiredYet(id, at));

        // The current room counts as a PASS and every room not yet dealt as a PASS against nobody: each
        // costs its ante. The missing call scores as a miss, so walking away never dodges the call fee.
        // Nothing more is dealt. This cannot underflow: whatever the rooms played so far did, `owed` still
        // holds every ante and stay not yet played plus CALL_FEE.
        night.owed = FHE.sub(night.owed, NightRules.expiryCost(night.info.acted));

        _fillUnopened(night);
        _finish(id, night, FHE.asEuint8(0), true);
    }

    /// @inheritdoc INight
    function proveNight(uint256 id, bytes calldata cleartexts, bytes calldata proof) external override {
        NightState storage night = _existing(id);
        NightInfo storage info = night.info;
        require(info.finished, NightNotFinished(id));
        require(!info.proven, NightAlreadyProven(id));

        FHE.checkSignatures(_handlesToOpen(night), cleartexts, proof);
        (NightRules.Revealed memory revealed, bool funded, uint8 owed) = _decode(cleartexts, info.dealt, info.acted);

        uint8 replayed = NightRules.replay(revealed).owed;
        require(replayed == owed, ReplayMismatch(id, owed, replayed));

        info.proven = true;
        info.owed = owed;
        info.funded = funded;
        emit NightProven(id, info.player, owed, funded);
    }

    // =============================================================================================
    // Views
    // =============================================================================================

    /// @inheritdoc INight
    function nightInfo(uint256 id) external view override returns (NightInfo memory) {
        return _existing(id).info;
    }

    /// @inheritdoc INight
    function nightInProgress(address player) external view override returns (uint256) {
        return _inProgress[player];
    }

    /// @inheritdoc INight
    function lastNightOf(address player) external view override returns (uint256) {
        return _lastNight[player];
    }

    /// @inheritdoc INight
    function numberHandle(uint256 id) external view override returns (bytes32) {
        return euint8.unwrap(_existing(id).number);
    }

    /// @inheritdoc INight
    /// @dev A room not dealt yet, or past the last room, has all five handles zero.
    function roomHandles(
        uint256 id,
        uint8 room
    ) external view override returns (bytes32 ghostA, bytes32 ghostB, bytes32 boltA, bytes32 boltB, bytes32 result) {
        NightState storage night = _existing(id);
        if (room >= night.info.dealt) return (0, 0, 0, 0, 0);

        Room storage dealt = night.rooms[room];
        return (
            euint8.unwrap(dealt.ghostA),
            euint8.unwrap(dealt.ghostB),
            ebool.unwrap(dealt.boltA),
            ebool.unwrap(dealt.boltB),
            euint8.unwrap(dealt.result)
        );
    }

    /// @inheritdoc INight
    /// @dev Reverts with {NightNotFinished} while the night is in progress.
    function handlesToOpen(uint256 id) external view override returns (bytes32[] memory handles) {
        NightState storage night = _existing(id);
        require(night.info.finished, NightNotFinished(id));
        return _handlesToOpen(night);
    }

    /// @inheritdoc INight
    function nightCount() external view override returns (uint256) {
        return _nightCount;
    }

    /**
     * @notice The constants this deployment plays by, so that anyone can check them against docs/RULES.md
     * and the rules engine.
     * @return The constants of {NightRules}.
     */
    function rules() external pure returns (NightRules.Constants memory) {
        return NightRules.constants();
    }

    // =============================================================================================
    // A room, under encryption (docs/ARCHITECTURE.md, "One room in encrypted operations")
    // =============================================================================================

    /**
     * @dev Deals room `room`: two 64-way draws, two 4-way draws, and for each ghost
     * `bolt = (max(N, other) >= NERVE) and (coin != 0)`. The player may decrypt the ghosts and the bolts.
     */
    function _deal(uint256 id, NightState storage night, uint8 room) private {
        Room storage dealt = night.rooms[room];
        address player = night.info.player;

        dealt.ghostA = _show(_draw(NightRules.NUMBER_COUNT), player);
        dealt.ghostB = _show(_draw(NightRules.NUMBER_COUNT), player);
        dealt.coinA = FHE.allowThis(_draw(NightRules.COIN_COUNT));
        dealt.coinB = FHE.allowThis(_draw(NightRules.COIN_COUNT));

        // A ghost looks at the highest number it can see, which never includes its own.
        dealt.boltA = _show(_bolt(night.number, dealt.ghostB, NightRules.nerveA(room), dealt.coinA), player);
        dealt.boltB = _show(_bolt(night.number, dealt.ghostA, NightRules.nerveB(room), dealt.coinB), player);
        night.info.dealt = room + 1;

        emit RoomDealt(
            id,
            room,
            euint8.unwrap(dealt.ghostA),
            euint8.unwrap(dealt.ghostB),
            ebool.unwrap(dealt.boltA),
            ebool.unwrap(dealt.boltB)
        );
    }

    /// @dev `bolt = (max(N, other) >= NERVE) and (coin != 0)`
    function _bolt(euint8 number, euint8 other, uint8 nerve, euint8 coin) private returns (ebool) {
        return FHE.and(FHE.ge(FHE.max(number, other), nerve), FHE.ne(coin, 0));
    }

    /**
     * @dev Resolves room `room` on the sealed choice: moves `owed` and `carry` and returns the room result.
     * Every step is a `select`; nothing branches on an encrypted value.
     */
    function _resolveRoom(
        NightState storage night,
        uint8 room,
        ebool stayed,
        euint8 zero
    ) private returns (euint8 result) {
        Room storage dealt = night.rooms[room];
        Standing memory standing = _standing(night.number, dealt);
        euint8 carry = night.carry;

        night.owed = FHE.allowThis(_owedAfter(night.owed, carry, room, stayed, standing, zero));
        night.carry = FHE.allowThis(_carryAfter(carry, room, stayed, dealt, standing, zero));
        result = _resultOf(stayed, standing, zero);
    }

    /**
     * @dev
     * `holdA = not boltA`, `holdB = not boltB`
     * `lost = (holdA and gA > N) or (holdB and gB > N)`
     * `won = (boltA or N > gA) and (boltB or N > gB)`
     * `tied = not won and not lost`, computed as `not (won or lost)`
     */
    function _standing(euint8 number, Room storage dealt) private returns (Standing memory s) {
        s.holdA = FHE.not(dealt.boltA);
        s.holdB = FHE.not(dealt.boltB);
        s.lost = FHE.or(FHE.and(s.holdA, FHE.gt(dealt.ghostA, number)), FHE.and(s.holdB, FHE.gt(dealt.ghostB, number)));
        s.won = FHE.and(
            FHE.or(dealt.boltA, FHE.gt(number, dealt.ghostA)),
            FHE.or(dealt.boltB, FHE.gt(number, dealt.ghostB))
        );
        s.tied = FHE.not(FHE.or(s.won, s.lost));
    }

    /**
     * @dev
     * `gain = carry + 2 * ANTE + (holdA ? STAY : 0) + (holdB ? STAY : 0)`
     * `owed += (stay and won) ? gain : 0`
     * `owed -= stay ? (lost ? ANTE + STAY : 0) : ANTE`
     */
    function _owedAfter(
        euint8 owed,
        euint8 carry,
        uint8 room,
        ebool stayed,
        Standing memory s,
        euint8 zero
    ) private returns (euint8) {
        uint8 ante = NightRules.ante(room);
        uint8 stake = NightRules.stay(room);
        euint8 stakeChips = FHE.asEuint8(stake);

        euint8 gain = FHE.add(carry, NightRules.GHOST_COUNT * ante);
        gain = FHE.add(gain, FHE.select(s.holdA, stakeChips, zero));
        gain = FHE.add(gain, FHE.select(s.holdB, stakeChips, zero));

        owed = FHE.add(owed, FHE.select(FHE.and(stayed, s.won), gain, zero));
        euint8 loss = FHE.select(stayed, FHE.select(s.lost, FHE.asEuint8(ante + stake), zero), FHE.asEuint8(ante));
        return FHE.sub(owed, loss);
    }

    /// @dev `carry = stay ? (tied ? carry : 0) : ((boltA and boltB) ? carry + 3 * ANTE : 0)`
    function _carryAfter(
        euint8 carry,
        uint8 room,
        ebool stayed,
        Room storage dealt,
        Standing memory s,
        euint8 zero
    ) private returns (euint8) {
        uint8 rollover = (NightRules.GHOST_COUNT + 1) * NightRules.ante(room);
        euint8 ifStayed = FHE.select(s.tied, carry, zero);
        euint8 ifPassed = FHE.select(FHE.and(dealt.boltA, dealt.boltB), FHE.add(carry, rollover), zero);
        return FHE.select(stayed, ifStayed, ifPassed);
    }

    /// @dev `result = stay ? (won ? 3 : tied ? 2 : 1) : 0`
    function _resultOf(ebool stayed, Standing memory s, euint8 zero) private returns (euint8) {
        euint8 won = FHE.asEuint8(uint8(NightRules.Result.Won));
        euint8 tied = FHE.asEuint8(uint8(NightRules.Result.Tied));
        euint8 lost = FHE.asEuint8(uint8(NightRules.Result.Lost));
        return FHE.select(stayed, FHE.select(s.won, won, FHE.select(s.tied, tied, lost)), zero);
    }

    /**
     * @dev Scores the call sent with the last room:
     * `owed += (c == N) ? CALL_EXACT : (|c - N| <= CALL_NEAR_RANGE) ? CALL_NEAR : 0`, then `owed -= CALL_FEE`.
     */
    function _scoreCall(euint8 owed, euint8 number, euint8 called, euint8 zero) private returns (euint8) {
        euint8 miss = FHE.sub(FHE.max(called, number), FHE.min(called, number));
        euint8 prize = FHE.select(
            FHE.eq(called, number),
            FHE.asEuint8(NightRules.CALL_EXACT),
            FHE.select(FHE.le(miss, NightRules.CALL_NEAR_RANGE), FHE.asEuint8(NightRules.CALL_NEAR), zero)
        );
        return FHE.sub(FHE.add(owed, prize), NightRules.CALL_FEE);
    }

    // =============================================================================================
    // Finishing
    // =============================================================================================

    /// @dev Settles the night: marks it finished, pays the player and opens every hidden value.
    function _finish(uint256 id, NightState storage night, euint8 zero, bool expired) private {
        address player = night.info.player;
        night.info.finished = true;
        night.info.expired = expired;
        night.info.lastActionAt = uint40(block.timestamp);
        delete _inProgress[player];

        _pay(player, night.funded, night.owed, zero);
        _open(night);
        emit NightFinished(id, player, expired);
    }

    /// @dev Credits `owed` chips if the escrow was funded and nothing otherwise. The ledger caps the payment
    /// at the house bankroll.
    function _pay(address player, ebool funded, euint8 owed, euint8 zero) private {
        euint64 credit = FHE.mul(FHE.asEuint64(FHE.select(funded, owed, zero)), _unitsPerChip);
        FHE.allowTransient(credit, address(ledger));
        ledger.pay(player, credit);
    }

    /// @dev Makes the 21 values of {handlesToOpen} publicly decryptable, in the same order.
    function _open(NightState storage night) private {
        FHE.makePubliclyDecryptable(night.number);
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            FHE.makePubliclyDecryptable(night.rooms[room].ghostA);
            FHE.makePubliclyDecryptable(night.rooms[room].ghostB);
        }
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            FHE.makePubliclyDecryptable(night.rooms[room].coinA);
            FHE.makePubliclyDecryptable(night.rooms[room].coinB);
        }
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            FHE.makePubliclyDecryptable(night.rooms[room].stay);
        }
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            FHE.makePubliclyDecryptable(night.rooms[room].call);
        }
        FHE.makePubliclyDecryptable(night.funded);
        FHE.makePubliclyDecryptable(night.owed);
    }

    /**
     * @dev An expired night has values it never drew or received: each becomes an encryption of zero (false
     * for a choice). Every one gets a handle of its own, because a public decryption returns one cleartext
     * per distinct handle: a trivial encryption of zero, whose handle depends on the value only, would
     * collapse them. `x AND 0` is zero whatever `x` holds; chaining it from the night's owed amount, which
     * opens anyway, gives a fresh handle each time.
     */
    function _fillUnopened(NightState storage night) private {
        euint8 zero = night.owed;
        for (uint256 room = night.info.acted; room < NightRules.ROOM_COUNT; ++room) {
            Room storage missing = night.rooms[room];
            if (room >= night.info.dealt) {
                missing.ghostA = zero = FHE.and(zero, uint8(0));
                missing.ghostB = zero = FHE.and(zero, uint8(0));
                missing.coinA = zero = FHE.and(zero, uint8(0));
                missing.coinB = zero = FHE.and(zero, uint8(0));
            }
            missing.call = zero = FHE.and(zero, uint8(0));
            missing.stay = FHE.asEbool(zero);
        }
    }

    // =============================================================================================
    // Helpers
    // =============================================================================================

    /// @dev The handles of {handlesToOpen}, in canonical order (docs/ARCHITECTURE.md).
    function _handlesToOpen(NightState storage night) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](OPENED_VALUES);
        handles[0] = euint8.unwrap(night.number);
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            Room storage r = night.rooms[room];
            handles[1 + 2 * room] = euint8.unwrap(r.ghostA);
            handles[2 + 2 * room] = euint8.unwrap(r.ghostB);
            handles[7 + 2 * room] = euint8.unwrap(r.coinA);
            handles[8 + 2 * room] = euint8.unwrap(r.coinB);
            handles[13 + room] = ebool.unwrap(r.stay);
            handles[16 + room] = euint8.unwrap(r.call);
        }
        handles[19] = ebool.unwrap(night.funded);
        handles[20] = euint8.unwrap(night.owed);
    }

    /// @dev Decodes the cleartexts of {handlesToOpen} into a night {NightRules} can replay.
    function _decode(
        bytes calldata cleartexts,
        uint8 dealt,
        uint8 acted
    ) private pure returns (NightRules.Revealed memory night, bool funded, uint8 owed) {
        uint8[6] memory ghosts;
        uint8[6] memory coins;
        bool[3] memory stays;
        uint8[3] memory calls;
        (night.number, ghosts, coins, stays, calls, funded, owed) = abi.decode(
            cleartexts,
            (uint8, uint8[6], uint8[6], bool[3], uint8[3], bool, uint8)
        );
        night.dealt = dealt;
        night.acted = acted;
        for (uint256 room; room < NightRules.ROOM_COUNT; ++room) {
            night.deals[room] = NightRules.Deal(
                ghosts[2 * room],
                ghosts[2 * room + 1],
                coins[2 * room],
                coins[2 * room + 1]
            );
            night.moves[room] = NightRules.Move(stays[room], calls[room]);
        }
    }

    /**
     * @dev Reverts with {SealedMoveReused} when a sealed input of an earlier room is sent again. Handles are
     * public, so this checks a public fact. A replayed input would put one handle twice in the opened list,
     * and a public decryption returns one cleartext per distinct handle, leaving the night unprovable.
     */
    function _requireFresh(uint256 id, NightState storage night, uint8 room, ebool stayed, euint8 called) private view {
        for (uint256 earlier; earlier < room; ++earlier) {
            Room storage before = night.rooms[earlier];
            require(
                ebool.unwrap(before.stay) != ebool.unwrap(stayed) &&
                    euint8.unwrap(before.call) != euint8.unwrap(called),
                SealedMoveReused(id, room)
            );
        }
    }

    /// @dev The night with this id, or a revert with {UnknownNight}.
    function _existing(uint256 id) private view returns (NightState storage) {
        require(id != 0 && id <= _nightCount, UnknownNight(id));
        return _nights[id];
    }

    /// @dev Lets this contract keep `value` and `player` decrypt it.
    function _show(euint8 value, address player) private returns (euint8) {
        return FHE.allow(FHE.allowThis(value), player);
    }

    /// @dev Lets this contract keep `value` and `player` decrypt it.
    function _show(ebool value, address player) private returns (ebool) {
        return FHE.allow(FHE.allowThis(value), player);
    }

    /**
     * @dev A fresh uniform value from 0 to `range - 1`; `range` is a power of two. Virtual only so that a
     * test harness can plant values: the deployed Night draws every value here.
     */
    function _draw(uint8 range) internal virtual returns (euint8) {
        return FHE.randEuint8(range);
    }
}
