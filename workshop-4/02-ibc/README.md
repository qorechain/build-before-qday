# QOR to the Cosmos Hub and back, over IBC

**Language:** JavaScript (Node.js). **Packages:** `@qorechain/qoresign`, cosmjs.
**Networks:** the QoreChain testnet `qorechain-diana` and the Cosmos Hub testnet `provider`.
Test tokens have no value.

## What it does, in plain words

IBC is how Cosmos chains move tokens between each other without a custodian: each chain runs a
light client of the other and checks proofs. The QoreChain testnet has ten IBC channels today
(Cosmos Hub, Osmosis, Injective, Akash, Celestia, Coreum, dYdX, Fetch, Allora and ixo), and
**QORel**, the QoreChain relayer, carries the packets between them.

This app sends 0.5 QOR from the QoreChain testnet to the Cosmos Hub testnet and back:

1. One key gives you two addresses: `qor1...` on QoreChain and `cosmos1...` on the Hub.
2. **There:** the transfer is signed on QoreChain with both keys, secp256k1 and ML-DSA-87, and
   the chain checks both. QORel carries the packet and a proof to the Hub. The Hub's light
   client of QoreChain checks the proof and mints a **voucher** for the QOR.
3. **Back:** on the Hub the transfer is signed the Hub's way. On QoreChain, the light client of
   the Hub checks the proof, the voucher is burned and the original QOR is released.

Each way takes a few seconds.

### Words you will see

- **Channel:** a lane between two chains. QoreChain's `channel-0` is the Hub's `channel-600`.
- **Voucher:** what the Hub holds while the QOR is locked on QoreChain. Its name is
  `ibc/` plus the SHA-256 of `transfer/channel-600/uqor`.
- **Escrow:** the account on QoreChain where sent QOR waits until the voucher comes back.
- **Rate limit:** each QOR channel lets at most 1% of the QOR supply cross in 24 hours, as a
  safety brake.

## What you need

| Tool | Why | Install |
|---|---|---|
| Node.js 20 or newer | runs `ibc.mjs` | [nodejs.org](https://nodejs.org) |
| About 2 test QOR | the transfer and the fees | [dashboard.qorechain.io/faucet](https://dashboard.qorechain.io/faucet) |
| A little test ATOM | fees on the Hub for the way back | `node ibc.mjs hub-faucet` (the Hub's public testnet faucet) |

## Step by step

### Step 1: install

```sh
npm install
node ibc.mjs help
```

### Step 2: one key, two chains

```sh
node ibc.mjs init
```
Creates an account and prints its two addresses. The secret words are saved in
`~/.config/qday-w4/traveler.json`, readable only by you, and never printed. (Set `QDAY_DIR` to
keep them somewhere else.) Paste the `qor1...` address into the faucet.

### Step 3: the channels

```sh
node ibc.mjs channels
```
Reads every IBC channel on the QoreChain testnet and the chain at the other end. No account
needed. It also shows the mainnet count: IBC on mainnet is not live yet.

### Step 4: register the post-quantum key, get ATOM

```sh
node ibc.mjs register
node ibc.mjs hub-faucet
node ibc.mjs status
```
`register` puts your ML-DSA-87 public key on chain once, so every later QoreChain transaction is
checked against it. `hub-faucet` asks the Hub's testnet faucet for ATOM. `status` shows QOR on
QoreChain, the voucher and ATOM on the Hub, and whether your key is on chain (`yes`).

### Step 5: there

```sh
node ibc.mjs send 0.5
```
Builds an ICS-20 `MsgTransfer` on `channel-0`, signs it with both keys through QoreSign, and
waits until the voucher shows up on the Hub. You see the packet number, the block, an explorer
link and the seconds it took.

### Step 6: and back

```sh
node ibc.mjs back
```
Sends every voucher back through `channel-600`, signed with a normal cosmjs client on the Hub
at the Hub's current gas price, then waits until the QOR is back on QoreChain.

## How the code is organised

One file, `ibc.mjs`. `sendTx()` builds and signs a hybrid QoreChain transaction with QoreSign;
`hubWallet()` turns the same secret words into a Hub wallet with the `cosmos` prefix. Each
command is one function in the `cmds` object.

## Going further

- Run the same flow on another channel: change `CHANNEL` and `HUB_CHANNEL` and the endpoints of
  the other chain. `node ibc.mjs channels` lists them all.
- QORel is open source and installs with `brew install qorechain/tap/qorel` or the container
  `ghcr.io/qorechain/qorel`. Run it with your own keys, never with someone else's.
