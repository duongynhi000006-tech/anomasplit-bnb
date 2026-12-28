Built AnomaSplit BNB for the HackQuest BNB Privacy Hackathon (AnomaPay Track).

Splitting group travel bills, hackathon hotel costs, or contributor micro-grants with public ERC-20 transfers leaks every teammate's wallet address, exact share, and social graph forever on BscScan.

AnomaSplit BNB pairs exact BigInt minimum-flow debt simplification with the official @anomaorg/anoma-app-sdk (v2.0.1 Rust WASM ARM) on BNB Smart Chain (chainId 56):

- Collapses 14 naive pairwise BSC transfers into 3 atomic multi-receiver AnomaPay shielded batches (-78.57% transactions, zero float rounding drift)
- Plans and signs multi-receiver shielded actions via ParametersDraftResolver, optimal selectUTXOs, and secp256k1 PayloadBuilder
- Verifies 135-byte Base58-CRC32 PayAddresses locally and blocks 1-character typos before sending
- Encrypts offline group ledger backups via native SDK AES-GCM storage keys and generates zero-secret payment request URIs
- Verifies Anoma's live deployed GenericCallForwarder (0xee4b283fA62AE445DcfDf9a34a7569a8Bc6Ba7D5) plus BSC USDC and USDT directly on BNB Smart Chain

Live interactive studio and open-source MIT repo coming via GitHub Pages.
#BNBChain #AnomaPay #HackQuest #Privacy #Web3
