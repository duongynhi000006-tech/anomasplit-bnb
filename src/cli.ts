#!/usr/bin/env node
import path from "node:path";
import {
  ANOMASPLIT_VERSION,
  BSC_USDC_TOKEN,
  formatUnitsExact,
  parseDecimalToUnits,
} from "./bscConfig.js";
import { simplifyGroupExpenses } from "./debtSimplifier.js";
import { inspectPayAddress } from "./shieldedPlanner.js";
import { runLiveVerificationAndBuildReceipt } from "./verifyLiveBsc.js";

function printHelp(): void {
  const lines = [
    `AnomaSplit BNB v${ANOMASPLIT_VERSION} - Private Bill-Splitting & Multi-Receiver AnomaPay Planner (BNB Smart Chain)`,
    "",
    "Usage:",
    "  anomasplit-bnb verify-live [--out-dir reports] [--mirror-docs docs/data/verified_anomasplit_receipt.json]",
    "  anomasplit-bnb demo-split",
    "  anomasplit-bnb inspect-address <base58-pay-address>",
    "  anomasplit-bnb --version",
    "  anomasplit-bnb --help",
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx < 0 || idx + 1 >= args.length) {
    return undefined;
  }
  return args[idx + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (cmd === undefined || cmd === "--help" || cmd === "-h") {
    printHelp();
    process.exit(0);
  }
  if (cmd === "--version" || cmd === "-v") {
    process.stdout.write(`anomasplit-bnb ${ANOMASPLIT_VERSION}\n`);
    process.exit(0);
  }

  if (cmd === "verify-live") {
    const outDir = getFlagValue(args, "--out-dir") ?? "reports";
    const mirrorDocs =
      getFlagValue(args, "--mirror-docs") ??
      path.join("docs", "data", "verified_anomasplit_receipt.json");
    const receipt = await runLiveVerificationAndBuildReceipt({
      outDir,
      mirrorDocsDataPath: mirrorDocs,
    });
    process.stdout.write(
      JSON.stringify(
        {
          status: "VERIFIED_LIVE_BSC_AND_WASM",
          chainId: receipt.onchainVerification.chainId,
          latestBlockNumber: receipt.onchainVerification.latestBlockNumber,
          contractsVerified: receipt.onchainVerification.contracts.length,
          atomicShieldedBatches: receipt.flagshipScenario.atomicShieldedBatches,
          transferCountReductionPct: receipt.flagshipScenario.transferCountReductionPct,
          aesVaultRoundTripVerified: receipt.sdkWasmVerification.aesVaultRoundTripVerified,
          receiptSha256: receipt.receiptSha256,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  if (cmd === "demo-split") {
    const dec = BSC_USDC_TOKEN.decimals;
    const settled = simplifyGroupExpenses(
      [
        { id: "alice", displayName: "Alice" },
        { id: "bob", displayName: "Bob" },
        { id: "carol", displayName: "Carol" },
        { id: "dave", displayName: "Dave" },
      ],
      [
        {
          id: "e1",
          description: "Villa Rental",
          paidByMemberId: "alice",
          amountUnits: parseDecimalToUnits("400.00", dec),
          participantIds: ["alice", "bob", "carol", "dave"],
        },
        {
          id: "e2",
          description: "Group Dinner",
          paidByMemberId: "bob",
          amountUnits: parseDecimalToUnits("120.00", dec),
          participantIds: ["alice", "bob", "carol", "dave"],
        },
      ],
    );

    process.stdout.write(
      JSON.stringify(
        {
          totalSpend: `${formatUnitsExact(settled.totalSpendUnits, dec, 2)} USDC`,
          naivePairwiseTransfers: settled.telemetry.naivePairwiseTransfers,
          simplifiedLegs: settled.legs.map((l) => ({
            from: l.fromDisplayName,
            to: l.toDisplayName,
            amount: `${formatUnitsExact(l.amountUnits, dec, 2)} USDC`,
          })),
          atomicShieldedBatches: settled.telemetry.atomicShieldedBatches,
          transferCountReductionPct: settled.telemetry.transferCountReductionPct,
        },
        null,
        2,
      ) + "\n",
    );
    return;
  }

  if (cmd === "inspect-address") {
    const addr = args[1];
    if (addr === undefined || addr.trim().length === 0) {
      process.stderr.write("Error: inspect-address requires a Base58 PayAddress argument.\n");
      process.exit(2);
    }
    const result = await inspectPayAddress(addr);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    process.exit(result.valid ? 0 : 2);
  }

  process.stderr.write(`Error: Unknown command "${cmd}". Run --help for usage.\n`);
  process.exit(2);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal error: ${message}\n`);
  process.exit(1);
});
