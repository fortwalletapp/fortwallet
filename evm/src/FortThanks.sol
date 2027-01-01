// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IThanksToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: a sale for the people who use it
/// @notice Someone puts tokens here and writes one price. The people that the "guide" of the sale vouches for buy them with the coin of the network, each up to the same maximum.
///   What is written when the sale opens never changes: the token, the price, the maximum for each person, who receives the coins.
///   Tokens leave in two ways, and no other:
///   1. to a buyer, against the exact price;
///   2. back to the person who put them here, who can take the rest at any time: the sale is over then.
///   Coins never stay here: they go to the seller in the same transaction, less 0.5 % to the address `till`, written here on the day this contract was made.
///   The guide can only say "this wallet belongs to this person". It cannot change the price, or touch a token or a coin: if it lied, somebody would have several shares, and would pay for each
///   of them. The seller can change it, or stop it.
///   A person is a number that means nothing to anybody but the guide: somebody with ten wallets is still one person, and nobody can read here who they are.
/// @dev Plain tokens only: one that takes a fee when it moves is refused. Everything here is public. Reviewed by an AI, not by an independent company.
contract FortThanks {
    struct Sale {
        address owner; // who put the tokens, and receives the coins
        address token;
        address guide; // whose passes let somebody buy. address(0): nobody's, the sale is stopped
        uint32 people; // how many came
        uint128 price; // in wei, for 10^18 units of the token: one whole token when it has 18 decimals
        uint128 each; // the most that one person can buy, in all
        uint128 left; // what is still here
        uint128 sold;
    }

    uint256 public constant PART = 50; // 0.5 %, in ten-thousandths
    bytes32 internal constant PASS_TYPE = keccak256("Pass(uint256 sale,bytes32 person,address wallet,uint256 until)");

    address public immutable till;
    uint256 internal immutable CHAIN;
    bytes32 internal immutable DOMAIN;

    uint256 internal locked = 1;
    uint256 public sales; // the first one is number 1
    mapping(uint256 => Sale) internal _sale;
    /// @notice What a person has bought so far, in each sale
    mapping(uint256 => mapping(bytes32 => uint256)) public bought;

    event Opened(uint256 indexed sale, address indexed owner, address indexed token, uint256 amount, uint256 price, uint256 each);
    event Bought(uint256 indexed sale, bytes32 indexed person, address indexed wallet, uint256 amount, uint256 cost, uint256 part);
    event TakenBack(uint256 indexed sale, uint256 amount);
    event Guided(uint256 indexed sale, address guide);

    error Reentered();
    error NotAllowed(); // only the person who opened this sale can do this
    error NoSale();
    error BadNumbers();
    error BadToken(); // not a token, or one that does not arrive whole
    error BadPass(); // not signed by the guide, for this person and this wallet
    error TooLate(); // the pass is over
    error OverMaximum(); // this person would have more than the maximum
    error Empty(); // less than that is left
    error NotEnough(); // the coins sent do not pay for it
    error TransferFailed();

    modifier lock() {
        if (locked != 1) revert Reentered();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address till_) {
        if (till_ == address(0)) revert NotAllowed();
        till = till_;
        CHAIN = block.chainid;
        DOMAIN = _domain();
    }

    // ------------------------------------------------------------------ opening

    /// @notice Takes `amount` tokens from the caller, who must have allowed exactly that before, and offers them at this price.
    function open(address token, uint128 amount, uint128 price, uint128 each, address guide) external lock returns (uint256 id) {
        if (token.code.length == 0) revert BadToken();
        if (amount == 0 || price == 0 || each == 0) revert BadNumbers();
        id = ++sales;
        Sale storage s = _sale[id];
        s.owner = msg.sender;
        s.token = token;
        s.guide = guide;
        s.price = price;
        s.each = each;
        s.left = amount;
        emit Opened(id, msg.sender, token, amount, price, each);
        if (guide != address(0)) emit Guided(id, guide);
        uint256 had = IThanksToken(token).balanceOf(address(this));
        if (!_call(token, abi.encodeCall(IThanksToken.transferFrom, (msg.sender, address(this), amount)))) revert TransferFailed();
        if (IThanksToken(token).balanceOf(address(this)) != had + amount) revert BadToken();
    }

    // ------------------------------------------------------------------ buying

    /// @notice Buys `amount` tokens for the wallet that sends this transaction. The pass says that it belongs to `person`. Coins sent in excess come back at once.
    function buy(uint256 id, bytes32 person, uint256 amount, uint256 until, bytes calldata pass) external payable lock {
        Sale storage s = _sale[id];
        address owner = s.owner;
        if (owner == address(0)) revert NoSale();
        if (block.timestamp > until) revert TooLate();
        address guide = s.guide;
        if (guide == address(0) || person == 0 || _signer(keccak256(abi.encode(PASS_TYPE, id, person, msg.sender, until)), pass) != guide) revert BadPass();
        if (amount == 0) revert BadNumbers();
        uint256 had = bought[id][person];
        if (amount > s.each - had) revert OverMaximum(); // had is never more than each
        if (amount > s.left) revert Empty();
        uint256 cost = costOf(id, amount);
        if (msg.value < cost) revert NotEnough();
        if (had == 0) s.people += 1;
        bought[id][person] = had + amount;
        s.left -= uint128(amount);
        s.sold += uint128(amount);
        if (!_call(s.token, abi.encodeCall(IThanksToken.transfer, (msg.sender, amount)))) revert TransferFailed();
        uint256 part = (cost * PART) / 10_000;
        // our part never stops anybody: when it cannot be paid, the seller has it too
        if (part != 0) {
            (bool paid,) = till.call{value: part, gas: 60_000}("");
            if (!paid) part = 0;
        }
        emit Bought(id, person, msg.sender, amount, cost, part);
        _pay(owner, cost - part);
        if (msg.value != cost) _pay(msg.sender, msg.value - cost);
    }

    // ------------------------------------------------------------------ the seller

    /// @notice Another guide from now on: the passes of the one before stop working. address(0) stops the sale.
    function setGuide(uint256 id, address guide) external {
        if (msg.sender != _sale[id].owner) revert NotAllowed();
        _sale[id].guide = guide;
        emit Guided(id, guide);
    }

    /// @notice What nobody bought goes back to the seller. The sale is over then.
    function takeBack(uint256 id) external lock {
        Sale storage s = _sale[id];
        if (msg.sender != s.owner) revert NotAllowed();
        uint256 amount = s.left;
        if (amount == 0) revert Empty();
        s.left = 0;
        s.guide = address(0);
        emit TakenBack(id, amount);
        if (!_call(s.token, abi.encodeCall(IThanksToken.transfer, (msg.sender, amount)))) revert TransferFailed();
    }

    // ------------------------------------------------------------------ reading

    /// @notice What so many tokens cost, in wei, rounded up to the next one.
    function costOf(uint256 id, uint256 amount) public view returns (uint256) {
        uint256 x = amount * _sale[id].price;
        return x == 0 ? 0 : (x - 1) / 1e18 + 1;
    }

    function sale(uint256 id) external view returns (Sale memory) {
        return _sale[id];
    }

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == CHAIN ? DOMAIN : _domain();
    }

    // ------------------------------------------------------------------ inside

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Fort Wallet sale for its users"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    /// @dev who signed. address(0) when the signature cannot be read, or is the second form of a valid one
    function _signer(bytes32 what, bytes calldata sig) internal view returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(keccak256(abi.encodePacked(hex"1901", domainSeparator(), what)), v, r, s);
    }

    function _pay(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @dev some old tokens answer nothing when they work, and an address without code answers nothing at all
    function _call(address token, bytes memory data) internal returns (bool) {
        if (token.code.length == 0) return false;
        (bool ok, bytes memory out) = token.call(data);
        return ok && (out.length == 0 || (out.length >= 32 && abi.decode(out, (uint256)) == 1));
    }
}
