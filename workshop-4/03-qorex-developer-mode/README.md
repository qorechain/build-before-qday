# QoreX 1.2.5 for developers: providers, Developer mode, safer approvals

**What you need:** the QoreX extension 0.4.5 (Chrome or Firefox) or the QoreX app 1.2.5 (iPhone
or Android), and the [Hybrid Inspector](../../workshop-1/03-hybrid-inspector) from Workshop 1.
**Network:** the QoreChain testnet `qorechain-diana`. Test QOR has no value.

There is no new code here: this guide shows what QoreX gives a dApp developer today, using the
Hybrid Inspector app you already have.

## What a dApp talks to

QoreX injects three providers into every page:

| Provider | For | Standard |
|---|---|---|
| `window.ethereum` | EVM dApps, with QoreX announced through EIP-6963 | EIP-1193 |
| `window.qorex.native` | native QoreChain transactions, signed with secp256k1 and ML-DSA-87 | QoreX API |
| `window.qorex.svm` | the SVM lane | QoreX API |

Packages that plug QoreX into the usual kits, all on npm:

| Package | Use |
|---|---|
| `@qorechain/qorex-rainbowkit` | QoreX in RainbowKit (EVM) |
| `@qorechain/qorex-cosmos-kit`, `@qorechain/qorex-interchain-kit` | QoreX in Cosmos Kit and Interchain Kit |
| `@qorechain/qorex-types` | TypeScript types for `window.qorex` |
| `@qorechain/qorex-wallet-mock`, `@qorechain/qorex-synpress` | test your dApp against QoreX in CI |
| `@qorechain/sdk`, `@qorechain/wallet-adapter` | build and send hybrid-signed transactions |

## Step by step

### Step 1: turn on Developer mode

The steps below are for the extension 0.4.5 on Chrome or Firefox. In the QoreX app you turn
Developer mode on in Settings. The Safari extension is an older version.

In the extension, click the version number (`v0.4.5`) at the bottom of the home screen seven
times. A **Developer mode** box appears with:

- **Developer tools**
- **Switch to testnet (diana)**: click it.
- **Turn off developer mode**

Turn it on before you use your dApp: the request log only records requests made while Developer
mode is on.

### Step 2: start the Hybrid Inspector

```sh
cd ../../workshop-1/03-hybrid-inspector
pnpm install
pnpm dev
```
Open the address it prints (usually `http://localhost:5173`) and connect QoreX.

### Step 3: a request while the wallet is locked

Click **Lock** in QoreX. In the Inspector, send 0.001 QOR to yourself with the memo
`Workshop 4`.

QoreX now asks for your password **and names the site** that is asking, so a locked wallet can
never be made to sign silently, and you always know who is asking. Unlock and approve: the
approval shows the amount, the recipient and the memo, and the transaction is signed with both
keys.

### Step 4: Developer tools

Open **Developer tools**. Under **Transactions**:

- **Request log:** every request each site made to QoreX, with its method, its parameters and
  what you answered.
- **Transaction inspector:** paste a transaction hash (or a request) into **Hash or request** and
  click **Inspect** to see what the chain recorded for it, without leaving the wallet.

Developer mode has 17 tools in all; open each one to see what it does.

## Also new in QoreX 1.2.5

- **Manual EVM windows default to QOR transfers only.** A dApp that needs more asks for it, and
  you see what you grant.
- **PQC multisig:** a shared account whose members each sign post-quantum.
- **Key rotation and repair:** replace or fix your ML-DSA-87 key on chain without changing your
  address.
