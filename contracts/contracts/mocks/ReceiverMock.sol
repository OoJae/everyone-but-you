// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";

/**
 * @title ReceiverMock
 * @notice Test-only transfer-and-call receiver that answers every callback with a fixed encrypted verdict,
 * to exercise the token's accept and refund paths.
 */
contract ReceiverMock is IERC7984Receiver, ZamaEthereumConfig {
    /// @notice The verdict this receiver gives to every transfer.
    bool public immutable accepts;

    /**
     * @notice The token called back.
     * @param operator The account that started the transfer.
     * @param from The account the tokens came from.
     * @param amount The encrypted amount received.
     * @param data The data passed along with the transfer.
     */
    event Received(address indexed operator, address indexed from, euint64 amount, bytes data);

    /**
     * @notice Creates a receiver with a fixed verdict.
     * @param accepts_ True to accept every transfer, false to have every transfer refunded.
     */
    constructor(bool accepts_) {
        accepts = accepts_;
    }

    /// @inheritdoc IERC7984Receiver
    function onConfidentialTransferReceived(
        address operator,
        address from,
        euint64 amount,
        bytes calldata data
    ) external override returns (ebool) {
        emit Received(operator, from, amount, data);

        ebool verdict = FHE.asEbool(accepts);
        FHE.allowTransient(verdict, msg.sender);
        return verdict;
    }
}
