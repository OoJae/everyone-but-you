// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title IMintableERC20
 * @notice The part of the Sepolia USDT mock the faucet relies on: an ERC-20 anyone may mint.
 */
interface IMintableERC20 is IERC20 {
    /**
     * @notice Mints tokens out of thin air. The USDT mock reverts above 1,000,000 whole tokens per call.
     * @param to The account that receives the tokens.
     * @param amount The amount in token units.
     */
    function mint(address to, uint256 amount) external;
}
