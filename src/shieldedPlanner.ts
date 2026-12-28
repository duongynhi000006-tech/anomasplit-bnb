import crypto from "node:crypto";
import {
  PAY_ADDRESS_BYTE_LENGTH,
  ParametersDraftResolver,
  PayloadBuilder,
  TransferBuilder,
  aesDecrypt,
  aesEncrypt,
  createUserKeyring,
  createUserKeyringFromIkm,
  decodePayAddress,
  getConsumedResources,
  getCreatedResources,
  getOwnedCreatedResources,
  getPayAddressFromKeyring,
  getUserPublicKeysFromKeyring,
  isValidPayAddress,
  selectTransferResources,
  selectUTXOs,
  type AppResource,
  type Parameters,
  type PayAddress,
  type SupportedChainConfig,
  type TokenRegistry,
  type UserKeyring,
  type UserPublicKeys,
} from "@anomaorg/anoma-app-sdk";
import type { Address } from "viem";
import { ensureAnomaWasm } from "./wasmInit.js";

function bytesToHex(bytes: Uint8Array): string {
  return "0x" + Buffer.from(bytes).toString("hex");
}

function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

export interface ParticipantPublicIdentity {
  readonly memberId: string;
  readonly displayName: string;
  readonly payAddress: PayAddress;
  readonly payAddressCharLength: number;
  readonly rawByteLength: number;
  readonly crc32Valid: boolean;
  readonly keyFingerprints: {
    readonly authorityPublicKeyPrefix: string;
    readonly nullifierCommitmentPrefix: string;
    readonly discoveryPublicKeyPrefix: string;
    readonly encryptionPublicKeyPrefix: string;
  };
}

export interface ParticipantSession {
  readonly identity: ParticipantPublicIdentity;
  readonly keyring: UserKeyring;
  readonly publicKeys: UserPublicKeys;
}

export interface PayAddressInspection {
  readonly valid: boolean;
  readonly payAddress: string;
  readonly charLength: number;
  readonly expectedRawBytes: number;
  readonly error?: string;
  readonly components?: {
    readonly authorityPublicKeyHex: string;
    readonly authorityKeyBytes: number;
    readonly discoveryPublicKeyHex: string;
    readonly discoveryKeyBytes: number;
    readonly encryptionPublicKeyHex: string;
    readonly encryptionKeyBytes: number;
    readonly nullifierCommitmentHex: string;
    readonly nullifierCommitmentBytes: number;
    readonly checksumBytes: number;
  };
}

export interface UtxoSelectionAudit {
  readonly targetUnits: bigint;
  readonly availableNoteCount: number;
  readonly selectedNoteCount: number;
  readonly selectedSumUnits: bigint;
  readonly changeUnits: bigint;
  readonly exactMatchNoChange: boolean;
  readonly splitOutputCount: number;
}

export interface ShieldedBatchLegRequest {
  readonly receiverMemberId: string;
  readonly receiverDisplayName: string;
  readonly receiverPayAddress: PayAddress;
  readonly amountUnits: bigint;
}

export interface ShieldedBatchAuditSummary {
  readonly debtorMemberId: string;
  readonly debtorDisplayName: string;
  readonly chainId: number;
  readonly tokenSymbol: string;
  readonly tokenAddress: Address;
  readonly receiverCount: number;
  readonly totalTransferUnits: bigint;
  readonly consumedNoteCount: number;
  readonly createdNoteCount: number;
  readonly ownedChangeNoteCount: number;
  readonly receiverNoteCount: number;
  readonly authorizationDomain: string;
  readonly authorizationSignaturePresent: boolean;
  readonly utxoSelection: UtxoSelectionAudit;
  readonly payloadSha256: string;
}

export interface ShieldedBatchExecutionResult {
  readonly summary: ShieldedBatchAuditSummary;
  readonly backendParameters: Parameters;
}

export interface PaymentRequestLinkData {
  readonly payAddress: PayAddress;
  readonly tokenSymbol: "USDC" | "USDT";
  readonly amountFormatted: string;
  readonly chainId: number;
  readonly memo: string;
}

export async function createParticipantSession(
  memberId: string,
  displayName: string,
  deterministicSeedLabel?: string,
): Promise<ParticipantSession> {
  await ensureAnomaWasm();

  const keyring =
    deterministicSeedLabel !== undefined
      ? createUserKeyringFromIkm(
          new Uint8Array(
            crypto.createHash("sha256").update(deterministicSeedLabel, "utf8").digest(),
          ),
          `anomasplit-bnb-v1:${memberId}`,
        )
      : createUserKeyring();

  const payAddress = getPayAddressFromKeyring(keyring);
  const publicKeys = getUserPublicKeysFromKeyring(keyring);

  return {
    keyring,
    publicKeys,
    identity: {
      memberId,
      displayName,
      payAddress,
      payAddressCharLength: payAddress.length,
      rawByteLength: PAY_ADDRESS_BYTE_LENGTH,
      crc32Valid: isValidPayAddress(payAddress),
      keyFingerprints: {
        authorityPublicKeyPrefix: bytesToHex(publicKeys.authorityPublicKey).slice(0, 18),
        nullifierCommitmentPrefix: bytesToHex(publicKeys.nullifierKeyCommitment).slice(0, 18),
        discoveryPublicKeyPrefix: bytesToHex(publicKeys.discoveryPublicKey).slice(0, 18),
        encryptionPublicKeyPrefix: bytesToHex(publicKeys.encryptionPublicKey).slice(0, 18),
      },
    },
  };
}

export async function inspectPayAddress(payAddress: string): Promise<PayAddressInspection> {
  await ensureAnomaWasm();
  const trimmed = payAddress.trim();
  if (!isValidPayAddress(trimmed)) {
    return {
      valid: false,
      payAddress: trimmed,
      charLength: trimmed.length,
      expectedRawBytes: PAY_ADDRESS_BYTE_LENGTH,
      error: "Invalid Base58 encoding, raw byte length != 135, or CRC32 checksum mismatch.",
    };
  }

  const decoded = decodePayAddress(trimmed);
  return {
    valid: true,
    payAddress: trimmed,
    charLength: trimmed.length,
    expectedRawBytes: PAY_ADDRESS_BYTE_LENGTH,
    components: {
      authorityPublicKeyHex: bytesToHex(decoded.authorityPublicKey),
      authorityKeyBytes: decoded.authorityPublicKey.length,
      discoveryPublicKeyHex: bytesToHex(decoded.discoveryPublicKey),
      discoveryKeyBytes: decoded.discoveryPublicKey.length,
      encryptionPublicKeyHex: bytesToHex(decoded.encryptionPublicKey),
      encryptionKeyBytes: decoded.encryptionPublicKey.length,
      nullifierCommitmentHex: bytesToHex(decoded.nullifierKeyCommitment),
      nullifierCommitmentBytes: decoded.nullifierKeyCommitment.length,
      checksumBytes: 4,
    },
  };
}

export function tamperPayAddressLastChar(payAddress: string): string {
  if (payAddress.length === 0) {
    return "1";
  }
  const last = payAddress[payAddress.length - 1];
  const replacement = last === "1" ? "2" : "1";
  return payAddress.slice(0, -1) + replacement;
}

/**
 * Mints realistic local shielded AppResource notes using the official Rust WASM
 * TransferLogic.createMintResources() so multi-receiver UTXO selection and
 * secp256k1 authorization signing can be tested end-to-end offline.
 */
export async function mintLocalShieldedNotes(params: {
  ownerSession: ParticipantSession;
  chainConfig: SupportedChainConfig;
  token: TokenRegistry;
  noteQuantities: readonly bigint[];
  depositorEvmAddress?: Address;
}): Promise<{ notes: AppResource[]; sampleActionTreeRoot: string }> {
  await ensureAnomaWasm();
  const transferBuilder = await TransferBuilder.init(
    params.chainConfig.transferLogicVerifyingKey,
  );
  const depositor: Address =
    params.depositorEvmAddress ?? "0x000000000000000000000000000000000000dEaD";

  const notes: AppResource[] = [];
  let sampleActionTreeRoot = "";

  for (const quantity of params.noteQuantities) {
    if (quantity <= 0n) {
      throw new Error("Mint note quantity must be positive.");
    }
    const mint = transferBuilder.client.createMintResources({
      userAddress: depositor,
      forwarderAddress: params.chainConfig.forwarderAddress,
      token: params.token.address,
      quantity,
      keyring: params.ownerSession.keyring,
    });
    if (sampleActionTreeRoot.length === 0) {
      sampleActionTreeRoot = mint.actionTree.root().toHex();
    }
    const encoded = mint.createdResource.encode();
    notes.push({
      ...encoded,
      chainId: params.chainConfig.chainId,
      network: params.chainConfig.network,
      erc20TokenAddress: params.token.address,
      forwarder: params.chainConfig.forwarderAddress,
    });
  }

  return { notes, sampleActionTreeRoot };
}

export function auditUtxoSelection(
  resources: AppResource[],
  targetUnits: bigint,
): UtxoSelectionAudit {
  const optimal = selectUTXOs(resources, targetUnits);
  const transferSelected = selectTransferResources(resources, targetUnits);

  const selectedNotes = optimal ?? [];
  let selectedSum = 0n;
  for (const note of selectedNotes) {
    selectedSum += note.quantity;
  }
  const changeUnits = selectedSum > targetUnits ? selectedSum - targetUnits : 0n;

  return {
    targetUnits,
    availableNoteCount: resources.length,
    selectedNoteCount: selectedNotes.length,
    selectedSumUnits: selectedSum,
    changeUnits,
    exactMatchNoChange: selectedNotes.length > 0 && changeUnits === 0n,
    splitOutputCount: transferSelected.length,
  };
}

/**
 * Plans and signs ONE atomic multi-receiver AnomaPay shielded transfer action
 * covering all of a debtor's outgoing group-split legs using the real
 * @anomaorg/anoma-app-sdk ParametersDraftResolver + PayloadBuilder.
 */
export async function planAtomicShieldedBatch(params: {
  debtorSession: ParticipantSession;
  debtorNotes: AppResource[];
  legs: readonly ShieldedBatchLegRequest[];
  chainConfig: SupportedChainConfig;
  token: TokenRegistry;
}): Promise<ShieldedBatchExecutionResult> {
  await ensureAnomaWasm();

  if (params.legs.length === 0) {
    throw new Error("At least one receiver leg is required for a shielded batch.");
  }

  const transferBuilder = await TransferBuilder.init(
    params.chainConfig.transferLogicVerifyingKey,
  );

  const resolver = new ParametersDraftResolver(
    transferBuilder,
    params.debtorSession.publicKeys,
    params.debtorSession.keyring.nullifierKeyPair.nk,
    params.chainConfig,
  );

  let totalTransferUnits = 0n;
  for (const leg of params.legs) {
    if (leg.amountUnits <= 0n) {
      throw new Error(`Leg to "${leg.receiverMemberId}" must have positive amount.`);
    }
    if (!isValidPayAddress(leg.receiverPayAddress)) {
      throw new Error(
        `Refusing shielded leg: invalid CRC32 PayAddress for "${leg.receiverMemberId}".`,
      );
    }
    const receiverPublicKeys = decodePayAddress(leg.receiverPayAddress);
    resolver.addReceiver({
      type: "AnomaAddress",
      token: params.token,
      quantity: leg.amountUnits,
      userPublicKeys: receiverPublicKeys,
    });
    totalTransferUnits += leg.amountUnits;
  }

  const utxoSelection = auditUtxoSelection(params.debtorNotes, totalTransferUnits);
  const resolved = resolver.build(params.debtorNotes);
  const backendParameters = new PayloadBuilder(resolved)
    .withAuthorization(params.debtorSession.keyring.authorityKeyPair.privateKey)
    .build();

  const consumed = getConsumedResources(backendParameters);
  const created = getCreatedResources(backendParameters);
  const ownedChange = getOwnedCreatedResources(
    created,
    params.debtorSession.publicKeys.encryptionPublicKey,
  );

  const firstConsumedSig =
    consumed[0]?.witnessData.TokenTransferPersistent?.senderAuthorizationSignature;
  const authorizationSignaturePresent =
    typeof firstConsumedSig === "string" && firstConsumedSig.length > 0;

  // Hash only public-safe structure (excluding nullifierKey private material)
  const sanitizedDigestInput = JSON.stringify(
    {
      consumedCount: consumed.length,
      createdCount: created.length,
      createdLabels: created.map((c) => c.resource.labelRef),
      createdQuantities: created.map((c) => c.resource.quantity.toString()),
    },
  );

  return {
    backendParameters,
    summary: {
      debtorMemberId: params.debtorSession.identity.memberId,
      debtorDisplayName: params.debtorSession.identity.displayName,
      chainId: params.chainConfig.chainId,
      tokenSymbol: params.token.symbol,
      tokenAddress: params.token.address,
      receiverCount: params.legs.length,
      totalTransferUnits,
      consumedNoteCount: consumed.length,
      createdNoteCount: created.length,
      ownedChangeNoteCount: ownedChange.length,
      receiverNoteCount: created.length - ownedChange.length,
      authorizationDomain: "TokenTransferAuthorization",
      authorizationSignaturePresent,
      utxoSelection,
      payloadSha256: sha256Hex(sanitizedDigestInput),
    },
  };
}

/**
 * Encrypts a group split ledger JSON using Anoma SDK's native AES-GCM storage key
 * (derived from the `ANOMA_STATIC_STORAGE_KEY` PRF domain) for private offline backup.
 */
export async function encryptLedgerVault(
  storageKey: Uint8Array<ArrayBuffer>,
  ledgerObject: unknown,
): Promise<string> {
  const plaintext = JSON.stringify(ledgerObject, (_k, v: unknown) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  return aesEncrypt(storageKey, plaintext);
}

/**
 * Decrypts a group split ledger encrypted via `encryptLedgerVault`.
 */
export async function decryptLedgerVault<T>(
  storageKey: Uint8Array<ArrayBuffer>,
  encryptedHex: string,
): Promise<T> {
  const plaintext = await aesDecrypt(storageKey, encryptedHex);
  return JSON.parse(plaintext) as T;
}

const FORBIDDEN_LINK_KEYS = new Set([
  "privatekey",
  "nk",
  "nullifierkey",
  "seed",
  "storagekey",
  "secret",
]);

/**
 * Builds a zero-secret shareable shielded payment request URI carrying ONLY a
 * CRC32-verified 135-byte Anoma PayAddress, token symbol, amount, chainId, and memo.
 */
export function buildShareablePaymentRequest(data: PaymentRequestLinkData): string {
  if (!isValidPayAddress(data.payAddress)) {
    throw new Error("Cannot create payment request: PayAddress failed CRC32 validation.");
  }
  if (!/^\d+(\.\d{1,6})?$/.test(data.amountFormatted.trim())) {
    throw new Error(`Invalid payment request amount: "${data.amountFormatted}"`);
  }
  const cleanMemo = data.memo.trim().slice(0, 80);
  const query = new URLSearchParams({
    payAddress: data.payAddress,
    token: data.tokenSymbol,
    amount: data.amountFormatted.trim(),
    chainId: String(data.chainId),
    memo: cleanMemo,
  });
  return `anomasplit://pay?${query.toString()}`;
}

export function parseShareablePaymentRequest(uri: string): PaymentRequestLinkData {
  if (!uri.startsWith("anomasplit://pay?")) {
    throw new Error("Payment request URI must start with anomasplit://pay?");
  }
  const queryStr = uri.slice("anomasplit://pay?".length);
  const params = new URLSearchParams(queryStr);
  for (const key of params.keys()) {
    if (FORBIDDEN_LINK_KEYS.has(key.toLowerCase())) {
      throw new Error(`Forbidden secret parameter detected in URI: "${key}"`);
    }
  }
  const payAddress = params.get("payAddress") ?? "";
  if (!isValidPayAddress(payAddress)) {
    throw new Error("Payment request PayAddress failed CRC32 integrity verification.");
  }
  const tokenRaw = params.get("token") ?? "";
  if (tokenRaw !== "USDC" && tokenRaw !== "USDT") {
    throw new Error(`Unsupported payment request token: "${tokenRaw}"`);
  }
  const amountFormatted = params.get("amount") ?? "";
  if (!/^\d+(\.\d{1,6})?$/.test(amountFormatted)) {
    throw new Error(`Invalid amount in payment request: "${amountFormatted}"`);
  }
  const chainId = Number(params.get("chainId") ?? "0");
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new Error("Invalid chainId in payment request.");
  }
  return {
    payAddress,
    tokenSymbol: tokenRaw,
    amountFormatted,
    chainId,
    memo: (params.get("memo") ?? "").slice(0, 80),
  };
}
