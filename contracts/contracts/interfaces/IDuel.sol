// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {externalEbool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";

/**
 * @title IDuel
 * @notice The Duel and the party table: two to four human seats. Each seat's number is on every other seat's
 * access list and not on its own. Three laps of sealed STAY or PASS, a sealed call with the last lap, then the
 * flip. The rules are in docs/DUEL.md.
 * @dev Table ids start at 1; 0 means "no table". Seats are numbered 0 to `seats - 1` in the order they sat.
 * A two-seat table (the Duel) is staked in chips through the ChipLedger; three- and four-seat tables (party
 * tables) are played for points and move no chips. Laps are numbered 0 to 2.
 *
 * Handles in events and views are ciphertext handles as `bytes32`. Bit i of every mask is seat i.
 */
interface IDuel {
    /// @notice Where a table is in its life.
    enum Status {
        Filling, // waiting for seats; no number drawn yet
        Playing, // numbers dealt; `lap` is the open lap
        Settling, // all three laps closed; waiting for `settle`
        Settled, // paid and every hidden value publicly decryptable
        Cancelled // closed before it filled; escrows refunded
    }

    /**
     * @notice Public facts about a table.
     * @param players The seated accounts in seat order; unused seats are address(0).
     * @param seats Seats at the table, 2 to 4.
     * @param filled Seats taken so far.
     * @param staked True for two-seat tables, which escrow and pay chips.
     * @param status See {Status}.
     * @param lap The open lap while Playing, 0 to 2; 3 once every lap is closed.
     * @param openedAt Timestamp of `open`.
     * @param deadline While Filling: when anyone may cancel. While Playing: when anyone may close the open lap.
     * 0 once every lap is closed.
     * @param playedMask Seats that have played in the open lap.
     * @param actedMasks For each closed lap, the seats that played in it before it closed.
     * @param glanceLap For each seat, the lap in which it glanced, or 255 if it has not.
     * @param showTarget For each seat, the seat it showed its number to, or 255 if it has not used Show.
     * @param proven True once `proveDuel` has checked the opened values onchain.
     * @param owed Clear amount owed to each seat (chips or points). Meaningful only when `proven`.
     * @param allFunded Whether every escrow moved, in the clear. Meaningful only when `proven` and `staked`.
     */
    // solhint-disable-next-line gas-struct-packing
    struct TableInfo {
        address[4] players;
        uint8 seats;
        uint8 filled;
        bool staked;
        Status status;
        uint8 lap;
        uint40 openedAt;
        uint40 deadline;
        uint8 playedMask;
        uint8[3] actedMasks;
        uint8[4] glanceLap;
        uint8[4] showTarget;
        bool proven;
        uint8[4] owed;
        bool allFunded;
    }

    /// @notice The table's constants, as `rules()` returns them. See docs/DUEL.md.
    struct Constants {
        uint8 numberCount;
        uint8 lapCount;
        uint8 minSeats;
        uint8 maxSeats;
        uint8[3] ante;
        uint8[3] stay;
        uint8 glanceCost;
        uint8 glanceLine;
        uint8 callAnte;
        uint8 escrow;
        uint32 lapSeconds;
        uint32 fillSeconds;
        uint8 missingCall;
    }

    /**
     * @notice A table was opened; the opener took seat 0.
     * @param id The new table.
     * @param opener The account in seat 0.
     * @param seats Seats at the table, 2 to 4.
     * @param staked True for a two-seat table, which escrows and pays chips.
     */
    event TableOpened(uint256 indexed id, address indexed opener, uint8 seats, bool staked);

    /**
     * @notice A seat was taken.
     * @param id The table.
     * @param seat The seat taken, in the order seats were taken.
     * @param player The account that took it.
     * @param funded Handle of the encrypted "escrow moved" bit on two-seat tables; zero on party tables.
     */
    event Seated(uint256 indexed id, uint8 seat, address indexed player, bytes32 funded);

    /**
     * @notice The table filled and every number was drawn.
     * @param id The table.
     * @param numbers The numbers' handles in seat order. Each is granted to every seat but its own.
     */
    event Dealt(uint256 indexed id, bytes32[] numbers);

    /**
     * @notice A seat sealed its choice for a lap. Both handles are readable by the contract only.
     * @param id The table.
     * @param lap The lap played, 0 to 2.
     * @param seat The seat that played.
     * @param stay Handle of the sealed STAY flag.
     * @param call Handle of the sealed call; it counts only in lap 2.
     */
    event Played(uint256 indexed id, uint8 lap, uint8 seat, bytes32 stay, bytes32 call);

    /**
     * @notice A lap closed. Every STAY handle of the lap is now granted to every seat.
     * @param id The table.
     * @param lap The lap closed, 0 to 2.
     * @param actedMask The seats that played in the lap; the others passed.
     */
    event LapClosed(uint256 indexed id, uint8 lap, uint8 actedMask);

    /**
     * @notice A seat glanced. `high` is granted to that seat only: is its raw number >= glanceLine?
     * @param id The table.
     * @param seat The seat that glanced.
     * @param lap The open lap, whose pot receives the glance cost.
     * @param high Handle of the encrypted answer.
     */
    event Glanced(uint256 indexed id, uint8 seat, uint8 lap, bytes32 high);

    /**
     * @notice A seat showed `target` its own number.
     * @param id The table.
     * @param seat The seat that used its Show.
     * @param target The seat now granted its own number.
     */
    event Shown(uint256 indexed id, uint8 seat, uint8 target);

    /**
     * @notice The table was settled: paid (two-seat tables) and every hidden value publicly decryptable.
     * @param id The table.
     */
    event Settled(uint256 indexed id);

    /**
     * @notice The table was cancelled before it filled.
     * @param id The table.
     */
    event Cancelled(uint256 indexed id);

    /**
     * @notice `proveDuel` checked the opened values.
     * @param id The table.
     * @param owed The clear amount owed to each seat, in seat order.
     * @param allFunded Whether every escrow moved; false on party tables.
     */
    event DuelProven(uint256 indexed id, uint8[] owed, bool allFunded);

    /// @notice A table has 2 to 4 seats.
    error InvalidSeatCount(uint8 seats);
    /// @notice The account is already at table `id`, which is not finished.
    error AlreadyAtATable(address player, uint256 id);
    /// @notice No table has this id.
    error UnknownTable(uint256 id);
    /// @notice The table is not waiting for seats.
    error NotFilling(uint256 id);
    /// @notice The table is not in a lap.
    error NotPlaying(uint256 id);
    /// @notice The table's laps are not all closed, or it is already settled.
    error NotSettling(uint256 id);
    /// @notice The table is not settled, so its values are not open.
    error NotSettled(uint256 id);
    /// @notice The table was already proven.
    error AlreadyProven(uint256 id);
    /// @notice The account is at no table that is in play.
    error NotAtATable(address player);
    /// @notice The seat already played in this lap.
    error AlreadyPlayed(uint256 id, uint8 lap, uint8 seat);
    /// @notice The lap may be closed by anyone only from `deadline`.
    error LapStillOpen(uint256 id, uint256 deadline);
    /// @notice Only the opener may cancel before `deadline`.
    error NotYetCancellable(uint256 id, uint256 deadline);
    /// @notice The seat already used its glance.
    error AlreadyGlanced(uint256 id, uint8 seat);
    /// @notice The seat already used its Show.
    error AlreadyShowed(uint256 id, uint8 seat);
    /// @notice The target is not another seat at the table.
    error InvalidTarget(uint256 id, uint8 target);
    /// @notice Replaying the opened values gives seat `seat` `replayed`, not the `opened` amount.
    error ReplayMismatch(uint256 id, uint8 seat, uint8 opened, uint8 replayed);
    /// @notice The cleartexts are not one in-range 32-byte word per opened handle.
    error InvalidCleartexts(uint256 id);

    /**
     * @notice Opens a table of `seats` (2 to 4) and takes seat 0. Two-seat tables escrow `escrow` chips.
     * @param seats Seats at the table.
     * @return id The new table.
     */
    function open(uint8 seats) external returns (uint256 id);

    /**
     * @notice Takes the next seat at `id`. The sit that fills the table deals every number.
     * @param id The table.
     * @return seat The seat taken.
     */
    function sit(uint256 id) external returns (uint8 seat);

    /**
     * @notice Cancels a table that is still Filling: its opener at any time, anyone after `fillSeconds`.
     * @param id The table.
     */
    function cancel(uint256 id) external;

    /**
     * @notice Seals the sender's STAY or PASS for the open lap of its table, and its call (counted in lap 2
     * only; send 0 before). The play that completes the lap also closes it.
     * @param stay Encrypted true for STAY, false for PASS.
     * @param call Encrypted call, raw 0 to 63.
     * @param proof The input proof covering both values.
     */
    function play(externalEbool stay, externalEuint8 call, bytes calldata proof) external;

    /**
     * @notice Closes the open lap once its clock has run out; seats that did not play passed.
     * @param id The table.
     */
    function closeLap(uint256 id) external;

    /// @notice Buys the sender's one glance at its table: `glanceCost` into the open lap's pot.
    function glance() external;

    /**
     * @notice Uses the sender's one Show: grants seat `target` its own number.
     * @param target Another seat at the sender's table.
     */
    function show(uint8 target) external;

    /**
     * @notice Resolves the call pot, pays and opens every hidden value. Anyone, once all laps are closed.
     * @param id The table.
     */
    function settle(uint256 id) external;

    /**
     * @notice Checks the key network's signed cleartexts of `handlesToOpen(id)` and replays the table.
     * @param id The table.
     * @param cleartexts The ABI-encoded cleartexts of `handlesToOpen(id)`, in that order.
     * @param proof The key network's decryption proof.
     */
    function proveDuel(uint256 id, bytes calldata cleartexts, bytes calldata proof) external;

    /**
     * @notice Returns the public facts about a table.
     * @param id The table.
     * @return The table's public facts.
     */
    function tableInfo(uint256 id) external view returns (TableInfo memory);

    /**
     * @notice The table `player` is at that is not finished (Filling, Playing or Settling), or 0.
     * @param player The account.
     * @return The table id, or 0.
     */
    function tableOf(address player) external view returns (uint256);

    /**
     * @notice The last table `player` sat at, finished or not, or 0.
     * @param player The account.
     * @return The table id, or 0.
     */
    function lastTableOf(address player) external view returns (uint256);

    /**
     * @notice Returns the handle of a seat's number.
     * @param id The table.
     * @param seat The seat.
     * @return The handle, or zero before the deal.
     */
    function numberHandle(uint256 id, uint8 seat) external view returns (bytes32);

    /**
     * @notice Returns the handle of a seat's sealed STAY flag in a lap.
     * @param id The table.
     * @param lap The lap, 0 to 2.
     * @param seat The seat.
     * @return The handle, or zero if the seat did not play in that lap.
     */
    function stayHandle(uint256 id, uint8 lap, uint8 seat) external view returns (bytes32);

    /**
     * @notice Returns the handle of a seat's sealed lap-2 call.
     * @param id The table.
     * @param seat The seat.
     * @return The handle, or zero if the seat did not play in lap 2.
     */
    function callHandle(uint256 id, uint8 seat) external view returns (bytes32);

    /**
     * @notice Returns the handle of a seat's glance answer.
     * @param id The table.
     * @param seat The seat.
     * @return The handle, or zero if the seat did not glance.
     */
    function glanceHandle(uint256 id, uint8 seat) external view returns (bytes32);

    /**
     * @notice Returns the handle of a seat's encrypted "escrow moved" bit.
     * @param id The table.
     * @param seat The seat.
     * @return The handle, or zero on party tables.
     */
    function fundedHandle(uint256 id, uint8 seat) external view returns (bytes32);

    /**
     * @notice Returns the handle of the encrypted amount owed to a seat.
     * @param id The table.
     * @param seat The seat.
     * @return The handle, or zero before the deal.
     */
    function owedHandle(uint256 id, uint8 seat) external view returns (bytes32);

    /**
     * @notice The handles `settle` opened, in the order `proveDuel` decodes them (docs/DUEL.md).
     * @param id The table.
     * @return handles The opened handles.
     */
    function handlesToOpen(uint256 id) external view returns (bytes32[] memory handles);

    /**
     * @notice Returns the number of tables ever opened. Ids run from 1 to this value.
     * @return The count.
     */
    function tableCount() external view returns (uint256);

    /**
     * @notice Returns the table's constants.
     * @return The constants of docs/DUEL.md.
     */
    function rules() external pure returns (Constants memory);
}
