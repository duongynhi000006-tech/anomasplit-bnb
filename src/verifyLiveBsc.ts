import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { bsc } from "viem/chains";
import { isValidPayAddress } from "@anomaorg/anoma-app-sdk";
import {
  ANOMASPLIT_VERSION,
  ANOMA_BSC_GENERIC_CALL_FORWARDER,
  BSC_CHAIN_ID,
  BSC_RPC_ENDPOINTS,
  BSC_USDC_ADDRESS,
  BSC_USDC_TOKEN,
  BSC_USDT_ADDRESS,
  buildLocalBscChainConfig,
  formatUnitsExact,
  formatVietnamTimestamp,
  parseDecimalToUnits,
} from "./bscConfig.js";
import {
  simplifyGroupExpenses,
  type GroupExpense,
  type GroupMember,
} from "./debtSimplifier.js";
import {
  buildShareablePaymentRequest,
  createParticipantSession,
  decryptLedgerVault,
  encryptLedgerVault,
  inspectPayAddress,
  mintLocalShieldedNotes,
  parseShareablePaymentRequest,
  planAtomicShieldedBatch,
  tamperPayAddressLastChar,
  type ParticipantSession,
} from "./shieldedPlanner.js";
import { ensureAnomaWasm } from "./wasmInit.js";

const ERC20_META_ABI = parseAbi([
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);

export interface LiveContractVerification {
  readonly label: string;
  readonly address: Address;
  readonly deployed: boolean;
  readonly bytecodeBytes: number;
  readonly bytecodeSha256Prefix: string;
  readonly onchainSymbol?: string;
  readonly onchainDecimals?: number;
}

export interface LiveVerificationReceipt {
  readonly project: string;
  readonly version: string;
  readonly track: string;
  readonly sdkPackage: string;
  readonly generatedAtVn: string;
  readonly onchainVerification: {
    readonly rpcEndpoint: string;
    readonly chainId: number;
    readonly latestBlockNumber: string;
    readonly contracts: readonly LiveContractVerification[];
  };
  readonly sdkWasmVerification: {
    readonly armBindingsWasmInitialized: boolean;
    readonly payAddressRawBytes: number;
    readonly payAddressCrc32Valid: boolean;
    readonly tamperedPayAddressRejected: boolean;
    readonly sampleMintActionTreeRoot: string;
    readonly aesVaultRoundTripVerified: boolean;
    readonly encryptedVaultHexBytes: number;
    readonly paymentRequestLinkVerified: boolean;
    readonly samplePaymentRequestUri: string;
  };
  readonly flagshipScenario: {
    readonly scenarioName: string;
    readonly tokenSymbol: string;
    readonly memberCount: number;
    readonly expenseCount: number;
    readonly totalSpendFormatted: string;
    readonly naivePairwiseTransfers: number;
    readonly simplifiedSettlementLegs: number;
    readonly atomicShieldedBatches: number;
    readonly transferCountReductionPct: number;
    readonly conservationSumZero: boolean;
    readonly members: ReadonlyArray<{
      readonly id: string;
      readonly displayName: string;
      readonly payAddress: string;
      readonly paidFormatted: string;
      readonly owedFormatted: string;
      readonly netFormatted: string;
    }>;
    readonly settlementLegs: ReadonlyArray<{
      readonly from: string;
      readonly to: string;
      readonly amountFormatted: string;
    }>;
    readonly executedShieldedBatches: ReadonlyArray<{
      readonly debtor: string;
      readonly receiverCount: number;
      readonly totalTransferFormatted: string;
      readonly consumedNoteCount: number;
      readonly createdNoteCount: number;
      readonly ownedChangeNoteCount: number;
      readonly receiverNoteCount: number;
      readonly exactMatchNoChange: boolean;
      readonly authorizationSignaturePresent: boolean;
      readonly payloadSha256: string;
    }>;
  };
  readonly privacyAndTrustModel: {
    readonly publicBscExposureFields: readonly string[];
    readonly anomaShieldedHiddenFields: readonly string[];
    readonly honestTrustBoundaries: readonly string[];
    readonly mainnetExecutionNote: string;
  };
  readonly receiptSha256: string;
}

async function probeBscLiveContracts(): Promise<{
  rpcEndpoint: string;
  chainId: number;
  latestBlockNumber: bigint;
  contracts: LiveContractVerification[];
}> {
  let lastError: unknown;
  for (const endpoint of BSC_RPC_ENDPOINTS) {
    try {
      const client = createPublicClient({
        chain: bsc,
        transport: http(endpoint, { timeout: 15_000 }),
      });

      const [chainId, latestBlockNumber, forwarderCode, usdcCode, usdtCode] =
        await Promise.all([
          client.getChainId(),
          client.getBlockNumber(),
          client.getCode({ address: ANOMA_BSC_GENERIC_CALL_FORWARDER }),
          client.getCode({ address: BSC_USDC_ADDRESS }),
          client.getCode({ address: BSC_USDT_ADDRESS }),
        ]);

      const [usdcSymbol, usdcDecimals, usdtSymbol, usdtDecimals] =
        await Promise.all([
          client.readContract({
            address: BSC_USDC_ADDRESS,
            abi: ERC20_META_ABI,
            functionName: "symbol",
          }),
          client.readContract({
            address: BSC_USDC_ADDRESS,
            abi: ERC20_META_ABI,
            functionName: "decimals",
          }),
          client.readContract({
            address: BSC_USDT_ADDRESS,
            abi: ERC20_META_ABI,
            functionName: "symbol",
          }),
          client.readContract({
            address: BSC_USDT_ADDRESS,
            abi: ERC20_META_ABI,
            functionName: "decimals",
          }),
        ]);

      const describeCode = (
        label: string,
        address: Address,
        code: `0x${string}` | undefined,
        meta?: { symbol: string; decimals: number },
      ): LiveContractVerification => {
        const cleanHex = code !== undefined && code.startsWith("0x") ? code.slice(2) : "";
        const byteLength = cleanHex.length / 2;
        const hashPrefix =
          byteLength > 0
            ? crypto
                .createHash("sha256")
                .update(Buffer.from(cleanHex, "hex"))
                .digest("hex")
                .slice(0, 16)
            : "empty";
        return {
          label,
          address,
          deployed: byteLength > 0,
          bytecodeBytes: byteLength,
          bytecodeSha256Prefix: hashPrefix,
          ...(meta !== undefined
            ? { onchainSymbol: meta.symbol, onchainDecimals: meta.decimals }
            : {}),
        };
      };

      return {
        rpcEndpoint: endpoint,
        chainId,
        latestBlockNumber,
        contracts: [
          describeCode(
            "Anoma GenericCallForwarder (BSC Mainnet)",
            ANOMA_BSC_GENERIC_CALL_FORWARDER,
            forwarderCode,
          ),
          describeCode("BNB Chain USDC (Binance-Peg)", BSC_USDC_ADDRESS, usdcCode, {
            symbol: usdcSymbol,
            decimals: Number(usdcDecimals),
          }),
          describeCode("BNB Chain USDT (BSC-USD)", BSC_USDT_ADDRESS, usdtCode, {
            symbol: usdtSymbol,
            decimals: Number(usdtDecimals),
          }),
        ],
      };
    } catch (error: unknown) {
      lastError = error;
    }
  }
  throw new Error(
    `All BSC RPC endpoints failed during live verification: ${String(lastError)}`,
  );
}

export async function runLiveVerificationAndBuildReceipt(options?: {
  outDir?: string;
  mirrorDocsDataPath?: string;
}): Promise<LiveVerificationReceipt> {
  await ensureAnomaWasm();

  const onchain = await probeBscLiveContracts();
  if (onchain.chainId !== BSC_CHAIN_ID) {
    throw new Error(`Expected BSC chainId ${BSC_CHAIN_ID}, received ${onchain.chainId}`);
  }
  for (const c of onchain.contracts) {
    if (!c.deployed) {
      throw new Error(`Required live BSC contract has zero bytecode: ${c.label} (${c.address})`);
    }
  }

  // Flagship 5-Member BNB Hackathon Team Expense Split (exact 18-decimal BSC USDC units)
  const members: GroupMember[] = [
    { id: "linh", displayName: "Linh (Protocol Eng)" },
    { id: "minh", displayName: "Minh (ZK Circuits)" },
    { id: "an", displayName: "An (Frontend UI)" },
    { id: "khoa", displayName: "Khoa (Security Audit)" },
    { id: "vy", displayName: "Vy (DevRel & Demo)" },
  ];

  const dec = BSC_USDC_TOKEN.decimals;
  const expenses: GroupExpense[] = [
    {
      id: "exp-hotel",
      description: "BNB Hackathon Team Hotel (4 nights)",
      paidByMemberId: "linh",
      amountUnits: parseDecimalToUnits("600.00", dec),
      participantIds: ["linh", "minh", "an", "khoa", "vy"],
    },
    {
      id: "exp-flights",
      description: "Shared Flights & Airport Transfers",
      paidByMemberId: "minh",
      amountUnits: parseDecimalToUnits("420.00", dec),
      participantIds: ["linh", "minh", "an", "khoa", "vy"],
    },
    {
      id: "exp-dinner",
      description: "Builders Team Dinner & Coffee",
      paidByMemberId: "an",
      amountUnits: parseDecimalToUnits("150.00", dec),
      participantIds: ["linh", "minh", "an", "khoa", "vy"],
    },
    {
      id: "exp-cloud",
      description: "RPC Indexer & Demo Hosting Credits",
      paidByMemberId: "linh",
      amountUnits: parseDecimalToUnits("90.00", dec),
      participantIds: ["linh", "minh", "an"],
    },
  ];

  const settled = simplifyGroupExpenses(members, expenses);

  // Derive deterministic test sessions (real secp256k1 + nullifier + discovery + encryption + storage keys)
  const sessions = new Map<string, ParticipantSession>();
  for (const m of members) {
    const s = await createParticipantSession(
      m.id,
      m.displayName,
      `anomasplit-bnb-demo-seed-v1:${m.id}`,
    );
    sessions.set(m.id, s);
  }

  const feeCollector = await createParticipantSession(
    "fee-relayer",
    "AnomaPay Fee Collector (Sandbox)",
    "anomasplit-bnb-demo-seed-v1:fee-relayer",
  );
  const chainConfig = buildLocalBscChainConfig(feeCollector.publicKeys);

  const linhSession = sessions.get("linh");
  if (linhSession === undefined) {
    throw new Error("Missing flagship member session.");
  }

  // Verify 135-byte Base58-CRC32 PayAddress inspection + 1-char tamper rejection
  const inspected = await inspectPayAddress(linhSession.identity.payAddress);
  const tamperedAddr = tamperPayAddressLastChar(linhSession.identity.payAddress);
  const tamperedRejected = !isValidPayAddress(tamperedAddr);

  // Execute EVERY debtor's multi-receiver atomic shielded batch via real Rust WASM SDK!
  let sampleMintActionTreeRoot = "";
  const executedShieldedBatches: Array<{
    debtor: string;
    receiverCount: number;
    totalTransferFormatted: string;
    consumedNoteCount: number;
    createdNoteCount: number;
    ownedChangeNoteCount: number;
    receiverNoteCount: number;
    exactMatchNoChange: boolean;
    authorizationSignaturePresent: boolean;
    payloadSha256: string;
  }> = [];

  for (const batch of settled.atomicBatches) {
    const debtorSession = sessions.get(batch.debtorMemberId);
    if (debtorSession === undefined) {
      throw new Error(`Missing debtor session for ${batch.debtorMemberId}`);
    }

    // Mint realistic shielded UTXO notes for the debtor (one note slightly above outgoing so change is tested,
    // plus one exact-match smaller note to exercise selectUTXOs optimality).
    const noteA = batch.totalOutgoingUnits + parseDecimalToUnits("50.00", dec);
    const noteB = parseDecimalToUnits("25.00", dec);
    const minted = await mintLocalShieldedNotes({
      ownerSession: debtorSession,
      chainConfig,
      token: BSC_USDC_TOKEN,
      noteQuantities: [noteA, noteB],
    });
    if (sampleMintActionTreeRoot.length === 0) {
      sampleMintActionTreeRoot = minted.sampleActionTreeRoot;
    }

    const legRequests = batch.legs.map((leg) => {
      const receiverSession = sessions.get(leg.toMemberId);
      if (receiverSession === undefined) {
        throw new Error(`Missing receiver session for ${leg.toMemberId}`);
      }
      return {
        receiverMemberId: leg.toMemberId,
        receiverDisplayName: leg.toDisplayName,
        receiverPayAddress: receiverSession.identity.payAddress,
        amountUnits: leg.amountUnits,
      };
    });

    const result = await planAtomicShieldedBatch({
      debtorSession,
      debtorNotes: minted.notes,
      legs: legRequests,
      chainConfig,
      token: BSC_USDC_TOKEN,
    });

    executedShieldedBatches.push({
      debtor: batch.debtorDisplayName,
      receiverCount: result.summary.receiverCount,
      totalTransferFormatted: `${formatUnitsExact(result.summary.totalTransferUnits, dec, 2)} USDC`,
      consumedNoteCount: result.summary.consumedNoteCount,
      createdNoteCount: result.summary.createdNoteCount,
      ownedChangeNoteCount: result.summary.ownedChangeNoteCount,
      receiverNoteCount: result.summary.receiverNoteCount,
      exactMatchNoChange: result.summary.utxoSelection.exactMatchNoChange,
      authorizationSignaturePresent: result.summary.authorizationSignaturePresent,
      payloadSha256: result.summary.payloadSha256,
    });
  }

  // Verify real AES-GCM encrypted ledger vault backup round-trip using SDK storageKey
  const vaultPayload = {
    scenario: "BNB Hackathon Team Split",
    totalSpendUsdc: formatUnitsExact(settled.totalSpendUnits, dec, 2),
    atomicBatchCount: executedShieldedBatches.length,
  };
  const encryptedHex = await encryptLedgerVault(
    linhSession.keyring.storageKey,
    vaultPayload,
  );
  const decrypted = await decryptLedgerVault<typeof vaultPayload>(
    linhSession.keyring.storageKey,
    encryptedHex,
  );
  const aesVaultRoundTripVerified =
    decrypted.scenario === vaultPayload.scenario &&
    decrypted.totalSpendUsdc === vaultPayload.totalSpendUsdc &&
    decrypted.atomicBatchCount === vaultPayload.atomicBatchCount;

  // Verify zero-secret payment request URI round-trip
  const firstLeg = settled.legs[0];
  const sampleAmount =
    firstLeg !== undefined ? formatUnitsExact(firstLeg.amountUnits, dec, 2) : "100.00";
  const sampleUri = buildShareablePaymentRequest({
    payAddress: linhSession.identity.payAddress,
    tokenSymbol: "USDC",
    amountFormatted: sampleAmount,
    chainId: BSC_CHAIN_ID,
    memo: "BNB Hackathon Team Split",
  });
  const parsedUri = parseShareablePaymentRequest(sampleUri);
  const paymentRequestLinkVerified =
    parsedUri.payAddress === linhSession.identity.payAddress &&
    parsedUri.amountFormatted === sampleAmount &&
    parsedUri.chainId === BSC_CHAIN_ID;

  const unsignedBody = {
    project: "AnomaSplit BNB",
    version: ANOMASPLIT_VERSION,
    track: "HackQuest BNB Privacy Hackathon - AnomaPay (Onchain Privacy Made Easy)",
    sdkPackage: "@anomaorg/anoma-app-sdk@2.0.1 (+ @anomaorg/arm-bindings@2.0.0 Rust WASM)",
    generatedAtVn: formatVietnamTimestamp(),
    onchainVerification: {
      rpcEndpoint: onchain.rpcEndpoint,
      chainId: onchain.chainId,
      latestBlockNumber: onchain.latestBlockNumber.toString(),
      contracts: onchain.contracts,
    },
    sdkWasmVerification: {
      armBindingsWasmInitialized: true,
      payAddressRawBytes: inspected.expectedRawBytes,
      payAddressCrc32Valid: inspected.valid,
      tamperedPayAddressRejected: tamperedRejected,
      sampleMintActionTreeRoot,
      aesVaultRoundTripVerified,
      encryptedVaultHexBytes: encryptedHex.length / 2,
      paymentRequestLinkVerified,
      samplePaymentRequestUri: sampleUri,
    },
    flagshipScenario: {
      scenarioName: "BNB Hackathon 5-Member Team Expense Split",
      tokenSymbol: "USDC",
      memberCount: settled.memberCount,
      expenseCount: settled.expenseCount,
      totalSpendFormatted: `${formatUnitsExact(settled.totalSpendUnits, dec, 2)} USDC`,
      naivePairwiseTransfers: settled.telemetry.naivePairwiseTransfers,
      simplifiedSettlementLegs: settled.telemetry.simplifiedSettlementLegs,
      atomicShieldedBatches: settled.telemetry.atomicShieldedBatches,
      transferCountReductionPct: settled.telemetry.transferCountReductionPct,
      conservationSumZero: settled.conservationSumUnits === 0n,
      members: settled.balances.map((b) => {
        const s = sessions.get(b.memberId);
        return {
          id: b.memberId,
          displayName: b.displayName,
          payAddress: s?.identity.payAddress ?? "",
          paidFormatted: `${formatUnitsExact(b.paidUnits, dec, 2)} USDC`,
          owedFormatted: `${formatUnitsExact(b.owedUnits, dec, 2)} USDC`,
          netFormatted: `${formatUnitsExact(b.netUnits, dec, 2)} USDC`,
        };
      }),
      settlementLegs: settled.legs.map((l) => ({
        from: l.fromDisplayName,
        to: l.toDisplayName,
        amountFormatted: `${formatUnitsExact(l.amountUnits, dec, 2)} USDC`,
      })),
      executedShieldedBatches,
    },
    privacyAndTrustModel: {
      publicBscExposureFields: settled.telemetry.publicBscExposureFields,
      anomaShieldedHiddenFields: settled.telemetry.anomaShieldedHiddenFields,
      honestTrustBoundaries: settled.telemetry.honestTrustBoundaries,
      mainnetExecutionNote:
        "Live BNB Smart Chain (chainId 56) contract bytecodes and ERC-20 metadata were verified via public RPC. Multi-receiver shielded ARM payloads were built and signed locally using official @anomaorg/anoma-app-sdk@2.0.1 Rust WASM bindings without broadcasting fabricated mainnet transactions.",
    },
  };

  const receiptSha256 = crypto
    .createHash("sha256")
    .update(JSON.stringify(unsignedBody), "utf8")
    .digest("hex");

  const receipt: LiveVerificationReceipt = {
    ...unsignedBody,
    receiptSha256,
  };

  const jsonOutput = JSON.stringify(receipt, null, 2) + "\n";

  if (options?.outDir !== undefined) {
    fs.mkdirSync(options.outDir, { recursive: true });
    const outPath = path.join(options.outDir, "anomapay_bnb_verified_receipt.json");
    fs.writeFileSync(outPath, jsonOutput, "utf8");
  }
  if (options?.mirrorDocsDataPath !== undefined) {
    fs.mkdirSync(path.dirname(options.mirrorDocsDataPath), { recursive: true });
    fs.writeFileSync(options.mirrorDocsDataPath, jsonOutput, "utf8");
  }

  return receipt;
}
