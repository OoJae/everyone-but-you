// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEbool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {IACL, Impl} from "@fhevm/solidity/lib/Impl.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IChipLedger} from "./interfaces/IChipLedger.sol";
import {IDuel} from "./interfaces/IDuel.sol";
import {DuelRules} from "./DuelRules.sol";

/**
 * @title Duel
 * @notice The Duel and the party table: two to four seats, each wearing a number that every other seat can
 * decrypt and its wearer cannot. Three laps of sealed STAY or PASS, a sealed call with the last lap, then the
 * flip. The rules are in docs/DUEL.md; the encrypted steps below follow "Settlement, exactly" line for line.
 * @dev Design rules, each enforced by the code below and by the tests:
 *
 * - Access. Seat i's number is granted to every other seat and to this contract when the table fills, and to
 *   seat i only through a Show. A sealed STAY or PASS is this contract's alone until its lap closes, then
 *   every seat's. A glance bit is its seat's. Calls, owed amounts, the carry and the funded bits are this
 *   contract's alone until {settle}, which makes every handle of {handlesToOpen} publicly decryptable.
 * - Uniform shape. Every `play` runs the same encrypted operations and emits the same events whatever the
 *   ciphertexts hold, and so does every lap close and every settle at a given seat count. Branches, reverts
 *   and events depend on public facts only: the caller, the seat count, the masks, the lap, the clock.
 *   A seat that did not play counts as an encrypted PASS in the lap's arithmetic.
 * - Order of draws. Numbers are drawn by the `sit` that fills the table, after every stake is locked.
 * - Settlement. Two-seat tables pay each seat its owed amount through the {IChipLedger} if both escrows
 *   moved, its own escrow back if only its escrow moved, nothing otherwise. Party tables never touch the
 *   ledger. {proveDuel} replays the opened values with {DuelRules} and accepts them only if every seat's
 *   replayed amount equals the opened one.
 * - Sealed inputs. Every `play` carries an input proof, so both of its handles are verified inputs of the
 *   right type, sealed by that seat for this contract; without one, any handle the seat may use would pass.
 * - Distinct handles. A public decryption returns one cleartext per distinct handle, so every handle of
 *   {handlesToOpen} must be distinct: sealed inputs must be proven and may not be sent twice, funded bits that
 *   the ledger hands out under the same handle are re-derived, and every seat's last owed operation is
 *   seat-specific.
 */
contract Duel is IDuel, ZamaEthereumConfig {
    /// @notice Chips escrowed per seat at a two-seat table, the most a seat can put in. Read from {DuelRules}.
    uint8 public constant ESCROW = DuelRules.ESCROW;

    /// @dev The last lap. Its calls count.
    uint8 private constant LAST_LAP = DuelRules.LAP_COUNT - 1;

    /// @dev A call is taken modulo the number range, so every opened call is a number the rules accept.
    uint8 private constant CALL_MASK = DuelRules.NUMBER_COUNT - 1;

    /// @dev "None" in the per-seat public facts.
    uint8 private constant NONE = DuelRules.NONE;

    /// @dev The groups of opened values, in the order of {handlesToOpen} (see {_groupMasks}).
    uint256 private constant GROUPS = 7;
    uint256 private constant NUMBERS = 0;
    uint256 private constant CALLS = 4;
    uint256 private constant OWED = 5;
    uint256 private constant FUNDED = 6;

    /// @notice The chip bank two-seat tables escrow from and pay through.
    IChipLedger public immutable ledger;

    /// @dev Token units per chip, read from the ledger once.
    uint64 private immutable _unitsPerChip;

    /// @dev One table: the public facts, then the hidden values. The comment says who may decrypt each.
    struct TableState {
        TableInfo info;
        euint8[4] numbers; // every other seat and the contract; the wearer after a Show
        ebool[4][3] stays; // [lap][seat]: the contract until the lap closes, then every seat
        euint8[4] calls; // the contract: the call sent with lap 2
        ebool[4] glances; // the glancer and the contract
        ebool[4] funded; // the contract: the escrow moved (two-seat tables)
        euint8[4] owed; // the contract: starts at ESCROW, moves at each lap close and at settle
        euint8 carry; // the contract: a pot nobody won, rolled into the next lap or the call pot
    }

    /// @dev How a pot splits between its winners, under encryption.
    struct Cut {
        euint8 count; // how many seats won
        euint8 share; // what each winner takes
        euint8 rest; // what the lowest-numbered winner takes on top
    }

    /// @dev The running values of one lap close.
    struct LapMath {
        uint8 lap;
        uint8 played; // the seats that played in the lap
        uint8 inflow; // the antes and glances: public amounts
        euint8 zero;
        euint8 stake; // the lap's STAY amount
        ebool passed; // the choice of a seat that did not play
        euint8 pot; // the carry and the stays so far
        euint8 best; // the highest number among the stayers so far, 0 if none
    }

    /**
     * @notice A sealed STAY or PASS already at this table was sent again. Every play takes a fresh one.
     * @param id The table.
     * @param lap The lap it was sent for.
     * @param seat The seat that sent it.
     */
    error SealedMoveReused(uint256 id, uint8 lap, uint8 seat);

    /**
     * @notice A play came without an input proof. Every play seals its move afresh, with a proof.
     * @param id The table.
     * @param lap The open lap.
     * @param seat The seat that sent it.
     */
    error MissingInputProof(uint256 id, uint8 lap, uint8 seat);

    uint256 private _tableCount;
    mapping(uint256 id => TableState table) private _tables;
    mapping(address player => uint256 id) private _tableOf;
    mapping(address player => uint256 id) private _lastTableOf;

    /**
     * @notice Creates the Duel on a chip ledger. The ledger's owner must then register it as a table. The Duel
     * needs no bankroll: it pays out exactly what its two-seat tables escrowed.
     * @param ledger_ The chip bank to escrow from and pay through.
     */
    constructor(IChipLedger ledger_) {
        ledger = ledger_;
        _unitsPerChip = ledger_.CHIP();
    }

    // =============================================================================================
    // Seating
    // =============================================================================================

    /// @inheritdoc IDuel
    /// @dev Emits {TableOpened}, then {Seated} for seat 0.
    function open(uint8 seats) external override returns (uint256 id) {
        require(seats >= DuelRules.MIN_SEATS && seats <= DuelRules.MAX_SEATS, InvalidSeatCount(seats));
        _requireFree(msg.sender);

        id = ++_tableCount;
        TableState storage table = _tables[id];
        TableInfo storage info = table.info;
        bool staked = seats == DuelRules.STAKED_SEATS;
        info.seats = seats;
        info.staked = staked;
        info.openedAt = uint40(block.timestamp);
        info.deadline = uint40(block.timestamp + DuelRules.FILL_SECONDS);
        info.glanceLap = [NONE, NONE, NONE, NONE];
        info.showTarget = [NONE, NONE, NONE, NONE];
        emit TableOpened(id, msg.sender, seats, staked);

        _take(id, table, msg.sender);
    }

    /// @inheritdoc IDuel
    function sit(uint256 id) external override returns (uint8 seat) {
        TableState storage table = _existing(id);
        require(table.info.status == Status.Filling, NotFilling(id));
        _requireFree(msg.sender);

        return _take(id, table, msg.sender);
    }

    /// @inheritdoc IDuel
    /// @dev Two-seat tables refund each seated player exactly what moved: `funded ? ESCROW : 0`.
    function cancel(uint256 id) external override {
        TableState storage table = _existing(id);
        TableInfo storage info = table.info;
        require(info.status == Status.Filling, NotFilling(id));
        require(
            msg.sender == info.players[0] || block.timestamp >= info.deadline,
            NotYetCancellable(id, info.deadline)
        );

        info.status = Status.Cancelled;
        for (uint256 seat; seat < info.filled; ++seat) {
            address player = info.players[seat];
            delete _tableOf[player];
            if (info.staked) _refund(player, table.funded[seat]);
        }
        emit Cancelled(id);
    }

    // =============================================================================================
    // Playing
    // =============================================================================================

    /// @inheritdoc IDuel
    /// @dev Counts in the lap open when it is mined: a play mined after a `closeLap` is the next lap's.
    function play(externalEbool stay, externalEuint8 call, bytes calldata proof) external override {
        (uint256 id, TableState storage table, uint8 seat) = _seatInPlay(msg.sender);
        TableInfo storage info = table.info;
        uint8 lap = info.lap;
        uint8 bit = uint8(1 << seat);
        require(info.playedMask & bit == 0, AlreadyPlayed(id, lap, seat));
        // With an empty proof, `fromExternal` skips input verification and takes any handle the sender may use,
        // of any type: a wrong type kept here would make every later lap close or settle revert. With a proof,
        // both handles must be fresh inputs of the right type, sealed by this sender for this contract.
        require(proof.length != 0, MissingInputProof(id, lap, seat));

        // Sealed: the contract may compute on both; no account may decrypt either until the lap closes.
        ebool stayed = FHE.allowThis(FHE.fromExternal(stay, proof));
        euint8 called = FHE.allowThis(FHE.and(FHE.fromExternal(call, proof), CALL_MASK));
        _requireFresh(id, table, lap, seat, stayed);
        table.stays[lap][seat] = stayed;
        if (lap == LAST_LAP) table.calls[seat] = called;
        info.playedMask |= bit;
        emit Played(id, lap, seat, ebool.unwrap(stayed), euint8.unwrap(called));

        if (info.playedMask == _fullMask(info.seats)) _closeLap(id, table);
    }

    /// @inheritdoc IDuel
    function closeLap(uint256 id) external override {
        TableState storage table = _existing(id);
        TableInfo storage info = table.info;
        require(info.status == Status.Playing, NotPlaying(id));
        require(block.timestamp >= info.deadline, LapStillOpen(id, info.deadline));

        _closeLap(id, table);
    }

    /// @inheritdoc IDuel
    function glance() external override {
        (uint256 id, TableState storage table, uint8 seat) = _seatInPlay(msg.sender);
        TableInfo storage info = table.info;
        require(info.glanceLap[seat] == NONE, AlreadyGlanced(id, seat));

        // The cost goes into this lap's pot when the lap closes: it is a public amount.
        uint8 lap = info.lap;
        info.glanceLap[seat] = lap;
        ebool high = FHE.ge(table.numbers[seat], DuelRules.GLANCE_LINE);
        table.glances[seat] = FHE.allow(FHE.allowThis(high), msg.sender);
        emit Glanced(id, seat, lap, ebool.unwrap(high));
    }

    /// @inheritdoc IDuel
    function show(uint8 target) external override {
        (uint256 id, TableState storage table, uint8 seat) = _seatInPlay(msg.sender);
        TableInfo storage info = table.info;
        require(info.showTarget[seat] == NONE, AlreadyShowed(id, seat));
        require(target < info.seats && target != seat, InvalidTarget(id, target));

        info.showTarget[seat] = target;
        FHE.allow(table.numbers[target], info.players[target]);
        emit Shown(id, seat, target);
    }

    /// @inheritdoc IDuel
    function settle(uint256 id) external override {
        TableState storage table = _existing(id);
        TableInfo storage info = table.info;
        require(info.status == Status.Settling, NotSettling(id));

        _resolveCall(table);
        info.status = Status.Settled;
        for (uint256 seat; seat < info.seats; ++seat) {
            delete _tableOf[info.players[seat]];
        }
        if (info.staked) _pay(table);
        _open(table);
        emit Settled(id);
    }

    /// @inheritdoc IDuel
    function proveDuel(uint256 id, bytes calldata cleartexts, bytes calldata proof) external override {
        TableState storage table = _existing(id);
        TableInfo storage info = table.info;
        require(info.status == Status.Settled, NotSettled(id));
        require(!info.proven, AlreadyProven(id));

        bytes32[] memory handles = _handlesToOpen(table);
        FHE.checkSignatures(handles, cleartexts, proof);
        require(cleartexts.length == 32 * handles.length, InvalidCleartexts(id));
        (DuelRules.Table memory opened, uint8[4] memory owed, bool allFunded) = _decode(id, info, cleartexts);

        uint8[4] memory replayed = DuelRules.replay(opened).owed;
        uint8[] memory owedList = new uint8[](info.seats);
        for (uint8 seat; seat < info.seats; ++seat) {
            require(owed[seat] == replayed[seat], ReplayMismatch(id, seat, owed[seat], replayed[seat]));
            owedList[seat] = owed[seat];
        }

        info.proven = true;
        info.owed = owed;
        info.allFunded = allFunded;
        emit DuelProven(id, owedList, allFunded);
    }

    // =============================================================================================
    // Views
    // =============================================================================================

    /// @inheritdoc IDuel
    function tableInfo(uint256 id) external view override returns (TableInfo memory) {
        return _existing(id).info;
    }

    /// @inheritdoc IDuel
    function tableOf(address player) external view override returns (uint256) {
        return _tableOf[player];
    }

    /// @inheritdoc IDuel
    function lastTableOf(address player) external view override returns (uint256) {
        return _lastTableOf[player];
    }

    /// @inheritdoc IDuel
    /// @dev Zero before the deal and for a seat past the last one.
    function numberHandle(uint256 id, uint8 seat) external view override returns (bytes32) {
        TableState storage table = _existing(id);
        return seat < table.info.seats ? euint8.unwrap(table.numbers[seat]) : bytes32(0);
    }

    /// @inheritdoc IDuel
    /// @dev Zero until the seat plays in that lap, and for a lap or a seat out of range.
    function stayHandle(uint256 id, uint8 lap, uint8 seat) external view override returns (bytes32) {
        TableState storage table = _existing(id);
        if (lap >= DuelRules.LAP_COUNT || seat >= table.info.seats) return 0;
        return ebool.unwrap(table.stays[lap][seat]);
    }

    /// @inheritdoc IDuel
    /// @dev The call sent with lap 2; zero until the seat plays lap 2. Calls sent earlier are only in {Played}.
    function callHandle(uint256 id, uint8 seat) external view override returns (bytes32) {
        TableState storage table = _existing(id);
        return seat < table.info.seats ? euint8.unwrap(table.calls[seat]) : bytes32(0);
    }

    /// @inheritdoc IDuel
    /// @dev Zero until the seat glances.
    function glanceHandle(uint256 id, uint8 seat) external view override returns (bytes32) {
        TableState storage table = _existing(id);
        return seat < table.info.seats ? ebool.unwrap(table.glances[seat]) : bytes32(0);
    }

    /// @inheritdoc IDuel
    /// @dev Zero at party tables and for a seat not taken yet.
    function fundedHandle(uint256 id, uint8 seat) external view override returns (bytes32) {
        TableState storage table = _existing(id);
        return seat < table.info.seats ? ebool.unwrap(table.funded[seat]) : bytes32(0);
    }

    /// @inheritdoc IDuel
    /// @dev The current amount: zero before the deal, then updated by every lap close and by settle.
    function owedHandle(uint256 id, uint8 seat) external view override returns (bytes32) {
        TableState storage table = _existing(id);
        return seat < table.info.seats ? euint8.unwrap(table.owed[seat]) : bytes32(0);
    }

    /// @inheritdoc IDuel
    /// @dev Reverts with {NotSettled} until the table is settled.
    function handlesToOpen(uint256 id) external view override returns (bytes32[] memory handles) {
        TableState storage table = _existing(id);
        require(table.info.status == Status.Settled, NotSettled(id));
        return _handlesToOpen(table);
    }

    /// @inheritdoc IDuel
    function tableCount() external view override returns (uint256) {
        return _tableCount;
    }

    /// @inheritdoc IDuel
    function rules() external pure override returns (Constants memory) {
        return DuelRules.constants();
    }

    // =============================================================================================
    // Seating, internals
    // =============================================================================================

    /// @dev Seats `player` in the next seat; escrows at a two-seat table; deals when the table is full.
    function _take(uint256 id, TableState storage table, address player) private returns (uint8 seat) {
        TableInfo storage info = table.info;
        seat = info.filled;
        info.players[seat] = player;
        info.filled = seat + 1;
        _tableOf[player] = id;
        _lastTableOf[player] = id;

        ebool funded;
        if (info.staked) table.funded[seat] = funded = _escrow(table, seat, player);
        emit Seated(id, seat, player, ebool.unwrap(funded));

        if (seat + 1 == info.seats) _deal(id, table);
    }

    /**
     * @dev Escrows `ESCROW` chips and keeps the funded bit under a handle no earlier seat holds. Two accounts
     * that never held chips get the same handle from the ledger (one comparison of the same trivial zero);
     * the second one takes `not(not(funded))`, the same bit under a fresh handle.
     */
    function _escrow(TableState storage table, uint8 seat, address player) private returns (ebool funded) {
        funded = ledger.escrow(player, ESCROW);
        for (uint256 earlier; earlier < seat; ++earlier) {
            if (ebool.unwrap(table.funded[earlier]) == ebool.unwrap(funded)) funded = FHE.not(FHE.not(funded));
        }
        FHE.allowThis(funded);
    }

    /// @dev Pays back exactly what an escrow moved.
    function _refund(address player, ebool funded) private {
        euint64 credit = FHE.select(funded, FHE.asEuint64(uint64(ESCROW) * _unitsPerChip), FHE.asEuint64(0));
        FHE.allowTransient(credit, address(ledger));
        ledger.pay(player, credit);
    }

    /// @dev Draws every number, grants each to every other seat and to this contract, and opens lap 0.
    function _deal(uint256 id, TableState storage table) private {
        TableInfo storage info = table.info;
        uint256 seats = info.seats;
        bytes32[] memory handles = new bytes32[](seats);
        euint8 escrow = FHE.allowThis(FHE.asEuint8(ESCROW));

        for (uint256 seat; seat < seats; ++seat) {
            euint8 number = FHE.allowThis(_draw(DuelRules.NUMBER_COUNT));
            for (uint256 reader; reader < seats; ++reader) {
                if (reader != seat) FHE.allow(number, info.players[reader]);
            }
            table.numbers[seat] = number;
            table.owed[seat] = escrow;
            handles[seat] = euint8.unwrap(number);
        }
        table.carry = FHE.allowThis(FHE.asEuint8(0));

        info.status = Status.Playing;
        info.deadline = uint40(block.timestamp + DuelRules.LAP_SECONDS);
        emit Dealt(id, handles);
    }

    // =============================================================================================
    // A lap, under encryption (docs/DUEL.md, "Settlement, exactly")
    // =============================================================================================

    /// @dev Resolves the open lap, shows its sealed choices to every seat and opens the next lap or settling.
    function _closeLap(uint256 id, TableState storage table) private {
        TableInfo storage info = table.info;
        uint8 lap = info.lap;
        uint8 played = info.playedMask;
        info.actedMasks[lap] = played;
        info.playedMask = 0;

        _resolveLap(table, lap, played);
        _showStays(table, lap, played);

        if (lap < LAST_LAP) {
            info.lap = lap + 1;
            info.deadline = uint40(block.timestamp + DuelRules.LAP_SECONDS);
        } else {
            info.lap = DuelRules.LAP_COUNT;
            info.status = Status.Settling;
            info.deadline = 0;
        }
        emit LapClosed(id, lap, played);
    }

    /**
     * @dev
     * `s[i] = played[i] ? stay[i] : false`
     * `paid[i] = s[i] ? STAY : 0`
     * `owed[i] -= ANTE + (glanced in this lap ? GLANCE_COST : 0) + paid[i]`
     * `pot = carry + sum(ANTE + glances) + sum(paid)`
     * `best = max(s[i] ? n[i] : 0)`, `W[i] = s[i] and n[i] == best`
     * `owed[i] += split(pot, W)[i]`, `carry = |W| == 0 ? pot : 0`
     */
    function _resolveLap(TableState storage table, uint8 lap, uint8 played) private {
        uint256 seats = table.info.seats;
        LapMath memory math;
        (math.lap, math.played, math.pot) = (lap, played, table.carry);
        (math.zero, math.stake, math.passed) = (FHE.asEuint8(0), FHE.asEuint8(DuelRules.stay(lap)), FHE.asEbool(false));

        ebool[] memory stayed = new ebool[](seats);
        euint8[] memory owed = new euint8[](seats);
        for (uint256 seat; seat < seats; ++seat) {
            (stayed[seat], owed[seat]) = _payIn(table, math, seat);
        }
        euint8 pot = FHE.add(math.pot, math.inflow);

        ebool[] memory winners = new ebool[](seats);
        for (uint256 seat; seat < seats; ++seat) {
            winners[seat] = FHE.and(stayed[seat], FHE.eq(table.numbers[seat], math.best));
        }
        euint8 count = _award(owed, winners, pot, math.zero);
        _storeOwed(table, owed);
        table.carry = FHE.allowThis(FHE.select(FHE.eq(count, 0), pot, math.zero));
    }

    /// @dev One seat's part of a lap: what it pays in, and its number in the running maximum if it stayed.
    function _payIn(
        TableState storage table,
        LapMath memory math,
        uint256 seat
    ) private returns (ebool stayed, euint8 owed) {
        stayed = _has(math.played, seat) ? table.stays[math.lap][seat] : math.passed;
        uint8 cost = DuelRules.ante(math.lap);
        if (table.info.glanceLap[seat] == math.lap) cost += DuelRules.GLANCE_COST;

        euint8 paid = FHE.select(stayed, math.stake, math.zero);
        owed = FHE.sub(FHE.sub(table.owed[seat], cost), paid);
        math.pot = FHE.add(math.pot, paid);
        math.inflow += cost;

        euint8 seen = FHE.select(stayed, table.numbers[seat], math.zero);
        math.best = seat == 0 ? seen : FHE.max(math.best, seen);
    }

    /// @dev Grants every STAY handle of a closed lap to every seat.
    function _showStays(TableState storage table, uint8 lap, uint8 played) private {
        TableInfo storage info = table.info;
        uint256 seats = info.seats;
        for (uint256 seat; seat < seats; ++seat) {
            if (!_has(played, seat)) continue;
            ebool stayed = table.stays[lap][seat];
            for (uint256 reader; reader < seats; ++reader) {
                FHE.allow(stayed, info.players[reader]);
            }
        }
    }

    /**
     * @dev The call pot:
     * `owed[i] -= CALL_ANTE`, `pot = carry + seats * CALL_ANTE`
     * `d[i] = played lap 2 ? max(c[i], n[i]) - min(c[i], n[i]) : MISSING_CALL`
     * `W[i] = d[i] == min(d)`, `owed[i] += split(pot, W)[i]`
     */
    function _resolveCall(TableState storage table) private {
        TableInfo storage info = table.info;
        uint256 seats = info.seats;
        uint8 called = info.actedMasks[LAST_LAP];

        euint8[] memory distances = new euint8[](seats);
        euint8[] memory owed = new euint8[](seats);
        euint8 best;
        for (uint256 seat; seat < seats; ++seat) {
            euint8 distance =
                _has(called, seat)
                    ? _distance(table.calls[seat], table.numbers[seat])
                    : FHE.asEuint8(DuelRules.MISSING_CALL);
            distances[seat] = distance;
            best = seat == 0 ? distance : FHE.min(best, distance);
            owed[seat] = FHE.sub(table.owed[seat], DuelRules.CALL_ANTE);
        }

        ebool[] memory winners = new ebool[](seats);
        for (uint256 seat; seat < seats; ++seat) {
            winners[seat] = FHE.eq(distances[seat], best);
        }
        euint8 pot = FHE.add(table.carry, uint8(seats) * DuelRules.CALL_ANTE);
        _award(owed, winners, pot, FHE.asEuint8(0));
        _storeOwed(table, owed);
    }

    /// @dev `|call - number|`
    function _distance(euint8 call, euint8 number) private returns (euint8) {
        return FHE.sub(FHE.max(call, number), FHE.min(call, number));
    }

    /**
     * @dev Adds each seat's cut of `pot` to `owed`: `share` to every winner and `rest` to the lowest-numbered
     * one. Seat 0 is the lowest winner whenever it wins; seat i is when it wins and no earlier seat does.
     * Each seat's last operation is its own, so no two seats ever end with the same owed handle. Returns the
     * number of winners.
     */
    function _award(euint8[] memory owed, ebool[] memory winners, euint8 pot, euint8 zero) private returns (euint8) {
        Cut memory cut = _cut(pot, winners, zero);
        owed[0] = FHE.add(owed[0], FHE.select(winners[0], FHE.add(cut.share, cut.rest), zero));

        ebool earlier = winners[0];
        for (uint256 seat = 1; seat < winners.length; ++seat) {
            ebool lowest = FHE.and(winners[seat], FHE.not(earlier));
            euint8 gain = FHE.add(FHE.select(winners[seat], cut.share, zero), FHE.select(lowest, cut.rest, zero));
            owed[seat] = FHE.add(owed[seat], gain);
            if (seat + 1 < winners.length) earlier = FHE.or(earlier, winners[seat]);
        }
        return cut.count;
    }

    /**
     * @dev `share = floor(pot / |W|)` and `rest = pot - |W| * share`, chosen by `|W|` under encryption. Division
     * by 2 and 4 are shifts and masks, by 3 a division and a remainder by a plain 3. Branches that cannot
     * happen at this seat count are skipped. With no winner the cut goes to nobody, so its value is moot.
     */
    function _cut(euint8 pot, ebool[] memory winners, euint8 zero) private returns (Cut memory cut) {
        uint256 seats = winners.length;
        euint8 count = FHE.asEuint8(winners[0]);
        for (uint256 seat = 1; seat < seats; ++seat) {
            count = FHE.add(count, FHE.asEuint8(winners[seat]));
        }
        cut.count = count;

        ebool two = FHE.eq(count, 2);
        euint8 half = FHE.shr(pot, 1);
        euint8 odd = FHE.and(pot, 1);
        if (seats == DuelRules.MIN_SEATS) {
            cut.share = FHE.select(two, half, pot);
            cut.rest = FHE.select(two, odd, zero);
            return cut;
        }

        euint8 shareMany = FHE.div(pot, 3);
        euint8 restMany = FHE.rem(pot, 3);
        if (seats == DuelRules.MAX_SEATS) {
            ebool three = FHE.eq(count, 3);
            shareMany = FHE.select(three, shareMany, FHE.shr(pot, 2));
            restMany = FHE.select(three, restMany, FHE.and(pot, 3));
        }
        ebool one = FHE.eq(count, 1);
        cut.share = FHE.select(one, pot, FHE.select(two, half, shareMany));
        cut.rest = FHE.select(one, zero, FHE.select(two, odd, restMany));
    }

    /// @dev Stores each seat's owed amount, which only this contract may use.
    function _storeOwed(TableState storage table, euint8[] memory owed) private {
        for (uint256 seat; seat < owed.length; ++seat) {
            table.owed[seat] = FHE.allowThis(owed[seat]);
        }
    }

    // =============================================================================================
    // Settling
    // =============================================================================================

    /**
     * @dev Pays a two-seat table: `allFunded ? owed : (funded ? ESCROW : 0)` per seat, in ledger units. The
     * Duel holds exactly the table's escrows for it, so the ledger's cap at the bankroll never bites.
     */
    function _pay(TableState storage table) private {
        ebool allFunded = FHE.and(table.funded[0], table.funded[1]);
        euint8 escrow = FHE.asEuint8(ESCROW);
        euint8 zero = FHE.asEuint8(0);
        for (uint256 seat; seat < DuelRules.STAKED_SEATS; ++seat) {
            euint8 chips = FHE.select(allFunded, table.owed[seat], FHE.select(table.funded[seat], escrow, zero));
            euint64 credit = FHE.mul(FHE.asEuint64(chips), _unitsPerChip);
            FHE.allowTransient(credit, address(ledger));
            ledger.pay(table.info.players[seat], credit);
        }
    }

    /**
     * @dev Makes every handle of {handlesToOpen} publicly decryptable, in one call to the protocol's access
     * list: the batch form of `FHE.makePubliclyDecryptable`.
     */
    function _open(TableState storage table) private {
        IACL(Impl.getCoprocessorConfig().ACLAddress).allowForDecryption(_handlesToOpen(table));
    }

    /**
     * @dev The handles of {handlesToOpen}, group by group (see {_groupMasks}): every number; for lap 0, 1, 2
     * and each seat, the STAY handle if the seat played in that lap; the call of each seat that played lap 2;
     * every owed amount; on two-seat tables, every funded bit.
     */
    function _handlesToOpen(TableState storage table) private view returns (bytes32[] memory handles) {
        uint8[GROUPS] memory masks = _groupMasks(table.info);
        uint256 count;
        for (uint256 group; group < GROUPS; ++group) {
            count += _bits(masks[group]);
        }

        handles = new bytes32[](count);
        uint256 at;
        for (uint256 group; group < GROUPS; ++group) {
            for (uint256 seat; seat < DuelRules.MAX_SEATS; ++seat) {
                if (!_has(masks[group], seat)) continue;
                handles[at] = _openedHandle(table, group, seat);
                ++at;
            }
        }
    }

    /**
     * @dev For each group of opened values, the seats it opens. Group 0 is the numbers, groups 1 to 3 the
     * STAY flags of lap 0 to 2, group 4 the calls, group 5 the owed amounts, group 6 ({FUNDED}) the funded bits.
     */
    function _groupMasks(TableInfo storage info) private view returns (uint8[GROUPS] memory) {
        uint8 all = _fullMask(info.seats);
        uint8[3] memory acted = info.actedMasks;
        return [all, acted[0], acted[1], acted[2], acted[LAST_LAP], all, info.staked ? all : 0];
    }

    /// @dev The handle of one opened value.
    function _openedHandle(TableState storage table, uint256 group, uint256 seat) private view returns (bytes32) {
        if (group == NUMBERS) return euint8.unwrap(table.numbers[seat]);
        if (group < CALLS) return ebool.unwrap(table.stays[group - 1][seat]);
        if (group == CALLS) return euint8.unwrap(table.calls[seat]);
        if (group == OWED) return euint8.unwrap(table.owed[seat]);
        return ebool.unwrap(table.funded[seat]);
    }

    /**
     * @dev Decodes the cleartexts of {handlesToOpen}, in their order, into a table {DuelRules} can replay. Each
     * value is one 32-byte word; one out of its type's range reverts with {InvalidCleartexts}.
     */
    function _decode(
        uint256 id,
        TableInfo storage info,
        bytes calldata cleartexts
    ) private view returns (DuelRules.Table memory opened, uint8[4] memory owed, bool allFunded) {
        uint8[GROUPS] memory masks = _groupMasks(info);
        (opened.seats, opened.actedMasks, opened.glanceLap) = (info.seats, info.actedMasks, info.glanceLap);
        allFunded = info.staked;

        uint256 at;
        for (uint256 group; group < GROUPS; ++group) {
            for (uint256 seat; seat < DuelRules.MAX_SEATS; ++seat) {
                if (!_has(masks[group], seat)) continue;
                uint8 value = _read(id, cleartexts, at, group);
                ++at;
                if (group == FUNDED) allFunded = allFunded && value == 1;
                else _place(opened, owed, group, seat, value);
            }
        }
    }

    /// @dev Word `index` of the cleartexts, checked against the range of its group.
    function _read(uint256 id, bytes calldata cleartexts, uint256 index, uint256 group) private pure returns (uint8) {
        uint256 max =
            group == NUMBERS || group == CALLS
                ? CALL_MASK
                : group == OWED
                    ? DuelRules.MAX_OWED
                    : 1;
        uint256 value = uint256(bytes32(cleartexts[32 * index:32 * index + 32]));
        require(value <= max, InvalidCleartexts(id));
        return uint8(value);
    }

    /// @dev Puts one opened value of groups 0 to 5 where {DuelRules.replay} reads it.
    function _place(
        DuelRules.Table memory opened,
        uint8[4] memory owed,
        uint256 group,
        uint256 seat,
        uint8 value
    ) private pure {
        if (group == NUMBERS) opened.numbers[seat] = value;
        else if (group < CALLS) opened.stays[group - 1][seat] = value == 1;
        else if (group == CALLS) opened.calls[seat] = value;
        else owed[seat] = value;
    }

    // =============================================================================================
    // Helpers
    // =============================================================================================

    /// @dev Reverts with {AlreadyAtATable} if `player` is at a table that is not finished.
    function _requireFree(address player) private view {
        uint256 current = _tableOf[player];
        require(current == 0, AlreadyAtATable(player, current));
    }

    /// @dev The table `player` sits at, which must be Playing, and its seat there.
    function _seatInPlay(address player) private view returns (uint256 id, TableState storage table, uint8 seat) {
        id = _tableOf[player];
        require(id != 0, NotAtATable(player));
        table = _tables[id];
        require(table.info.status == Status.Playing, NotPlaying(id));
        while (table.info.players[seat] != player) ++seat;
    }

    /**
     * @dev Reverts with {SealedMoveReused} when a sealed STAY or PASS already at the table is sent again.
     * Handles are public, so this checks a public fact. A replayed input would put one handle twice in the
     * opened list, and a public decryption returns one cleartext per distinct handle.
     */
    function _requireFresh(uint256 id, TableState storage table, uint8 lap, uint8 seat, ebool stayed) private view {
        uint256 seats = table.info.seats;
        for (uint256 earlier; earlier <= lap; ++earlier) {
            for (uint256 other; other < seats; ++other) {
                require(
                    ebool.unwrap(table.stays[earlier][other]) != ebool.unwrap(stayed),
                    SealedMoveReused(id, lap, seat)
                );
            }
        }
    }

    /// @dev The table with this id, or a revert with {UnknownTable}.
    function _existing(uint256 id) private view returns (TableState storage) {
        require(id != 0 && id <= _tableCount, UnknownTable(id));
        return _tables[id];
    }

    /// @dev The mask with every seat of a `seats`-seat table.
    function _fullMask(uint8 seats) private pure returns (uint8) {
        return uint8((1 << seats) - 1);
    }

    /// @dev Whether bit `seat` of `mask` is set.
    function _has(uint8 mask, uint256 seat) private pure returns (bool) {
        return (mask >> seat) & 1 == 1;
    }

    /// @dev How many bits of `mask` are set.
    function _bits(uint8 mask) private pure returns (uint256 count) {
        for (; mask != 0; mask >>= 1) count += mask & 1;
    }

    /**
     * @dev A fresh uniform value from 0 to `range - 1`; `range` is a power of two. Virtual only so that a test
     * harness can plant values: the deployed Duel draws every number here.
     */
    function _draw(uint8 range) internal virtual returns (euint8) {
        return FHE.randEuint8(range);
    }
}
