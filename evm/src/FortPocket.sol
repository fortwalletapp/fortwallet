// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IPocketToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: a shared pocket
/// @notice Someone puts money here and names, once and for all, the wallets that may come and take some of it, each one up to
///   its own maximum. The first to come is the first served: a pocket may hold less than all the maximums together.
///   Money leaves in three ways, and no other:
///   1. to a wallet of the list, within its maximum;
///   2. back to the person who opened the pocket, from the date written here on the day it was opened;
///   3. for the network fee of a wallet that takes its money. A blockchain does not let a contract send a transaction by itself.
///      So the wallet signs a request, for free. Anybody can send it to the network. The pocket pays that fee back in the same
///      transaction: the amount and the address that receives it are in the request, signed by the wallet, and all the fees of
///      one wallet together stay below `feeMost`. At worst, a wallet costs its maximum plus `feeMost`.
///   A wallet can also come by itself with take(), and pay its own fee: nobody can prevent it.
///   No administrator, no pause, no upgrade. Fort Wallet has no power here, and cannot take or block this money.
/// @dev One token per pocket, plain ones only: with a fee on transfer, a wallet would receive a little less than it asked for.
///   Everything here is public, as always on a blockchain: the list, the maximums, who took what.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortPocket {
    struct Wallet {
        uint128 most; // what it can take in all
        uint128 taken; // what it took so far
        uint128 fees; // what the pocket paid for its network fees
        uint64 count; // the number of its next signed request: each one works once
    }

    uint256 public constant MOST_WALLETS = 200;
    uint256 public constant LONGEST = 5 * 366 days; // a date typed by mistake does not lock the money for ever
    bytes32 internal constant TAKE_TYPE = keccak256("Take(address wallet,uint256 amount,uint256 fee,address feeTo,uint256 count,uint256 deadline)");

    address public immutable owner; // the person who opened it
    address public immutable token; // address(0): the network's coin
    uint64 public immutable backFrom; // from then on, the owner can take back what is left. 0: at any time
    uint128 public immutable feeMost; // the most that the pocket pays in network fees for each wallet, in all
    uint256 internal immutable CHAIN;
    bytes32 internal immutable DOMAIN;
    uint256 internal locked = 1;

    mapping(address => Wallet) public wallets;

    event Taken(address indexed wallet, uint256 amount, uint256 fee, address feeTo);
    event TakenBack(uint256 amount);
    event Added(address indexed from, uint256 amount);

    error Reentered();
    error NotAllowed(); // only the owner can do this
    error NotOnTheList();
    error BadList();
    error BadDate();
    error BadAmount();
    error OverMaximum();
    error FeeTooHigh();
    error BadSignature();
    error TooLate(); // this request is too old
    error TooEarly();
    error WrongMoney(); // this pocket holds something else
    error TransferFailed();

    modifier lock() {
        if (locked != 1) revert Reentered();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address owner_, address token_, uint64 backFrom_, uint128 feeMost_, address[] memory list, uint128[] memory most) payable {
        if (token_ != address(0) && msg.value != 0) revert WrongMoney();
        if (backFrom_ > block.timestamp + LONGEST) revert BadDate();
        if (list.length == 0 || list.length > MOST_WALLETS || list.length != most.length) revert BadList();
        for (uint256 i; i < list.length; i++) {
            address a = list[i];
            // each wallet once, with a maximum
            if (a == address(0) || a == address(this) || a == token_ || most[i] == 0 || wallets[a].most != 0) revert BadList();
            wallets[a].most = most[i];
        }
        owner = owner_;
        token = token_;
        backFrom = backFrom_;
        feeMost = feeMost_;
        CHAIN = block.chainid;
        DOMAIN = _domain();
    }

    // ------------------------------------------------------------------ taking money

    /// @notice A wallet of the list takes money, and pays the network fee itself.
    function take(uint256 amount) external lock {
        _count(msg.sender, amount);
        emit Taken(msg.sender, amount, 0, address(0));
        _pay(token, msg.sender, amount);
    }

    /// @notice The same, for a wallet that signed a request: anybody can send it, and the pocket pays `fee` to `feeTo` for that.
    function takeFor(address wallet, uint256 amount, uint256 fee, address feeTo, uint256 deadline, bytes calldata signature) external lock {
        Wallet storage w = wallets[wallet];
        if (w.most == 0) revert NotOnTheList();
        if (block.timestamp > deadline) revert TooLate();
        if (_signer(keccak256(abi.encode(TAKE_TYPE, wallet, amount, fee, feeTo, uint256(w.count), deadline)), signature) != wallet) revert BadSignature();
        w.count += 1;
        if (fee > feeMost - w.fees) revert FeeTooHigh();
        w.fees += uint128(fee);
        _count(wallet, amount);
        emit Taken(wallet, amount, fee, feeTo);
        _pay(token, wallet, amount);
        if (fee != 0) _pay(token, feeTo, fee);
    }

    // ------------------------------------------------------------------ the person who opened it

    /// @notice Takes back what is left, or a part of it: all of it when `amount` is more than what is here.
    function takeBack(uint256 amount) external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (block.timestamp < backFrom) revert TooEarly();
        uint256 here = held();
        if (amount > here) amount = here;
        if (amount == 0) revert BadAmount();
        emit TakenBack(amount);
        _pay(token, owner, amount);
    }

    /// @notice Something else than this pocket's money arrived here by mistake: its owner can always take it out.
    function takeOther(address other) external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (other == token) revert WrongMoney();
        uint256 here = other == address(0) ? address(this).balance : IPocketToken(other).balanceOf(address(this));
        if (here == 0) revert BadAmount();
        _pay(other, owner, here);
    }

    /// @notice Anybody can add coin to a pocket that holds coin. (Tokens: an ordinary transfer to this address.)
    receive() external payable {
        if (token != address(0)) revert WrongMoney();
        emit Added(msg.sender, msg.value);
    }

    // ------------------------------------------------------------------ reading

    /// @notice What is here now.
    function held() public view returns (uint256) {
        return token == address(0) ? address(this).balance : IPocketToken(token).balanceOf(address(this));
    }

    function walletsOf(address[] calldata list) external view returns (Wallet[] memory out) {
        out = new Wallet[](list.length);
        for (uint256 i; i < list.length; i++) out[i] = wallets[list[i]];
    }

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == CHAIN ? DOMAIN : _domain();
    }

    // ------------------------------------------------------------------ inside

    function _count(address wallet, uint256 amount) internal {
        Wallet storage w = wallets[wallet];
        if (w.most == 0) revert NotOnTheList();
        if (amount == 0) revert BadAmount();
        if (amount > w.most - w.taken) revert OverMaximum();
        w.taken += uint128(amount);
    }

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Fort Wallet pocket"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    /// address(0) when it is not a signature
    function _signer(bytes32 what, bytes calldata signature) internal view returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r = bytes32(signature[:32]);
        bytes32 s = bytes32(signature[32:64]);
        // only the low half of s: one request, one signature
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(keccak256(abi.encodePacked("\x19\x01", domainSeparator(), what)), uint8(signature[64]), r, s);
    }

    function _pay(address what, address to, uint256 amount) internal {
        bool ok;
        if (what == address(0)) {
            assembly {
                ok := call(gas(), to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
            }
        } else {
            bytes memory answer;
            (ok, answer) = what.call(abi.encodeCall(IPocketToken.transfer, (to, amount)));
            // tokens that answer nothing are accepted; "false", an error, or no contract at all are not
            if (ok) ok = answer.length == 0 ? what.code.length != 0 : abi.decode(answer, (bool));
        }
        if (!ok) revert TransferFailed();
    }
}

/// @title Fort Wallet: where shared pockets are made
/// @notice Makes one contract for each pocket, with its rules written in it for good. It never holds money, and nobody owns it.
/// @dev Tokens only ever move out of the account that calls, straight to the pocket it opens or to the address it names as `price.to`:
///   an approval given to this contract cannot be used by anybody else.
contract FortPockets {
    /// what the service that shows the pocket asks for opening it. The person who opens it signs all three
    struct Price {
        address token;
        uint256 amount;
        address to;
    }

    /// a pocket made here runs the code above, and nothing else
    mapping(address => bool) public made;

    event Opened(address indexed pocket, address indexed owner, address indexed token, uint256 amount, uint64 backFrom, uint128 feeMost, address[] wallets, uint128[] most);
    event Paid(address indexed pocket, address indexed token, address indexed to, uint256 amount);

    error BadToken();
    error NotPaid(); // the price, or the money of the pocket, did not come

    /// @notice Opens a pocket. Coin sent with this call goes into it; tokens are sent to it afterwards, by an ordinary transfer.
    /// @param salt any number: with the same one, a person cannot open two pockets by mistake
    function open(address token, uint64 backFrom, uint128 feeMost, address[] calldata wallets, uint128[] calldata most, bytes32 salt)
        external
        payable
        returns (address pocket)
    {
        pocket = _make(token, backFrom, feeMost, wallets, most, salt);
        emit Opened(pocket, msg.sender, token, msg.value, backFrom, feeMost, wallets, most);
    }

    /// @notice The same, all at once: the price is paid, the pocket is made and its tokens are put in it, or nothing happens at all.
    /// @param amount the tokens that go into the pocket. For a pocket of coin: 0, the coin comes with the call
    /// @param price paid in a token, never in coin. This contract must be allowed to move `price.amount`, and `amount`
    function openPaid(address token, uint64 backFrom, uint128 feeMost, address[] calldata wallets, uint128[] calldata most, bytes32 salt, uint256 amount, Price calldata price)
        external
        payable
        returns (address pocket)
    {
        pocket = _make(token, backFrom, feeMost, wallets, most, salt);
        emit Opened(pocket, msg.sender, token, msg.value + amount, backFrom, feeMost, wallets, most);
        emit Paid(pocket, price.token, price.to, price.amount);
        if (price.amount != 0) _pull(price.token, price.to, price.amount);
        if (amount != 0) {
            _pull(token, pocket, amount); // coin is not a token: this fails for a pocket of coin
            if (FortPocket(payable(pocket)).held() < amount) revert NotPaid(); // a token that keeps a part of each transfer
        }
    }

    function _make(address token, uint64 backFrom, uint128 feeMost, address[] calldata wallets, uint128[] calldata most, bytes32 salt) internal returns (address pocket) {
        if (token != address(0) && token.code.length == 0) revert BadToken();
        pocket = address(new FortPocket{salt: keccak256(abi.encode(msg.sender, salt)), value: msg.value}(msg.sender, token, backFrom, feeMost, wallets, most));
        made[pocket] = true;
    }

    /// always from the account that calls
    function _pull(address what, address to, uint256 amount) internal {
        (bool ok, bytes memory answer) = what.call(abi.encodeCall(IPocketToken.transferFrom, (msg.sender, to, amount)));
        if (ok) ok = answer.length == 0 ? what.code.length != 0 : abi.decode(answer, (bool));
        if (!ok) revert NotPaid();
    }
}
