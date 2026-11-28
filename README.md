# Build Before Q-Day

Example apps from the **Build Before Q-Day** live workshops on [QoreChain](https://www.qorechain.io),
the Layer 1 where every native transaction is signed twice: with classical secp256k1 and with
post-quantum ML-DSA-87 (NIST FIPS 204). The chain checks both.

Every app here runs on the testnet `qorechain-diana` and uses the published QoreChain SDKs
from each language's registry. Testnet QOR has no value.

- Fest, levels and rules: [build.qorechain.io](https://build.qorechain.io)
- Step-by-step guides for each workshop: [docs.qorechain.io](https://docs.qorechain.io)
- SDKs: [github.com/qorechain/qorechain-sdk](https://github.com/qorechain/qorechain-sdk)

## Workshop 1: your first hybrid-signed transaction (12 November 2026)

| App | Language, package | What it shows |
|---|---|---|
| [01-qday-counter](workshop-1/01-qday-counter) | TypeScript, Hardhat, `create-qorechain-dapp` | Register the ML-DSA-87 key, open an EVM window, deploy and call a contract |
| [02-qday-guestbook](workshop-1/02-qday-guestbook) | TypeScript, Solidity + React, `@qorechain/qorex-rainbowkit` | An on-chain guestbook signed from the QoreX wallet |
| [03-hybrid-inspector](workshop-1/03-hybrid-inspector) | TypeScript, React, `@qorechain/qorex-types` | Send QOR from QoreX and see both signatures and the chain's verdict |
| [04-rust-qday-pay](workshop-1/04-rust-qday-pay) | Rust, crates.io `qorechain-sdk` | A CLI that pays with a hybrid signature and verifies it on chain |
| [05-java-tipjar](workshop-1/05-java-tipjar) | Java 21, Maven Central `io.github.qorechain:qorechain-sdk` | A backend that only accepts payments signed post-quantum |
| [06-python-airdrop](workshop-1/06-python-airdrop) | Python, PyPI `qorechain-sdk` | Pay many addresses in one hybrid-signed transaction |

## Workshop 2: post-quantum dApps and AI agents (17 November 2026)

New to this? Start with the README of each app: every command is explained, with why it is done
that way.

| App | Language, package | What it shows |
|---|---|---|
| [01-qday-vault](workshop-2/01-qday-vault) | Solidity + TypeScript, Foundry, `@qorechain/sdk` | A vault that pays out only with an ML-DSA-87 signature checked on chain by `pqcVerify`; a scoped EVM window; Foundry tests; a two-stage QCAI audit |
| [02-pq-agent](workshop-2/02-pq-agent) | JavaScript, `@qorechain/sdk` | A bill-paying agent whose spending limits the chain enforces: paid, refused, revoked |
| [03-mcp](workshop-2/03-mcp) | `@qorechain/mcp`, `@qorechain/qore-cli` | Let your AI tools read the chain, with no keys and no signing |

## Workshop 3: encrypted apps and cross-VM calls (20 November 2026)

| App | Language, package | What it shows |
|---|---|---|
| [01-qoreseal](workshop-3/01-qoreseal) | JavaScript, `@qorechain/qoreseal`, `@qorechain/qoresign` | Encrypt a message to a `qor1...` address with ML-KEM-1024: keys registered on chain, a signed recipient card, tamper refusal, several recipients, key rotation |
| [02-cross-vm](workshop-3/02-cross-vm) | Solidity + TypeScript (Foundry), Rust (CosmWasm) | An EVM contract that writes into a governance-approved Native contract in the same transaction, through the bridge at `0x...0901`; both sides change or neither does |

## Workshop 4: rollups, IBC and QoreX for developers (27 November 2026)

| App | Language, package | What it shows |
|---|---|---|
| [01-rollup](workshop-4/01-rollup) | JavaScript, `@qorechain/rdk` | An optimistic rollup on QoreChain: batches signed with ML-DSA-87, a withdrawal paid with a Merkle proof, a settlement receipt anyone can verify, a fraud caught by a watchtower and a slashed bond |
| [02-ibc](workshop-4/02-ibc) | JavaScript, `@qorechain/qoresign`, cosmjs | QOR to the Cosmos Hub testnet and back over IBC, relayed by QORel, signed post-quantum on the QoreChain side |
| [03-qorex-developer-mode](workshop-4/03-qorex-developer-mode) | QoreX 1.2.5 / 0.4.5 | The providers a dApp talks to, the integration packages, Developer mode, the request log and the transaction inspector |
| [04-anchor-verifier](workshop-4/04-anchor-verifier) | Solidity + TypeScript, Foundry, `viem` | Check a rollup's ML-DSA-87 settlement anchor from a contract with `pqcKeyStatus` and `pqcVerify`: the v2 anchor bytes rebuilt on chain, a pinned creator key, a latch on two signed roots for one height, and a no-key check of any live rollup |

## Testnet

| | |
|---|---|
| Cosmos chain id | `qorechain-diana` |
| EVM chain id | `9800` |
| REST / RPC / EVM JSON-RPC | `https://api-testnet.qore.host`, `https://rpc-testnet.qore.host`, `https://evm-testnet.qore.host` |
| Faucet | [dashboard.qorechain.io/faucet](https://dashboard.qorechain.io/faucet) (sign in, 100 QOR once every 24 hours) |
| Explorer | [explore.qore.network](https://explore.qore.network) (switch to Testnet) |

## Safety

Use testnet-only keys. Never commit `.env` files or key files, and never reuse a testnet key
on mainnet.

## License

Apache-2.0
