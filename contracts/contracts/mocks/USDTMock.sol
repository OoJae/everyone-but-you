// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Mock} from "./ERC20Mock.sol";

/**
 * @title USDTMock
 * @notice Local reproduction of the official Sepolia USDT mock
 * (0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0): 6 decimals, freely mintable, and the real USDT's
 * approve quirk, where a non-zero allowance must be reset to zero before it can be changed.
 */
contract USDTMock is ERC20Mock {
    /// @notice Creates the token with the deployed mock's name, symbol and decimals.
    constructor() ERC20Mock("Tether USD (Mock)", "USDTMock", 6) {}

    /**
     * @inheritdoc ERC20
     * @dev Reverts without a reason, exactly like the deployed mock, when changing a non-zero allowance.
     */
    function approve(address spender, uint256 value) public override returns (bool) {
        // solhint-disable-next-line gas-custom-errors, reason-string
        require(!(value != 0 && allowance(msg.sender, spender) != 0));
        return super.approve(spender, value);
    }
}
