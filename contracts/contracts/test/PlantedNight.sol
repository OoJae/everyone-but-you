// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {IChipLedger} from "../interfaces/IChipLedger.sol";
import {Night} from "../Night.sol";

/**
 * @title PlantedNight
 * @notice Test-only. The real {Night} with one difference: the tests may plant the values it draws, so that
 * every row of the room table can be played through the encrypted contract on purpose instead of waiting
 * for the dice. With nothing planted it draws exactly as {Night} does.
 * @dev A planted value is `rand & 0 + value`: an encryption of `value` under a fresh handle. A trivial
 * encryption would do the arithmetic just as well, but its handle depends on the value only, so two planted
 * values that happen to be equal would share a handle and an access list.
 */
contract PlantedNight is Night {
    uint8[] private _planted;
    uint256 private _next;

    /// @notice A planted value does not fit the range it is drawn for.
    error PlantedOutOfRange(uint8 value, uint8 range);

    /**
     * @notice Creates the harness on a chip ledger.
     * @param ledger_ The chip bank.
     */
    constructor(IChipLedger ledger_) Night(ledger_) {}

    /**
     * @notice Queues values for the next draws, in draw order: the number on `enter`, then for each room
     * dealt ghost A, ghost B, coin A, coin B.
     * @param values The values, replacing anything still queued.
     */
    function plant(uint8[] calldata values) external {
        _planted = values;
        _next = 0;
    }

    /**
     * @notice How many planted values have not been drawn yet.
     * @return The count.
     */
    function plantedLeft() external view returns (uint256) {
        return _planted.length - _next;
    }

    /// @dev Draws the next planted value, or a real random one when nothing is planted.
    function _draw(uint8 range) internal override returns (euint8) {
        if (_next == _planted.length) return super._draw(range);

        uint8 value = _planted[_next];
        ++_next;
        require(value < range, PlantedOutOfRange(value, range));
        return FHE.add(FHE.and(FHE.randEuint8(range), uint8(0)), value);
    }
}
