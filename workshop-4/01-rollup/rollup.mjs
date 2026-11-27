// Rollup demo for Workshop 4: an optimistic rollup on the QoreChain testnet with
// the RDK (@qorechain/rdk). Testnet only. Keys live in ~/.config/qday-w4/,
// readable only by you, and are never printed.
//
//   node rollup.mjs help

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { Bip39, Random } from "@cosmjs/crypto";
import os from "node:os";
import path from "node:path";
import {
  createRdkClient, signerFromEnv, pqcKeypairFromEnv, RestClient, QledgerLedger, qledgerKeypairFromSeed,
  signQledgerTx, encodeQledgerTx, planQledgerBatch, fetchQledgerEntries, buildQledgerFraudProof, checkQledgerFraud,
  qledgerWithdrawalProof, buildSettlementReceipt, verifySettlementReceipt, bytesToHex, hexToBytes, decodeRdkTxError,
} from "@qorechain/rdk";

const DIR = process.env.QDAY_DIR ?? path.join(os.homedir(), ".config", "qday-w4");
const OP_FILE = path.join(DIR, "operator.json");
const OP = existsSync(OP_FILE) ? JSON.parse(readFileSync(OP_FILE, "utf8")) : null;
const STATE_FILE = path.join(DIR, "rollup-state.json");
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
const CHAIN = "qorechain-diana";
const EXPLORER = "https://dashboard.qorechain.io/explorer/tx/";
const rdk = createRdkClient({ network: "testnet" });
const rest = new RestClient(rdk.network.endpoints.rest);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const c = { b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m` };
const short = (h) => `${h.slice(0, 8)}…${h.slice(-8)}`;
const qor = (u) => `${(Number(u) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} QOR`;

// Two L2 accounts inside the rollup: Ana and Ben. Their keys are ML-DSA-44.
const ANA = OP ? qledgerKeypairFromSeed(OP.l2SeedA) : null;
const BEN = OP ? qledgerKeypairFromSeed(OP.l2SeedB) : null;

async function connect(file = "operator.json") {
  const acct = JSON.parse(readFileSync(path.join(DIR, file), "utf8"));
  const env = { QORE_MNEMONIC: acct.mnemonic };
  const signer = await signerFromEnv(env);
  const [a] = await signer.getAccounts();
  const pqc = await pqcKeypairFromEnv(rdk, a.address, env);
  return rdk.connectTx(signer, { gasPrice: "0.15uqor", pqcKeypair: pqc.keypair, includePqcPublicKey: pqc.includePqcPublicKey });
}

function check(res, what) {
  if (res.code !== 0) {
    const d = decodeRdkTxError({ code: res.code, codespace: res.codespace ?? "", rawLog: res.rawLog });
    throw new Error(`${what} refused: ${d.message} | ${res.rawLog ?? ""}`);
  }
  console.log(`  ${c.g("ok")}  ${what}  ${c.d(`block ${res.height}  ${EXPLORER}${res.transactionHash}`)}`);
  return res;
}

async function waitBlocks(n) {
  const h0 = await rest.getLatestHeight();
  while ((await rest.getLatestHeight()) < h0 + n) await sleep(1500);
}

function rollupId() {
  if (!state.rollupId) throw new Error("no rollup yet: run  node rollup.mjs prepare");
  return state.rollupId;
}

function ledgerFrom(accounts) {
  const l = new QledgerLedger();
  for (const a of accounts) l.set(hexToBytes(a.id), BigInt(a.balance), BigInt(a.nonce));
  return l;
}
const ledgerToState = (ledger) => ledger.accounts().map((a) => ({ id: bytesToHex(a.id), balance: String(a.balance), nonce: String(a.nonce) }));

async function showBatches(id) {
  const batches = await rest.listBatches(id);
  const tip = await rest.getLatestHeight();
  for (const b of batches) {
    const S = b.status.toUpperCase(); const col = S.includes("FINAL") ? c.g : S.includes("REJECT") || S.includes("CHALLENG") ? c.r : c.y;
    console.log(`  batch ${b.batchIndex}  ${col(b.status.padEnd(28))} ${b.txCount} L2 txs  root ${b.stateRoot.slice(0, 16)}…  submitted at block ${b.submittedAt}${b.finalizedAt ? `, final at ${b.finalizedAt}` : ""}`);
  }
  if (!batches.length) console.log("  no batches yet");
  return { batches, tip };
}

const cmds = {
  // Two testnet accounts: the operator (it also holds the two L2 seeds) and a watchtower.
  async init() {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    for (const [file, purpose, l2] of [["operator.json", "rollup operator (testnet only)", true], ["watcher.json", "watchtower (testnet only)", false]]) {
      const f = path.join(DIR, file);
      if (!existsSync(f)) {
        const mnemonic = Bip39.encode(Random.getBytes(32)).toString();
        const [a] = await (await signerFromEnv({ QORE_MNEMONIC: mnemonic })).getAccounts();
        const acct = { network: "qorechain-diana", purpose, address: a.address, mnemonic };
        if (l2) { acct.l2SeedA = bytesToHex(Random.getBytes(32)); acct.l2SeedB = bytesToHex(Random.getBytes(32)); }
        writeFileSync(f, JSON.stringify(acct, null, 2), { mode: 0o600 });
      }
      const { address } = JSON.parse(readFileSync(f, "utf8"));
      console.log(`${file.padEnd(14)} ${address}   ${c.d(`(${f}, readable only by you)`)}`);
    }
    console.log(c.d("Fund both from the testnet faucet. The operator needs about 12,010 QOR (see the README); the watchtower a few QOR for fees."));
  },

  // Everything public: every rollup on the testnet, and the layers.
  async rollups() {
    // Optional: HIDE_ROLLUPS="^(test-|old-)" leaves out ids that match.
    const hide = process.env.HIDE_ROLLUPS ? new RegExp(process.env.HIDE_ROLLUPS) : null;
    const all = (await rest.listRollups()).filter((r) => !hide || !hide.test(r.rollupId));
    const params = await rest.getParams();
    console.log(c.b(`Rollups on the QoreChain testnet: ${all.length}`) + c.d(`   (stake ${qor(params.minStakeForRollup)}, submitter bond ${qor(params.minSubmitterBond)})`));
    for (const r of all.sort((a, b) => b.createdHeight - a.createdHeight)) {
      const st = r.status.replace("ROLLUP_STATUS_", "").toLowerCase();
      console.log(`  ${r.rollupId.padEnd(26)} ${(st === "active" ? c.g : c.d)(st.padEnd(8))} ${r.settlementMode.replace("SETTLEMENT_MODE_", "").toLowerCase().padEnd(12)} ${r.vmType.padEnd(8)} since block ${r.createdHeight}`);
    }
  },

  // Create the rollup, bond, deposit, post, honest batch 0.
  async prepare() {
    const tx = await connect();
    const params = await rest.getParams();
    const id = state.rollupId ?? `qday-w4-${Date.now().toString(36).slice(-5)}`;
    console.log(c.b(`operator ${tx.address}, rollup ${id}`));
    if (!state.rollupId) {
      check(await tx.createRollup({ rollupId: id, profile: "nft", vmType: "native", stakeAmount: params.minStakeForRollup, executionVm: "qledger-v1", sequencing: "based" }, { fee: "auto" }), `createRollup (stake ${qor(params.minStakeForRollup)})`);
      state.rollupId = id;
      save();
    }
    if (!state.bonded) {
      check(await tx.bondRollupSubmitter({ rollupId: id, amount: params.minSubmitterBond }, { fee: "auto" }), `bond the submitter (${qor(params.minSubmitterBond)})`);
      state.bonded = true; save();
    }
    if (!state.deposited) {
      check(await tx.depositToRollup({ rollupId: id, account: ANA.accountId, amount: 3_000_000 }, { fee: "auto" }), "deposit 3 QOR for Ana");
      check(await tx.depositToRollup({ rollupId: id, account: BEN.accountId, amount: 1_000_000 }, { fee: "auto" }), "deposit 1 QOR for Ben");
      const t1 = signQledgerTx({ chainId: CHAIN, rollupId: id, ...ANA, nonce: 0, to: BEN.accountId, amount: 500_000 });
      check(await tx.postRollupData({ rollupId: id, data: encodeQledgerTx(t1) }, { fee: "auto" }), "L2: Ana pays Ben 0.5 QOR");
      const t2 = signQledgerTx({ chainId: CHAIN, rollupId: id, ...ANA, nonce: 1, recipient: tx.address, amount: 300_000 });
      check(await tx.postRollupData({ rollupId: id, data: encodeQledgerTx(t2) }, { fee: "auto" }), "L2: Ana withdraws 0.3 QOR to QoreChain");
      const t2b = signQledgerTx({ chainId: CHAIN, rollupId: id, ...BEN, nonce: 0, recipient: tx.address, amount: 200_000 });
      check(await tx.postRollupData({ rollupId: id, data: encodeQledgerTx(t2b) }, { fee: "auto" }), "L2: Ben withdraws 0.2 QOR to QoreChain");
      state.benNonce = 1;
      state.deposited = true; save();
    }
    if (!state.batch0) {
      await waitBlocks(2);
      const plan = await planQledgerBatch(rest, { chainId: CHAIN, rollupId: id, submitter: tx.address, ledger: new QledgerLedger() });
      check(await tx.submitBatch(plan.input, { fee: "auto" }), `batch 0: ${plan.entries.length} entries, state root signed with ML-DSA-87`);
      state.batch0 = { withdrawals: plan.result.withdrawals.map((w) => ({ index: String(w.index), recipient: w.recipient, amount: String(w.amount) })), accounts: ledgerToState(plan.ledger), at: new Date().toISOString() };
      save();
    }
    await cmds.status();
  },

  async status() {
    const id = rollupId();
    const r = await rest.getRollup(id);
    console.log(c.b(`\nrollup ${id}`) + `  ${r.status.replace("ROLLUP_STATUS_", "").toLowerCase()}, ${r.settlementMode.replace("SETTLEMENT_MODE_", "").toLowerCase()}, challenge window ${r.challengeWindowSec ?? 3600} s`);
    console.log(`  operator ${r.creator}   stake ${qor(r.stakeAmount)}   withdrawals pool ${qor(r.escrowBalance)}`);
    const bond = await rest.getSubmitterBond(id, r.creator);
    console.log(`  submitter bond ${qor(bond.amount)}   batches waiting for finality: ${bond.pending}`);
    await showBatches(id);
    if (state.watcher) {
      const w = await rest.getBalance(state.watcher);
      console.log(`  watchtower ${state.watcher}  ${qor(w)}`);
    }
  },

  // The honest batch is final, so its withdrawals are paid on QoreChain.
  async withdraw(which = "0") {
    const id = rollupId();
    const b0 = await rest.getBatch(id, 0);
    if (!b0.status.toUpperCase().includes("FINAL")) throw new Error(`batch 0 is ${b0.status}: withdrawals are paid only after the challenge window`);
    const tx = await connect();
    const ws = state.batch0.withdrawals.map((w) => ({ index: BigInt(w.index), recipient: w.recipient, amount: BigInt(w.amount) }));
    const i = Number(which);
    if (!ws[i]) throw new Error(`batch 0 has ${ws.length} withdrawals (0 to ${ws.length - 1})`);
    const before = BigInt(await rest.getBalance(ws[i].recipient));
    const proof = qledgerWithdrawalProof(CHAIN, id, ws, i);
    console.log(c.d(`  Merkle proof of withdrawal #${ws[i].index}: ${proof.length} hashes, checked against batch 0's withdrawals root`));
    check(await tx.executeWithdrawal({ rollupId: id, batchIndex: 0, withdrawalIndex: ws[i].index, recipient: ws[i].recipient, denom: "uqor", amount: ws[i].amount, proof }, { fee: "auto" }), `withdrawal #${ws[i].index}: ${qor(ws[i].amount)} from the rollup to ${ws[i].recipient.slice(0, 14)}…`);
    const after = BigInt(await rest.getBalance(ws[i].recipient));
    console.log(`  recipient on QoreChain: ${qor(before)} -> ${qor(after)} ${c.d("(the same account paid the fee)")}`);
    try {
      const again = await tx.executeWithdrawal({ rollupId: id, batchIndex: 0, withdrawalIndex: ws[i].index, recipient: ws[i].recipient, denom: "uqor", amount: ws[i].amount, proof }, { fee: "auto" });
      console.log(again.code === 0 ? c.r("  paid twice (should never happen)") : `  the same withdrawal again: ${c.g("REFUSED")} by the chain (${decodeRdkTxError({ code: again.code, codespace: again.codespace ?? "", rawLog: again.rawLog }).message})`);
    } catch (e) {
      console.log(`  the same withdrawal again: ${c.g("REFUSED")} by the chain (${e.message.split("\n")[0].slice(0, 120)})`);
    }
  },

  // Top the submitter bond back up to the minimum (after a slash).
  async bond() {
    const id = rollupId();
    const tx = await connect();
    const params = await rest.getParams();
    const have = BigInt((await rest.getSubmitterBond(id, tx.address)).amount);
    const need = BigInt(params.minSubmitterBond) - have;
    if (need <= 0n) { console.log(`bond ${qor(have)}: nothing to add`); return; }
    check(await tx.bondRollupSubmitter({ rollupId: id, amount: need.toString() }, { fee: "auto" }), `bond +${qor(need)}`);
  },

  // A portable settlement receipt, checked against chain state.
  async receipt(batch = "0") {
    const id = rollupId();
    const r = await buildSettlementReceipt(rdk, id, Number(batch));
    const file = path.join(DIR, `receipt-${id}-${batch}.json`);
    writeFileSync(file, JSON.stringify(r, null, 2));
    console.log(c.b(`settlement receipt for ${id} batch ${batch}`) + c.d(`  (saved to ${file})`));
    console.log(`  state root ${r.stateRoot.slice(0, 24)}…   signed with ${r.algorithm} by ${r.creator.slice(0, 14)}…   at block ${r.mainChainHeight ?? r.layerHeight}`);
    const v = await verifySettlementReceipt(r, { client: rdk });
    console.log(`  verified against the chain: ${v.valid ? c.g("VALID") : c.r("NOT VALID")}`);
    for (const [k, ok] of Object.entries(v.checks)) console.log(`    ${ok ? c.g("✓") : c.r("✗")} ${k}`);
    const forged = { ...r, stateRoot: r.stateRoot.slice(0, -1) + (r.stateRoot.endsWith("0") ? "1" : "0") };
    const vf = await verifySettlementReceipt(forged, { client: rdk });
    console.log(`  the same receipt with one hex digit of the root changed: ${vf.valid ? c.r("VALID (should not happen)") : c.g("NOT VALID")}`);
  },

  // A dishonest operator publishes a wrong state root.
  async cheat() {
    const id = rollupId();
    const tx = await connect();
    const t3 = signQledgerTx({ chainId: CHAIN, rollupId: id, ...BEN, nonce: state.benNonce ?? 1, to: ANA.accountId, amount: 100_000 });
    state.benNonce = (state.benNonce ?? 1) + 1; save();
    check(await tx.postRollupData({ rollupId: id, data: encodeQledgerTx(t3) }, { fee: "auto" }), "L2: Ben pays Ana 0.1 QOR");
    await waitBlocks(2);
    const parent = ledgerFrom(state.batch0.accounts);
    const inbox = await rest.getInbox(id);
    const plan = await planQledgerBatch(rest, { chainId: CHAIN, rollupId: id, submitter: tx.address, ledger: parent });
    const wrong = plan.input.stateRoot.slice();
    wrong[31] ^= 1;
    check(await tx.submitBatch({ ...plan.input, stateRoot: wrong }, { fee: "auto", anchor: "off" }), c.y(`batch ${plan.input.batchIndex}: published with a WRONG state root`));
    state.bad = {
      batchIndex: String(plan.input.batchIndex),
      inboxStart: String(inbox.consumedSequence), consumedAcc: typeof inbox.consumedAcc === "string" ? inbox.consumedAcc : bytesToHex(inbox.consumedAcc),
      inboxEnd: String(plan.input.inboxEnd), dataHash: bytesToHex(plan.input.dataHash), prevStateRoot: bytesToHex(plan.input.prevStateRoot),
      stateRoot: bytesToHex(wrong), withdrawalsRoot: bytesToHex(plan.input.withdrawalsRoot),
    };
    save();
    console.log(c.d("  the operator still holds its bond; anyone has 1 hour to prove the root is wrong"));
  },

  // An independent watchtower re-executes the batch and proves the fraud.
  async watchtower() {
    const id = rollupId();
    if (!state.bad) throw new Error("nothing to challenge: run  node rollup.mjs cheat");
    const tx = await connect("watcher.json");
    state.watcher = tx.address; save();
    console.log(c.b(`watchtower ${tx.address}`) + " (another account, not the operator)");
    const bad = await rest.getBatch(id, Number(state.bad.batchIndex));
    console.log(`  1. read batch ${bad.batchIndex} from the chain: root ${short(bad.stateRoot)}, status ${bad.status}`);
    const parent = ledgerFrom(state.batch0.accounts);
    // The batch already consumed its inbox range, so read exactly that range back from the chain.
    const entries = await fetchQledgerEntries(rest, { chainId: CHAIN, rollupId: id, from: BigInt(state.bad.inboxStart), to: BigInt(state.bad.inboxEnd), accFrom: hexToBytes(state.bad.consumedAcc) });
    const { proof, honest } = buildQledgerFraudProof({ chainId: CHAIN, rollupId: id }, parent, hexToBytes(state.bad.consumedAcc), entries);
    console.log(`  2. replayed the ${entries.length} L2 transaction(s) from the inbox: the honest root is ${short(bytesToHex(honest.stateRoot))}`);
    const claim = { inboxStart: BigInt(state.bad.inboxStart), inboxEnd: BigInt(state.bad.inboxEnd), dataHash: hexToBytes(state.bad.dataHash), prevStateRoot: hexToBytes(state.bad.prevStateRoot), stateRoot: hexToBytes(state.bad.stateRoot), withdrawalsRoot: hexToBytes(state.bad.withdrawalsRoot) };
    console.log(`  3. local check of the fraud proof (${proof.length} bytes): ${JSON.stringify(checkQledgerFraud({ chainId: CHAIN, rollupId: id }, claim, proof))}`);
    if (String(bad.status).toUpperCase().includes("REJECT")) {
      console.log(c.g(`  batch ${state.bad.batchIndex} is already rejected: another watchtower on the testnet proved the fraud first, and the bond went to it`));
      delete state.bad; save();
      return;
    }
    const before = BigInt(await rest.getBalance(tx.address));
    check(await tx.challengeBatch({ rollupId: id, batchIndex: BigInt(state.bad.batchIndex), proof }, { fee: "auto" }), `4. challenge batch ${state.bad.batchIndex}: the chain re-executes it`);
    const after = BigInt(await rest.getBalance(tx.address));
    const b = await rest.getBatch(id, Number(state.bad.batchIndex)).catch(() => null);
    console.log(`  batch ${state.bad.batchIndex} is now ${c.r(b?.status ?? "rejected")}; the operator's bond is slashed: half burned, half to the watchtower`);
    console.log(`  watchtower balance: ${qor(before)} -> ${c.g(qor(after))}`);
    delete state.bad; save();
  },
};

const HELP = `
Rollup demo (testnet), with @qorechain/rdk.

  node rollup.mjs init         create the operator and watchtower accounts (testnet keys, kept in ~/.config/qday-w4)
  node rollup.mjs rollups      every rollup on the QoreChain testnet
  node rollup.mjs prepare      create the rollup, bond, deposit, two L2 txs, honest batch 0
  node rollup.mjs status       the rollup, its batches, the bond
  node rollup.mjs withdraw [i] pay withdrawal i of the final batch 0 (0 = Ana, 1 = Ben), with a Merkle proof
  node rollup.mjs bond         top the submitter bond back up after a slash
  node rollup.mjs receipt [n]  build and verify a settlement receipt for batch n (default 0)
  node rollup.mjs cheat        the operator publishes a batch with a wrong state root
  node rollup.mjs watchtower   another account proves the fraud; the chain rejects the batch and slashes the bond
`;

const [cmd, ...args] = process.argv.slice(2);
if (!OP && cmd && !['init', 'rollups', 'help'].includes(cmd)) { console.error('no operator account yet: run  node rollup.mjs init'); process.exit(1); }
if (!cmd || !cmds[cmd]) { console.log(HELP); process.exit(cmd && cmd !== "help" ? 1 : 0); }
try {
  await cmds[cmd](...args);
} catch (e) {
  console.error(c.r(`error: ${e.message}`));
  process.exit(1);
}
