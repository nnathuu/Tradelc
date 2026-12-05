// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Token thử nghiệm dùng làm tài sản ký quỹ. KHÔNG có giá trị thật.
contract TestUSD is ERC20, Ownable {
    uint256 public constant FAUCET_AMOUNT = 10_000 * 10 ** 6;
    uint256 public constant FAUCET_MAX_BALANCE = 50_000 * 10 ** 6;

    constructor() ERC20("Test USD", "tUSD") Ownable(msg.sender) {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Ai cũng nhận được token test (giới hạn theo số dư để tránh lạm dụng)
    function faucet() external {
        require(balanceOf(msg.sender) < FAUCET_MAX_BALANCE, "Faucet: balance too high");
        _mint(msg.sender, FAUCET_AMOUNT);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}