// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title Smoke
 * @notice The smallest proof of the game's core claim: a player wears a number that another account can
 * decrypt and the wearer cannot. The access-control list is the only thing standing between the wearer
 * and the number.
 * @dev Known protocol property, which the game turns into a rule: any account on a handle's access list
 * can extend the list by calling the protocol's ACL contract directly. A reader can therefore show a
 * wearer their own number. Nothing here prevents it and the tests document it.
 */
contract Smoke is ZamaEthereumConfig {
    struct Proof {
        bool done;
        uint8 value;
    }

    /// @dev Numbers are uniform over [0, NUMBER_RANGE). The protocol only draws power-of-two ranges.
    uint8 private constant NUMBER_RANGE = 64;

    mapping(address wearer => euint8 number) private _numbers;
    mapping(address wearer => Proof proof) private _proofs;

    /**
     * @notice A number was drawn that its reader may decrypt and its wearer may not.
     * @param wearer The account the number belongs to.
     * @param reader The account allowed to decrypt it.
     * @param handle The ciphertext handle of the number.
     */
    event Drawn(address indexed wearer, address indexed reader, bytes32 handle);

    /**
     * @notice The key network's signatures over a wearer's number were verified onchain.
     * @param wearer The account the number belongs to.
     * @param value The number in the clear, between 0 and 63.
     */
    event Proven(address indexed wearer, uint8 value);

    /// @notice A wearer may not name themselves as the reader of their own number.
    error ReaderIsWearer();

    /**
     * @notice The account has not drawn a number.
     * @param wearer The account without a number.
     */
    error NothingDrawn(address wearer);

    /**
     * @notice Draws a fresh random number for the caller, replacing any earlier one.
     * @dev Decryption rights go to this contract (needed for any user decryption) and to `reader`.
     * The caller is deliberately left off the list.
     * @param reader The account allowed to decrypt the caller's number.
     */
    function draw(address reader) external {
        require(reader != msg.sender, ReaderIsWearer());

        euint8 number = FHE.randEuint8(NUMBER_RANGE);
        FHE.allowThis(number);
        FHE.allow(number, reader);

        _numbers[msg.sender] = number;
        delete _proofs[msg.sender];

        emit Drawn(msg.sender, reader, euint8.unwrap(number));
    }

    /// @notice Marks the caller's number as decryptable by anyone. This cannot be undone.
    function publish() external {
        euint8 number = _numbers[msg.sender];
        require(FHE.isInitialized(number), NothingDrawn(msg.sender));

        FHE.makePubliclyDecryptable(number);
    }

    /**
     * @notice Records the cleartext of a wearer's number once the key network has signed it.
     * @dev Reverts unless `proof` holds enough valid key-network signatures over exactly this handle and
     * these cleartexts. Signatures only exist for a published number.
     * @param wearer The account whose number is being proven.
     * @param cleartexts The ABI-encoded cleartext returned by the public decryption.
     * @param proof The decryption proof returned by the public decryption.
     */
    function prove(address wearer, bytes calldata cleartexts, bytes calldata proof) external {
        euint8 number = _numbers[wearer];
        require(FHE.isInitialized(number), NothingDrawn(wearer));

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint8.unwrap(number);
        FHE.checkSignatures(handles, cleartexts, proof);

        uint8 value = abi.decode(cleartexts, (uint8));
        _proofs[wearer] = Proof({done: true, value: value});

        emit Proven(wearer, value);
    }

    /**
     * @notice Returns the handle of a wearer's number.
     * @param wearer The account to look up.
     * @return The ciphertext handle, or zero if the account drew nothing.
     */
    function numberOf(address wearer) external view returns (bytes32) {
        return euint8.unwrap(_numbers[wearer]);
    }

    /**
     * @notice Returns whether a wearer's current number has been proven and, if so, its value.
     * @param wearer The account to look up.
     * @return done True once {prove} succeeded for the current number.
     * @return value The proven number, between 0 and 63. Zero while `done` is false.
     */
    function proven(address wearer) external view returns (bool done, uint8 value) {
        Proof storage proof = _proofs[wearer];
        return (proof.done, proof.value);
    }
}
