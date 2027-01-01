// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IClaimToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title Fort Wallet: a pocket to claim from
/// @notice Someone puts coins or tokens here, for whoever comes. Each wallet takes up to a maximum, the same for everyone and fixed for good: first come,
///   first served. A wallet that claims pays the network fee itself, and 0.25 % of what it takes goes to Fort Wallet. Money leaves in three ways, and no other:
///   1. to a wallet that claims, within its maximum;
///   2. 0.25 % of that, to the address `till` written here on the day the pocket was opened;
///   3. back to the person who opened the pocket, from the date they chose that day.
///   The pocket may ask for the link: then only those who have it can claim. It may ask to hold some of a token: then only its holders can.
///   Claiming works from any wallet: sending 0 to this address is enough, when the pocket asks for no link.
///   A blockchain does not know people: somebody who has several wallets can come with each of them.
///   No administrator, no pause, no upgrade. Fort Wallet has no power here, and cannot take or block this money.
/// @dev One token per pocket, plain ones only. Everything here is public, as always on a blockchain. Reviewed by an AI, not by an independent company.
contract FortClaim {
    /// what the person who opens the pocket decides, once and for all
    struct Rules {
        address token; // address(0): the network's coin
        uint128 most; // what one wallet can take in all, our part included
        uint64 from; // claims start then. 0: at once
        uint64 backFrom; // from then on, the owner can take back what is left. 0: at any time
        address key; // address(0): open to everyone. Else the address of the key that is in the link
        address hold; // address(0): nothing to hold. Else a token
        uint256 atLeast; // how much of it a wallet must hold when it claims
    }

    uint256 public constant PART = 25; // 0.25 %, in ten-thousandths
    uint256 public constant LONGEST = 5 * 366 days; // a date typed by mistake does not lock the money for ever
    bytes32 internal constant PASS_TYPE = keccak256("Pass(address wallet)");

    address public immutable owner;
    address public immutable till;
    address public immutable token;
    uint128 public immutable most;
    uint64 public immutable from;
    uint64 public immutable backFrom;
    address public immutable key;
    address public immutable hold;
    uint256 public immutable atLeast;
    uint256 internal immutable CHAIN;
    bytes32 internal immutable DOMAIN;

    uint256 internal locked = 1;
    uint256 public given; // what was claimed so far, our part included
    uint64 public people; // how many wallets came
    mapping(address => uint256) public taken;

    event Claimed(address indexed wallet, uint256 amount, uint256 part);
    event TakenBack(uint256 amount);
    event Added(address indexed from, uint256 amount);

    error Reentered();
    error NotAllowed(); // only the owner can do this
    error NotAlone(); // a contract asks: only an ordinary wallet can claim, by itself
    error NeedsLink(); // the link of this pocket is needed
    error NeedsToHold(); // this wallet does not hold enough of the token that the pocket asks for
    error BadDate();
    error BadAmount();
    error OverMaximum(); // this wallet has taken all it could
    error Empty(); // nothing is left
    error TooSoon(); // claims have not started
    error TooEarly(); // the owner cannot take back yet
    error WrongMoney(); // this pocket holds something else
    error TransferFailed();

    modifier lock() {
        if (locked != 1) revert Reentered();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address owner_, address till_, Rules memory r) payable {
        if (r.token != address(0) && msg.value != 0) revert WrongMoney();
        if (r.most == 0) revert BadAmount();
        if (r.from > block.timestamp + LONGEST || r.backFrom > block.timestamp + LONGEST) revert BadDate();
        owner = owner_;
        till = till_;
        token = r.token;
        most = r.most;
        from = r.from;
        backFrom = r.backFrom;
        key = r.key;
        hold = r.hold;
        atLeast = r.atLeast;
        CHAIN = block.chainid;
        DOMAIN = _domain();
    }

    // ------------------------------------------------------------------ claiming

    /// @notice Takes up to `amount`: less when the pocket holds less.
    function claim(uint256 amount) external lock {
        if (key != address(0)) revert NeedsLink();
        _claim(amount);
    }

    /// @notice The same, with the link: `pass` is the address of the caller, signed by the key of the link.
    function claimWith(uint256 amount, bytes calldata pass) external lock {
        if (key == address(0) || _signer(keccak256(abi.encode(PASS_TYPE, msg.sender)), pass) != key) revert NeedsLink();
        _claim(amount);
    }

    /// @notice Sending 0 claims everything that this wallet can take. Sending coin adds it to a pocket that holds coin.
    receive() external payable lock {
        if (msg.value != 0) {
            if (token != address(0)) revert WrongMoney();
            emit Added(msg.sender, msg.value);
            return;
        }
        if (key != address(0)) revert NeedsLink();
        _claim(most - taken[msg.sender]);
    }

    function _claim(uint256 amount) internal {
        // a contract could make a hundred wallets and empty the pocket in one transaction
        if (msg.sender != tx.origin) revert NotAlone();
        if (block.timestamp < from) revert TooSoon();
        if (hold != address(0) && IClaimToken(hold).balanceOf(msg.sender) < atLeast) revert NeedsToHold();
        uint256 had = taken[msg.sender];
        if (had == most) revert OverMaximum();
        if (amount == 0) revert BadAmount();
        if (amount > most - had) revert OverMaximum();
        uint256 here = held();
        if (here == 0) revert Empty();
        if (amount > here) amount = here;
        if (had == 0) people += 1;
        taken[msg.sender] = had + amount;
        given += amount;
        uint256 part = (amount * PART) / 10_000;
        emit Claimed(msg.sender, amount, part);
        // our part never stops anybody: when it cannot be paid, it stays in the pocket
        if (part != 0) _send(token, till, part, 200_000);
        if (!_send(token, msg.sender, amount - part, gasleft())) revert TransferFailed();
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
        if (!_send(token, owner, amount, gasleft())) revert TransferFailed();
    }

    /// @notice Something else than this pocket's money arrived here by mistake: its owner can always take it out.
    function takeOther(address other) external lock {
        if (msg.sender != owner) revert NotAllowed();
        if (other == token) revert WrongMoney();
        uint256 here = other == address(0) ? address(this).balance : IClaimToken(other).balanceOf(address(this));
        if (here == 0) revert BadAmount();
        uint256 ours = held();
        if (!_send(other, owner, here, gasleft())) revert TransferFailed();
        if (held() < ours) revert WrongMoney(); // a second address of the same money, to take it back before the date
    }

    // ------------------------------------------------------------------ reading

    /// @notice What is here now.
    function held() public view returns (uint256) {
        return token == address(0) ? address(this).balance : IClaimToken(token).balanceOf(address(this));
    }

    /// @notice Everything that a page needs, in one question: what is here, what was claimed, how many came, and what this wallet took.
    function state(address wallet) external view returns (uint256 here, uint256 given_, uint256 people_, uint256 taken_, uint256 holds) {
        here = held();
        given_ = given;
        people_ = people;
        taken_ = taken[wallet];
        if (hold != address(0)) holds = IClaimToken(hold).balanceOf(wallet);
    }

    function domainSeparator() public view returns (bytes32) {
        return block.chainid == CHAIN ? DOMAIN : _domain();
    }

    // ------------------------------------------------------------------ inside

    function _domain() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Fort Wallet claim"),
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
        return ecrecover(keccak256(abi.encodePacked("\x19\x01", domainSeparator(), what)), uint8(signature[64]), r, s);
    }

    /// work: the gas that this may use at most
    function _send(address what, address to, uint256 amount, uint256 work) internal returns (bool ok) {
        if (what == address(0)) {
            assembly {
                ok := call(work, to, amount, 0, 0, 0, 0) // the answer is not copied: it could be made huge to waste gas
            }
        } else {
            bytes memory answer;
            (ok, answer) = what.call{gas: work}(abi.encodeCall(IClaimToken.transfer, (to, amount)));
            // tokens that answer nothing are accepted; "false", an error, or no contract at all are not
            if (ok) ok = answer.length == 0 ? what.code.length != 0 : answer.length >= 32 && abi.decode(answer, (uint256)) == 1;
        }
    }
}

/// @title Fort Wallet: where pockets to claim from are made
/// @notice Makes one contract for each pocket, with its rules written in it for good. It never holds money, and nobody owns it.
/// @dev Tokens only ever move out of the account that calls, straight to the pocket it opens or to the address it names as `price.to`:
///   an approval given to this contract cannot be used by anybody else.
contract FortClaims {
    /// what the service that shows the pocket asks for opening it. The person who opens it signs all three
    struct Price {
        address token;
        uint256 amount;
        address to;
    }

    /// where 0.25 % of every claim goes, for all the pockets made here
    address public immutable till;
    /// a pocket made here runs the code above, and nothing else
    mapping(address => bool) public made;

    event Opened(address indexed pocket, address indexed owner, address indexed token, uint256 amount, FortClaim.Rules rules);
    event Paid(address indexed pocket, address indexed token, address indexed to, uint256 amount);

    error BadToken();
    error NotPaid(); // the price, or the money of the pocket, did not come

    constructor(address till_) {
        if (till_ == address(0)) revert BadToken();
        till = till_;
    }

    /// @notice Opens a pocket, all at once: the price is paid, the pocket is made and its money is put in it, or nothing happens at all.
    /// @param salt any number: with the same one, a person cannot open two pockets by mistake
    /// @param amount the tokens that go into the pocket. For a pocket of coin: 0, the coin comes with the call
    /// @param price paid in a token, never in coin. This contract must be allowed to move `price.amount`, and `amount`
    function open(FortClaim.Rules calldata rules, bytes32 salt, uint256 amount, Price calldata price) external payable returns (address pocket) {
        if (rules.token != address(0) && rules.token.code.length == 0) revert BadToken();
        if (rules.hold != address(0) && rules.hold.code.length == 0) revert BadToken();
        pocket = address(new FortClaim{salt: keccak256(abi.encode(msg.sender, salt)), value: msg.value}(msg.sender, till, rules));
        made[pocket] = true;
        emit Opened(pocket, msg.sender, rules.token, msg.value + amount, rules);
        if (price.amount != 0) {
            emit Paid(pocket, price.token, price.to, price.amount);
            _pull(price.token, price.to, price.amount);
        }
        if (amount != 0) {
            _pull(rules.token, pocket, amount); // coin is not a token: this fails for a pocket of coin
            if (FortClaim(payable(pocket)).held() < amount) revert NotPaid(); // a token that keeps a part of each transfer
        }
    }

    /// always from the account that calls
    function _pull(address what, address to, uint256 amount) internal {
        (bool ok, bytes memory answer) = what.call(abi.encodeCall(IClaimToken.transferFrom, (msg.sender, to, amount)));
        if (ok) ok = answer.length == 0 ? what.code.length != 0 : abi.decode(answer, (bool));
        if (!ok) revert NotPaid();
    }
}
