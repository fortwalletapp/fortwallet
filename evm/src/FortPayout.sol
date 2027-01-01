// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IPayoutToken {
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: many payments in one transaction, each list once
/// @notice Moves a token from the account that calls to the people of its list, all of them or none. It never holds money, has no owner and no setting.
/// @dev An approval given to this contract is of no use to anybody else: money only ever leaves the account that calls. A list is known by its number:
///   the same account cannot pay the same number twice, so a payment that seemed lost can be sent again without fear.
contract FortPayout {
    uint256 public constant MOST = 200;
    /// payer => number of the list => what was paid
    mapping(address => mapping(bytes32 => uint256)) public paid;

    event PaidOut(address indexed payer, bytes32 indexed id, address indexed token, uint256 amount, uint256 people);

    error AlreadyPaid();
    error BadList();
    error NotPaid(address to); // this one could not be paid: nobody was

    function pay(bytes32 id, address token, address[] calldata to, uint256[] calldata amounts) external returns (uint256 sum) {
        uint256 n = to.length;
        if (n == 0 || n > MOST || n != amounts.length || token.code.length == 0) revert BadList();
        if (paid[msg.sender][id] != 0) revert AlreadyPaid();
        for (uint256 i; i < n; i++) {
            if (to[i] == address(0) || amounts[i] == 0) revert BadList();
            sum += amounts[i];
        }
        paid[msg.sender][id] = sum;
        for (uint256 i; i < n; i++) {
            (bool ok, bytes memory answer) = token.call(abi.encodeCall(IPayoutToken.transferFrom, (msg.sender, to[i], amounts[i])));
            if (!ok || (answer.length != 0 && (answer.length < 32 || abi.decode(answer, (uint256)) != 1))) revert NotPaid(to[i]);
        }
        emit PaidOut(msg.sender, id, token, sum, n);
    }
}
