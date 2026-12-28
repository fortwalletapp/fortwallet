//! Fort Wallet: shared pockets, on Solana. The same rules as evm/src/FortPocket.sol, and nothing else.
//! Someone puts SOL or a token in a pocket and names the wallets that may come and take some, each up to a maximum fixed for good.
//!   - A wallet of the list takes money whenever it likes, at once or little by little, until it reaches its maximum. The money goes to
//!     that wallet and nowhere else, and only a transaction that this wallet signed can take it.
//!   - It can take it without a single lamport: whoever pays the network for that transaction is paid back by the pocket, within what its
//!     owner set aside for each wallet (`fee_most`).
//!   - Whoever opened the pocket takes back what is left, from the date they chose. They can never touch a wallet, a maximum, or what was taken.
//!   - Nobody else can do anything: this program has no owner, no pause, no list of tokens, no settings and no server. Once deployed it is made
//!     final: nobody can change it.
//!
//! What differs from the other networks, because Solana works differently:
//!   - A pocket is an account of this program, at an address made from its owner and a number that they choose. Its SOL is on that account; its
//!     tokens are in ordinary token accounts that belong to that address. Adding money is an ordinary transfer: this program is not needed.
//!   - A request is not a message carried by someone else, it is the signature of the wallet on the transaction itself. It works once, and is
//!     worth nothing after about a minute: that is the network's own rule.
//!   - Network fees are always paid back in SOL. Accounts cost a deposit of SOL ("rent"): when a wallet has no account for the token, the one who
//!     pays the network opens it, and the pocket pays that back too, for exactly what it cost.
//!   - Taking back closes the pocket, so that this deposit comes back as well. The same owner can open one again at the same address: what someone
//!     sent there in the meantime is not lost.
//!   - The price of opening a pocket is an ordinary transfer in the same transaction, which happens entirely or not at all: nothing here knows it.
//!   Only tokens of the classic token program. Tested and reviewed by an AI, not by an independent firm.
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

pub const MOST_WALLETS: usize = 40; // one transaction has room for fewer
pub const LONGEST: i64 = 5 * 366 * 86_400; // a date typed by mistake does not lock the money for ever

const SYSTEM: Address = Address::new_from_array([0; 32]); // also stands for SOL where a mint is expected
const TOKEN: Address = Address::new_from_array([
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
]); // TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
const ATA: Address = Address::new_from_array([
    140, 151, 37, 143, 78, 36, 137, 241, 187, 61, 16, 41, 20, 142, 13, 131, 11, 90, 19, 153, 218, 255, 16, 132, 4, 142, 123, 216, 219, 233, 248, 89,
]); // ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL

/// What was refused, as the network shows it ("custom program error"). The server and the page know these numbers. They start at 100: those of
/// the token programs are small, and must not be taken for ours.
#[repr(u32)]
#[derive(Clone, Copy)]
pub enum No {
    NotAllowed = 100, // only the owner can do this
    NotOnTheList = 101,
    BadList = 102,
    BadDate = 103,
    BadAmount = 104,
    OverMaximum = 105,
    FeeTooHigh = 106,
    TooEarly = 107,
    TooLittle = 108, // the pocket holds less than that
    BadAccount = 109,
    BadData = 110,
}
impl From<No> for ProgramError {
    fn from(e: No) -> Self {
        ProgramError::Custom(e as u32)
    }
}
type Res<T> = Result<T, ProgramError>;

// ------------------------------------------------------------------ what is written on the blockchain
// Little-endian, no gaps, sizes that are multiples of eight. One kind of account: this, followed by its list.

#[repr(C)]
pub struct Pocket {
    kind: u8,
    bump: u8,
    count: u8, // wallets on the list
    gap: [u8; 5],
    salt: u64,
    since: i64,
    back_from: i64, // from then on, the owner can take back what is left. 0: at any time
    fee_most: u64,  // the most lamports that the pocket pays in network fees for each wallet, in all
    owner: Address,
    mint: Address, // zeros: SOL
}
#[repr(C)]
pub struct Wallet {
    address: Address,
    most: u64,  // what it can take in all
    taken: u64, // what it took so far
    fees: u64,  // lamports that the pocket paid for its network fees
}
const KIND: u8 = 1;
const HEAD: usize = size_of::<Pocket>();
const EACH: usize = size_of::<Wallet>();
const _: () = assert!(HEAD == 104 && EACH == 56);

/// A pocket: an account made by this program, whose list has the length it says. Every instruction reads one pocket, once.
#[allow(clippy::mut_from_ref)]
#[inline(never)]
fn load<'a>(a: &'a AccountView, me: &Address) -> Res<(&'a mut Pocket, &'a mut [Wallet])> {
    let p = a.data_ptr();
    need(a.owned_by(me) && a.data_len() >= HEAD, No::BadAccount)?;
    // SAFETY: the size is right, account data is aligned on eight bytes, both structures are plain numbers and addresses without gaps, for which any
    // bytes are a valid value, they do not overlap, and nothing else holds a reference to this account's data.
    unsafe {
        let n = *p.add(2) as usize; // `count`
        need(*p == KIND && a.data_len() == HEAD + EACH * n, No::BadAccount)?;
        Ok((&mut *(p as *mut Pocket), core::slice::from_raw_parts_mut(p.add(HEAD) as *mut Wallet, n)))
    }
}

// ------------------------------------------------------------------ small tools

/// The accounts of an instruction. When fewer were given, the missing places hold the first one again: it is a wallet that signs, and
/// every account below is checked for what it must be, so a missing account is refused like a wrong one.
const MOST: usize = 9;
type Accounts = [AccountView; MOST];

/// What follows the first byte of an instruction: 64-bit words. An address takes four. Its length is checked before anything is read.
struct Words<'a>(&'a [u8]);
impl Words<'_> {
    fn count(&self) -> usize {
        self.0.len() / 8
    }
    #[inline(never)]
    fn at(&self, i: usize) -> Res<u64> {
        let b = self.0.get(i * 8..i * 8 + 8).ok_or(No::BadData)?;
        // SAFETY: eight bytes.
        Ok(u64::from_le_bytes(unsafe { *(b.as_ptr() as *const [u8; 8]) }))
    }
    #[inline(never)]
    fn key(&self, i: usize) -> Res<Address> {
        let b = self.0.get(i * 8..i * 8 + 32).ok_or(No::BadData)?;
        // SAFETY: thirty-two bytes.
        Ok(Address::new_from_array(unsafe { *(b.as_ptr() as *const [u8; 32]) }))
    }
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
/// The one door to other programs: the system, the tokens, the token accounts. Never one that the transaction chose.
#[inline(never)]
fn call(program: &Address, keys: &[InstructionAccount], data: &[u8], accounts: &[AccountView], sign: &[Signer]) -> ProgramResult {
    invoke_signed_with_bounds::<6, AccountView>(&InstructionView { program_id: program, accounts: keys, data }, accounts, sign)
}
/// The same, signed by the pocket itself.
#[inline(never)]
fn call_as(p: &Pocket, program: &Address, keys: &[InstructionAccount], data: &[u8], accounts: &[AccountView]) -> ProgramResult {
    let (salt, bump) = (p.salt.to_le_bytes(), [p.bump]);
    let seeds = [Seed::from(b"pocket"), Seed::from(p.owner.as_array()), Seed::from(&salt), Seed::from(&bump)];
    call(program, keys, data, accounts, &[Signer::from(&seeds)])
}
/// Moves SOL out of a pocket. Always after every call to another program: the network counts the sum before each.
#[inline(never)]
fn give(from: &mut AccountView, to: &mut AccountView, lamports: u64) -> ProgramResult {
    if lamports > 0 {
        from.set_lamports(from.lamports().checked_sub(lamports).ok_or(No::TooLittle)?);
        to.set_lamports(to.lamports().checked_add(lamports).ok_or(ProgramError::ArithmeticOverflow)?);
    }
    Ok(())
}
/// The mint and the amount of a token account that belongs to `owner`.
#[inline(never)]
fn tokens_of(a: &AccountView, owner: &Address) -> Res<(Address, u64)> {
    need(a.owned_by(&TOKEN) && a.data_len() == 165, No::BadAccount)?;
    let d = a.try_borrow()?;
    need(d[32..64] == *owner.as_array(), No::BadAccount)?;
    let w = Words(&d[..72]);
    Ok((w.key(0)?, w.at(8)?))
}
/// Tokens of a pocket, to another account.
#[inline(never)]
fn tokens(p: &Pocket, pocket: &AccountView, from: &AccountView, to: &AccountView, amount: u64) -> ProgramResult {
    let mut d = [3, 0, 0, 0, 0, 0, 0, 0, 0];
    d[1..].copy_from_slice(&amount.to_le_bytes());
    let k = [InstructionAccount::writable(from.address()), InstructionAccount::writable(to.address()), InstructionAccount::readonly_signer(pocket.address())];
    call_as(p, &TOKEN, &k, &d, &[*from, *to, *pocket])
}

// ------------------------------------------------------------------ the four instructions

/// Opens a pocket. The money, and what the network fees of the list may cost, are ordinary transfers of the same transaction.
/// Accounts: owner (signs), pocket, mint (the system program for SOL), system. Data: a number, back_from, fee_most, how many wallets, then for
/// each its address and its maximum.
#[inline(never)]
fn open(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (owner, account, mint) = (a[0], a[1], a[2]);
    signed(&owner)?;
    let (salt, back_from, fee_most, n) = (d.at(0)?, d.at(1)? as i64, d.at(2)?, d.at(3)?);
    need(n >= 1 && n <= MOST_WALLETS as u64, No::BadList)?;
    let n = n as usize;
    need(d.count() == 4 + 5 * n, No::BadData)?;
    let t = now()?;
    need(back_from >= 0 && back_from <= t + LONGEST, No::BadDate)?;
    need(same(mint.address(), &SYSTEM) || (mint.owned_by(&TOKEN) && mint.data_len() == 82), No::BadAccount)?;
    let salt_bytes = salt.to_le_bytes();
    let (address, bump) = Address::find_program_address(&[b"pocket", owner.address().as_ref(), &salt_bytes], me);
    need(same(account.address(), &address) && !account.owned_by(me), No::BadAccount)?;

    // Someone may have sent SOL to that address before (it is public): that must not block it ("create account allow prefund").
    let space = HEAD + EACH * n;
    let missing = Rent::get()?.try_minimum_balance(space)?.saturating_sub(account.lamports());
    let mut c = [0; 52]; // which one, lamports, space, owner
    c[0] = 13;
    c[4..12].copy_from_slice(&missing.to_le_bytes());
    c[12..20].copy_from_slice(&(space as u64).to_le_bytes());
    c[20..].copy_from_slice(me.as_array());
    let k = [InstructionAccount::writable_signer(account.address()), InstructionAccount::writable_signer(owner.address())];
    let b = [bump];
    let seeds = [Seed::from(b"pocket"), Seed::from(owner.address().as_array()), Seed::from(&salt_bytes), Seed::from(&b)];
    call(&SYSTEM, &k, &c, &[account, owner], &[Signer::from(&seeds)])?;

    // SAFETY: just made by this program, with the right size, full of zeros, aligned on eight bytes.
    let (p, list) = unsafe {
        let at = account.data_ptr() as *mut u8;
        (&mut *(at as *mut Pocket), core::slice::from_raw_parts_mut(at.add(HEAD) as *mut Wallet, n))
    };
    p.kind = KIND;
    p.bump = bump;
    p.count = n as u8;
    p.salt = salt;
    p.since = t;
    p.back_from = back_from;
    p.fee_most = fee_most;
    p.owner = *owner.address();
    p.mint = *mint.address();
    for i in 0..n {
        let (who, most) = (d.key(4 + 5 * i)?, d.at(8 + 5 * i)?);
        let fine = !same(&who, &SYSTEM) && !same(&who, &address) && most > 0 && !list[..i].iter().any(|w| same(&w.address, &who));
        need(fine, No::BadList)?;
        list[i].address = who;
        list[i].most = most;
    }
    Ok(())
}

/// A wallet of the list takes money. `fee` lamports, and what it cost to open its token account if it had none, go to whoever pays the network,
/// from the pocket.
/// Accounts: payer (signs), wallet (signs), pocket; for a token also: the pocket's token account, the token account of the wallet, mint, system,
/// token program, token account program. Data: amount, fee.
#[inline(never)]
fn take(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (mut payer, mut wallet, mut account) = (a[0], a[1], a[2]);
    signed(&payer)?;
    signed(&wallet)?;
    need(d.count() == 2, No::BadData)?;
    let (amount, fee) = (d.at(0)?, d.at(1)?);
    let alias = account; // the same account, so that its data and its SOL can be used side by side
    let (p, list) = load(&alias, me)?;
    let w = list.iter_mut().find(|w| same(&w.address, wallet.address())).ok_or(No::NotOnTheList)?;
    need(amount > 0, No::BadAmount)?;
    need(amount <= w.most - w.taken, No::OverMaximum)?;
    w.taken += amount;

    let mut cost = fee;
    let coin = same(&p.mint, &SYSTEM);
    if !coin {
        let (store, theirs, mint, system, token) = (a[3], a[4], a[5], a[6], a[7]);
        let (kind, here) = tokens_of(&store, account.address())?;
        need(same(&kind, &p.mint), No::BadAccount)?;
        need(here >= amount, No::TooLittle)?;
        if theirs.is_data_empty() {
            let before = payer.lamports();
            let k = [
                InstructionAccount::writable_signer(payer.address()),
                InstructionAccount::writable(theirs.address()),
                InstructionAccount::readonly(wallet.address()),
                InstructionAccount::readonly(mint.address()),
                InstructionAccount::readonly(system.address()),
                InstructionAccount::readonly(token.address()),
            ];
            need(same(token.address(), &TOKEN), No::BadAccount)?;
            call(&ATA, &k, &[1], &[payer, theirs, wallet, mint, system, token], &[])?;
            cost = cost.checked_add(before.saturating_sub(payer.lamports())).ok_or(No::FeeTooHigh)?;
        }
        need(same(&tokens_of(&theirs, wallet.address())?.0, &p.mint), No::BadAccount)?;
        tokens(p, &account, &store, &theirs, amount)?;
    }
    need(cost <= p.fee_most.saturating_sub(w.fees), No::FeeTooHigh)?;
    w.fees += cost;
    let out = if coin { cost.checked_add(amount).ok_or(No::TooLittle)? } else { cost };
    // what keeps the account open never leaves before the owner closes it
    need(account.lamports().saturating_sub(Rent::get()?.try_minimum_balance(account.data_len())?) >= out, No::TooLittle)?;
    if coin {
        give(&mut account, &mut wallet, amount)?;
    }
    give(&mut account, &mut payer, cost)
}

/// The owner takes back a token account of their pocket, with all that is in it and what kept it open. For another token than the one of the pocket
/// (someone sent it there by mistake), at any time. Accounts: owner (signs), pocket, the pocket's token account, a token account of the owner, token program.
#[inline(never)]
fn sweep(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (owner, account, from, to) = (a[0], a[1], a[2], a[3]);
    signed(&owner)?;
    need(d.count() == 0, No::BadData)?;
    let (p, _) = load(&account, me)?;
    need(same(&p.owner, owner.address()), No::NotAllowed)?;
    let (kind, here) = tokens_of(&from, account.address())?;
    if same(&kind, &p.mint) {
        need(now()? >= p.back_from, No::TooEarly)?;
    }
    if here > 0 {
        need(same(&tokens_of(&to, owner.address())?.0, &kind), No::BadAccount)?;
        tokens(p, &account, &from, &to, here)?;
    }
    let k = [InstructionAccount::writable(from.address()), InstructionAccount::writable(owner.address()), InstructionAccount::readonly_signer(account.address())];
    call_as(p, &TOKEN, &k, &[9], &[from, owner, account])
}

/// The owner closes their pocket: all its SOL comes back. Its tokens first, with `sweep`, in the same transaction.
/// Accounts: owner (signs), pocket.
#[inline(never)]
fn close(me: &Address, a: &Accounts, d: &Words) -> ProgramResult {
    let (mut owner, mut account) = (a[0], a[1]);
    signed(&owner)?;
    need(d.count() == 0, No::BadData)?;
    {
        let (p, _) = load(&account, me)?;
        need(same(&p.owner, owner.address()), No::NotAllowed)?;
        need(now()? >= p.back_from, No::TooEarly)?;
    }
    let all = account.lamports();
    give(&mut account, &mut owner, all)?;
    account.close()
}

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
    need(data.len() % 8 == 0, No::BadData)?;
    let d = &Words(data);
    match what {
        0 => open(me, a, d),
        1 => take(me, a, d),
        2 => sweep(me, a, d),
        3 => close(me, a, d),
        _ => Err(No::BadData.into()),
    }
}

pinocchio::lazy_program_entrypoint!(process);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();
