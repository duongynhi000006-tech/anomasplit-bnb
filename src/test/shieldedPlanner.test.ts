import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InsufficientResourcesError, PAY_ADDRESS_BYTE_LENGTH } from "@anomaorg/anoma-app-sdk";
import {
  BSC_CHAIN_ID,
  BSC_USDC_TOKEN,
  buildLocalBscChainConfig,
  parseDecimalToUnits,
} from "../bscConfig.js";
import {
  auditUtxoSelection,
  buildShareablePaymentRequest,
  createParticipantSession,
  decryptLedgerVault,
  encryptLedgerVault,
  inspectPayAddress,
  mintLocalShieldedNotes,
  parseShareablePaymentRequest,
  planAtomicShieldedBatch,
  tamperPayAddressLastChar,
} from "../shieldedPlanner.js";
import { ensureAnomaWasm } from "../wasmInit.js";

describe("shieldedPlanner (@anomaorg/anoma-app-sdk Rust WASM)", () => {
  it("initializes arm-bindings WASM idempotently and validates 135-byte CRC32 PayAddresses", async () => {
    await ensureAnomaWasm();
    await ensureAnomaWasm();

    const alice = await createParticipantSession("alice", "Alice", "unit-test-seed:alice");
    assert.equal(alice.identity.rawByteLength, PAY_ADDRESS_BYTE_LENGTH);
    assert.equal(alice.identity.crc32Valid, true);

    const inspected = await inspectPayAddress(alice.identity.payAddress);
    assert.equal(inspected.valid, true);
    assert.ok(inspected.components !== undefined);
    assert.equal(inspected.components.authorityKeyBytes, 33);
    assert.equal(inspected.components.discoveryKeyBytes, 33);
    assert.equal(inspected.components.encryptionKeyBytes, 33);
    assert.equal(inspected.components.nullifierCommitmentBytes, 32);
    assert.equal(inspected.components.checksumBytes, 4);

    const tampered = tamperPayAddressLastChar(alice.identity.payAddress);
    const badCheck = await inspectPayAddress(tampered);
    assert.equal(badCheck.valid, false);
  });

  it("plans & signs ONE atomic multi-receiver shielded batch with automatic change output", async () => {
    const dec = BSC_USDC_TOKEN.decimals;
    const debtor = await createParticipantSession("khoa", "Khoa", "unit-test-seed:khoa");
    const linh = await createParticipantSession("linh", "Linh", "unit-test-seed:linh");
    const minh = await createParticipantSession("minh", "Minh", "unit-test-seed:minh");
    const relayer = await createParticipantSession("relayer", "Relayer", "unit-test-seed:relayer");

    const chainConfig = buildLocalBscChainConfig(relayer.publicKeys);
    const minted = await mintLocalShieldedNotes({
      ownerSession: debtor,
      chainConfig,
      token: BSC_USDC_TOKEN,
      noteQuantities: [
        parseDecimalToUnits("100.00", dec),
        parseDecimalToUnits("25.00", dec),
      ],
    });
    assert.ok(minted.sampleActionTreeRoot.length > 10);

    // 40 + 10 = 50 USDC from a 100 USDC note -> 1 consumed, 2 receivers + 1 change = 3 created
    const res = await planAtomicShieldedBatch({
      debtorSession: debtor,
      debtorNotes: minted.notes,
      chainConfig,
      token: BSC_USDC_TOKEN,
      legs: [
        {
          receiverMemberId: "linh",
          receiverDisplayName: "Linh",
          receiverPayAddress: linh.identity.payAddress,
          amountUnits: parseDecimalToUnits("40.00", dec),
        },
        {
          receiverMemberId: "minh",
          receiverDisplayName: "Minh",
          receiverPayAddress: minh.identity.payAddress,
          amountUnits: parseDecimalToUnits("10.00", dec),
        },
      ],
    });

    assert.equal(res.summary.receiverCount, 2);
    assert.equal(res.summary.consumedNoteCount, 1);
    assert.equal(res.summary.createdNoteCount, 3);
    assert.equal(res.summary.receiverNoteCount, 2);
    assert.equal(res.summary.ownedChangeNoteCount, 1);
    assert.equal(res.summary.authorizationSignaturePresent, true);
    assert.equal(res.summary.utxoSelection.exactMatchNoChange, false);
    assert.equal(res.summary.utxoSelection.changeUnits, parseDecimalToUnits("50.00", dec));
    assert.equal(res.summary.payloadSha256.length, 64);
  });

  it("prefers exact-match UTXO selection with ZERO change output when available", async () => {
    const dec = BSC_USDC_TOKEN.decimals;
    const debtor = await createParticipantSession("vy", "Vy", "unit-test-seed:vy");
    const alice = await createParticipantSession("alice", "Alice", "unit-test-seed:alice");
    const relayer = await createParticipantSession("relayer", "Relayer", "unit-test-seed:relayer");
    const chainConfig = buildLocalBscChainConfig(relayer.publicKeys);

    const minted = await mintLocalShieldedNotes({
      ownerSession: debtor,
      chainConfig,
      token: BSC_USDC_TOKEN,
      noteQuantities: [
        parseDecimalToUnits("200.00", dec),
        parseDecimalToUnits("50.00", dec),
      ],
    });

    const utxoAudit = auditUtxoSelection(minted.notes, parseDecimalToUnits("50.00", dec));
    assert.equal(utxoAudit.exactMatchNoChange, true);
    assert.equal(utxoAudit.changeUnits, 0n);
    assert.equal(utxoAudit.selectedNoteCount, 1);

    const res = await planAtomicShieldedBatch({
      debtorSession: debtor,
      debtorNotes: minted.notes,
      chainConfig,
      token: BSC_USDC_TOKEN,
      legs: [
        {
          receiverMemberId: "alice",
          receiverDisplayName: "Alice",
          receiverPayAddress: alice.identity.payAddress,
          amountUnits: parseDecimalToUnits("50.00", dec),
        },
      ],
    });
    assert.equal(res.summary.consumedNoteCount, 1);
    assert.equal(res.summary.createdNoteCount, 1);
    assert.equal(res.summary.ownedChangeNoteCount, 0);
    assert.equal(res.summary.receiverNoteCount, 1);
  });

  it("rejects insufficient shielded balance and tampered receiver PayAddresses", async () => {
    const dec = BSC_USDC_TOKEN.decimals;
    const debtor = await createParticipantSession("d", "D", "unit-test-seed:d");
    const receiver = await createParticipantSession("r", "R", "unit-test-seed:r");
    const relayer = await createParticipantSession("rel", "Rel", "unit-test-seed:rel");
    const chainConfig = buildLocalBscChainConfig(relayer.publicKeys);

    const minted = await mintLocalShieldedNotes({
      ownerSession: debtor,
      chainConfig,
      token: BSC_USDC_TOKEN,
      noteQuantities: [parseDecimalToUnits("10.00", dec)],
    });

    await assert.rejects(
      () =>
        planAtomicShieldedBatch({
          debtorSession: debtor,
          debtorNotes: minted.notes,
          chainConfig,
          token: BSC_USDC_TOKEN,
          legs: [
            {
              receiverMemberId: "r",
              receiverDisplayName: "R",
              receiverPayAddress: receiver.identity.payAddress,
              amountUnits: parseDecimalToUnits("50.00", dec),
            },
          ],
        }),
      InsufficientResourcesError,
    );

    const tampered = tamperPayAddressLastChar(receiver.identity.payAddress);
    await assert.rejects(
      () =>
        planAtomicShieldedBatch({
          debtorSession: debtor,
          debtorNotes: minted.notes,
          chainConfig,
          token: BSC_USDC_TOKEN,
          legs: [
            {
              receiverMemberId: "r",
              receiverDisplayName: "R",
              receiverPayAddress: tampered,
              amountUnits: parseDecimalToUnits("5.00", dec),
            },
          ],
        }),
      /invalid CRC32 PayAddress/,
    );
  });

  it("encrypts/decrypts offline group ledger backups via SDK AES-GCM and validates zero-secret links", async () => {
    const alice = await createParticipantSession("alice", "Alice", "unit-test-seed:alice");
    const bob = await createParticipantSession("bob", "Bob", "unit-test-seed:bob");

    const ledger = { title: "BNB Builders Trip", totalUsdc: "420.00", batches: 2 };
    const encrypted = await encryptLedgerVault(alice.keyring.storageKey, ledger);
    assert.ok(encrypted.length > 64);

    const restored = await decryptLedgerVault<typeof ledger>(
      alice.keyring.storageKey,
      encrypted,
    );
    assert.deepEqual(restored, ledger);

    await assert.rejects(() =>
      decryptLedgerVault<typeof ledger>(bob.keyring.storageKey, encrypted),
    );

    const uri = buildShareablePaymentRequest({
      payAddress: alice.identity.payAddress,
      tokenSymbol: "USDC",
      amountFormatted: "42.50",
      chainId: BSC_CHAIN_ID,
      memo: "Hotel share",
    });
    const parsed = parseShareablePaymentRequest(uri);
    assert.equal(parsed.payAddress, alice.identity.payAddress);
    assert.equal(parsed.amountFormatted, "42.50");
    assert.equal(parsed.tokenSymbol, "USDC");

    assert.throws(
      () => parseShareablePaymentRequest(`${uri}&privateKey=0xdeadbeef`),
      /Forbidden secret parameter/,
    );
    assert.throws(
      () =>
        buildShareablePaymentRequest({
          payAddress: tamperPayAddressLastChar(alice.identity.payAddress),
          tokenSymbol: "USDC",
          amountFormatted: "10.00",
          chainId: BSC_CHAIN_ID,
          memo: "Bad",
        }),
      /CRC32 validation/,
    );
  });
});
