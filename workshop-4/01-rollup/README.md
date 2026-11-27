# A rollup that settles post-quantum: withdrawals, receipts, fraud proofs

**Language:** JavaScript (Node.js). **Package:** `@qorechain/rdk` (the Rollup Development Kit).
**Network:** the QoreChain testnet `qorechain-diana` only. Test QOR has no value.

## What it does, in plain words

A rollup runs its own transactions off the main chain and only sends QoreChain a short summary
from time to time: a **batch**. This app runs a small optimistic rollup on QoreChain and walks
through its whole life:

1. **Create** the rollup and lock a stake.
2. **Bond** the operator: money it loses if it lies.
3. **Deposit** QOR into two rollup accounts, Ana and Ben, and post their transactions to the
   rollup's inbox on QoreChain.
4. **Submit batch 0**: the new state root and the withdrawals root, signed with ML-DSA-87.
5. Wait out the **challenge window** (one hour on the testnet). The batch becomes final.
6. **Withdraw**: a Merkle proof pays the QOR out on QoreChain. Trying the same withdrawal again
   is refused.
7. Build a **settlement receipt** that anyone can check against the chain. Change one character
   and it is no longer valid.
8. **Cheat**: the operator publishes a batch with a wrong state root on purpose.
9. **Watchtower**: another account replays the rollup's transactions, finds the wrong root and
   proves it on chain. The batch is rejected and the operator's bond is slashed: half burned,
   half paid to whoever proved the fraud.

### Words you will see

- **Optimistic rollup:** batches are accepted at once and become final only if nobody proves
  them wrong during the challenge window.
- **qledger-v1:** a simple ledger the chain itself knows how to re-execute, so a fraud proof
  can be checked on chain. Accounts inside it sign with ML-DSA-44.
- **Based sequencing:** the order of rollup transactions comes from the inbox on QoreChain, not
  from the operator, so the operator cannot reorder or censor what was posted.
- **Anchor:** the batch's state root, signed by the rollup's creator with ML-DSA-87 and stored
  on chain. A settlement receipt points at it.

## What you need

| Tool | Why | Install |
|---|---|---|
| Node.js 20 or newer | runs `rollup.mjs` | [nodejs.org](https://nodejs.org) |
| About 12,010 test QOR on the operator account | 10,000 rollup stake, 1,000 for the sidechain slot, 1,000 submitter bond, a few QOR for deposits and fees | the faucet gives 100 QOR a day, so ask the fest team on the [build.qorechain.io](https://build.qorechain.io) channels for a larger testnet grant |
| A few test QOR on the watchtower account | fees | [dashboard.qorechain.io/faucet](https://dashboard.qorechain.io/faucet) |

Without the large grant you can still run `rollups` and read every command below: they show
what the RDK does at each step.

## Step by step

### Step 1: install

```sh
npm install
node rollup.mjs help
```
Installs `@qorechain/rdk` at the exact version in `package-lock.json` and lists every command.

### Step 2: see every rollup on the testnet

```sh
node rollup.mjs rollups
```
Reads the chain, no account needed: every rollup, its status, how it settles (optimistic or
zk) and its VM. It also prints the stake and the bond the chain asks for today.

### Step 3: create two accounts

```sh
node rollup.mjs init
```
Creates the **operator** and the **watchtower**, and prints their `qor1...` addresses. Their
secret words are saved in `~/.config/qday-w4/operator.json` and `watcher.json`, readable only by
you, and never printed. The operator file also holds two random seeds for Ana's and Ben's rollup
keys. (Set `QDAY_DIR` to keep them somewhere else.) Fund both accounts (see above).

### Step 4: create the rollup and submit batch 0

```sh
node rollup.mjs prepare
```
One command, safe to run again if something stops halfway (it remembers what it did in
`~/.config/qday-w4/rollup-state.json`):

- `createRollup` with `qledger-v1` execution and based sequencing.
- `bondRollupSubmitter`: the 1,000 QOR bond.
- Two deposits: 3 QOR for Ana, 1 QOR for Ben.
- Three rollup transactions posted to the inbox, each signed with the sender's ML-DSA-44 key:
  Ana pays Ben 0.5 QOR, Ana withdraws 0.3 QOR, Ben withdraws 0.2 QOR.
- `planQledgerBatch` reads the inbox back, re-executes it and gives the new state root and
  withdrawals root. `submitBatch` sends batch 0, and the RDK signs its anchor with ML-DSA-87.

Every line prints `ok` with the block and an explorer link. The batch shows as `submitted`.

### Step 5: wait an hour, then check

```sh
node rollup.mjs status
```
The rollup, the operator's stake, the withdrawals pool, the bond, and each batch. After the
one-hour window batch 0 shows `finalized`.

### Step 6: withdraw to QoreChain

```sh
node rollup.mjs withdraw 0
node rollup.mjs withdraw 1
```
Withdrawal 0 is Ana's 0.3 QOR, withdrawal 1 is Ben's 0.2 QOR. The script builds a Merkle proof
that the withdrawal is in batch 0's withdrawals root (`qledgerWithdrawalProof`), and the chain
checks it against the root it stored before paying. Then the script sends the same withdrawal
again: `REFUSED`. A withdrawal is paid once.

### Step 7: a settlement receipt

```sh
node rollup.mjs receipt 0
```
`buildSettlementReceipt` makes a small JSON file, saved next to your keys. Anyone can check it
with `verifySettlementReceipt`, which re-reads everything from QoreChain and does not trust the
file:

| Check | What it proves |
|---|---|
| rollupLayerBinding | the rollup belongs to the layer the receipt names |
| batchStateRoot | the chain's batch carries exactly this state root |
| anchorOnChain | an anchor with every field of the receipt exists on chain |
| creatorAuthority | the signing key was read from the chain, not from the receipt |
| pqcSignature | the ML-DSA-87 signature over the anchor verifies |
| chainBinding | the receipt belongs to this chain, not a copy elsewhere |

The script then changes one hex digit of the root and checks again: `NOT VALID`. Useful for an
exchange, an auditor or another chain that needs proof of a rollup's state.

### Step 8: a dishonest operator

```sh
node rollup.mjs cheat
```
Ben pays Ana 0.1 QOR inside the rollup, and the operator submits batch 1 with one bit of the
state root flipped. The chain accepts it for now; the bond is at stake for the next hour.

### Step 9: the watchtower

```sh
node rollup.mjs watchtower
```
Uses the watchtower account, not the operator:

1. reads batch 1 from the chain;
2. reads exactly the inbox range batch 1 consumed (`fetchQledgerEntries`) and replays it from
   batch 0's state, which gives the honest root;
3. builds the fraud proof (`buildQledgerFraudProof`) and checks it locally (`checkQledgerFraud`);
4. sends `challengeBatch`. The chain re-executes the batch itself, rejects it and slashes the
   bond: half burned, half to the watchtower. The script prints the watchtower's balance
   before and after.

The testnet already has independent watchtowers. If one of them proves the fraud first (it can
take a single block), the script says the batch is already rejected and only runs the local
check. Either way the operator loses the bond.

To cheat again, top the bond back up first:

```sh
node rollup.mjs bond
```

## How the code is organised

One file, `rollup.mjs`. Each command is one function in the `cmds` object, in the order above.
`connect()` turns an account file into an RDK transaction client that signs every transaction
with both keys: secp256k1 and ML-DSA-87.

## Going further

- The RDK exists in TypeScript, Python, Rust, Go and Java, with a CLI (`qorollup`) and a
  project template. See [github.com/qorechain](https://github.com/qorechain).
- `watchBatches` follows new batches as they land: the start of a watchtower that runs all day.
- A rollup can also keep its posted data private with ML-KEM-1024 envelopes (see
  [Workshop 3, QoreSeal](../../workshop-3/01-qoreseal)).
