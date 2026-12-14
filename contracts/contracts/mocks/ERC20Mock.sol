// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title ERC20Mock
 * @notice Local reproduction of the `ERC20Mock` base of the official Sepolia USDT mock
 * (0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0, verified source on eth-sepolia.blockscout.com).
 * @dev Anyone, including a contract, may mint. One call mints at most `MAX_MINT_AMOUNT_TOKENS` whole
 * tokens. There is no cap per address and no cap on the total supply.
 */
contract ERC20Mock is ERC20 {
    /// @notice The most whole tokens one {mint} call may create.
    uint256 public constant MAX_MINT_AMOUNT_TOKENS = 1_000_000;

    uint8 private immutable _decimals;

    /**
     * @notice A mint asked for more than the per-call maximum.
     * @param amount The amount requested, in token units.
     * @param maxAmount The per-call maximum, in token units.
     */
    error MintAmountExceedsMax(uint256 amount, uint256 maxAmount);

    /**
     * @notice Creates the token.
     * @param name_ The token name.
     * @param symbol_ The token symbol.
     * @param decimals_ The token decimals.
     */
    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _decimals = decimals_;
    }

    /**
     * @notice Mints tokens to any account. Open to everyone.
     * @param to The account that receives the tokens.
     * @param amount The amount in token units, at most `MAX_MINT_AMOUNT_TOKENS * 10 ** decimals()`.
     */
    function mint(address to, uint256 amount) external {
        uint256 maxMintAmount = MAX_MINT_AMOUNT_TOKENS * 10 ** decimals();
        if (amount > maxMintAmount) {
            revert MintAmountExceedsMax(amount, maxMintAmount);
        }
        _mint(to, amount);
    }

    /// @inheritdoc ERC20
    function decimals() public view virtual override returns (uint8) {
        return _decimals;
    }
}
