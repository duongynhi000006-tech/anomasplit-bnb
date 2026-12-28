/**
 * Exact bigint Minimum-Flow Group Expense Simplifier & Privacy Telemetry Engine.
 *
 * Operates strictly in integer minimal units (e.g., 10^-6 micro-USDC or 10^-18 wei)
 * so zero floating-point rounding drift can ever break balance conservation.
 */

export interface GroupMember {
  readonly id: string;
  readonly displayName: string;
}

export interface GroupExpense {
  readonly id: string;
  readonly description: string;
  readonly paidByMemberId: string;
  readonly amountUnits: bigint;
  readonly participantIds: readonly string[];
}

export interface MemberBalance {
  readonly memberId: string;
  readonly displayName: string;
  readonly paidUnits: bigint;
  readonly owedUnits: bigint;
  readonly netUnits: bigint;
}

export interface SettlementLeg {
  readonly fromMemberId: string;
  readonly fromDisplayName: string;
  readonly toMemberId: string;
  readonly toDisplayName: string;
  readonly amountUnits: bigint;
}

export interface AtomicShieldedBatchPlan {
  readonly debtorMemberId: string;
  readonly debtorDisplayName: string;
  readonly totalOutgoingUnits: bigint;
  readonly receiverCount: number;
  readonly legs: readonly SettlementLeg[];
}

export interface PrivacyComparisonTelemetry {
  readonly naivePairwiseTransfers: number;
  readonly simplifiedSettlementLegs: number;
  readonly atomicShieldedBatches: number;
  readonly transferCountReductionPct: number;
  readonly publicBscExposureFields: readonly string[];
  readonly anomaShieldedHiddenFields: readonly string[];
  readonly honestTrustBoundaries: readonly string[];
}

export interface SimplifiedGroupSettlement {
  readonly memberCount: number;
  readonly expenseCount: number;
  readonly totalSpendUnits: bigint;
  readonly balances: readonly MemberBalance[];
  readonly legs: readonly SettlementLeg[];
  readonly atomicBatches: readonly AtomicShieldedBatchPlan[];
  readonly conservationSumUnits: bigint;
  readonly telemetry: PrivacyComparisonTelemetry;
}

export function simplifyGroupExpenses(
  members: readonly GroupMember[],
  expenses: readonly GroupExpense[],
): SimplifiedGroupSettlement {
  if (members.length < 2) {
    throw new Error("Group requires at least 2 members.");
  }

  const memberMap = new Map<string, GroupMember>();
  for (const m of members) {
    const cleanId = m.id.trim();
    if (cleanId.length === 0) {
      throw new Error("Member id cannot be empty.");
    }
    if (memberMap.has(cleanId)) {
      throw new Error(`Duplicate member id: "${cleanId}"`);
    }
    memberMap.set(cleanId, { id: cleanId, displayName: m.displayName.trim() || cleanId });
  }

  const paidByMember = new Map<string, bigint>();
  const owedByMember = new Map<string, bigint>();
  for (const id of memberMap.keys()) {
    paidByMember.set(id, 0n);
    owedByMember.set(id, 0n);
  }

  let totalSpendUnits = 0n;
  let naivePairwiseTransfers = 0;

  for (const exp of expenses) {
    if (exp.amountUnits <= 0n) {
      throw new Error(`Expense "${exp.id}" must have positive amountUnits.`);
    }
    if (!memberMap.has(exp.paidByMemberId)) {
      throw new Error(`Expense "${exp.id}" references unknown payer "${exp.paidByMemberId}".`);
    }
    if (exp.participantIds.length === 0) {
      throw new Error(`Expense "${exp.id}" must include at least 1 participant.`);
    }

    const uniqueParticipants = Array.from(new Set(exp.participantIds));
    if (uniqueParticipants.length !== exp.participantIds.length) {
      throw new Error(`Expense "${exp.id}" contains duplicate participant ids.`);
    }
    for (const pid of uniqueParticipants) {
      if (!memberMap.has(pid)) {
        throw new Error(`Expense "${exp.id}" references unknown participant "${pid}".`);
      }
      if (pid !== exp.paidByMemberId) {
        naivePairwiseTransfers += 1;
      }
    }

    totalSpendUnits += exp.amountUnits;
    paidByMember.set(
      exp.paidByMemberId,
      (paidByMember.get(exp.paidByMemberId) ?? 0n) + exp.amountUnits,
    );

    const splitCount = BigInt(uniqueParticipants.length);
    const baseShare = exp.amountUnits / splitCount;
    const remainder = exp.amountUnits % splitCount;

    // Distribute exact integer remainder deterministically across the first `remainder` participants
    // so sum(shares) === exp.amountUnits with zero lost minimal units.
    for (let i = 0; i < uniqueParticipants.length; i += 1) {
      const pid = uniqueParticipants[i];
      if (pid === undefined) {
        continue;
      }
      const extra = BigInt(i) < remainder ? 1n : 0n;
      const share = baseShare + extra;
      owedByMember.set(pid, (owedByMember.get(pid) ?? 0n) + share);
    }
  }

  const balances: MemberBalance[] = [];
  let conservationSumUnits = 0n;

  const debtors: Array<{ memberId: string; remaining: bigint }> = [];
  const creditors: Array<{ memberId: string; remaining: bigint }> = [];

  for (const member of memberMap.values()) {
    const paid = paidByMember.get(member.id) ?? 0n;
    const owed = owedByMember.get(member.id) ?? 0n;
    const net = paid - owed;
    conservationSumUnits += net;
    balances.push({
      memberId: member.id,
      displayName: member.displayName,
      paidUnits: paid,
      owedUnits: owed,
      netUnits: net,
    });
    if (net < 0n) {
      debtors.push({ memberId: member.id, remaining: -net });
    } else if (net > 0n) {
      creditors.push({ memberId: member.id, remaining: net });
    }
  }

  if (conservationSumUnits !== 0n) {
    throw new Error(`Balance conservation violated: sum=${conservationSumUnits.toString()}`);
  }

  // Deterministic largest-first greedy matching produces <= N - 1 settlement legs
  // and immediately cancels exact equal-magnitude debtor/creditor pairs.
  const legs: SettlementLeg[] = [];
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) =>
      b.remaining > a.remaining ? 1 : b.remaining < a.remaining ? -1 : a.memberId.localeCompare(b.memberId),
    );
    creditors.sort((a, b) =>
      b.remaining > a.remaining ? 1 : b.remaining < a.remaining ? -1 : a.memberId.localeCompare(b.memberId),
    );

    const topDebtor = debtors[0];
    const topCreditor = creditors[0];
    if (topDebtor === undefined || topCreditor === undefined) {
      break;
    }

    // Prefer an exact match for the largest debtor if one exists to minimize edge count further.
    const exactCreditorIdx = creditors.findIndex((c) => c.remaining === topDebtor.remaining);
    const chosenCreditorIdx = exactCreditorIdx >= 0 ? exactCreditorIdx : 0;
    const chosenCreditor = creditors[chosenCreditorIdx];
    if (chosenCreditor === undefined) {
      break;
    }

    const settleUnits =
      topDebtor.remaining < chosenCreditor.remaining
        ? topDebtor.remaining
        : chosenCreditor.remaining;

    const fromMember = memberMap.get(topDebtor.memberId);
    const toMember = memberMap.get(chosenCreditor.memberId);
    if (fromMember === undefined || toMember === undefined) {
      throw new Error("Internal settlement member resolution error.");
    }

    legs.push({
      fromMemberId: fromMember.id,
      fromDisplayName: fromMember.displayName,
      toMemberId: toMember.id,
      toDisplayName: toMember.displayName,
      amountUnits: settleUnits,
    });

    topDebtor.remaining -= settleUnits;
    chosenCreditor.remaining -= settleUnits;

    if (topDebtor.remaining === 0n) {
      debtors.shift();
    }
    if (chosenCreditor.remaining === 0n) {
      creditors.splice(chosenCreditorIdx, 1);
    }
  }

  // Group outgoing legs by debtor so each debtor executes ONE atomic multi-receiver
  // AnomaPay shielded action instead of separate public ERC-20 transfers.
  const batchMap = new Map<string, SettlementLeg[]>();
  for (const leg of legs) {
    const existing = batchMap.get(leg.fromMemberId);
    if (existing === undefined) {
      batchMap.set(leg.fromMemberId, [leg]);
    } else {
      existing.push(leg);
    }
  }

  const atomicBatches: AtomicShieldedBatchPlan[] = [];
  for (const [debtorId, debtorLegs] of batchMap.entries()) {
    const debtor = memberMap.get(debtorId);
    if (debtor === undefined) {
      continue;
    }
    let totalOutgoing = 0n;
    for (const l of debtorLegs) {
      totalOutgoing += l.amountUnits;
    }
    atomicBatches.push({
      debtorMemberId: debtor.id,
      debtorDisplayName: debtor.displayName,
      totalOutgoingUnits: totalOutgoing,
      receiverCount: debtorLegs.length,
      legs: debtorLegs,
    });
  }

  const reductionPct =
    naivePairwiseTransfers > 0
      ? Math.round(
          ((naivePairwiseTransfers - atomicBatches.length) / naivePairwiseTransfers) * 10000,
        ) / 100
      : 0;

  return {
    memberCount: members.length,
    expenseCount: expenses.length,
    totalSpendUnits,
    balances,
    legs,
    atomicBatches,
    conservationSumUnits,
    telemetry: {
      naivePairwiseTransfers,
      simplifiedSettlementLegs: legs.length,
      atomicShieldedBatches: atomicBatches.length,
      transferCountReductionPct: reductionPct,
      publicBscExposureFields: [
        "Every payer & recipient EVM wallet address linked forever on BscScan",
        "Exact ERC-20 token contract & per-member split amounts visible in Transfer logs",
        "Group social graph & timing correlation exposed across pairwise transactions",
      ],
      anomaShieldedHiddenFields: [
        "Shielded sender identity (consumed note nullifier unlinkable to deposit)",
        "Shielded receiver identities across all multi-receiver split legs",
        "Token type and exact split amounts hidden inside RISC0 ARM shielded resources",
      ],
      honestTrustBoundaries: [
        "Entry (shield via Permit2) and exit (unshield to public BSC wallet) remain publicly observable on BNB Smart Chain.",
        "AnomaPay Proving Service temporarily sees unencrypted witness data during proof generation, while user Authority & Nullifier private keys never leave the client.",
      ],
    },
  };
}
