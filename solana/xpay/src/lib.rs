//! Fort Wallet: payments by post (X), on Solana. The same rules as evm/src/FortXPay.sol, and nothing else:
//!   1. Money for an X account that has no wallet yet. Anyone can lock SOL or a token for an X account, known by its number.
//!      Its owner links the account to a wallet in Fort Wallet, then claims the money. The sender can take it back during the
//!      first hour, and again after 30 days.
//!   2. Payments ordered by a post, only for people who switched this on themselves. For each token they set the most that one
//!      payment and one day can take, and an end date. Tokens stay in their own wallet (an ordinary "approve" of the token
//!      program); only SOL has to be put in a pocket here, and it comes back when they stop.
//!
//! Who can do what:
//!   - `attester` is a key of Fort Wallet's server. It signs the transactions that say "this X account belongs to this wallet" and
//!     "this post orders this payment". This is the part people have to trust. Its reach is bounded by each person's own limits,
//!     by a cap per payment, by a daily budget for everything it can release at once (per token), and by a wait of 24 hours for
//!     larger claims, during which the sender can take the money back.
//!   - `owner` can pause, choose the tokens and their caps, and replace the attester after 48 hours. It can never move money.
//!     While the contract is paused, or while the attester is being replaced, every sender can take their money back.
//!   - `guard` can only pause.
//!   - Once deployed, this program is made final: nobody can change it. Taking money back and stopping always work, even when paused.
//!
//! What differs from the other networks, because Solana works differently:
//!   - A statement of the attester is its signature on the transaction itself, which is worth nothing after about a minute.
//!   - Accounts cost a deposit of SOL ("rent"). The sender puts it with the money; when the money leaves it opens the token account
//!     of the person paid, if they have none, and what is left goes back to the sender. For payments ordered by a post it comes
//!     out of the pocket of the person who pays. So nobody can empty the server's little wallet with it.
//!   - A post pays once because each post has a larger number than the ones before it: only a newer post than the last one paid counts.
//!   Only plain tokens of the classic token program may be switched on. NOT AUDITED YET.
#![no_std]

use core::mem::MaybeUninit;
use pinocchio::{
    account::AccountView,
    address::Address,
    cpi::{invoke_signed_with_bounds, Seed, Signer},
    entrypoint::{InstructionContext, MaybeAccount},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    ProgramResult,
};

pub const REGRET: i64 = 3_600; // the sender can change their mind
pub const HOLD: i64 = 30 * 86_400; // then the sender can take back what nobody claimed
pub const CLAIM_WAIT: i64 = 86_400; // larger claims wait
pub const ATTESTER_WAIT: i64 = 2 * 86_400; // before a new attester counts
pub const STATEMENT_LIFE: i64 = 3_600; // how far the attester's clock may be from the network's
pub const AUTO_LIFE: i64 = 366 * 86_400; // the longest life of a person's permission
pub const KEEP: u64 = 10_000_000; // lamports left in the pocket for opening accounts, when tokens still pay by themselves
const DAY: i64 = 86_400;

const SYSTEM: Address = Address::new_from_array([0; 32]); // also stands for SOL where a mint is expected
const TOKEN: Address = Address::new_from_array([
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
]); // TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
const ATA: Address = Address::new_from_array([
    140, 151, 37, 143, 78, 36, 137, 241, 187, 61, 16, 41, 20, 142, 13, 131, 11, 90, 19, 153, 218, 255, 16, 132, 4, 142, 123, 216, 219, 233, 248, 89,
]); // ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL
const LOADER: Address =
    Address::new_from_array([2, 168, 246, 145, 78, 136, 161, 176, 226, 16, 21, 62, 247, 99, 174, 43, 0, 194, 185, 61, 22, 193, 36, 210, 192, 83, 122, 16, 4, 128, 0, 0]); // BPFLoaderUpgradeab1e11111111111111111111111
const NOBODY: Address = SYSTEM;

const WAITING: u8 = 1;
const CLAIMED: u8 = 2; // claimed, in its 24 hours. A deposit that was paid or taken back no longer has an account

/// What was refused, as the network shows it ("custom program error"). The server and the page know these numbers.
#[repr(u32)]
#[derive(Clone, Copy)]
pub enum No {
    Closed = 1, // paused, or no attester
    NotAllowed = 2,
    TokenOff = 3,
    BadAmount = 4,
    BadAccount = 5,
    BadStatement = 6,
    NotWaiting = 7,
    TooEarly = 8,
    PostDone = 9,
    AutoOff = 10,
    OverLimit = 11,
    Busy = 12, // the attester's daily budget is used up: confirm the payment yourself
    BadData = 13,
}
impl From<No> for ProgramError {
    fn from(e: No) -> Self {
        ProgramError::Custom(e as u32)
    }
}
type Res<T> = Result<T, ProgramError>;

// ------------------------------------------------------------------ what is written on the blockchain
// Little-endian, no gaps, sizes that are multiples of eight. The first byte says which kind of account it is.

/// # Safety
/// Only for structures made of plain numbers and addresses, without gaps: any bytes are a valid value.
unsafe trait Stored: Sized {
    const KIND: u8;
}

#[repr(C)]
pub struct Config {
    kind: u8,
    bump: u8,
    vault_bump: u8,
    paused: u8,
    round: u32, // grows each time the attester changes: claims accepted by the previous one no longer count
    next_attester_at: i64,
    owner: Address,
    next_owner: Address,
    attester: Address,
    next_attester: Address,
    guard: Address,
}
unsafe impl Stored for Config {
    const KIND: u8 = 1;
}

/// least, each: the least and the most that one deposit can be (`each` also bounds a payment ordered by a post).
/// instant: a claim up to this amount is paid at once. daily: the most the attester's statements can release at once in 24
/// hours, all people together.
#[repr(C)]
pub struct Cap {
    kind: u8,
    bump: u8,
    on: u8,
    gap: [u8; 5],
    least: u64,
    each: u64,
    instant: u64,
    daily: u64,
    used: u64,
    since: i64,
    mint: Address,
    store: Address, // the token account that holds what waits, owned by this program's vault
}
unsafe impl Stored for Cap {
    const KIND: u8 = 2;
}

#[repr(C)]
pub struct Deposit {
    kind: u8,
    bump: u8,
    state: u8,
    gap: u8,
    round: u32, // the attester's round that accepted this claim
    x_id: u64,
    post: u64,
    amount: u64,
    since: i64,
    ready_at: i64,  // of a claim in its 24 hours
    stated_at: i64, // a newer statement can replace a claim in its 24 hours, an older one cannot
    sender: Address,
    mint: Address,
    claim_to: Address,
    spare: [u64; 3], // so that what keeps this account open is enough to open a token account for the person paid
}
unsafe impl Stored for Deposit {
    const KIND: u8 = 3;
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Entry {
    mint: Address,
    each: u64, // 0: this place is free
    daily: u64,
    used: u64, // in the 24 hours that began at `since`
    since: i64,
    until: i64,
}
const FREE: Entry = Entry { mint: NOBODY, each: 0, daily: 0, used: 0, since: 0, until: 0 };

/// What a person allows to their own posts. The SOL of this account, above what keeps it open, is their pocket.
#[repr(C)]
pub struct Auto {
    kind: u8,
    bump: u8,
    gap: [u8; 6],
    x_id: u64,      // only posts of this X account count
    last_post: u64, // and only newer ones than this
    person: Address,
    entries: [Entry; 4],
}
unsafe impl Stored for Auto {
    const KIND: u8 = 4;
}

const _: () = assert!(size_of::<Config>() == 176 && size_of::<Cap>() == 120 && size_of::<Deposit>() == 176 && size_of::<Auto>() == 344);

/// One of our accounts: made by this program, of the right kind. No instruction reads two accounts of the same kind.
#[allow(clippy::mut_from_ref)]
#[inline(always)]
fn load<'a, T: Stored>(a: &'a AccountView, me: &Address) -> Res<&'a mut T> {
    let p = ours(a, me, size_of::<T>(), T::KIND)?;
    // SAFETY: the size is right, account data is aligned on eight bytes, T accepts any bytes, and nothing else holds a
    // reference to this account's data. Changing an account that the transaction gave as read-only is refused by the network.
    Ok(unsafe { &mut *(p as *mut T) })
}
#[inline(never)]
fn ours(a: &AccountView, me: &Address, size: usize, kind: u8) -> Res<*const u8> {
    let p = a.data_ptr();
    // SAFETY: the first byte is read only when the account has data.
    if a.owned_by(me) && a.data_len() == size && unsafe { *p } == kind {
        Ok(p)
    } else {
        Err(No::BadAccount.into())
    }
}

// ------------------------------------------------------------------ small tools

/// The accounts of an instruction. When fewer were given, the missing places hold the first one again: it is a wallet that signs, and
/// every account below is checked for what it must be, so a missing account is refused like a wrong one.
const MOST: usize = 14;
type Accounts = [AccountView; MOST];
/// What follows the first byte of an instruction: a fixed number of 64-bit words for each. An address takes four.
type Words = [u64; 8];
fn key(d: &Words, i: usize) -> Address {
    // SAFETY: four words are 32 bytes, in the order they were given (this machine is little-endian).
    Address::new_from_array(unsafe { core::mem::transmute::<[u64; 4], [u8; 32]>([d[i], d[i + 1], d[i + 2], d[i + 3]]) })
}
#[inline(never)]
fn same(a: &Address, b: &Address) -> bool {
    a == b
}
#[inline(always)]
fn need(ok: bool, e: No) -> ProgramResult {
    if ok {
        Ok(())
    } else {
        Err(e.into())
    }
}
#[inline(never)]
fn signed(a: &AccountView) -> ProgramResult {
    if a.is_signer() {
        Ok(())
    } else {
        Err(ProgramError::MissingRequiredSignature)
    }
}
#[inline(never)]
fn now() -> Res<i64> {
    Ok(Clock::get()?.unix_timestamp)
}
fn open(c: &Config) -> ProgramResult {
    need(c.paused == 0 && !same(&c.attester, &NOBODY), No::Closed)
}
fn state(d: &Deposit, c: &Config) -> u8 {
    if d.state == CLAIMED && d.round != c.round {
        WAITING
    } else {
        d.state
    }
}
/// The attester signs this very transaction. `stamp`: when it decided, by its own clock.
#[inline(never)]
fn stated(attester: &AccountView, c: &Config, stamp: i64, now: i64) -> ProgramResult {
    need(attester.is_signer() && same(attester.address(), &c.attester), No::NotAllowed)?;
    need(stamp >= now - STATEMENT_LIFE && stamp <= now + STATEMENT_LIFE, No::BadStatement)
}
/// What was released in the last 24 hours falls back to zero little by little. False: this amount is too much for now.
#[inline(never)]
fn release(c: &mut Cap, amount: u64, now: i64) -> bool {
    let gone = (now - c.since).clamp(0, DAY) as u64;
    let day = DAY as u64;
    let back = if gone == day { c.daily } else { c.daily / day * gone + c.daily % day * gone / day }; // daily * gone / day, without overflow
    match c.used.saturating_sub(back).checked_add(amount) {
        Some(used) if used <= c.daily => {
            c.used = used;
            c.since = now;
            true
        }
        _ => false,
    }
}
#[inline(never)]
fn check(c: &Cap, x_id: u64, amount: u64) -> ProgramResult {
    need(c.on == 1, No::TokenOff)?;
    need(amount > 0 && amount <= c.each, No::BadAmount)?;
    need(x_id != 0, No::BadAccount)
}

/// The one door to other programs: the system, the tokens, the token accounts. Never one that the transaction chose.
#[inline(never)]
fn call(program: &Address, keys: &[InstructionAccount], data: &[u8], accounts: &[AccountView], sign: &[Signer]) -> ProgramResult {
    invoke_signed_with_bounds::<6, AccountView>(&InstructionView { program_id: program, accounts: keys, data }, accounts, sign)
}
/// Moves SOL out of an account of this program. Always after every call to another program: the network counts the sum before each.
#[inline(never)]
fn give(from: &mut AccountView, to: &mut AccountView, lamports: u64) -> ProgramResult {
    if lamports > 0 {
        from.set_lamports(from.lamports().checked_sub(lamports).ok_or(ProgramError::InsufficientFunds)?);
        to.set_lamports(to.lamports().checked_add(lamports).ok_or(ProgramError::ArithmeticOverflow)?);
    }
    Ok(())
}
/// SOL from someone who signed.
#[inline(never)]
fn send(from: &AccountView, to: &AccountView, lamports: u64) -> ProgramResult {
    let mut d = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    d[4..].copy_from_slice(&lamports.to_le_bytes());
    let k = [InstructionAccount::writable_signer(from.address()), InstructionAccount::writable(to.address())];
    call(&SYSTEM, &k, &d, &[*from, *to], &[])
}
/// Opens an account of this program at an address made from `seeds`, paid by `payer`. Someone may have sent SOL to that address
/// before (it is public): that must not block it ("create account allow prefund", on the network since 2026).
#[inline(never)]
fn create(payer: &AccountView, new: &AccountView, space: usize, seeds: &[Seed], me: &Address) -> ProgramResult {
    let missing = Rent::get()?.try_minimum_balance(space)?.saturating_sub(new.lamports());
    let mut d = [0; 52]; // which one, lamports, space, owner
    d[0] = 13;
    d[4..12].copy_from_slice(&missing.to_le_bytes());
    d[12..20].copy_from_slice(&(space as u64).to_le_bytes());
    d[20..].copy_from_slice(me.as_array());
    let k = [InstructionAccount::writable_signer(new.address()), InstructionAccount::writable_signer(payer.address())];
    call(&SYSTEM, &k, &d, &[*new, *payer], &[Signer::from(seeds)])
}
/// Is this a token account of `owner` for `mint`?
#[inline(never)]
fn token_of(a: &AccountView, mint: &Address, owner: &Address) -> ProgramResult {
    need(a.owned_by(&TOKEN) && a.data_len() == 165, No::BadAccount)?;
    let d = a.try_borrow()?;
    need(d[..32] == *mint.as_array() && d[32..64] == *owner.as_array(), No::BadAccount)
}
/// Tokens from one account to another. `vault`: the bump of this program's vault when it is the one who signs.
#[inline(never)]
fn tokens(from: &AccountView, to: &AccountView, authority: &AccountView, amount: u64, vault: Option<u8>) -> ProgramResult {
    let mut d = [3, 0, 0, 0, 0, 0, 0, 0, 0];
    d[1..].copy_from_slice(&amount.to_le_bytes());
    let k = [InstructionAccount::writable(from.address()), InstructionAccount::writable(to.address()), InstructionAccount::readonly_signer(authority.address())];
    let bump = [vault.unwrap_or(0)];
    let seeds = [Seed::from(b"vault"), Seed::from(&bump)];
    let sign = [Signer::from(&seeds)];
    call(&TOKEN, &k, &d, &[*from, *to, *authority], if vault.is_some() { &sign } else { &[] })
}
/// Opens the usual token account of `owner` if it does not exist yet, paid by `payer`. Then checks that it is really theirs.
#[inline(never)]
fn token_account(
    payer: &AccountView,
    account: &AccountView,
    owner: &AccountView,
    mint: &AccountView,
    system: &AccountView,
    token: &AccountView,
    want: &Address,
) -> ProgramResult {
    if account.is_data_empty() {
        let k = [
            InstructionAccount::writable_signer(payer.address()),
            InstructionAccount::writable(account.address()),
            InstructionAccount::readonly(owner.address()),
            InstructionAccount::readonly(mint.address()),
            InstructionAccount::readonly(system.address()),
            InstructionAccount::readonly(token.address()),
        ];
        need(same(token.address(), &TOKEN), No::BadAccount)?;
        call(&ATA, &k, &[1], &[*payer, *account, *owner, *mint, *system, *token], &[])?;
    }
    token_of(account, want, owner.address())
}
/// Closes an account of this program. What kept it open goes to `first`, or to `second` when `first` cannot receive it (an empty
/// wallet cannot hold less than the network's minimum).
#[inline(never)]
fn close(a: &mut AccountView, first: &mut AccountView, second: &mut AccountView) -> ProgramResult {
    let left = a.lamports();
    let least = Rent::get()?.try_minimum_balance(first.data_len())?;
    let fine = !first.executable() && first.lamports().checked_add(left).is_some_and(|n| n >= least);
    give(a, if fine { first } else { second }, left)?;
    a.close()
}

// ------------------------------------------------------------------ money for an X account

/// Writes down money that waits for an X account. One per sender and post: the same post can never be paid twice at the same time.
#[inline(never)]
fn hold(me: &Address, payer: &AccountView, account: &AccountView, sender: &Address, c: &Cap, x_id: u64, amount: u64, post: u64) -> ProgramResult {
    need(amount >= c.least, No::BadAmount)?; // no dust in the list of what waits for someone
    let n = post.to_le_bytes();
    let (address, bump) = Address::find_program_address(&[b"deposit", sender.as_ref(), &n], me);
    need(same(account.address(), &address), No::BadAccount)?;
    need(!account.owned_by(me), No::PostDone)?;
    let b = [bump];
    create(payer, account, size_of::<Deposit>(), &[Seed::from(b"deposit"), Seed::from(sender.as_array()), Seed::from(&n), Seed::from(&b)], me)?;
    // SAFETY: just made by this program, with the right size, full of zeros.
    let d = unsafe { &mut *(account.data_ptr() as *mut Deposit) };
    d.kind = Deposit::KIND;
    d.bump = bump;
    d.state = WAITING;
    d.x_id = x_id;
    d.post = post;
    d.amount = amount;
    d.since = now()?;
    d.sender = *sender;
    d.mint = c.mint;
    Ok(())
}

/// Lock money for an X account. `post` is the number of the post that asked for it (information only).
/// Accounts: sender (signs), deposit, config, cap, system; for a token also: the sender's token account, store, token program.
#[inline(never)]
fn deposit(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (sender, account) = (a[0], a[1]);
    signed(&sender)?;
    let (c2, c3) = (a[2], a[3]);
    open(load::<Config>(&c2, me)?)?;
    let cap = load::<Cap>(&c3, me)?;
    let (x_id, amount, post) = (d[0], d[1], d[2]);
    check(cap, x_id, amount)?;
    hold(me, &sender, &account, sender.address(), cap, x_id, amount, post)?;
    if same(&cap.mint, &SYSTEM) {
        return send(&sender, &account, amount);
    }
    let (from, store) = (a[5], a[6]);
    need(same(store.address(), &cap.store), No::BadAccount)?;
    tokens(&from, &store, &sender, amount, None)
}

/// The wallet `to`, which the attester says belongs to the X account, receives the money that waits for it. A small amount arrives
/// at once; a larger one, or past the day's budget, after 24 hours, with the same instruction called `finish`, which anyone may send.
/// Accounts: payer (signs), attester (signs, for a claim), config, cap, deposit, to, sender, system; for a token also: store, token
/// account of `to`, mint, vault, token program, token account program.
#[inline(never)]
fn claim(me: &Address, a: &Accounts, d: &Words, finish: bool) -> ProgramResult {
    let mut payer = a[0];
    signed(&payer)?;
    let (c2, c3, mut account, mut to, mut sender) = (a[2], a[3], a[4], a[5], a[6]);
    let c = load::<Config>(&c2, me)?;
    open(c)?;
    let cap = load::<Cap>(&c3, me)?;
    let alias = account; // the same account, so that its data and its SOL can be used side by side
    let w = load::<Deposit>(&alias, me)?;
    need(same(&cap.mint, &w.mint) && same(sender.address(), &w.sender), No::BadAccount)?;
    let t = now()?;
    let s = state(w, c);
    if finish {
        need(s == CLAIMED, No::NotWaiting)?;
        need(t >= w.ready_at, No::TooEarly)?;
        need(same(to.address(), &w.claim_to), No::BadAccount)?;
    } else {
        let stamp = d[1] as i64;
        stated(&a[1], c, stamp, t)?;
        need(d[0] == w.x_id && !same(to.address(), &NOBODY) && !to.owned_by(me), No::BadAccount)?;
        // A claim in its 24 hours can be replaced when the X account was linked to another wallet meanwhile (for example its owner
        // took it back from a thief): the newer statement wins and the 24 hours start again. Once they are over, nobody can change it.
        let newer = s == CLAIMED && t < w.ready_at && !same(to.address(), &w.claim_to) && stamp > w.stated_at;
        need(s == WAITING || newer, No::NotWaiting)?;
        if newer || w.amount > cap.instant || !release(cap, w.amount, t) {
            w.state = CLAIMED;
            w.claim_to = *to.address();
            w.ready_at = t + CLAIM_WAIT;
            w.stated_at = stamp;
            w.round = c.round;
            return Ok(());
        }
    }
    let amount = w.amount;
    if same(&w.mint, &SYSTEM) {
        give(&mut account, &mut to, amount)?;
    } else {
        let (store, theirs, mint, vault, token) = (a[8], a[9], a[10], a[11], a[12]);
        need(same(store.address(), &cap.store), No::BadAccount)?;
        let before = payer.lamports();
        token_account(&payer, &theirs, &to, &mint, &a[7], &token, &w.mint)?;
        let spent = before.saturating_sub(payer.lamports());
        tokens(&store, &theirs, &vault, amount, Some(c.vault_bump))?;
        let back = spent.min(account.lamports());
        give(&mut account, &mut payer, back)?;
    }
    close(&mut account, &mut sender, &mut payer)
}

/// The sender takes the money back: during the first hour, after 30 days if nobody claimed it, during the 24 hours of a larger
/// claim, and at any time while the contract is paused or the attester is being replaced.
/// Accounts: sender (signs), deposit, config, cap; for a token also: store, a token account of the sender, vault, token program.
#[inline(never)]
fn take_back(me: &Address, a: &Accounts) -> ProgramResult {
    let (mut sender, mut account, c2, c3) = (a[0], a[1], a[2], a[3]);
    signed(&sender)?;
    let c = load::<Config>(&c2, me)?;
    let cap = load::<Cap>(&c3, me)?;
    let alias = account;
    let w = load::<Deposit>(&alias, me)?;
    need(same(sender.address(), &w.sender), No::NotAllowed)?;
    need(same(&cap.mint, &w.mint), No::BadAccount)?;
    let t = now()?;
    let trouble = c.paused != 0 || same(&c.attester, &NOBODY) || !same(&c.next_attester, &NOBODY);
    if state(w, c) == WAITING {
        need(trouble || t <= w.since + REGRET || t >= w.since + HOLD, No::TooEarly)?;
    } else {
        need(trouble || t < w.ready_at, No::NotWaiting)?; // it belongs to the recipient now
    }
    if !same(&w.mint, &SYSTEM) {
        let (store, mine, vault) = (a[4], a[5], a[6]);
        need(same(store.address(), &cap.store), No::BadAccount)?;
        token_of(&mine, &w.mint, sender.address())?;
        tokens(&store, &mine, &vault, w.amount, Some(c.vault_bump))?;
    }
    let all = account.lamports();
    give(&mut account, &mut sender, all)?; // the coin itself, for a deposit of SOL, and what kept this account open
    account.close()
}

// ------------------------------------------------------------------ payments ordered by a post

/// The number that X gives to a post written at this moment: they grow with time.
fn post_at(seconds: i64) -> u64 {
    ((seconds.max(0) as u64) * 1_000).saturating_sub(1_288_834_974_657) << 22
}

/// Let posts of your X account pay by themselves: at most `each` per payment and `daily` per 24 hours, until `until`. For a token, the
/// person also "approves" this program's vault in the same transaction: that amount is the most that can ever leave. For SOL, what is
/// put in the pocket is the most that can leave. The pocket also pays for opening an account for someone who has none.
/// Accounts: person (signs), auto, config, cap, system. Data: X account, each, daily, until, SOL to add to the pocket.
#[inline(never)]
fn set_auto(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (person, account, c2, c3) = (a[0], a[1], a[2], a[3]);
    signed(&person)?;
    open(load::<Config>(&c2, me)?)?;
    let cap = load::<Cap>(&c3, me)?;
    let (x_id, each, daily, until, add) = (d[0], d[1], d[2], d[3] as i64, d[4]);
    let t = now()?;
    need(cap.on == 1, No::TokenOff)?;
    need(each > 0 && each <= daily && each <= cap.each, No::BadAmount)?;
    need(x_id != 0 && until > t && until <= t + AUTO_LIFE, No::BadAccount)?;
    if !account.owned_by(me) {
        let (address, bump) = Address::find_program_address(&[b"auto", person.address().as_ref()], me);
        need(same(account.address(), &address), No::BadAccount)?;
        let b = [bump];
        create(&person, &account, size_of::<Auto>(), &[Seed::from(b"auto"), Seed::from(person.address().as_array()), Seed::from(&b)], me)?;
        // SAFETY: just made by this program, with the right size, full of zeros.
        let n = unsafe { &mut *(account.data_ptr() as *mut Auto) };
        n.kind = Auto::KIND;
        n.bump = bump;
        n.person = *person.address();
    }
    if add > 0 {
        send(&person, &account, add)?;
    }
    let w = load::<Auto>(&account, me)?;
    need(same(&w.person, person.address()), No::NotAllowed)?;
    w.last_post = w.last_post.max(post_at(t - 600)); // posts from before this permission never count (ten minutes: clocks differ)
    if w.x_id != x_id {
        w.x_id = x_id; // another X account: what was allowed to the previous one ends
        w.entries = [FREE; 4];
    }
    let i = w.entries.iter().position(|e| e.each > 0 && same(&e.mint, &cap.mint)).or_else(|| w.entries.iter().position(|e| e.each == 0)).ok_or(No::OverLimit)?;
    w.entries[i] = Entry { mint: cap.mint, each, daily, used: 0, since: t, until };
    Ok(())
}

/// Stop at once for this token. For SOL the pocket comes back too, except a little while other tokens still pay by themselves.
/// When nothing is allowed any more, everything comes back. Accounts: person (signs), auto. Data: the mint (zeros for SOL).
#[inline(never)]
fn stop_auto(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (mut person, mut account) = (a[0], a[1]);
    signed(&person)?;
    let mint = key(d, 0);
    let alias = account;
    let w = load::<Auto>(&alias, me)?;
    need(same(&w.person, person.address()), No::NotAllowed)?;
    for e in w.entries.iter_mut().filter(|e| same(&e.mint, &mint)) {
        *e = FREE;
    }
    let all = account.lamports();
    if w.entries.iter().all(|e| e.each == 0) {
        give(&mut account, &mut person, all)?;
        return account.close();
    }
    if same(&mint, &SYSTEM) {
        give(&mut account, &mut person, all.saturating_sub(Rent::get()?.try_minimum_balance(size_of::<Auto>())? + KEEP))?;
    }
    Ok(())
}

/// A payment ordered by a post, within the limits its author signed.
/// Accounts: payer (signs), attester (signs), config, cap, auto, system, and `target`: the wallet paid, or the deposit that waits for an X
/// account; for a token also: the author's token account, the token account of the wallet paid or the store, mint, vault, token program,
/// token account program. Data: author's X account, X account paid, amount, post, moment, and 1 when `target` is a wallet.
#[inline(never)]
fn pay(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let mut payer = a[0];
    signed(&payer)?;
    let (c2, c3, mut account, mut target) = (a[2], a[3], a[4], a[6]);
    let c = load::<Config>(&c2, me)?;
    open(c)?;
    let t = now()?;
    let (from_x, to_x, amount, post) = (d[0], d[1], d[2], d[3]);
    stated(&a[1], c, d[4] as i64, t)?;
    need(d[5] <= 1, No::BadData)?;
    let straight = d[5] == 1;
    let cap = load::<Cap>(&c3, me)?;
    let alias = account;
    let w = load::<Auto>(&alias, me)?;
    need(post > w.last_post, No::PostDone)?;
    w.last_post = post;
    need(from_x != 0 && w.x_id == from_x, No::AutoOff)?;
    let e = w.entries.iter_mut().find(|e| e.each > 0 && same(&e.mint, &cap.mint)).ok_or(No::AutoOff)?;
    need(t <= e.until, No::AutoOff)?;
    if t >= e.since + DAY {
        e.since = t;
        e.used = 0;
    }
    let used = e.used.checked_add(amount).ok_or(No::OverLimit)?;
    need(amount <= e.each && used <= e.daily, No::OverLimit)?;
    e.used = used;
    check(cap, to_x, amount)?;
    need(release(cap, amount, t), No::Busy)?;

    let coin = same(&cap.mint, &SYSTEM);
    let before = payer.lamports();
    if straight {
        need(!same(target.address(), &NOBODY) && !target.owned_by(me), No::BadAccount)?;
    } else {
        hold(me, &payer, &target, &w.person, cap, to_x, amount, post)?;
    }
    if !coin {
        let (from, dest, mint, vault, token) = (a[7], a[8], a[9], a[10], a[11]);
        token_of(&from, &cap.mint, &w.person)?; // the vault can also move what waits for others: only the author's own tokens here
        if straight {
            token_account(&payer, &dest, &target, &mint, &a[5], &token, &cap.mint)?;
        } else {
            need(same(dest.address(), &cap.store), No::BadAccount)?;
        }
        tokens(&from, &dest, &vault, amount, Some(c.vault_bump))?;
    }
    // what the payer advanced for opening an account, and the coin itself, come out of the author's pocket
    let spent = before.saturating_sub(payer.lamports());
    let out = if coin { spent + amount } else { spent };
    let floor = Rent::get()?.try_minimum_balance(size_of::<Auto>())?;
    need(account.lamports() >= floor + out, No::OverLimit)?;
    give(&mut account, &mut payer, spent)?;
    if coin {
        give(&mut account, &mut target, amount)?;
    }
    Ok(())
}

// ------------------------------------------------------------------ owner

/// Once, by whoever deployed this program, while it can still be replaced (it is made final right after).
/// Accounts: config, owner (signs), this program, its data, system. Data: attester, guard.
#[inline(never)]
fn init(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (account, owner, program, code) = (a[0], a[1], a[2], a[3]);
    signed(&owner)?;
    need(same(program.address(), me) && program.owned_by(&LOADER) && code.owned_by(&LOADER), No::BadAccount)?;
    {
        let (p, q) = (program.try_borrow()?, code.try_borrow()?);
        need(p.len() >= 36 && p[..4] == [2, 0, 0, 0] && p[4..36] == *code.address().as_array(), No::BadAccount)?;
        need(q.len() >= 45 && q[..4] == [3, 0, 0, 0] && q[12] == 1 && q[13..45] == *owner.address().as_array(), No::NotAllowed)?;
    }
    let (attester, guard) = (key(d, 0), key(d, 4));
    need(!same(&attester, &NOBODY), No::BadAccount)?;
    let (address, bump) = Address::find_program_address(&[b"config"], me);
    let (_, vault_bump) = Address::find_program_address(&[b"vault"], me);
    need(same(account.address(), &address) && !account.owned_by(me), No::BadAccount)?;
    let b = [bump];
    create(&owner, &account, size_of::<Config>(), &[Seed::from(b"config"), Seed::from(&b)], me)?;
    // SAFETY: just made by this program, with the right size, full of zeros.
    let c = unsafe { &mut *(account.data_ptr() as *mut Config) };
    c.kind = Config::KIND;
    c.bump = bump;
    c.vault_bump = vault_bump;
    c.owner = *owner.address();
    c.attester = attester;
    c.guard = guard;
    Ok(())
}

/// Switches a token on or off and sets its caps. Accounts: owner (signs), config, cap, mint (the system program for SOL), store, system.
/// Data: least, each, instant, daily, and 1 for on.
#[inline(never)]
fn set_cap(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (owner, c2, account, mint, store) = (a[0], a[1], a[2], a[3], a[4]);
    signed(&owner)?;
    let c = load::<Config>(&c2, me)?;
    need(same(owner.address(), &c.owner), No::NotAllowed)?;
    let (least, each, instant, daily) = (d[0], d[1], d[2], d[3]);
    need(least <= each && instant <= each && each <= daily, No::BadAmount)?;
    need(d[4] <= 1, No::BadData)?;
    if !same(mint.address(), &SYSTEM) {
        need(mint.owned_by(&TOKEN) && mint.data_len() == 82, No::BadAccount)?;
        let vault = Address::create_program_address(&[b"vault", &[c.vault_bump]], me).map_err(|_| No::BadAccount)?;
        token_of(&store, mint.address(), &vault)?;
        let s = store.try_borrow()?;
        need(s[72..76] == [0; 4] && s[108] == 1 && s[129..133] == [0; 4], No::BadAccount)?;
        // nobody else has a say on it
    }
    if !account.owned_by(me) {
        let (address, bump) = Address::find_program_address(&[b"cap", mint.address().as_ref()], me);
        need(same(account.address(), &address), No::BadAccount)?;
        let b = [bump];
        create(&owner, &account, size_of::<Cap>(), &[Seed::from(b"cap"), Seed::from(mint.address().as_array()), Seed::from(&b)], me)?;
        // SAFETY: just made by this program, with the right size, full of zeros.
        let n = unsafe { &mut *(account.data_ptr() as *mut Cap) };
        n.kind = Cap::KIND;
        n.bump = bump;
        n.mint = *mint.address();
    }
    let k = load::<Cap>(&account, me)?;
    need(same(&k.mint, mint.address()), No::BadAccount)?;
    if same(&k.store, &NOBODY) {
        k.store = *store.address(); // for ever: what already waits is there
    }
    need(same(&k.store, store.address()), No::BadAccount)?;
    k.on = d[4] as u8;
    k.least = least;
    k.each = each;
    k.instant = instant;
    k.daily = daily;
    Ok(())
}

/// Everything else of the owner, and the pause of the guard. Accounts: who (signs), config. Data: what, and an address for some.
#[inline(never)]
fn admin(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (who, c1) = (a[0], a[1]);
    signed(&who)?;
    let c = load::<Config>(&c1, me)?;
    let what = d[0];
    let owner = same(who.address(), &c.owner);
    match what {
        0 => need(owner || (!same(&c.guard, &NOBODY) && same(who.address(), &c.guard)), No::NotAllowed)?,
        7 => need(!same(&c.next_owner, &NOBODY) && same(who.address(), &c.next_owner), No::NotAllowed)?,
        _ => need(owner, No::NotAllowed)?,
    }
    match what {
        0 => c.paused = 1,
        1 => c.paused = 0,
        2 => c.guard = key(d, 1),
        3 => {
            // stop trusting the current attester now: claims it accepted and that are still in their 24 hours no longer count
            c.attester = NOBODY;
            c.round += 1;
        }
        4 => {
            // a new attester counts after 48 hours; meanwhile every sender can take their money back. Zeros: change of mind
            c.next_attester = key(d, 1);
            c.next_attester_at = now()? + ATTESTER_WAIT;
        }
        5 => {
            need(!same(&c.next_attester, &NOBODY), No::BadAccount)?;
            need(now()? >= c.next_attester_at, No::TooEarly)?;
            c.attester = c.next_attester;
            c.next_attester = NOBODY;
            c.round += 1;
        }
        6 => c.next_owner = key(d, 1),
        7 => {
            c.owner = c.next_owner;
            c.next_owner = NOBODY;
        }
        _ => return Err(No::BadData.into()),
    }
    Ok(())
}

/// How many words each instruction has. Anything else is refused.
const LENGTH: [u8; 10] = [8, 5, 5, 3, 2, 0, 0, 5, 4, 6];
fn process(mut c: InstructionContext) -> ProgramResult {
    let mut a: [MaybeUninit<AccountView>; MOST] = [const { MaybeUninit::uninit() }; MOST];
    let mut n = 0;
    while c.remaining() > 0 {
        need(n < MOST, No::BadData)?;
        let next = match c.next_account()? {
            MaybeAccount::Account(x) => x,
            // SAFETY: the network only points back to an account that it already gave.
            MaybeAccount::Duplicated(i) => unsafe { a[i as usize].assume_init() },
        };
        a[n].write(next);
        n += 1;
    }
    need(n > 0, No::BadData)?;
    for i in n..MOST {
        // SAFETY: the first one was just written.
        a[i].write(unsafe { a[0].assume_init() });
    }
    // SAFETY: every place was just written.
    let a = unsafe { &*(&a as *const _ as *const Accounts) };
    let me = c.program_id();
    let (what, data) = c.instruction_data().split_first().ok_or(No::BadData)?;
    need((*what as usize) < LENGTH.len() && data.len() == LENGTH[*what as usize] as usize * 8, No::BadData)?;
    let mut d: Words = [0; 8];
    for (w, b) in d.iter_mut().zip(data.chunks_exact(8)) {
        // SAFETY: eight bytes.
        *w = u64::from_le_bytes(unsafe { *(b.as_ptr() as *const [u8; 8]) });
    }
    let d = &d;
    match what {
        0 => init(me, a, d),
        1 => set_cap(me, a, d),
        2 => admin(me, a, d),
        3 => deposit(me, a, d),
        4 => claim(me, a, d, false),
        5 => claim(me, a, d, true),
        6 => take_back(me, a),
        7 => set_auto(me, a, d),
        8 => stop_auto(me, a, d),
        9 => pay(me, a, d),
        _ => Err(No::BadData.into()),
    }
}

pinocchio::lazy_program_entrypoint!(process);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();
