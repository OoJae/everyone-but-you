// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {externalEbool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";

/**
 * @title INight
 * @notice The Night: one player against the house's ghosts, three rooms. The player wears a number that no
 * account can decrypt until the night is over. The rules are in docs/RULES.md and the design in
 * docs/ARCHITECTURE.md.
 * @dev Night ids start at 1; 0 means "no night". Every night is one `enter` and three `act` calls (or fewer
 * if it expires), and every call performs the same operations whatever the encrypted values are.
 *
 * Handles in events and views are ciphertext handles as `bytes32`. Per room the player may decrypt the two
 * ghost numbers and the two bolt flags as soon as the room is dealt, and the room result once they have acted.
 */
interface INight {
    /**
     * @notice Public facts about a night.
     * @param player The account playing it.
     * @param dealt Rooms dealt so far, 1 to 3.
     * @param acted Rooms the player has acted in, 0 to 3.
     * @param lastActionAt Timestamp of the last `enter`, `act` or `expire`.
     * @param finished True once the night is settled and every hidden value is publicly decryptable.
     * @param expired True if the night was finished by `expire`.
     * @param proven True once `proveNight` has checked the opened values onchain.
     * @param owed Chips credited to the player, in the clear. Meaningful only when `proven`.
     * @param funded Whether the escrow actually moved, in the clear. Meaningful only when `proven`.
     */
    struct NightInfo {
        address player;
        uint8 dealt;
        uint8 acted;
        uint40 lastActionAt;
        bool finished;
        bool expired;
        bool proven;
        uint8 owed;
        bool funded;
    }

    /**
     * @notice A night began. The escrow was requested and the number drawn.
     * @param id The night.
     * @param player The account playing it.
     * @param number Handle of the player's number. No account may decrypt it until the night is finished.
     */
    event NightOpened(uint256 indexed id, address indexed player, bytes32 number);

    /**
     * @notice A room was dealt. The player may decrypt all four handles.
     * @param id The night.
     * @param room The room, 0 to 2.
     * @param ghostA Handle of ghost A's number.
     * @param ghostB Handle of ghost B's number.
     * @param boltA Handle of whether ghost A bolted.
     * @param boltB Handle of whether ghost B bolted.
     */
    event RoomDealt(uint256 indexed id, uint8 room, bytes32 ghostA, bytes32 ghostB, bytes32 boltA, bytes32 boltB);

    /**
     * @notice The player acted in a room. The player may decrypt the result handle.
     * @param id The night.
     * @param room The room acted in, 0 to 2.
     * @param result Handle of the room result: 0 passed, 1 lost, 2 tied, 3 won.
     */
    event Acted(uint256 indexed id, uint8 room, bytes32 result);

    /**
     * @notice The night is settled: chips were paid through the ledger and every hidden value of the night
     * is now publicly decryptable (see `handlesToOpen`).
     * @param id The night.
     * @param player The account that played it.
     * @param expired True if the night was finished by `expire`.
     */
    event NightFinished(uint256 indexed id, address indexed player, bool expired);

    /**
     * @notice The key network's signatures over the opened values were checked onchain and the night
     * recomputed from them in plain Solidity matched the encrypted settlement.
     * @param id The night.
     * @param player The account that played it.
     * @param owed Chips credited to the player.
     * @param funded Whether the escrow actually moved.
     */
    event NightProven(uint256 indexed id, address indexed player, uint8 owed, bool funded);

    /// @notice The caller already has a night in progress.
    error NightInProgress(uint256 id);

    /// @notice The caller has no night in progress.
    error NoNightInProgress(address player);

    /// @notice No night has this id.
    error UnknownNight(uint256 id);

    /// @notice The night is already finished.
    error NightAlreadyFinished(uint256 id);

    /// @notice The night has not been idle long enough to expire. It may be expired from `at`.
    error NotExpiredYet(uint256 id, uint256 at);

    /// @notice The night is not finished, so its values are not open yet.
    error NightNotFinished(uint256 id);

    /// @notice The night was already proven.
    error NightAlreadyProven(uint256 id);

    /// @notice The opened values, replayed in plain Solidity, do not give the owed amount that was opened.
    error ReplayMismatch(uint256 id, uint8 opened, uint8 replayed);

    /**
     * @notice Starts a night for the caller: escrows `ESCROW` chips through the ledger, draws the caller's
     * number and deals room 0. One night in progress per account.
     * @return id The new night.
     */
    function enter() external returns (uint256 id);

    /**
     * @notice Acts in the current room of the caller's night in progress: resolves the room on the sealed
     * choice and deals the next room. In the last room it also scores the call, pays the player through the
     * ledger and opens every hidden value of the night.
     * @param stay Encrypted true for STAY, false for PASS.
     * @param call Encrypted call, raw 0 to 63. Only the call sent with the last room scores.
     * @param proof The input proof covering both values.
     */
    function act(externalEbool stay, externalEuint8 call, bytes calldata proof) external;

    /**
     * @notice Finishes a night that has been idle for `EXPIRY` seconds. Anyone may call it. The current room
     * counts as a PASS, rooms not yet dealt count as a PASS against nobody, and the missing call scores as a
     * miss (`-CALL_FEE`).
     * @param id The night.
     */
    function expire(uint256 id) external;

    /**
     * @notice Checks the key network's signatures over a finished night's opened values, replays the night
     * from them in plain Solidity and records the result. Anyone may call it.
     * @param id The night.
     * @param cleartexts The ABI-encoded cleartexts of `handlesToOpen(id)`, in that order.
     * @param proof The key network's decryption proof.
     */
    function proveNight(uint256 id, bytes calldata cleartexts, bytes calldata proof) external;

    /**
     * @notice Returns the caller-independent facts about a night.
     * @param id The night.
     * @return The night's public facts.
     */
    function nightInfo(uint256 id) external view returns (NightInfo memory);

    /**
     * @notice Returns the night an account has in progress.
     * @param player The account.
     * @return The night id, or 0 if none.
     */
    function nightInProgress(address player) external view returns (uint256);

    /**
     * @notice Returns the most recent night an account entered, finished or not.
     * @param player The account.
     * @return The night id, or 0 if none.
     */
    function lastNightOf(address player) external view returns (uint256);

    /**
     * @notice Returns the handle of a night's number.
     * @param id The night.
     * @return The handle. No account is on its access list while the night is in progress.
     */
    function numberHandle(uint256 id) external view returns (bytes32);

    /**
     * @notice Returns the handles of one room the player may decrypt.
     * @param id The night.
     * @param room The room, 0 to 2.
     * @return ghostA Ghost A's number.
     * @return ghostB Ghost B's number.
     * @return boltA Whether ghost A bolted.
     * @return boltB Whether ghost B bolted.
     * @return result The room result, or zero if the player has not acted in the room.
     */
    function roomHandles(
        uint256 id,
        uint8 room
    ) external view returns (bytes32 ghostA, bytes32 ghostB, bytes32 boltA, bytes32 boltB, bytes32 result);

    /**
     * @notice Returns the 21 handles opened when a night finishes, in canonical order: the number, ghost A
     * and ghost B for rooms 0 to 2, coin A and coin B for rooms 0 to 2, the stay flag for rooms 0 to 2, the
     * call for rooms 0 to 2, the funded flag and the owed amount. Values for rooms that were never dealt or
     * never acted in open as zero, each under a handle of its own, and must be ignored: `dealt` and `acted`
     * in `nightInfo` say how many are real.
     * @param id The night.
     * @return handles The 21 handles.
     */
    function handlesToOpen(uint256 id) external view returns (bytes32[] memory handles);

    /**
     * @notice Returns the number of nights ever entered. Ids run from 1 to this value.
     * @return The count.
     */
    function nightCount() external view returns (uint256);
}
