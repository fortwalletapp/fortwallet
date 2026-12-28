// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// What this contract needs of FortXPay (evm/src/FortXPay.sol): who states orders, whether everything is paused, the caps of each
/// token, the posts already paid there, and the place where money waits for someone who has no wallet.
interface IFortXPay {
    function attester() external view returns (address);
    function paused() external view returns (bool);
    function postDone(uint64 post) external view returns (bool);
    function caps(address token) external view returns (bool on, uint128 least, uint128 each, uint128 instant, uint128 daily);
    function deposit(uint64 xId, address token, uint256 amount, uint64 post) external payable returns (uint256 id);
}

interface ICoin {
    function allowance(address, address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
}

/// @title Fort Wallet: the rules that a person's own address obeys
/// @notice For people who let the posts of their X account pay without a confirmation, and who do not want to put money aside
///   for it. With one signature on each network, their address borrows the code of this contract (EIP-7702). It still answers
///   to its own key exactly as before. It also obeys this contract, which can make it pay what its owner's rule allows and
///   nothing else: these coins, so much per payment, so much in 24 hours, until this day, for the posts of this X account.
/// @dev One code, two halves.
///   1. The contract at its own address, HUB. It keeps the rules, what was spent today and the posts already paid; it checks
///      every order; it is the only one that can make an address pay.
///   2. What runs inside a person's address: move(), which only HUB can call, and the few answers that an address with code
///      owes to others (receiving NFTs, EIP-1271), so that the wallet keeps working everywhere. Nothing is ever written in
///      the storage of a person's address.
///   Who can do what:
///   - A person, with their own key, sets and stops their rule. `root` is the Merkle root of their list of limits (token,
///     most per payment, most in 24 hours): nobody can add a token to it or raise a limit, not even the owner of FortXPay.
///   - `attester`, a key of Fort Wallet's server, states "this post orders this payment". It is the attester of FortXPay, and
///     is replaced there, after 48 hours. Stolen, it could send money to the wrong person: within each person's own limits,
///     the caps of FortXPay, and a daily budget per token for everybody together.
///   - Pausing FortXPay stops this contract too. This contract itself has no owner, no setting, and cannot be upgraded.
///   While an address borrows this code, the simplest transfer to it costs a little more than 21,000 gas.
///   NOT AUDITED YET.
contract FortRules {
    uint256 public constant SIGNATURE_LIFE = 1 hours; // the longest life of a statement of the attester
    uint256 public constant RULE_LIFE = 366 days; // the longest life of a rule

    struct Rule {
        uint64 xId; // only posts of this X account count
        uint64 until;
        bytes32 root;
    }

    struct Day {
        uint128 used; // falls back to zero little by little, in 24 hours
        uint64 since;
    }

    /// One line of a person's list.
    struct Limit {
        address token; // address(0): the network's coin
        uint128 each;
        uint128 daily;
    }

    struct Order {
        address from;
        uint64 fromX;
        address to; // address(0): the X account `toX` has no wallet yet, the money waits in FortXPay
        uint64 toX;
        address token;
        uint256 amount;
        uint64 post;
        uint256 deadline;
    }

    bytes32 internal constant PAY_TYPE =
        keccak256("Pay(address from,uint64 fromX,address to,uint64 toX,address token,uint256 amount,uint64 post,uint256 deadline)");

    IFortXPay public immutable XPAY;
    address public immutable HUB; // this contract itself, also when its code runs inside someone's address
    bytes32 internal immutable OBEYS; // what the code of an address that borrows this one looks like
    bytes32 internal immutable DOMAIN;
    uint256 internal immutable CHAIN;

    mapping(address => Rule) public rules; // person =>
    mapping(address => mapping(address => Day)) internal spent; // person => token
    mapping(address => Day) internal budgets; // token => everybody together
    mapping(uint64 => bool) public postDone; // one payment per post, for ever

    event RuleSet(address indexed person, uint64 xId, uint256 until, bytes32 root);
    event RuleStopped(address indexed person);
    event Paid(address indexed from, address indexed to, uint64 indexed post, uint64 fromX, uint64 toX, address token, uint256 amount);

    error NotHere(); // a function of the contract, called on a person's address, or money sent to the contract itself
    error NotAllowed();
    error Closed(); // FortXPay is paused, or has no attester
    error BadRule();
    error BadAccount();
    error BadSignature();
    error PostDone();
    error RuleOff();
    error NotInRule(); // this token, with these limits, is not in the person's list
    error TokenOff();
    error OverLimit();
    error Busy(); // the daily budget of this token is used up: confirm the payment yourself
    error NotObeying(); // the person's address does not borrow this code any more
    error TransferFailed();

    /// Only at the contract's own address: its functions mean nothing inside someone's address.
    modifier here() {
        if (address(this) != HUB) revert NotHere();
        _;
    }

    constructor(address xpay) {
        if (xpay.code.length == 0) revert BadAccount();
        XPAY = IFortXPay(xpay);
        HUB = address(this);
        OBEYS = keccak256(abi.encodePacked(hex"ef0100", address(this)));
        CHAIN = block.chainid;
        DOMAIN = _domain(address(this));
    }

    // ------------------------------------------------------------------ the person

    /// @notice My rule: posts of the X account `xId` can spend what my list of limits allows, until `until`. It replaces the one
    ///         before. What was already spent in the last 24 hours still counts.
    function set(uint64 xId, uint64 until, bytes32 root) external here {
        if (xId == 0 || root == bytes32(0) || until <= block.timestamp || until > block.timestamp + RULE_LIFE) revert BadRule();
        rules[msg.sender] = Rule(xId, until, root);
        emit RuleSet(msg.sender, xId, until, root);
    }

    /// @notice Stop now. Always works, even when payments are paused.
    function stop() external here {
        delete rules[msg.sender];
        emit RuleStopped(msg.sender);
    }

    // ------------------------------------------------------------------ payments ordered by a post

    /// @notice A payment ordered by a post, within the rule of its author. Anyone may send it.
    /// @param l the line of the author's list for this token, `proof` that it is in the list.
    function pay(Order calldata o, Limit calldata l, bytes32[] calldata proof, bytes calldata signature) external here {
        if (XPAY.paused()) revert Closed();
        _checkSignature(o, signature);
        if (o.post == 0 || postDone[o.post] || XPAY.postDone(o.post)) revert PostDone();
        postDone[o.post] = true;

        Rule storage r = rules[o.from];
        if (block.timestamp > r.until || r.xId != o.fromX) revert RuleOff();
        if (l.token != o.token || !_listed(r.root, l, proof)) revert NotInRule();
        (bool on,, uint128 most,, uint128 budget) = XPAY.caps(o.token);
        if (!on) revert TokenOff();
        if (o.amount == 0 || o.amount > l.each || o.amount > most) revert OverLimit();
        if (!_spend(spent[o.from][o.token], o.amount, l.daily)) revert OverLimit();
        if (!_spend(budgets[o.token], o.amount, budget)) revert Busy();
        if (o.toX == 0 || o.to == o.from || o.to == HUB || o.to == address(XPAY) || (o.to != address(0) && o.to == o.token)) revert BadAccount();

        // the address of the person must run this very code: then move() below does what it says, and nothing pretends to pay
        if (o.from.codehash != OBEYS) revert NotObeying();
        emit Paid(o.from, o.to, o.post, o.fromX, o.toX, o.token, o.amount);
        FortRules(payable(o.from)).move(o.to, o.toX, o.token, o.amount, o.post);
    }

    // ------------------------------------------------------------------ what runs inside a person's address

    /// @notice Pays from this address. Only HUB can ask, and it asks after every check of pay().
    function move(address to, uint64 toX, address token, uint256 amount, uint64 post) external {
        if (msg.sender != HUB || address(this) == HUB) revert NotAllowed();
        if (to != address(0)) {
            if (token != address(0)) return _call(token, abi.encodeCall(ICoin.transfer, (to, amount)));
            bool ok;
            assembly {
                ok := call(gas(), to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
            }
            if (!ok) revert TransferFailed();
        } else if (token == address(0)) {
            XPAY.deposit{value: amount}(toX, token, amount, post); // this address is the sender: it alone can take it back
        } else {
            uint256 may = ICoin(token).allowance(address(this), address(XPAY));
            if (may < amount) {
                if (may != 0) _call(token, abi.encodeCall(ICoin.approve, (address(XPAY), 0))); // some tokens want this first
                _call(token, abi.encodeCall(ICoin.approve, (address(XPAY), amount)));
            }
            XPAY.deposit(toX, token, amount, post);
        }
    }

    /// @notice EIP-1271, for contracts that ask an address with code instead of checking its signature: the same key as ever,
    ///         in the two forms a signature has (65 bytes, or the 64 bytes of EIP-2098), as for an address without code.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        address who;
        if (signature.length == 64) {
            uint256 vs = uint256(bytes32(signature[32:64]));
            who = ecrecover(hash, uint8(vs >> 255) + 27, bytes32(signature[:32]), bytes32(vs & (type(uint256).max >> 1)));
        } else {
            who = _signer(hash, signature);
        }
        return who == address(this) ? this.isValidSignature.selector : bytes4(0xffffffff);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external view returns (bytes4) {
        if (address(this) == HUB) revert NotHere();
        return this.onERC721Received.selector;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external view returns (bytes4) {
        if (address(this) == HUB) revert NotHere();
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external view returns (bytes4) {
        if (address(this) == HUB) revert NotHere();
        return this.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0 || id == 0x1626ba7e; // ERC-165, receiving NFTs (2), EIP-1271
    }

    /// An address without code takes money and ignores any other call. So does an address with this code. The contract itself takes none.
    receive() external payable {
        if (address(this) == HUB) revert NotHere();
    }

    fallback() external payable {
        if (address(this) == HUB) revert NotHere();
    }

    // ------------------------------------------------------------------ reading

    /// @notice Does this address borrow the code of this contract?
    function obeys(address person) external view returns (bool) {
        return person.codehash == OBEYS;
    }

    /// @notice What a person can still spend now, for each line of their list.
    function left(address person, Limit[] calldata list) external view here returns (uint256[] memory out) {
        out = new uint256[](list.length);
        for (uint256 i; i < list.length; i++) {
            uint256 used = _used(spent[person][list[i].token], list[i].daily);
            out[i] = used >= list[i].daily ? 0 : list[i].daily - used;
        }
    }

    /// @notice What posts can still make everybody together pay now, for this token.
    function budgetLeft(address token) external view here returns (uint256) {
        (,,,, uint128 daily) = XPAY.caps(token);
        uint256 used = _used(budgets[token], daily);
        return used >= daily ? 0 : daily - used;
    }

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == CHAIN ? DOMAIN : _domain(HUB);
    }

    // ------------------------------------------------------------------ inside

    function _used(Day storage d, uint256 daily) internal view returns (uint256) {
        uint256 back = (daily * (block.timestamp - d.since)) / 1 days;
        return d.used > back ? d.used - back : 0;
    }

    function _spend(Day storage d, uint256 amount, uint256 daily) internal returns (bool) {
        uint256 used = _used(d, daily) + amount;
        if (used > daily) return false;
        (d.used, d.since) = (uint128(used), uint64(block.timestamp)); // at most `daily`, a uint128
        return true;
    }

    /// Is this line in the list whose root was signed? (sorted pairs, leaves hashed twice)
    function _listed(bytes32 root, Limit calldata l, bytes32[] calldata proof) internal pure returns (bool) {
        bytes32 h = keccak256(bytes.concat(keccak256(abi.encode(l.token, l.each, l.daily))));
        for (uint256 i; i < proof.length; i++) {
            bytes32 p = proof[i];
            h = h < p ? keccak256(bytes.concat(h, p)) : keccak256(bytes.concat(p, h));
        }
        return h == root;
    }

    function _domain(address place) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FortRules"),
                keccak256("1"),
                block.chainid,
                place
            )
        );
    }

    function _checkSignature(Order calldata o, bytes calldata signature) internal view {
        if (block.timestamp > o.deadline || o.deadline > block.timestamp + SIGNATURE_LIFE) revert BadSignature();
        address attester = XPAY.attester();
        if (attester == address(0)) revert Closed();
        bytes32 what = keccak256(abi.encode(PAY_TYPE, o.from, o.fromX, o.to, o.toX, o.token, o.amount, o.post, o.deadline));
        if (_signer(keccak256(abi.encodePacked("\x19\x01", domainSeparator(), what)), signature) != attester) revert BadSignature();
    }

    /// The address whose key signed, or address(0).
    function _signer(bytes32 hash, bytes calldata signature) internal pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 s = bytes32(signature[32:64]);
        // only the low half of s: one statement, one signature
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(hash, uint8(signature[64]), bytes32(signature[:32]), s);
    }

    /// Tokens that answer nothing (USDT on Ethereum) are accepted; "false", an error, or no contract at all are not.
    function _call(address token, bytes memory data) internal {
        (bool ok, bytes memory answer) = token.call(data);
        if (!ok || (answer.length == 0 ? token.code.length == 0 : !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}
