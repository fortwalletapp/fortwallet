// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface ISaleToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: a direct sale
/// @notice An address that holds tokens and gives them for the coin of the network, at one price. Someone sends coins here from their own wallet, with no
///   website and no permission: the tokens come back to that wallet in the same transaction. What is above the maximum of one wallet, or above what is
///   left, is given back in coins, in the same transaction too. When nothing can be given, the payment is refused and the coins never leave.
///   The price, the maximum and the dates are written on the first day and never change: to sell at another price, one opens another sale.
///   Of each payment, 0.5 % goes to Fort Wallet and the rest to the seller, in the same transaction. The buyer pays nothing more for it.
///   The person who opened it can close it at any time, and takes back what was not sold. Nobody else has any power here, not even Fort Wallet.
///   Send from your own wallet only: from an exchange, the tokens would go to the exchange. And only the coin of the network: another token that is sent
///   here buys nothing, and only the person who opened the sale can send it back.
/// @dev Made by FortSales, below, which writes the terms (start) and puts the tokens in. What is for sale is what this address holds: more tokens can be
///   added by sending them here. A token that keeps a part of each transfer cannot be sold here: what arrives is measured, on both sides.
///   Reviewed by Fort Wallet's own tools, not by an independent company.
contract FortSale {
    struct Terms {
        address token; // what is sold
        uint40 from; // not before. 0: at once
        uint40 until; // not after. 0: until it is sold or closed
        address payee; // who receives the coins
        uint128 gives; // so many units of the token...
        uint128 asks; // ...for so many wei: the two together are the price
        uint128 most; // what one wallet can buy in all. 0: no maximum
        uint128 need; // what a wallet must already hold of the token to buy here. 0: open to all
    }

    uint256 public constant PART = 50; // 0.5 % of what the seller receives, in ten-thousandths
    address public immutable till; // where it goes: written in the model that every sale copies, for good

    address public owner; // who opened it
    bool public closed; // for good
    uint8 internal busy;
    uint64 public buyers; // wallets that bought at least once
    Terms internal t;
    uint256 public sold; // units of the token that left
    uint256 public raised; // wei that were kept for them, before the 0.5 %
    mapping(address => uint256) public bought;

    event Bought(address indexed who, uint256 amount, uint256 paid);
    event Closed(uint256 unsold);

    error Reentered();
    error NotAllowed();
    error SaleClosed();
    error NotYet();
    error Over();
    error SoldOut();
    error Enough(); // this wallet has its maximum
    error NotHolder(); // this sale is for those who already hold some
    error TooLittle(); // not even one unit of the token
    error TransferFailed();

    modifier alone() {
        if (busy != 1) revert Reentered();
        busy = 2;
        _;
        busy = 1;
    }

    /// @dev The model that every sale copies: closed for good.
    constructor(address till_) {
        till = till_;
        closed = true;
    }

    /// @dev Once, by the contract that made this one, in the transaction that made it.
    function start(address owner_, Terms calldata terms_) external {
        if (busy != 0 || closed) revert NotAllowed();
        busy = 1;
        owner = owner_;
        t = terms_;
    }

    // ---------------------------------------------------------------- buy

    /// @notice Send coins to this address, and the tokens come back to the same wallet.
    receive() external payable alone {
        Terms memory p = t;
        if (closed) revert SaleClosed();
        if (block.timestamp < p.from) revert NotYet();
        if (p.until != 0 && block.timestamp >= p.until) revert Over();
        uint256 had = ISaleToken(p.token).balanceOf(msg.sender);
        if (had < p.need) revert NotHolder();
        (uint256 amount, uint256 cost) = _quote(p, msg.sender, msg.value);
        if (amount == 0) {
            if (left() == 0) revert SoldOut();
            if (p.most != 0 && bought[msg.sender] >= p.most) revert Enough();
            revert TooLittle();
        }
        if (bought[msg.sender] == 0) ++buyers;
        bought[msg.sender] += amount;
        sold += amount;
        raised += cost;
        emit Bought(msg.sender, amount, cost);
        if (!_call(p.token, abi.encodeCall(ISaleToken.transfer, (msg.sender, amount)))) revert TransferFailed();
        if (ISaleToken(p.token).balanceOf(msg.sender) < had + amount) revert TransferFailed();
        // the coins go to the seller at once, but for our 0.5 %. A wallet that refuses them, or asks for much work, does not stop the sale: they wait here
        // for collect(). What our own address would refuse goes to the seller the same way
        uint256 part = (cost * PART) / 10_000;
        _send(p.payee, cost - part, 60_000);
        _send(till, part, 60_000);
        if (msg.value > cost && !_send(msg.sender, msg.value - cost, gasleft())) revert TransferFailed();
    }

    /// @notice What this wallet would receive for so many wei, and what would be kept of them. The rest would come back.
    function quote(address who, uint256 value) external view returns (uint256 amount, uint256 cost) {
        Terms memory p = t;
        if (closed || block.timestamp < p.from || (p.until != 0 && block.timestamp >= p.until) || ISaleToken(p.token).balanceOf(who) < p.need) return (0, 0);
        return _quote(p, who, value);
    }

    function _quote(Terms memory p, address who, uint256 value) internal view returns (uint256 amount, uint256 cost) {
        if (value > type(uint128).max) return (0, 0); // more coins than any network has
        amount = (value * p.gives) / p.asks;
        uint256 here = left();
        if (amount > here) amount = here;
        if (p.most != 0) {
            uint256 room = p.most - bought[who];
            if (amount > room) amount = room;
        }
        // never more than the price of what is given, rounded up by one wei at most: a payment that falls between two units gets its change back too
        cost = (amount * p.asks + p.gives - 1) / p.gives;
    }

    /// @notice What is still for sale.
    function left() public view returns (uint256) {
        return ISaleToken(t.token).balanceOf(address(this));
    }

    function terms() external view returns (Terms memory) {
        return t;
    }

    // ---------------------------------------------------------------- the seller

    /// @notice Ends the sale for good. What was not sold goes back to the person who opened it. A token that refuses to move at this moment does not stop
    ///   the end of the sale: it waits here, and rescue() takes it out later, by parts if it must.
    function close() external alone {
        if (msg.sender != owner) revert NotAllowed();
        if (closed) revert SaleClosed();
        closed = true;
        uint256 unsold = left();
        emit Closed(unsold);
        if (unsold != 0) _call(t.token, abi.encodeCall(ISaleToken.transfer, (owner, unsold)));
        _send(t.payee, address(this).balance, gasleft());
    }

    /// @notice Coins that the seller's wallet did not accept in time: anyone may ask, they always go to the wallet written on the first day.
    function collect() external alone {
        if (!_send(t.payee, address(this).balance, gasleft())) revert TransferFailed();
    }

    /// @notice Another token that was sent here by mistake, or this one once the sale is closed: back to the person who opened it.
    function rescue(address token, uint256 amount) external alone {
        if (msg.sender != owner || (token == t.token && !closed)) revert NotAllowed();
        if (!_call(token, abi.encodeCall(ISaleToken.transfer, (owner, amount)))) revert TransferFailed();
    }

    // ---------------------------------------------------------------- moves

    /// @dev Tokens that answer nothing (USDT) are fine; an answer that is not "true" is a refusal.
    function _call(address token, bytes memory data) internal returns (bool) {
        (bool ok, bytes memory out) = token.call(data);
        return ok && token.code.length != 0 && (out.length == 0 || (out.length >= 32 && abi.decode(out, (uint256)) == 1));
    }

    /// @dev What the other side answers is not read: it could be made long on purpose.
    function _send(address to, uint256 value, uint256 gas_) internal returns (bool ok) {
        if (value == 0) return true;
        assembly ("memory-safe") {
            ok := call(gas_, to, value, 0, 0, 0, 0)
        }
    }
}

/// @title Fort Wallet: where direct sales are opened
/// @notice Makes one address for each sale and puts the tokens in it. Keeps nothing, and has no power over the sales afterwards. What a site asks for its
///   own page can be paid with the same signature: the coins that come with the call go straight to the address that is named.
contract FortSales {
    uint256 public constant LONGEST = 3660 days; // a date in milliseconds instead of seconds
    address public immutable till; // where 0.5 % of every payment goes, for all the sales opened here
    address public immutable model;
    mapping(address => bool) public made; // the sales that were opened here
    mapping(address => uint256) public count; // how many each person opened

    event Opened(address indexed sale, address indexed token, address indexed owner, uint256 index, uint256 amount, FortSale.Terms terms);
    event Paid(address indexed sale, address indexed to, uint256 amount);

    error BadTerms();
    error BadDate();
    error NotPaid();
    error TransferFailed(); // the tokens did not arrive, or not all of them

    constructor(address till_) {
        if (till_ == address(0)) revert BadTerms();
        till = till_;
        model = address(new FortSale(till_));
    }

    /// @notice Opens a sale of `amount` units. This contract must be allowed to move them: they only ever move out of the account that calls.
    /// @return sale the address to which people send their coins
    function open(FortSale.Terms calldata terms, uint256 amount, address payTo) external payable returns (address sale) {
        if (terms.token.code.length == 0 || terms.payee == address(0) || terms.payee == terms.token || terms.payee == address(this)) revert BadTerms();
        if (terms.gives == 0 || terms.asks == 0 || amount == 0 || amount > type(uint128).max) revert BadTerms();
        if (terms.from > block.timestamp + LONGEST || (terms.until != 0 && (terms.until <= block.timestamp || terms.until <= terms.from || terms.until > block.timestamp + LONGEST))) revert BadDate();
        uint256 index = count[msg.sender]++;
        sale = _make(index, terms, amount);
        if (terms.payee == sale) revert BadTerms();
        made[sale] = true;
        FortSale(payable(sale)).start(msg.sender, terms);
        emit Opened(sale, terms.token, msg.sender, index, amount, terms);
        uint256 had = ISaleToken(terms.token).balanceOf(sale);
        (bool ok, bytes memory out) = terms.token.call(abi.encodeCall(ISaleToken.transferFrom, (msg.sender, sale, amount)));
        if (!ok || !(out.length == 0 || (out.length >= 32 && abi.decode(out, (uint256)) == 1))) revert TransferFailed();
        if (ISaleToken(terms.token).balanceOf(sale) != had + amount) revert TransferFailed();
        if (msg.value == 0) return sale;
        if (payTo == address(0)) revert NotPaid();
        emit Paid(sale, payTo, msg.value);
        (ok,) = payTo.call{value: msg.value}("");
        if (!ok) revert NotPaid();
    }

    /// @notice Somebody sent coins to the address of a sale, but on another network, where this sale was never opened. On that network, the person who opened the
    ///   sale makes the same address here, with the same terms, and receives these coins, to give them back. Nobody else can: the address holds who opened it.
    ///   Tokens that were sent there the same way: rescue(), on the address that this returns.
    function recover(uint256 index, FortSale.Terms calldata terms, uint256 amount) external returns (address sale) {
        sale = _make(index, terms, amount);
        FortSale.Terms memory mine = terms;
        mine.payee = msg.sender; // the wallet of the terms may be a contract that is not on this network
        FortSale(payable(sale)).start(msg.sender, mine);
        FortSale(payable(sale)).collect();
    }

    /// @dev The address depends on who asks, on their number and on every term: it can never mean another sale. Its code is the forty-five bytes of a minimal
    ///   proxy (EIP-1167), so that every explorer recognises the contract behind it. An address that is already there stops everything.
    function _make(uint256 index, FortSale.Terms calldata terms, uint256 amount) internal returns (address sale) {
        bytes32 salt = keccak256(abi.encode(msg.sender, index, terms, amount));
        address model_ = model;
        assembly ("memory-safe") {
            mstore(0x00, or(shr(0xe8, shl(0x60, model_)), 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000))
            mstore(0x20, or(shl(0x78, model_), 0x5af43d82803e903d91602b57fd5bf3))
            sale := create2(0, 0x09, 0x37, salt)
        }
        if (sale == address(0)) revert BadTerms();
    }
}
