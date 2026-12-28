import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatUnitsExact, parseDecimalToUnits } from "../bscConfig.js";
import { simplifyGroupExpenses, type GroupExpense, type GroupMember } from "../debtSimplifier.js";

describe("debtSimplifier (exact bigint minimum-flow engine)", () => {
  it("conserves every minimal unit on non-divisible 3-way splits ($100 / 3)", () => {
    const members: GroupMember[] = [
      { id: "a", displayName: "Alice" },
      { id: "b", displayName: "Bob" },
      { id: "c", displayName: "Carol" },
    ];
    const expenses: GroupExpense[] = [
      {
        id: "e1",
        description: "Shared Dinner",
        paidByMemberId: "a",
        amountUnits: parseDecimalToUnits("100.00", 6),
        participantIds: ["a", "b", "c"],
      },
    ];

    const result = simplifyGroupExpenses(members, expenses);
    assert.equal(result.conservationSumUnits, 0n);
    assert.equal(result.totalSpendUnits, 100_000_000n);
    assert.equal(result.legs.length, 2);
    assert.ok(result.legs.length <= members.length - 1);

    let totalSettled = 0n;
    for (const leg of result.legs) {
      assert.equal(leg.toMemberId, "a");
      assert.ok(leg.amountUnits > 0n);
      totalSettled += leg.amountUnits;
    }
    const aliceBal = result.balances.find((b) => b.memberId === "a");
    assert.ok(aliceBal !== undefined);
    assert.equal(totalSettled, aliceBal.netUnits);
    assert.equal(aliceBal.owedUnits, 33_333_334n);
  });

  it("collapses a debtor owing multiple creditors into ONE atomic multi-receiver batch", () => {
    const members: GroupMember[] = [
      { id: "linh", displayName: "Linh" },
      { id: "minh", displayName: "Minh" },
      { id: "khoa", displayName: "Khoa" },
    ];
    // Linh paid 90 (owed 30 -> +60), Minh paid 60 (owed 30 -> +30), Khoa paid 0 (owed 90 -> -90)
    // Wait: total 150 / 3 = 50 each -> Linh +40, Minh +10, Khoa -50!
    // Khoa owes BOTH Linh (+40) and Minh (+10) -> 2 legs, 1 atomic multi-receiver batch!
    const expenses: GroupExpense[] = [
      {
        id: "e1",
        description: "Hotel",
        paidByMemberId: "linh",
        amountUnits: parseDecimalToUnits("90.00", 6),
        participantIds: ["linh", "minh", "khoa"],
      },
      {
        id: "e2",
        description: "Transit",
        paidByMemberId: "minh",
        amountUnits: parseDecimalToUnits("60.00", 6),
        participantIds: ["linh", "minh", "khoa"],
      },
    ];

    const result = simplifyGroupExpenses(members, expenses);
    assert.equal(result.conservationSumUnits, 0n);
    assert.equal(result.telemetry.naivePairwiseTransfers, 4);
    assert.equal(result.legs.length, 2);
    assert.equal(result.atomicBatches.length, 1);

    const onlyBatch = result.atomicBatches[0];
    assert.ok(onlyBatch !== undefined);
    assert.equal(onlyBatch.debtorMemberId, "khoa");
    assert.equal(onlyBatch.receiverCount, 2);
    assert.equal(onlyBatch.totalOutgoingUnits, 50_000_000n);
    assert.equal(result.telemetry.transferCountReductionPct, 75);
  });

  it("returns zero legs when group expenses are already balanced", () => {
    const members: GroupMember[] = [
      { id: "x", displayName: "X" },
      { id: "y", displayName: "Y" },
    ];
    const expenses: GroupExpense[] = [
      {
        id: "e1",
        description: "Coffee 1",
        paidByMemberId: "x",
        amountUnits: 10_000_000n,
        participantIds: ["x", "y"],
      },
      {
        id: "e2",
        description: "Coffee 2",
        paidByMemberId: "y",
        amountUnits: 10_000_000n,
        participantIds: ["x", "y"],
      },
    ];

    const result = simplifyGroupExpenses(members, expenses);
    assert.equal(result.legs.length, 0);
    assert.equal(result.atomicBatches.length, 0);
    assert.equal(result.conservationSumUnits, 0n);
  });

  it("rejects invalid group configurations and malformed amounts", () => {
    assert.throws(
      () => simplifyGroupExpenses([{ id: "solo", displayName: "Solo" }], []),
      /at least 2 members/,
    );
    assert.throws(
      () =>
        simplifyGroupExpenses(
          [
            { id: "a", displayName: "A" },
            { id: "a", displayName: "Dup" },
          ],
          [],
        ),
      /Duplicate member id/,
    );
    assert.throws(
      () =>
        simplifyGroupExpenses(
          [
            { id: "a", displayName: "A" },
            { id: "b", displayName: "B" },
          ],
          [
            {
              id: "bad-zero",
              description: "Zero",
              paidByMemberId: "a",
              amountUnits: 0n,
              participantIds: ["a", "b"],
            },
          ],
        ),
      /positive amountUnits/,
    );
    assert.throws(
      () =>
        simplifyGroupExpenses(
          [
            { id: "a", displayName: "A" },
            { id: "b", displayName: "B" },
          ],
          [
            {
              id: "dup-part",
              description: "Dup",
              paidByMemberId: "a",
              amountUnits: 100n,
              participantIds: ["a", "a"],
            },
          ],
        ),
      /duplicate participant/,
    );
    assert.throws(() => parseDecimalToUnits("-5.00", 6), /Invalid decimal/);
    assert.throws(() => parseDecimalToUnits("1.1234567", 6), /exceeds supported precision/);
    assert.equal(formatUnitsExact(-12_345_678n, 6, 2), "-12.34");
  });
});
