// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
// Prettier keeps a single-name import on one line, however long the path.
// solhint-disable-next-line max-line-length
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";

/**
 * @title ConfidentialUSDTMock
 * @notice Local stand-in for the official Sepolia confidential USDT mock
 * (0x4E7B06D78965594eB5EF5414c357ca21E1554491, a proxy in front of `ConfidentialWrapper`).
 * @dev The deployed wrapper is an upgradeable port of OpenZeppelin confidential-contracts 0.5.3. Its
 * `ERC7984Utils`, `FHESafeMath`, `IERC7984` and `IERC7984Receiver` sources are byte-identical to that
 * release, so building on the same release reproduces what the game relies on:
 *
 * - `wrap` pulls the underlying at a rate of 1 (both tokens have 6 decimals) and mints the same amount;
 * - `unwrap` burns, marks the burnt amount publicly decryptable and returns a request id, and
 *   `finalizeUnwrap` releases the underlying against the key network's signatures;
 * - a confidential transfer above the sender's balance moves an encrypted zero instead of reverting;
 * - `confidentialTransferAndCall` hands the receiver the amount actually moved and refunds it when the
 *   receiver answers with an encrypted false.
 *
 * Mirrored on top of OpenZeppelin: the token metadata and the `Wrap` event the deployed wrapper emits.
 *
 * Left out because the game never touches them: upgradeability, ownership, the pause switch, the deny
 * lists and the observer set. The ERC-1363 entry point is inherited unchanged and is unreachable here,
 * since the USDT mock is a plain ERC-20.
 */
contract ConfidentialUSDTMock is ERC7984ERC20Wrapper, ZamaEthereumConfig {
    string private constant _NAME = "Confidential USDT (Mock)";
    string private constant _SYMBOL = "cUSDTMock";
    string private constant _CONTRACT_URI =
        "data:application/json;utf8,"
        '{"name":"Confidential USDT (Mock)","symbol":"cUSDTMock",'
        '"description":"Confidential wrapper of USDT (Mock) shielding it into a confidential token"}';

    /**
     * @notice Underlying tokens were wrapped.
     * @param to The account that received the confidential tokens.
     * @param roundedAmount The amount of underlying taken, in token units.
     * @param encryptedWrappedAmount The encrypted amount minted.
     */
    event Wrap(address indexed to, uint256 roundedAmount, euint64 encryptedWrappedAmount);

    /**
     * @notice Creates the wrapper with the deployed token's name, symbol and contract URI.
     * @param underlying_ The ERC-20 to wrap.
     */
    constructor(IERC20 underlying_) ERC7984(_NAME, _SYMBOL, _CONTRACT_URI) ERC7984ERC20Wrapper(underlying_) {}

    /// @inheritdoc ERC7984ERC20Wrapper
    function wrap(address to, uint256 amount) public override returns (euint64) {
        euint64 wrappedAmountSent = super.wrap(to, amount);
        emit Wrap(to, amount - (amount % rate()), wrappedAmountSent);
        return wrappedAmountSent;
    }
}
