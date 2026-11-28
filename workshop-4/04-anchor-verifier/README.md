# AnchorVerifier: check a rollup's post-quantum anchors from Solidity

**Language:** Solidity + TypeScript. **Tools:** Foundry, npm, `viem`.
**Network:** the QoreChain testnet `qorechain-diana` only (EVM chain id 9800). Test QOR has no value.

## What it does, in plain words

When a rollup built with the RDK (see [01-rollup](../01-rollup)) submits a batch, its creator signs an
**anchor** with its ML-DSA-87 key: the batch's state root, its height and its transaction count, bound to the
chain id and the rollup id. The chain stores that anchor in `x/multilayer`.

This example lets a **smart contract** check such an anchor by itself, on the EVM lane:

- it rebuilds, byte for byte, the message the creator signed (the "v2 anchor" layout);
- it reads the creator's registered ML-DSA-87 key with the `pqcKeyStatus` precompile;
- it checks the signature with the `pqcVerify` precompile;
- anyone can then **record** the anchor, and other contracts can read the batch's state root by its height.

So a contract can act on a rollup's state (pay an exit, release escrow, accept a price) after checking a
post-quantum signature, not a classical one.

### Two words you will see a lot

- **Anchor:** the creator's ML-DSA-87 signature over a batch's state root, stored by the chain. Read them with
  `GET /qorechain/multilayer/v1/anchors/<rollup-id>`.
- **Precompile:** a built-in contract at a fixed address. `pqcVerify` (`0x…0a01`) checks an ML-DSA-87
  signature; `pqcKeyStatus` (`0x…0a02`) returns the key an account registered and whether it proved it owns it.

## How the contract works

Open [`src/AnchorVerifier.sol`](src/AnchorVerifier.sol).

- `signBytes(height, stateRoot, validatorSetHash, txCount, compressedStateProof)` builds
  `"qorechain-multilayer-anchor-v2" | chain id | layer id | height | state root | validator-set hash | tx count | proof`,
  each variable field prefixed by its 8-byte big-endian length. For an RDK batch the layer height is the batch
  index and the validator-set hash and proof are empty.
- `verifyAnchor(...)` returns whether the signature holds. It **fails closed**: if a precompile returns no data
  (it is not active on that chain), the call reverts instead of returning true. See [`src/Pqc.sol`](src/Pqc.sol).
- The creator's key is **pinned** when the contract is deployed: if the creator later rotates its key, the
  contract refuses (`KeyChanged`) rather than trusting the new key.
- `recordAnchor(...)` stores the root for its height. If the creator ever signed **two different roots for the
  same height**, recording the second one **latches** that height as conflicted, and `stateRootAt` reverts, so no
  contract can act on either root.

What it does not prove: a recorded root is **signed** by the creator, not **final**. A batch can still be
rejected by a fraud proof during its challenge window. If your contract must wait for finality, also check the
batch's status (or only record anchors of batches the chain reports as `finalized`).

## Run it

```bash
npm install
npm run forge-std     # installs forge-std into lib/
npm test              # Foundry tests (7)
```

Foundry's local EVM does not have QoreChain's precompiles, so the tests install small stand-ins at the two
addresses with `vm.etch` (see `MockKeyStatus` and `MockVerify` in the test). One test rebuilds the sign bytes of
a **real** testnet anchor ([`test/vectors/anchor.json`](test/vectors/anchor.json)) and compares them byte for byte.

## Check a live rollup, with no key and no deployment

```bash
npm run check -- <rollup-id>       # for example: npm run check -- setoff-1
```

[`scripts/check.ts`](scripts/check.ts) reads the rollup's creator and its latest anchor from the REST API,
rebuilds the same bytes as the contract, reads the creator's key from `pqcKeyStatus` and asks `pqcVerify`, both
with `eth_call` on `https://evm-testnet.qore.host`. Then it flips one bit of the state root and asks again:

```
anchor at layer height 48, state root 209a8200e3223fe2…
  pqcVerify on the anchor as signed:            true
  pqcVerify with one bit of the root flipped:   false
```

## Deploy it (optional)

The constructor reads the creator's key, and `forge script` simulates transactions in Foundry's local EVM first,
where the precompiles do not exist, so the simulation fails before anything is sent. Deploy with `forge create`
instead (the node estimates gas with the real precompiles). Open an EVM window first, as in
[workshop 2](../../workshop-2/01-qday-vault):

```bash
forge create src/AnchorVerifier.sol:AnchorVerifier --rpc-url qorechain_testnet --private-key $DEPLOYER_KEY \
  --broadcast --constructor-args qorechain-diana <rollup-id> <creator EVM address>
```

The creator's EVM address is the same 20 bytes as its `qor1…` address (`npm run check` prints it).
