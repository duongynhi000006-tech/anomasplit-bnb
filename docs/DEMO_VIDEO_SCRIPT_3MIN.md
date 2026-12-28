# AnomaSplit BNB — 2:30 Demo Video Storyboard

Target runtime: **2 minutes 30 seconds** (under 3 minutes).

## Scene 1 — Hook & The Public Bill-Split Problem (0:00 - 0:25)
- **Visual**: Open the live `AnomaSplit BNB` web app hero banner showing BNB Smart Chain (`chainId: 56`) live block `#141965826` and Anoma `GenericCallForwarder` (`0xee4b...7D5`, `3,793 B` deployed bytecode).
- **Narration**: Splitting group bills or hackathon team costs with public ERC-20 transfers exposes every teammate's wallet address, exact share, and social graph forever on BscScan. AnomaSplit BNB solves this on BNB Smart Chain using the official `@anomaorg/anoma-app-sdk` and AnomaPay's multi-receiver shielded pool.

## Scene 2 — Interactive BigInt Minimum-Flow & Multi-Receiver Batching (0:25 - 1:05)
- **Visual**: Walk through the **BNB Hackathon (5 members, $1,260 USDC)** preset. Add a live custom expense (`$60.00 USDC` paid by An, split across 3 members) and watch balances recalculate in exact integer units with `conservation sum = 0.00`.
- **Highlight**: Point to the KPI strip collapsing `14` naive pairwise public BSC transfers into `3` atomic multi-receiver shielded AnomaPay batches (`-78.57%` transactions), including Vy paying 2 different teammates (`192 + 42 USDC`) inside ONE atomic ARM action (`ParametersDraftResolver.addReceiver(...)` + `PayloadBuilder.withAuthorization(...)`). Click **Copy Zero-Secret Request URI**.

## Scene 3 — 135-Byte Base58-CRC32 PayAddress Studio (1:05 - 1:40)
- **Visual**: Scroll to **PayAddress Studio**, inspect Linh's real SDK-generated 135-byte PayAddress split into `33B Authority + 33B Discovery + 33B Encryption + 32B Nullifier Commitment + 4B IEEE CRC32`.
- **Interactive Proof**: Click **Simulate 1-Char Typo Tamper** — watch the banner immediately flip red and reject the checksum mismatch before any shielded note can be misrouted.

## Scene 4 — Honest Privacy Diff, Live BSC RPC Re-Probe & CLI Proof (1:40 - 2:15)
- **Visual**: Show the 3-column **Public BscScan vs. AnomaPay Shielded vs. Honest Trust Boundaries** panel (highlighting Permit2 entry/exit boundaries and non-custodial client spending keys). Click **Re-Verify BSC Mainnet RPC** to watch the live block height update directly from `bsc-dataseed.bnbchain.org`.
- **Terminal cut**: Show `npm test` (`9/9` PASS with real `@anomaorg/arm-bindings` Rust WASM) and `npm run verify:live` outputting the SHA-256 verification receipt.

## Scene 5 — Closing (2:15 - 2:30)
- **Visual**: Return to the GitHub repository & live GitHub Pages URL.
- **Narration**: AnomaSplit BNB brings consumer-friendly private group payments to BNB Smart Chain with zero key custody, exact integer settlement, and verified `@anomaorg/anoma-app-sdk` multi-receiver shielding.
