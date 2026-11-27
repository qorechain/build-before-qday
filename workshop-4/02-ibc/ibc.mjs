// IBC demo for Workshop 4: QOR from the QoreChain testnet to the Cosmos Hub
// testnet and back, over IBC, relayed by QORel. Testnet only.
// Keys live in ~/.config/qday-w4/<name>.json, readable only by you, never printed.
//
//   node ibc.mjs help

import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { DirectSecp256k1HdWallet, encodePubkey, makeAuthInfoBytes } from "@cosmjs/proto-signing";
import { GasPrice, SigningStargateClient } from "@cosmjs/stargate";
import { MsgTransfer } from "cosmjs-types/ibc/applications/transfer/v1/tx";
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import {
  addressFromPublicKey, buildRegisterPqKeyMessage, deriveCanonicalPqKey, deriveClassicalKey, signHybrid,
} from "@qorechain/qoresign";
import { fetchPqKeyStatus, simulateTx, submitWithSignBytesFallback, broadcastTx } from "@qorechain/qoresign/network";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const QORE = { rest: "https://api-testnet.qore.host", chainId: "qorechain-diana", explorer: "https://dashboard.qorechain.io/explorer/tx/" };
const HUB = {
  rest: "https://rest.provider-sentry-01.ics-testnet.polypore.xyz",
  rpc: "https://rpc.provider-sentry-01.ics-testnet.polypore.xyz",
  chainId: "provider",
  explorer: "https://www.mintscan.io/ics-testnet-provider/tx/",
};
const CHANNEL = "channel-0"; // QoreChain testnet side
const HUB_CHANNEL = "channel-600"; // Cosmos Hub testnet side
const KEYDIR = process.env.QDAY_DIR ?? path.join(os.homedir(), ".config", "qday-w4");

const c = { b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m` };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const short = (a) => `${a.slice(0, 12)}…${a.slice(-6)}`;

async function getJson(base, p) {
  const r = await fetch(`${base}${p}`);
  return r.ok ? r.json() : null;
}

// ---------- the account: ONE mnemonic, the same key on both chains ----------

function keyFile(name) {
  if (!/^[a-z0-9-]{1,20}$/.test(name ?? "")) throw new Error("use a short lowercase name, for example traveler");
  return path.join(KEYDIR, `${name}.json`);
}

function load(name = "traveler") {
  const f = keyFile(name);
  if (!fs.existsSync(f)) throw new Error(`no account "${name}": run  node ibc.mjs init`);
  const { mnemonic } = JSON.parse(fs.readFileSync(f, "utf8"));
  const classical = deriveClassicalKey({ mnemonic });
  const address = addressFromPublicKey(classical.publicKey, "secp256k1").bech32;
  const pq = deriveCanonicalPqKey({ mnemonic, address });
  return { name, mnemonic, classical, address, pq };
}

async function hubWallet(acc) {
  // Same mnemonic, same BIP-44 path (coin type 118): the cosmos1 address is the
  // same 20 bytes as the qor1 address, in another prefix.
  const w = await DirectSecp256k1HdWallet.fromMnemonic(acc.mnemonic, { prefix: "cosmos" });
  const [a] = await w.getAccounts();
  return { wallet: w, address: a.address };
}

// ---------- balances and the voucher ----------

async function qoreBalance(address) {
  const b = await getJson(QORE.rest, `/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  return BigInt(b?.balance?.amount ?? 0);
}

async function hubBalances(address) {
  const b = await getJson(HUB.rest, `/cosmos/bank/v1beta1/balances/${address}`);
  return b?.balances ?? [];
}

// The voucher denom on the Hub: ibc/ + SHA-256 of "transfer/channel-600/uqor".
async function voucherDenom() {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`transfer/${HUB_CHANNEL}/uqor`));
  return `ibc/${Buffer.from(h).toString("hex").toUpperCase()}`;
}

async function hubVoucher(address) {
  const v = await voucherDenom();
  return BigInt((await hubBalances(address)).find((b) => b.denom === v)?.amount ?? 0);
}

const qor = (u) => `${(Number(u) / 1e6).toFixed(6)} QOR`;

// ---------- hybrid-signed QoreChain transaction ----------

async function sendTx(acc, msgs, mode = "hybrid") {
  const info = (await getJson(QORE.rest, `/cosmos/auth/v1beta1/account_info/${acc.address}`))?.info;
  if (!info) throw new Error(`${acc.address} does not exist on chain yet: fund it first`);
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages: msgs })).finish();
  const sign = (gas) =>
    signHybrid({
      chainId: QORE.chainId,
      accountNumber: BigInt(info.account_number),
      bodyBytes,
      authInfoBytes: makeAuthInfoBytes(
        [{ pubkey: encodePubkey(encodeSecp256k1Pubkey(acc.classical.publicKey)), sequence: BigInt(info.sequence ?? "0") }],
        [{ denom: "uqor", amount: ((gas + 9n) / 10n).toString() }],
        Number(gas), undefined, undefined, 1,
      ),
      classicalKey: acc.classical,
      pqKey: acc.pq,
      mode,
    }).txBytes;
  const sim = await simulateTx({ rest: QORE.rest, txBytes: sign(600_000n) });
  const res = mode === "hybrid"
    ? await submitWithSignBytesFallback({ rest: QORE.rest, chainId: QORE.chainId, sign: () => sign(sim.suggestedGasLimit) })
    : await broadcastTx({ rest: QORE.rest, txBytes: sign(sim.suggestedGasLimit) });
  if (res.code !== 0) throw new Error(`refused: ${res.log ?? res.raw_log ?? `code ${res.code}`}`);
  for (let i = 0; i < 40; i++) {
    const tx = await getJson(QORE.rest, `/cosmos/tx/v1beta1/txs/${res.txhash}`);
    if (tx) {
      if (tx.tx_response.code !== 0) throw new Error(`failed in block: ${tx.tx_response.raw_log}`);
      return { hash: res.txhash, height: tx.tx_response.height, tx };
    }
    await sleep(1500);
  }
  throw new Error(`${res.txhash} was not committed`);
}

async function waitFor(label, check, seconds = 120) {
  const t0 = Date.now();
  process.stdout.write(c.d(`  waiting for ${label}`));
  for (;;) {
    const v = await check();
    if (v) {
      const s = ((Date.now() - t0) / 1000).toFixed(0);
      process.stdout.write("\n");
      return s;
    }
    if (Date.now() - t0 > seconds * 1000) {
      process.stdout.write("\n");
      throw new Error(`${label}: nothing after ${seconds} s (the relayer may be busy; run status in a minute)`);
    }
    process.stdout.write(c.d("."));
    await sleep(2000);
  }
}

// ---------- commands ----------

const cmds = {
  async init(name = "traveler") {
    fs.mkdirSync(KEYDIR, { recursive: true, mode: 0o700 });
    const f = keyFile(name);
    if (fs.existsSync(f)) { console.log(`${name} already exists: ${load(name).address}`); return; }
    fs.writeFileSync(f, JSON.stringify({ mnemonic: generateMnemonic(wordlist, 256) }), { mode: 0o600 });
    const acc = load(name);
    const hub = await hubWallet(acc);
    console.log(`${c.b(name)} created`);
    console.log(`  QoreChain testnet  ${acc.address}`);
    console.log(`  Cosmos Hub testnet ${hub.address}   (same key, other prefix)`);
    console.log(c.d(`keys saved in ${f} (only you can read it)`));
  },

  async channels() {
    const ch = (await getJson(QORE.rest, "/ibc/core/channel/v1/channels"))?.channels ?? [];
    const clients = (await getJson(QORE.rest, "/ibc/core/client/v1/client_states"))?.client_states ?? [];
    const conns = (await getJson(QORE.rest, "/ibc/core/connection/v1/connections"))?.connections ?? [];
    const chainOf = (connId) => {
      const conn = conns.find((x) => x.id === connId);
      return clients.find((x) => x.client_id === conn?.client_id)?.client_state?.chain_id ?? "?";
    };
    console.log(c.b(`IBC channels on the QoreChain testnet (${ch.length}), read from ${QORE.rest}`));
    for (const x of ch) {
      console.log(`  ${x.channel_id.padEnd(10)} ${x.port_id}  ${x.state === "STATE_OPEN" ? c.g("OPEN") : x.state}  ->  ${chainOf(x.connection_hops[0]).padEnd(18)} their ${x.counterparty.channel_id}`);
    }
    const main = (await getJson("https://api.qore.host", "/ibc/core/channel/v1/channels"))?.channels ?? [];
    console.log(c.d(`\n  mainnet: ${main.length} channels (IBC on mainnet is not live yet)`));
  },

  async status(name = "traveler") {
    const acc = load(name);
    const hub = await hubWallet(acc);
    const pq = await fetchPqKeyStatus({ rest: QORE.rest, address: acc.address });
    const atom = (await hubBalances(hub.address)).find((b) => b.denom === "uatom")?.amount ?? "0";
    console.log(c.b("QoreChain testnet") + `  ${acc.address}`);
    console.log(`  QOR          ${qor(await qoreBalance(acc.address))}     ML-DSA-87 key on chain: ${pq.registered ? c.g("yes") : c.r("no")}`);
    console.log(c.b("Cosmos Hub testnet") + ` ${hub.address}`);
    console.log(`  QOR voucher  ${qor(await hubVoucher(hub.address))}   ${c.d(await voucherDenom())}`);
    console.log(`  ATOM (fees)  ${(Number(atom) / 1e6).toFixed(4)} ATOM`);
  },

  async register(name = "traveler") {
    const acc = load(name);
    const pq = await fetchPqKeyStatus({ rest: QORE.rest, address: acc.address });
    if (pq.registered) { console.log("ML-DSA-87 key already registered"); return; }
    const msg = buildRegisterPqKeyMessage({ chainId: QORE.chainId, account: acc.address, pqKey: acc.pq, classicalPublicKey: acc.classical.publicKey });
    const r = await sendTx(acc, [msg], "classicalOnly");
    console.log(`ML-DSA-87 key registered  ${QORE.explorer}${r.hash}`);
  },

  // Free ATOM for Hub fees, from the public Cosmos Hub testnet faucet.
  async "hub-faucet"(name = "traveler") {
    const hub = await hubWallet(load(name));
    const r = await fetch(`https://faucet.polypore.xyz/request?address=${hub.address}&chain=provider`);
    console.log(`faucet: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  },

  // QoreChain testnet -> Cosmos Hub testnet.
  async send(amountQor = "0.5", name = "traveler") {
    const acc = load(name);
    const hub = await hubWallet(acc);
    const amount = BigInt(Math.round(Number(amountQor) * 1e6));
    const before = await hubVoucher(hub.address);
    console.log(c.b(`\nsending ${qor(amount)} over IBC: QoreChain testnet ${CHANNEL} -> Cosmos Hub testnet`));
    const msg = {
      typeUrl: "/ibc.applications.transfer.v1.MsgTransfer",
      value: MsgTransfer.encode(MsgTransfer.fromPartial({
        sourcePort: "transfer",
        sourceChannel: CHANNEL,
        token: { denom: "uqor", amount: amount.toString() },
        sender: acc.address,
        receiver: hub.address,
        timeoutHeight: { revisionNumber: 0n, revisionHeight: 0n },
        timeoutTimestamp: BigInt(Date.now() + 10 * 60_000) * 1_000_000n,
        memo: "Build Before Q-Day Workshop 4",
      })).finish(),
    };
    const r = await sendTx(acc, [msg]);
    const seq = r.tx.tx_response.events?.find((e) => e.type === "send_packet")?.attributes?.find((a) => a.key === "packet_sequence")?.value;
    console.log(`  1. signed with ${c.b("secp256k1 + ML-DSA-87")}, the chain checked both, packet #${seq ?? "?"} committed at block ${r.height}`);
    console.log(c.d(`     ${QORE.explorer}${r.hash}`));
    console.log("  2. QORel, the QoreChain relayer, carries the packet and a proof to the Hub");
    const s = await waitFor("the voucher on the Hub", async () => (await hubVoucher(hub.address)) > before);
    console.log(`  3. ${c.g("arrived")} on the Cosmos Hub testnet after ${s} s: ${qor((await hubVoucher(hub.address)) - before)} as ${c.d(await voucherDenom())}`);
    console.log(c.d("     the QOR itself stays locked in the channel escrow on QoreChain; the Hub holds a voucher for it"));
  },

  // Cosmos Hub testnet -> QoreChain testnet: the voucher goes home and unwinds to uqor.
  async back(amountQor = "", name = "traveler") {
    const acc = load(name);
    const hub = await hubWallet(acc);
    const have = await hubVoucher(hub.address);
    const amount = amountQor ? BigInt(Math.round(Number(amountQor) * 1e6)) : have;
    if (amount <= 0n || amount > have) throw new Error(`the Hub account holds ${qor(have)} of vouchers`);
    const gp = (await getJson(HUB.rest, "/feemarket/v1/gas_price/uatom"))?.price?.amount ?? "0.005";
    const client = await SigningStargateClient.connectWithSigner(HUB.rpc, hub.wallet, {
      gasPrice: GasPrice.fromString(`${(Number(gp) * 1.5).toFixed(6)}uatom`),
    });
    const before = await qoreBalance(acc.address);
    console.log(c.b(`\nsending ${qor(amount)} back: Cosmos Hub testnet ${HUB_CHANNEL} -> QoreChain testnet`));
    const res = await client.signAndBroadcast(hub.address, [{
      typeUrl: "/ibc.applications.transfer.v1.MsgTransfer",
      value: MsgTransfer.fromPartial({
        sourcePort: "transfer",
        sourceChannel: HUB_CHANNEL,
        token: { denom: await voucherDenom(), amount: amount.toString() },
        sender: hub.address,
        receiver: acc.address,
        timeoutHeight: { revisionNumber: 0n, revisionHeight: 0n },
        timeoutTimestamp: BigInt(Date.now() + 10 * 60_000) * 1_000_000n,
        memo: "Build Before Q-Day Workshop 4",
      }),
    }], 1.5);
    if (res.code !== 0) throw new Error(`Hub refused: ${res.rawLog}`);
    console.log(`  1. signed on the Hub with its usual key, block ${res.height}`);
    console.log(c.d(`     ${HUB.explorer}${res.transactionHash}`));
    console.log("  2. QORel relays it to QoreChain; QoreChain checks the Hub's proof with its light client");
    const s = await waitFor("the QOR back on QoreChain", async () => (await qoreBalance(acc.address)) > before);
    console.log(`  3. ${c.g("home")} after ${s} s: the voucher is burned on the Hub and plain QOR is released from escrow (+${qor((await qoreBalance(acc.address)) - before)})`);
  },
};

const HELP = `
IBC demo (testnet): QoreChain testnet <-> Cosmos Hub testnet, relayed by QORel.

  node ibc.mjs init                 create the account (one key, a qor1 and a cosmos1 address)
  node ibc.mjs channels             every IBC channel on the QoreChain testnet and its chain
  node ibc.mjs status               QOR on QoreChain, the QOR voucher and ATOM on the Hub
  node ibc.mjs register             put the ML-DSA-87 key on chain (once)
  node ibc.mjs hub-faucet           free testnet ATOM for Hub fees
  node ibc.mjs send [QOR]           QoreChain -> Hub (default 0.5 QOR)
  node ibc.mjs back [QOR]           Hub -> QoreChain (default: everything)
`;

const [cmd, ...args] = process.argv.slice(2);
if (!cmd || !cmds[cmd]) { console.log(HELP); process.exit(cmd && cmd !== "help" ? 1 : 0); }
try {
  await cmds[cmd](...args);
} catch (e) {
  console.error(c.r(`error: ${e.message}`));
  process.exit(1);
}
