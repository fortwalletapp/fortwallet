//! Fort Wallet: the pocket of a token bot, on Solana. The same idea as evm/src/FortTrader.sol, for the tokens of pump.fun.
//! Somebody lets a program buy and sell tokens for them, with the SOL that they put in this pocket and nothing else of theirs. The program never holds the
//! key of their wallet. It has a small wallet of its own, which can do two things here, and only so far:
//!   1. buy a token with the SOL of this pocket: no more than `each` at a time, no more than `day` in any 24 hours, everything that leaves included;
//!   2. sell it back into SOL. The SOL comes back here.
//!   - A token is bought and sold in one place only: its own curve on pump.fun, or the pool that pump.fun opens for it when the curve is full. Both addresses
//!     are made from the token itself, and checked here: nobody can send the pocket to a pool of their own.
//!   - Each trade gives 0.5 % to Fort Wallet, a part that is written in this code, and pays the program back for the network, below the most that the owner wrote.
//!   - What is here can only leave for a trade, or by the signature of the owner. The owner can stop the program, give it another wallet, change its limits, take
//!     everything back, or do anything else with this money, at any moment. Nobody else can: this program has no administrator and no settings, and once
//!     deployed it is made final.
//!   - At worst, somebody who steals the key of the program can buy their own token with what the pocket can spend in a day, and sell badly what is here, until
//!     the owner stops it. This is why `day` is small, and why only a little is put here.
//!
//! What differs from the other networks, because Solana works differently:
//!   - A pocket is two accounts: its rules, which belong to this program, and its money, an ordinary address that only this program can sign for. Adding money is an
//!     ordinary transfer to that address: this program is not needed.
//!   - Accounts cost a deposit of SOL ("rent"). The pocket pays the one of the token that it buys, and gets it back when everything is sold.
//!   - The owner acts with one instruction, `act`: whatever they ask of another program, the money of their pocket signs. It sends the SOL and the tokens back, and
//!     whatever Solana invents later. It opens nothing new: this money is theirs.
//!   A token can be worth nothing the minute after it was bought. No program protects from that. Tested and reviewed by an AI, not by an independent firm.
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

pub const CUT: u64 = 200; // one part in so many is ours: 0.5 %
pub const STEP: i64 = 8 * 3600; // what leaves is counted by steps of eight hours: for 24 hours at least, and 32 at most
const DEPOSITS: usize = 1024; // the deposits that one purchase may open, in bytes: the account of the token, and the ones that the exchange asks for the first time

const SYSTEM: Address = Address::new_from_array([0; 32]);
const TOKEN: Address = Address::new_from_array([
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
]); // TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
const TOKEN22: Address = Address::new_from_array([
    6, 221, 246, 225, 238, 117, 143, 222, 24, 66, 93, 188, 228, 108, 205, 218, 182, 26, 252, 77, 131, 185, 13, 39, 254, 189, 249, 40, 216, 161, 139, 252,
]); // TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
const ATA: Address = Address::new_from_array([
    140, 151, 37, 143, 78, 36, 137, 241, 187, 61, 16, 41, 20, 142, 13, 131, 11, 90, 19, 153, 218, 255, 16, 132, 4, 142, 123, 216, 219, 233, 248, 89,
]); // ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL
const WSOL: Address = Address::new_from_array([
    6, 155, 136, 87, 254, 171, 129, 132, 251, 104, 127, 99, 70, 24, 192, 53, 218, 196, 57, 220, 26, 235, 59, 85, 152, 160, 240, 0, 0, 0, 0, 1,
]); // So11111111111111111111111111111111111111112, SOL in its wrapping
const PUMP: Address = Address::new_from_array([
    1, 86, 224, 246, 147, 102, 90, 207, 68, 219, 21, 104, 191, 23, 91, 170, 81, 137, 203, 151, 245, 210, 255, 59, 101, 93, 43, 182, 253, 109, 24, 176,
]); // 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P, the curves of pump.fun
const POOLS: Address = Address::new_from_array([
    12, 20, 222, 252, 130, 94, 198, 118, 148, 37, 8, 24, 187, 101, 64, 101, 244, 41, 141, 49, 86, 213, 113, 180, 212, 248, 9, 12, 24, 233, 168, 99,
]); // pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA, its pools (PumpSwap)
/// where our part goes: the Solana address of Fort Wallet
pub const TILL: Address = Address::new_from_array([
    125, 193, 117, 72, 186, 124, 194, 177, 154, 178, 219, 237, 119, 181, 137, 139, 124, 90, 96, 78, 125, 234, 40, 196, 253, 100, 53, 211, 80, 150, 138, 188,
]); // 9Tu4LhhXd5kXfb8nJ3uJodRaZpZqJmYL2GTU4KbYBwe3

/// The two ways to trade: which program, and how it calls a purchase and a sale of an exact amount. The coins that give a part back to those who trade them
/// (pump.fun makes no more of them) only know older ones, whose accounts do not fit in one transaction with ours: they are not traded here.
struct Way {
    program: &'static Address,
    buy: [u8; 8],
    sell: [u8; 8],
}
const WAYS: [Way; 2] = [
    Way { program: &PUMP, buy: [225, 247, 80, 30, 213, 179, 132, 136], sell: [28, 146, 222, 119, 38, 196, 105, 213] }, // the curve: buy_exact_quote_in_v3, sell_v3
    Way { program: &POOLS, buy: [194, 171, 28, 70, 104, 77, 91, 47], sell: [93, 246, 130, 60, 231, 233, 64, 178] }, // the pool: buy_exact_quote_in_v2, sell_v2
];
/// how the accounts of a curve and of a pool begin
const CURVE_HEAD: [u8; 8] = [23, 183, 248, 55, 96, 216, 172, 96];
const POOL_HEAD: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];

/// What was refused, as the network shows it ("custom program error"). The server and the page know these numbers. They start at 200: those of the shared
/// pockets start at 100, those of pump.fun at 6000.
#[repr(u32)]
#[derive(Clone, Copy)]
pub enum No {
    NotAllowed = 200, // neither the owner nor the program, for what is theirs to do
    IsStopped = 201,
    TooLate = 202, // the time of the program is over
    BadAmount = 203,
    OverEach = 204, // more than one purchase can take
    OverDay = 205,  // more than what is left for these 24 hours
    FeeTooHigh = 206,
    OtherPool = 207, // neither the curve of this token nor its pool
    TooLittle = 208, // the price moved too much
    BadAccount = 209,
    BadData = 210,
}
impl From<No> for ProgramError {
    fn from(e: No) -> Self {
        ProgramError::Custom(e as u32)
    }
}
type Res<T> = Result<T, ProgramError>;

// ------------------------------------------------------------------ what is written on the blockchain

/// The rules of a pocket. Little-endian, no gaps.
#[repr(C)]
pub struct Pocket {
    kind: u8,
    bump: u8, // of the address of its money
    stopped: u8,
    gap: [u8; 5],
    number: u64,
    owner: Address,
    bot: Address, // the wallet of the program. zeros: none
    until: i64,   // its last second. 0: no end
    each: u64,    // the most lamports that one purchase takes, our part included
    day: u64,     // the most that leaves in any 24 hours for all of them
    fee: u64,     // the most that one trade gives back to the program for the network
    step: i64,    // what left in each step of eight hours: the one that runs, and the three before it
    log: [u64; 4],
}
const KIND: u8 = 1;
const SIZE: usize = size_of::<Pocket>();
const _: () = assert!(SIZE == 152);

#[allow(clippy::mut_from_ref)]
#[inline(never)]
fn load<'a>(a: &'a AccountView, me: &Address) -> Res<&'a mut Pocket> {
    need(a.owned_by(me) && a.data_len() == SIZE, No::BadAccount)?;
    // SAFETY: the size is right, account data is aligned on eight bytes, the structure is plain numbers and addresses without gaps, for which any bytes are a
    // valid value, and nothing else holds a reference to this account's data: each instruction loads one pocket, once.
    let p = unsafe { &mut *(a.data_ptr() as *mut Pocket) };
    need(p.kind == KIND, No::BadAccount)?;
    Ok(p)
}
/// The pocket of somebody who signed.
#[inline(never)]
fn mine<'a>(owner: &AccountView, account: &'a AccountView, me: &Address) -> Res<&'a mut Pocket> {
    signed(owner)?;
    let p = load(account, me)?;
    need(same(&p.owner, owner.address()), No::NotAllowed)?;
    Ok(p)
}

// ------------------------------------------------------------------ small tools

/// What follows the first byte of an instruction: 64-bit words. An address takes four.
struct Words<'a>(&'a [u8]);
impl Words<'_> {
    /// exactly that many, or nothing is read
    fn exactly(&self, n: usize) -> ProgramResult {
        need(self.0.len() == n * 8, No::BadData)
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
#[inline(never)]
fn deposit(space: usize) -> Res<u64> {
    Rent::get()?.try_minimum_balance(space)
}
/// An address that a program can sign for, from its seeds.
#[inline(never)]
fn made(seeds: &[&[u8]], by: &Address) -> Res<Address> {
    Address::create_program_address(seeds, by).map_err(|_| No::BadAccount.into())
}
fn of_tokens(a: &AccountView) -> bool {
    a.owned_by(&TOKEN) || a.owned_by(&TOKEN22)
}
/// An account of a token program: `plain` bytes, or more for the newer one, which then says which kind it is.
#[inline(never)]
fn shaped(a: &AccountView, plain: usize, kind: u8) -> Res<bool> {
    let n = a.data_len();
    Ok(of_tokens(a) && (n == plain || (a.owned_by(&TOKEN22) && n > 165 && a.try_borrow()?[165] == kind)))
}
/// Is it a token account that the money of this pocket can sign for?
#[inline(never)]
fn held_by(a: &AccountView, money: &Address) -> Res<bool> {
    Ok(shaped(a, 165, 2)? && a.try_borrow()?[32..64] == *money.as_array())
}
#[inline(never)]
fn is_for(a: &AccountView, mint: &Address) -> Res<bool> {
    Ok(a.try_borrow()?[..32] == *mint.as_array())
}
/// How many tokens it holds.
#[inline(never)]
fn held(a: &AccountView) -> Res<u64> {
    Words(&a.try_borrow()?[..72]).at(8)
}
/// What an exchange has no reason to change on a token account: who may spend from it, and who may close it.
#[inline(never)]
fn seal(a: &AccountView) -> Res<[u8; 93]> {
    let mut s = [0; 93];
    s.copy_from_slice(&a.try_borrow()?[72..165]);
    Ok(s)
}
/// Writes in the history of the network what a trade did, for whoever reads it.
#[inline(never)]
fn tell(name: &[u8; 8], mint: &Address, n: [u64; 4]) {
    let mut b = [0u8; 72];
    b[..8].copy_from_slice(name);
    b[8..40].copy_from_slice(mint.as_array());
    for (i, x) in n.iter().enumerate() {
        b[40 + i * 8..48 + i * 8].copy_from_slice(&x.to_le_bytes());
    }
    let parts: [&[u8]; 1] = [&b];
    #[cfg(target_os = "solana")]
    // SAFETY: one slice, which lives until the end of this function.
    unsafe {
        solana_define_syscall::definitions::sol_log_data(parts.as_ptr() as *const u8, 1)
    };
    #[cfg(not(target_os = "solana"))]
    let _ = parts;
}

// ------------------------------------------------------------------ the money of a pocket

/// The address that holds the money. This program signs for it, nobody else can.
struct Money<'a> {
    pocket: &'a Address,
    bump: u8,
    at: &'a AccountView,
}
const THEIRS: usize = 24; // the accounts of one call to an exchange, at most
impl Money<'_> {
    #[inline(never)]
    fn call(&self, program: &Address, keys: &[InstructionAccount], data: &[u8], accounts: &[AccountView]) -> ProgramResult {
        let b = [self.bump];
        let seeds = [Seed::from(b"money"), Seed::from(self.pocket.as_array()), Seed::from(&b)];
        invoke_signed_with_bounds::<6, AccountView>(&InstructionView { program_id: program, accounts: keys, data }, accounts, &[Signer::from(&seeds)])
    }
    /// The same for a program whose accounts are only known by who built the transaction. The money is the only one that signs.
    #[inline(never)]
    fn ask(&self, program: &Address, data: &[u8], accounts: &[AccountView]) -> ProgramResult {
        need(accounts.len() <= THEIRS, No::BadData)?;
        let mut keys = [const { MaybeUninit::<InstructionAccount>::uninit() }; THEIRS];
        for (k, a) in keys.iter_mut().zip(accounts) {
            k.write(InstructionAccount::new(a.address(), a.is_writable(), same(a.address(), self.at.address())));
        }
        // SAFETY: as many as there are accounts were just written.
        let keys = unsafe { core::slice::from_raw_parts(keys.as_ptr() as *const InstructionAccount, accounts.len()) };
        let b = [self.bump];
        let seeds = [Seed::from(b"money"), Seed::from(self.pocket.as_array()), Seed::from(&b)];
        invoke_signed_with_bounds::<THEIRS, AccountView>(&InstructionView { program_id: program, accounts: keys, data }, accounts, &[Signer::from(&seeds)])
    }
    #[inline(never)]
    fn pay(&self, to: &AccountView, lamports: u64) -> ProgramResult {
        if lamports == 0 {
            return Ok(());
        }
        let mut d = [0; 12];
        d[0] = 2;
        d[4..].copy_from_slice(&lamports.to_le_bytes());
        let k = [InstructionAccount::writable_signer(self.at.address()), InstructionAccount::writable(to.address())];
        self.call(&SYSTEM, &k, &d, &[*self.at, *to])
    }
    /// Opens the usual account of this address for a token, unless it is there. The money pays its deposit.
    #[inline(never)]
    fn open(&self, account: &AccountView, mint: &AccountView, system: &AccountView, token: &AccountView) -> ProgramResult {
        if !account.is_data_empty() {
            return Ok(());
        }
        let k = [
            InstructionAccount::writable_signer(self.at.address()),
            InstructionAccount::writable(account.address()),
            InstructionAccount::readonly(self.at.address()),
            InstructionAccount::readonly(mint.address()),
            InstructionAccount::readonly(system.address()),
            InstructionAccount::readonly(token.address()),
        ];
        self.call(&ATA, &k, &[1], &[*self.at, *account, *self.at, *mint, *system, *token])
    }
    /// Closes a token account: its deposit comes back to the money, and so does the SOL that it wraps.
    #[inline(never)]
    fn shut(&self, account: &AccountView, token: &AccountView) -> ProgramResult {
        let k = [InstructionAccount::writable(account.address()), InstructionAccount::writable(self.at.address()), InstructionAccount::readonly_signer(self.at.address())];
        self.call(token.address(), &k, &[9], &[*account, *self.at, *self.at])
    }
}

// ------------------------------------------------------------------ the owner

/// Opens a pocket. Its money is an ordinary transfer, of the same transaction or later.
/// Accounts: owner (signs, and pays), pocket, system. Data: a number that this owner does not use yet, then the rules.
#[inline(never)]
fn open(me: &Address, a: &[AccountView], d: &Words) -> ProgramResult {
    let [owner, account, _system] = a else { return Err(No::BadData.into()) };
    signed(owner)?;
    d.exactly(9)?;
    let number = d.at(0)?;
    let n = number.to_le_bytes();
    let (address, bump) = Address::find_program_address(&[b"trader", owner.address().as_ref(), &n], me);
    need(same(account.address(), &address) && !account.owned_by(me), No::BadAccount)?;
    // Someone may have sent SOL to that address before (it is public): that must not block it ("create account allow prefund", on the network since 2026).
    let mut c = [0; 52]; // which one, lamports, space, owner
    c[0] = 13;
    c[4..12].copy_from_slice(&deposit(SIZE)?.saturating_sub(account.lamports()).to_le_bytes());
    c[12..20].copy_from_slice(&(SIZE as u64).to_le_bytes());
    c[20..].copy_from_slice(me.as_array());
    let k = [InstructionAccount::writable_signer(account.address()), InstructionAccount::writable_signer(owner.address())];
    let b = [bump];
    let seeds = [Seed::from(b"trader"), Seed::from(owner.address().as_array()), Seed::from(&n), Seed::from(&b)];
    invoke_signed_with_bounds::<2, AccountView>(&InstructionView { program_id: &SYSTEM, accounts: &k, data: &c }, &[*account, *owner], &[Signer::from(&seeds)])?;
    // SAFETY: just made by this program, with the right size, full of zeros, aligned on eight bytes.
    let p = unsafe { &mut *(account.data_ptr() as *mut Pocket) };
    p.kind = KIND;
    p.bump = Address::find_program_address(&[b"money", account.address().as_ref()], me).1;
    p.number = number;
    p.owner = *owner.address();
    rules(p, d, 1)
}
/// The last second of the program, its limits, its wallet.
#[inline(never)]
fn rules(p: &mut Pocket, d: &Words, i: usize) -> ProgramResult {
    let until = d.at(i)? as i64;
    need(until == 0 || until > now()?, No::TooLate)?;
    p.until = until;
    p.each = d.at(i + 1)?;
    p.day = d.at(i + 2)?;
    p.fee = d.at(i + 3)?;
    p.bot = d.key(i + 4)?;
    Ok(())
}
/// The owner changes the rules, all at once. Accounts: owner (signs), pocket. Data: the rules.
#[inline(never)]
fn change(me: &Address, a: &[AccountView], d: &Words) -> ProgramResult {
    let [owner, account] = a else { return Err(No::BadData.into()) };
    let p = mine(owner, account, me)?;
    d.exactly(8)?;
    rules(p, d, 0)
}
/// The owner stops everything, purchases and sales, until they say otherwise. Accounts: owner (signs), pocket. Data: 1 to stop, 0 to start again.
#[inline(never)]
fn stop(me: &Address, a: &[AccountView], d: &Words) -> ProgramResult {
    let [owner, account] = a else { return Err(No::BadData.into()) };
    let p = mine(owner, account, me)?;
    d.exactly(1)?;
    let yes = d.at(0)?;
    need(yes <= 1, No::BadData)?;
    p.stopped = yes as u8;
    Ok(())
}
/// The owner does what they like with their money: this asks another program for whatever they say, and the money signs. It sends SOL and tokens back to
/// them, closes the accounts of tokens, and so on. Accounts: owner (signs), pocket, money, the other program, then its accounts. Data: what it must do.
#[inline(never)]
fn act(me: &Address, a: &[AccountView], data: &[u8]) -> ProgramResult {
    let [owner, account, money, program, theirs @ ..] = a else { return Err(No::BadData.into()) };
    let p = mine(owner, account, me)?;
    need(!same(program.address(), me), No::NotAllowed)?;
    purse(me, account, p, money)?.ask(program.address(), data, theirs)
}
/// The owner closes their pocket: all its SOL comes back, and the deposit of its rules. Its tokens first, with `act`: if one was forgotten, the same owner can
/// open the pocket with the same number again, and find it there. Accounts: owner (signs), pocket, money, system.
#[inline(never)]
fn close(me: &Address, a: &[AccountView], d: &Words) -> ProgramResult {
    let [owner, account, money, _system] = a else { return Err(No::BadData.into()) };
    let p = mine(owner, account, me)?;
    d.exactly(0)?;
    purse(me, account, p, money)?.pay(owner, money.lamports())?;
    let (mut owner, mut account) = (*owner, *account); // the same accounts, whose sums can be written
    owner.set_lamports(owner.lamports().checked_add(account.lamports()).ok_or(ProgramError::ArithmeticOverflow)?);
    account.set_lamports(0);
    account.close()
}
/// The money of a pocket, checked: its address comes from the pocket.
#[inline(never)]
fn purse<'a>(me: &Address, account: &'a AccountView, p: &Pocket, money: &'a AccountView) -> Res<Money<'a>> {
    need(same(money.address(), &made(&[b"money", account.address().as_ref(), &[p.bump]], me)?), No::BadAccount)?;
    Ok(Money { pocket: account.address(), bump: p.bump, at: money })
}

// ------------------------------------------------------------------ the program

/// A trade that the program asks for, once everything that a purchase and a sale have in common was checked.
struct Trade<'a> {
    p: &'a mut Pocket,
    money: Money<'a>,
    bot: &'a AccountView,
    till: &'a AccountView,
    mint: &'a AccountView,
    bag: &'a AccountView,  // the tokens of the pocket
    wrap: &'a AccountView, // its SOL in its wrapping, for the time of a trade in a pool
    wsol: &'a AccountView,
    token: &'a AccountView, // the program of this token
    plain: &'a AccountView, // the one of wrapped SOL
    system: &'a AccountView,
    theirs: &'a [AccountView],
    way: &'static Way,
    pool: bool,
    amount: u64,
    least: u64,
    fee: u64,
}
/// Accounts: the wallet of the program (signs, and pays the network), pocket, money, till, mint, the money's account for it, the money's account for wrapped SOL, the
/// mint of wrapped SOL, the token program of the mint, the one of wrapped SOL, token account program, system, the exchange, then the accounts that this exchange wants.
/// Data: which way, amount, the least that must come, what the program gets back for the network, two numbers that make the addresses of the curve or of the pool.
#[inline(never)]
fn ready<'a>(me: &Address, a: &'a [AccountView], d: &Words) -> Res<Trade<'a>> {
    let [bot, account, money, till, mint, bag, wrap, wsol, token, plain, _ata, system, exchange, theirs @ ..] = a else { return Err(No::BadData.into()) };
    signed(bot)?;
    d.exactly(6)?;
    let p = load(account, me)?;
    need(same(&p.bot, bot.address()), No::NotAllowed)?;
    need(p.stopped == 0, No::IsStopped)?;
    need(p.until == 0 || now()? <= p.until, No::TooLate)?;
    let (which, amount, least, fee) = (d.at(0)?, d.at(1)?, d.at(2)?, d.at(3)?);
    need(fee <= p.fee, No::FeeTooHigh)?;
    let way = WAYS.get(which as usize).ok_or(No::BadData)?;
    let money = purse(me, account, p, money)?;
    let fine = same(exchange.address(), way.program)
        && same(till.address(), &TILL)
        && same(wsol.address(), &WSOL)
        && !same(mint.address(), &WSOL)
        && same(plain.address(), &TOKEN)
        && shaped(mint, 82, 1)?
        && mint.owned_by(token.address());
    need(fine, No::BadAccount)?;
    let pool = same(way.program, &POOLS);
    at_home(mint.address(), pool, d.at(4)? as u8, d.at(5)? as u8, theirs)?;
    only_these(money.at.address(), mint.address(), theirs)?;
    Ok(Trade { p, money, bot, till, mint, bag, wrap, wsol, token, plain, system, theirs, way, pool, amount, least, fee })
}
/// The trade happens on the curve of this token, or in the pool that pump.fun made for it, and nowhere else. Both addresses come from the token: the accounts that the
/// exchange receives hold that one, and no other curve or pool.
#[inline(never)]
fn at_home(mint: &Address, pool: bool, bump: u8, maker: u8, theirs: &[AccountView]) -> ProgramResult {
    let home = if pool {
        let who = made(&[b"pool-authority", mint.as_ref(), &[maker]], &PUMP)?;
        made(&[b"pool", &[0, 0], who.as_ref(), mint.as_ref(), WSOL.as_ref(), &[bump]], &POOLS)?
    } else {
        made(&[b"bonding-curve", mint.as_ref(), &[bump]], &PUMP)?
    };
    let mut there = false;
    for a in theirs {
        if !(a.owned_by(&PUMP) || a.owned_by(&POOLS)) || a.data_len() < 8 {
            continue;
        }
        let d = a.try_borrow()?;
        if d[..8] == CURVE_HEAD || d[..8] == POOL_HEAD {
            need(same(a.address(), &home), No::OtherPool)?;
            there = true;
        }
    }
    need(there, No::OtherPool)
}
/// The exchange sees the tokens of this trade and the wrapped SOL, and no other tokens of this pocket: a coin can be paid with another coin.
#[inline(never)]
fn only_these(money: &Address, mint: &Address, theirs: &[AccountView]) -> ProgramResult {
    for a in theirs {
        if held_by(a, money)? {
            need(is_for(a, mint)? || is_for(a, &WSOL)?, No::BadAccount)?;
        }
    }
    Ok(())
}
impl Trade<'_> {
    /// The tokens of the pocket, in an account that is really its own and really for this token.
    #[inline(never)]
    fn here(&self) -> Res<u64> {
        need(held_by(self.bag, self.money.at.address())? && is_for(self.bag, self.mint.address())?, No::BadAccount)?;
        held(self.bag)
    }
    /// Asks the exchange. `least` is checked there, then here again.
    #[inline(never)]
    fn swap(&self, which: &[u8; 8], amount: u64) -> ProgramResult {
        let mut b = [0; 24];
        b[..8].copy_from_slice(which);
        b[8..16].copy_from_slice(&amount.to_le_bytes());
        b[16..].copy_from_slice(&self.least.max(1).to_le_bytes());
        self.money.ask(self.way.program, &b, self.theirs)?;
        // it is still an ordinary address that holds SOL, whatever the exchange did
        need(self.money.at.owned_by(&SYSTEM) && self.money.at.is_data_empty(), No::BadAccount)
    }
    #[inline(never)]
    fn open_wrap(&self) -> ProgramResult {
        self.money.open(self.wrap, self.wsol, self.system, self.plain)?;
        need(held_by(self.wrap, self.money.at.address())? && is_for(self.wrap, &WSOL)?, No::BadAccount)
    }
    /// Our part, and the network fee of the program. Ours never stops a trade: when our address is empty, a sum too small to open it stays in the pocket.
    #[inline(never)]
    fn parts(&self, cut: u64) -> ProgramResult {
        if self.till.lamports().saturating_add(cut) >= deposit(0)? {
            self.money.pay(self.till, cut)?;
        }
        self.money.pay(self.bot, self.fee)
    }
}
/// A purchase. `amount`: lamports, our part included. `least`: the fewest tokens that must come.
#[inline(never)]
fn buy(me: &Address, a: &[AccountView], d: &Words) -> ProgramResult {
    let t = ready(me, a, d)?;
    need(t.amount >= CUT, No::BadAmount)?;
    need(t.amount <= t.p.each, No::OverEach)?;
    let had = t.money.at.lamports();
    t.money.open(t.bag, t.mint, t.system, t.token)?;
    let (before, sealed) = (t.here()?, seal(t.bag)?);
    let cut = t.amount / CUT;
    let net = t.amount - cut;
    t.parts(cut)?;
    if t.pool {
        t.open_wrap()?;
        t.money.pay(t.wrap, net)?;
        t.money.call(&TOKEN, &[InstructionAccount::writable(t.wrap.address())], &[17], &[*t.wrap])?; // counts the SOL that just came
    }
    t.swap(&t.way.buy, net)?;
    if t.pool {
        t.money.shut(t.wrap, t.plain)?;
    }
    let got = t.here()?.saturating_sub(before);
    need(got >= t.least.max(1), No::TooLittle)?;
    need(seal(t.bag)? == sealed, No::BadAccount)?;
    let left = had.saturating_sub(t.money.at.lamports());
    let asked = t.amount.checked_add(t.fee).ok_or(No::BadAmount)?;
    need(left <= asked.saturating_add(deposit(DEPOSITS)?), No::OverEach)?;
    count(t.p, left.max(asked))?;
    tell(b"bought\0\0", t.mint.address(), [left, got, t.fee, cut]);
    Ok(())
}
/// A sale. `amount`: tokens, all of them when it is more than what is here. `least`: the fewest lamports that must come, before our part and the network fee.
#[inline(never)]
fn sell(me: &Address, a: &[AccountView], d: &Words) -> ProgramResult {
    let t = ready(me, a, d)?;
    let (here, sealed) = (t.here()?, seal(t.bag)?);
    let amount = t.amount.min(here);
    need(amount > 0, No::BadAmount)?;
    let had = t.money.at.lamports();
    if t.pool {
        t.open_wrap()?;
    }
    t.swap(&t.way.sell, amount)?;
    if t.pool {
        t.money.shut(t.wrap, t.plain)?;
    }
    let left = t.here()?;
    need(left == here - amount, No::BadAmount)?;
    need(seal(t.bag)? == sealed, No::BadAccount)?;
    let got = t.money.at.lamports().saturating_sub(had);
    need(got >= t.least.max(1), No::TooLittle)?;
    let cut = got / CUT;
    need(t.fee <= got - cut, No::FeeTooHigh)?;
    if left == 0 {
        t.money.shut(t.bag, t.token)?;
    }
    t.parts(cut)?;
    tell(b"sold\0\0\0\0", t.mint.address(), [amount, got, t.fee, cut]);
    Ok(())
}
/// What a purchase takes counts for 24 hours at least, and 32 at most.
#[inline(never)]
fn count(p: &mut Pocket, lamports: u64) -> ProgramResult {
    let step = now()? / STEP;
    let n = (step - p.step).clamp(0, 4) as usize;
    if n > 0 {
        p.log.copy_within(..4 - n, n);
        p.log[..n].fill(0);
        p.step = step;
    }
    p.log[0] = p.log[0].checked_add(lamports).ok_or(No::OverDay)?;
    let all: u128 = p.log.iter().map(|x| *x as u128).sum();
    need(all <= p.day as u128, No::OverDay)
}

const MOST: usize = 13 + THEIRS;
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
    // SAFETY: the first `n` were just written.
    let a = unsafe { core::slice::from_raw_parts(a.as_ptr() as *const AccountView, n) };
    let me = c.program_id();
    let (what, data) = c.instruction_data().split_first().ok_or(No::BadData)?;
    let d = &Words(data);
    match what {
        0 => open(me, a, d),
        1 => change(me, a, d),
        2 => stop(me, a, d),
        3 => act(me, a, data),
        4 => close(me, a, d),
        5 => buy(me, a, d),
        6 => sell(me, a, d),
        _ => Err(No::BadData.into()),
    }
}

pinocchio::lazy_program_entrypoint!(process);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();
