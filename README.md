# AnomaSplit BNB

> **Private bill-splitting, exact integer minimum-flow debt simplification, atomic multi-receiver shielded payment planning, and 135-byte Base58-CRC32 PayAddress Studio on BNB Smart Chain (`chainId: 56`), powered by the official `@anomaorg/anoma-app-sdk@2.0.1` (`@anomaorg/arm-bindings` Rust WASM).**

Built for **HackQuest BNB Privacy Hackathon — AnomaPay Track (Onchain Privacy Made Easy)**.

---

## Why AnomaSplit BNB?

Splitting hackathon hotel bills, group travel expenses, or contributor micro-grants on public BNB Smart Chain leaks sensitive financial metadata:

1. **Public Social Graph & Share Leakage**: Naive pairwise ERC-20 settlements broadcast `N * (N - 1)` `Transfer(from, to, value)` logs linking every teammate's wallet address, exact share, and social relationships permanently on BscScan.
2. **Untapped Multi-Receiver Shielded UX**: AnomaPay's official `@anomaorg/anoma-app-sdk` supports **multi-receiver atomic shielded transfers** (`ParametersDraftResolver.addReceiver(...)` + minimum-change `selectUTXOs` + secp256k1 `TokenTransferAuthorization` inside `PayloadBuilder`), hiding sender, receivers, token type, and amounts inside Anoma Resource Machine (ARM) RISC0 shielded notes on BNB Smart Chain.

**AnomaSplit BNB** bridges consumer bill-splitting with AnomaPay's shielded stack:
- **Exact `bigint` Minimum-Flow Debt Simplification**: Conserves every minimal token unit (`sum(net) === 0n` even on non-divisible splits like `$100 / 3`) and collapses debtors owing multiple teammates into **1 atomic multi-receiver shielded AnomaPay batch**.
- **Real `@anomaorg/anoma-app-sdk@2.0.1` Rust WASM Integration**: Executes `initSdk()`, `createUserKeyringFromIkm()`, `TransferBuilder.init()`, `ParametersDraftResolver`, `PayloadBuilder.withAuthorization()`, `selectUTXOs()`, `isValidPayAddress()`, and native AES-GCM `aesEncrypt` / `aesDecrypt` ledger vaults directly via Rust WASM (`@anomaorg/arm-bindings@2.0.0`).
- **135-Byte Base58-CRC32 PayAddress Studio**: Locally decodes and verifies all 4 public keys (`33B Authority + 33B Discovery + 33B Encryption + 32B Nullifier Commitment + 4B IEEE CRC32`) and rejects 1-character typos before any shielded batch is planned.
- **Zero-Secret Payment Request Links & Encrypted Offline Ledger Vaults**: Generates `anomasplit://pay?...` request URIs that enforce CRC32 validation and explicitly forbid secret query keys (`privateKey`, `nk`, `seed`, `storageKey`), while archiving group ledgers locally via the keyring's `ANOMA_STATIC_STORAGE_KEY` AES-GCM domain.

---

## Architecture

```mermaid
flowchart LR
  A["Group Expenses (Exact BigInt Units)"] --> B["debtSimplifier.ts (Min-Flow Netting, sum=0n)"]
  B --> C["Debtor Multi-Receiver Batches"]
  C --> D["shieldedPlanner.ts (@anomaorg/anoma-app-sdk 2.0.1 Rust WASM)"]
  D --> E["selectUTXOs + ParametersDraftResolver.addReceiver(...)"]
  E --> F["PayloadBuilder.withAuthorization (secp256k1 ARM Action)"]
  D --> G["135B Base58-CRC32 PayAddress Validator & AES-GCM Vault"]
  F --> H["AnomaPay Shielded Pool on BNB Smart Chain (chainId 56)"]
  H --> I["Live BSC GenericCallForwarder 0xee4b...7D5 + USDC/USDT"]
```

---

## Live BNB Smart Chain (`chainId: 56`) & Rust WASM Verification

Verified live via `npm run verify:live` (`reports/anomapay_bnb_verified_receipt.json` === `docs/data/verified_anomasplit_receipt.json`, generated `2026-12-28 17:12:04 gio VN (+07:00)`):

| Check | Live Verified Evidence |
| --- | --- |
| **BNB Smart Chain RPC** | `https://bsc-dataseed.bnbchain.org` (`chainId: 56`, live block `#141965826`) |
| **Anoma GenericCallForwarder (BSC)** | `0xee4b283fA62AE445DcfDf9a34a7569a8Bc6Ba7D5` (`3,793` bytes deployed bytecode, `sha256: 83b003c23961f2a0...`) |
| **BSC USDC (Binance-Peg)** | `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` (`1,596` bytes, live `symbol() = USDC`, `decimals() = 18`) |
| **BSC USDT (BSC-USD)** | `0x55d398326f99059fF775485246999027B3197955` (`4,413` bytes, live `symbol() = USDT`, `decimals() = 18`) |
| **Flagship 5-Member Split (`$1,260 USDC`)** | `14` naive pairwise BSC transfers -> `4` simplified legs -> **`3` atomic shielded batches (`-78.57%` txs)**; Vy settles 2 teammates (`192 + 42 USDC`) in **1 atomic action** (`1` consumed note -> `3` created notes incl. `1` change note, `secp256k1` signed) |
| **PayAddress Integrity** | `135` raw bytes verified; 1-character tamper rejected (`false`) |
| **AES-GCM Storage Vault** | Real SDK `aesEncrypt` / `aesDecrypt` round-trip verified (`116` encrypted bytes) |
| **Receipt SHA-256** | `f6170033e629226f2b086d0e30af682bcf1e9830a4dca4a1093feded403474cb` |

---

## Honest Privacy & Trust Boundaries

We document AnomaPay's exact guarantees transparently (aligned with official `docs.anoma.net` security disclosures):

- **Hidden inside the AnomaPay shielded pool**: sender identity, receiver identities across all multi-receiver split legs, token type, and split amounts.
- **Public boundaries on BNB Smart Chain**: initial shielding (Permit2 ERC-20 deposit into the pool) and final unshielding (withdrawal to a public BSC address) remain visible on BscScan.
- **Proving Service trust model**: AnomaPay's Proving/Transaction service temporarily receives unencrypted witness data to generate RISC0 ZK proofs (abstracting client proving cost and gas), while user Authority and Nullifier spending keys **never leave the client device**.
- **Verification scope**: Live BSC contract bytecodes and ERC-20 metadata are verified on-chain via public RPC; multi-receiver ARM payloads are constructed and signed locally via `@anomaorg/anoma-app-sdk@2.0.1` Rust WASM without broadcasting fabricated mainnet transactions.

---

## Quickstart & Reproducible Verification

Requires Node.js `>= 22.0.0`.

```bash
npm install --ignore-scripts
npm run typecheck
npm run build
npm test
npm run verify:live
```

### CLI Commands

```bash
node dist/cli.js --version
node dist/cli.js --help
node dist/cli.js demo-split
node dist/cli.js verify-live --out-dir reports --mirror-docs docs/data/verified_anomasplit_receipt.json
node dist/cli.js inspect-address <base58-anoma-pay-address>
```

### Static Web App (`docs/`)

The interactive web app (`docs/index.html`, `docs/app.js`, `docs/styles.css`, `docs/data/verified_anomasplit_receipt.json`) uses a strict `Content-Security-Policy` with zero inline scripts, zero inline styles, and zero build dependencies. It can be served directly via GitHub Pages (`/docs`) or any static HTTP server.

---

## Project Layout

- `src/wasmInit.ts` — Safe idempotent `@anomaorg/arm-bindings` Rust WASM initializer for Node.js runtimes
- `src/bscConfig.ts` — BNB Smart Chain (`56`) AnomaPay protocol addresses, token metadata, and exact `bigint` unit helpers
- `src/debtSimplifier.ts` — Exact integer minimum-flow expense netting & privacy telemetry engine
- `src/shieldedPlanner.ts` — Multi-receiver AnomaPay `ParametersDraftResolver` + `PayloadBuilder` planner, 135B CRC32 PayAddress inspector, AES-GCM vault, and zero-secret payment links
- `src/verifyLiveBsc.ts` — Live BSC Mainnet RPC verifier + flagship Rust WASM receipt generator
- `src/cli.ts` — Command-line interface (`verify-live`, `demo-split`, `inspect-address`)
- `src/test/` — `9` unit & cryptographic integration tests (`node --test`)
- `docs/` — Strict-CSP GitHub Pages interactive Split Planner, PayAddress Studio & Live BSC Proof viewer
- `reports/anomapay_bnb_verified_receipt.json` — Reproducible live BSC + Rust WASM verification receipt

## License

MIT — see [LICENSE](./LICENSE).
