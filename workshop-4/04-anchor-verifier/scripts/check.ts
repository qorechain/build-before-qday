// Checks the latest settlement anchor of any RDK rollup on qorechain-diana against the chain's own post-quantum
// precompiles, with no key and no deployment: it rebuilds the v2 anchor message exactly as src/AnchorVerifier.sol
// does, reads the creator's registered ML-DSA-87 key with pqcKeyStatus, and asks pqcVerify (an eth_call) whether the
// creator's signature holds; then it changes one byte of the state root and asks again.
//
//   npm run check -- <rollup-id>        e.g. npm run check -- my-rollup
import { bech32 } from "bech32";
import { createPublicClient, decodeAbiParameters, encodeFunctionData, http, parseAbi, toHex, type Hex } from "viem";

const REST = "https://api-testnet.qore.host";
const RPC = "https://evm-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";
const KEY_STATUS = "0x0000000000000000000000000000000000000a02";
const VERIFY = "0x0000000000000000000000000000000000000a01";
const rollupId = process.argv[2];
if (!rollupId) throw new Error("usage: npm run check -- <rollup-id>");

const get = async <T>(path: string): Promise<T> => {
  const r = await fetch(`${REST}${path}`);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
};
const b64 = (s?: string) => Uint8Array.from(Buffer.from(s ?? "", "base64"));
const be64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b; };
const lp = (b: Uint8Array) => Buffer.concat([be64(BigInt(b.length)), Buffer.from(b)]);

/** The v2 anchor message, the same bytes as AnchorVerifier.signBytes. */
function signBytes(a: { layer_height: string; state_root: string; validator_set_hash?: string; transaction_count: string; compressed_state_proof?: string }, stateRoot = b64(a.state_root)) {
  return Buffer.concat([
    Buffer.from("qorechain-multilayer-anchor-v2"),
    lp(Buffer.from(CHAIN_ID)), lp(Buffer.from(rollupId)), be64(BigInt(a.layer_height)),
    lp(stateRoot), lp(b64(a.validator_set_hash)), be64(BigInt(a.transaction_count)), lp(b64(a.compressed_state_proof)),
  ]);
}

const evm = createPublicClient({ transport: http(RPC) });
const call = async (to: string, data: Hex) => (await evm.call({ to: to as Hex, data })).data ?? "0x";

const { rollup } = await get<{ rollup: { creator: string } }>(`/qorechain/rdk/v1/rollup/${rollupId}`);
const creatorEvm = toHex(Uint8Array.from(bech32.fromWords(bech32.decode(rollup.creator).words)));
const { anchors } = await get<{ anchors: { layer_height: string; state_root: string; validator_set_hash?: string; transaction_count: string; compressed_state_proof?: string; pqc_aggregate_signature: string }[] }>(`/qorechain/multilayer/v1/anchors/${rollupId}`);
if (!anchors?.length) throw new Error(`${rollupId} has no anchor yet`);
const a = anchors.reduce((x, y) => (BigInt(y.layer_height) > BigInt(x.layer_height) ? y : x));

const status = await call(KEY_STATUS, encodeFunctionData({ abi: parseAbi(["function pqcKeyStatus(address) view returns (bool,uint8,bytes,bool)"]), args: [creatorEvm] }));
if (status === "0x") throw new Error("pqcKeyStatus returned nothing: the precompile is not active here (fail closed)");
const [registered, algorithm, pubkey, proven] = decodeAbiParameters([{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }], status);
console.log(`${rollupId}: creator ${rollup.creator} (${creatorEvm}), ML-DSA-87 key registered ${registered}, algorithm ${algorithm}, possession proven ${proven}`);

const verifyAbi = parseAbi(["function pqcVerify(bytes,bytes,bytes) view returns (bool)"]);
const ask = async (msg: Uint8Array) => {
  const out = await call(VERIFY, encodeFunctionData({ abi: verifyAbi, args: [pubkey, toHex(b64(a.pqc_aggregate_signature)), toHex(msg)] }));
  if (out === "0x") throw new Error("pqcVerify returned nothing (fail closed)");
  return decodeAbiParameters([{ type: "bool" }], out)[0];
};
console.log(`anchor at layer height ${a.layer_height}, state root ${Buffer.from(b64(a.state_root)).toString("hex").slice(0, 16)}…`);
console.log(`  pqcVerify on the anchor as signed:            ${await ask(signBytes(a))}`);
const forged = b64(a.state_root);
forged[0] ^= 1;
console.log(`  pqcVerify with one bit of the root flipped:   ${await ask(signBytes(a, forged))}`);
