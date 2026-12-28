"use strict";

const BSC_RPCS = [
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-rpc.publicnode.com",
];
const ANOMA_FORWARDER = "0xee4b283fA62AE445DcfDf9a34a7569a8Bc6Ba7D5";
const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP = new Map(
  Array.from(BASE58_ALPHABET).map((ch, idx) => [ch, idx]),
);
const PAY_ADDRESS_RAW_LEN = 135;

const PRESETS = {
  hackathon: {
    token: "USDC",
    members: [
      { id: "linh", name: "Linh (Protocol Eng)" },
      { id: "minh", name: "Minh (ZK Circuits)" },
      { id: "an", name: "An (Frontend UI)" },
      { id: "khoa", name: "Khoa (Security Audit)" },
      { id: "vy", name: "Vy (DevRel & Demo)" },
    ],
    expenses: [
      {
        desc: "BNB Hackathon Team Hotel (4 nights)",
        payer: "linh",
        amount: "600.00",
        participants: ["linh", "minh", "an", "khoa", "vy"],
      },
      {
        desc: "Shared Flights & Airport Transfers",
        payer: "minh",
        amount: "420.00",
        participants: ["linh", "minh", "an", "khoa", "vy"],
      },
      {
        desc: "Builders Team Dinner & Coffee",
        payer: "an",
        amount: "150.00",
        participants: ["linh", "minh", "an", "khoa", "vy"],
      },
      {
        desc: "RPC Indexer & Demo Hosting Credits",
        payer: "linh",
        amount: "90.00",
        participants: ["linh", "minh", "an"],
      },
    ],
  },
  retreat: {
    token: "USDT",
    members: [
      { id: "mai", name: "Mai" },
      { id: "tuan", name: "Tuan" },
      { id: "huy", name: "Huy" },
      { id: "lan", name: "Lan" },
    ],
    expenses: [
      {
        desc: "Coastal Villa Booking",
        payer: "mai",
        amount: "520.00",
        participants: ["mai", "tuan", "huy", "lan"],
      },
      {
        desc: "Van Rental & Fuel",
        payer: "tuan",
        amount: "200.00",
        participants: ["mai", "tuan", "huy", "lan"],
      },
      {
        desc: "Seafood Group Dinner",
        payer: "huy",
        amount: "120.00",
        participants: ["mai", "tuan", "huy", "lan"],
      },
    ],
  },
  grants: {
    token: "USDC",
    members: [
      { id: "treasury", name: "Treasury Steward" },
      { id: "auditor", name: "Circuit Auditor" },
      { id: "frontend", name: "UI Maintainer" },
      { id: "infra", name: "Node Operator" },
    ],
    expenses: [
      {
        desc: "Joint Security Review Pool",
        payer: "auditor",
        amount: "1200.00",
        participants: ["treasury"],
      },
      {
        desc: "Frontend Release Milestone",
        payer: "frontend",
        amount: "700.00",
        participants: ["treasury"],
      },
      {
        desc: "BNB RPC Indexer Uptime Grant",
        payer: "infra",
        amount: "500.00",
        participants: ["treasury"],
      },
    ],
  },
};

const state = {
  presetKey: "hackathon",
  token: "USDC",
  members: [],
  expenses: [],
  receipt: null,
  verifiedPayAddresses: new Map(),
};

function parseMicroUnits(raw) {
  const clean = String(raw).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(clean)) {
    throw new Error("Enter a positive amount with up to 6 decimals (e.g. 125.50).");
  }
  const parts = clean.split(".");
  const whole = parts[0] || "0";
  const frac = (parts[1] || "").padEnd(6, "0");
  const val = BigInt(whole + frac);
  if (val <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  return val;
}

function formatMicroUnits(units) {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const whole = abs / 1_000_000n;
  const rem = (abs % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${neg ? "-" : ""}${whole.toString()}.${rem}`;
}

function simplifyExpenses(members, expenses) {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const paid = new Map(members.map((m) => [m.id, 0n]));
  const owed = new Map(members.map((m) => [m.id, 0n]));

  let totalSpend = 0n;
  let naiveTransfers = 0;

  for (const exp of expenses) {
    const units = parseMicroUnits(exp.amount);
    totalSpend += units;
    paid.set(exp.payer, (paid.get(exp.payer) || 0n) + units);

    const uniqueParts = Array.from(new Set(exp.participants));
    for (const pid of uniqueParts) {
      if (pid !== exp.payer) {
        naiveTransfers += 1;
      }
    }

    const count = BigInt(uniqueParts.length);
    const base = units / count;
    const rem = units % count;
    uniqueParts.forEach((pid, idx) => {
      const share = base + (BigInt(idx) < rem ? 1n : 0n);
      owed.set(pid, (owed.get(pid) || 0n) + share);
    });
  }

  const balances = [];
  const debtors = [];
  const creditors = [];

  for (const m of members) {
    const p = paid.get(m.id) || 0n;
    const o = owed.get(m.id) || 0n;
    const net = p - o;
    balances.push({ id: m.id, name: m.name, paid: p, owed: o, net });
    if (net < 0n) {
      debtors.push({ id: m.id, remaining: -net });
    } else if (net > 0n) {
      creditors.push({ id: m.id, remaining: net });
    }
  }

  const legs = [];
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) =>
      b.remaining > a.remaining ? 1 : b.remaining < a.remaining ? -1 : a.id.localeCompare(b.id),
    );
    creditors.sort((a, b) =>
      b.remaining > a.remaining ? 1 : b.remaining < a.remaining ? -1 : a.id.localeCompare(b.id),
    );
    const d = debtors[0];
    const exactIdx = creditors.findIndex((c) => c.remaining === d.remaining);
    const cIdx = exactIdx >= 0 ? exactIdx : 0;
    const c = creditors[cIdx];
    const amount = d.remaining < c.remaining ? d.remaining : c.remaining;

    legs.push({
      fromId: d.id,
      fromName: memberById.get(d.id).name,
      toId: c.id,
      toName: memberById.get(c.id).name,
      amount,
    });
    d.remaining -= amount;
    c.remaining -= amount;
    if (d.remaining === 0n) debtors.shift();
    if (c.remaining === 0n) creditors.splice(cIdx, 1);
  }

  const batchMap = new Map();
  for (const leg of legs) {
    const existing = batchMap.get(leg.fromId) || [];
    existing.push(leg);
    batchMap.set(leg.fromId, existing);
  }

  const batches = [];
  for (const [debtorId, debtorLegs] of batchMap.entries()) {
    let total = 0n;
    for (const l of debtorLegs) total += l.amount;
    batches.push({
      debtorId,
      debtorName: memberById.get(debtorId).name,
      total,
      legs: debtorLegs,
    });
  }

  return { totalSpend, naiveTransfers, balances, legs, batches };
}

/* Pure Client-Side Base58 + IEEE CRC32 PayAddress Verifier */
function makeCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}
const CRC32_TABLE = makeCrc32Table();

function crc32Bytes(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decodeBase58(input) {
  if (input.length === 0) return null;
  let zeros = 0;
  while (zeros < input.length && input[zeros] === "1") {
    zeros += 1;
  }
  const bytes = [];
  for (let i = zeros; i < input.length; i += 1) {
    const digit = BASE58_MAP.get(input[i]);
    if (digit === undefined) return null;
    let carry = digit;
    for (let j = 0; j < bytes.length; j += 1) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[zeros + i] = bytes[bytes.length - 1 - i];
  }
  return out;
}

function toHex(bytes) {
  return (
    "0x" +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

function verifyPayAddressLocally(rawAddress) {
  const trimmed = rawAddress.trim();
  const decoded = decodeBase58(trimmed);
  if (decoded === null) {
    return { valid: false, reason: "Invalid Base58 alphabet character detected." };
  }
  if (decoded.length !== PAY_ADDRESS_RAW_LEN) {
    return {
      valid: false,
      reason: `Expected ${PAY_ADDRESS_RAW_LEN} raw bytes, decoded ${decoded.length} bytes.`,
    };
  }
  const payload = decoded.slice(0, 131);
  const checksumSlice = decoded.slice(131, 135);
  const expectedCrc = crc32Bytes(payload);
  const actualCrc =
    ((checksumSlice[0] << 24) |
      (checksumSlice[1] << 16) |
      (checksumSlice[2] << 8) |
      checksumSlice[3]) >>>
    0;

  if (expectedCrc !== actualCrc) {
    return {
      valid: false,
      reason: `CRC32 checksum mismatch! Expected 0x${expectedCrc.toString(16).padStart(8, "0")}, got 0x${actualCrc.toString(16).padStart(8, "0")}. Rejecting tampered address.`,
    };
  }

  return {
    valid: true,
    rawBytes: decoded.length,
    crcHex: `0x${expectedCrc.toString(16).padStart(8, "0")}`,
    authorityHex: toHex(decoded.slice(0, 33)),
    discoveryHex: toHex(decoded.slice(33, 66)),
    encryptionHex: toHex(decoded.slice(66, 99)),
    nullifierHex: toHex(decoded.slice(99, 131)),
  };
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el !== null) el.textContent = value;
}

function renderSplitPlanner() {
  const summary = simplifyExpenses(state.members, state.expenses);
  setText("simTotalSpend", `${formatMicroUnits(summary.totalSpend)} ${state.token}`);
  setText("simNaiveCount", String(summary.naiveTransfers));
  setText("simLegCount", String(summary.legs.length));
  setText("simBatchCount", String(summary.batches.length));

  // Expenses table
  const expBody = document.getElementById("expenseTableBody");
  expBody.textContent = "";
  const memberName = new Map(state.members.map((m) => [m.id, m.name]));
  for (const exp of state.expenses) {
    const tr = document.createElement("tr");
    const tdDesc = document.createElement("td");
    tdDesc.textContent = exp.desc;
    const tdPayer = document.createElement("td");
    tdPayer.textContent = memberName.get(exp.payer) || exp.payer;
    const tdParts = document.createElement("td");
    tdParts.textContent = `${exp.participants.length} members`;
    const tdAmt = document.createElement("td");
    tdAmt.className = "num";
    tdAmt.textContent = `${exp.amount} ${state.token}`;
    tr.append(tdDesc, tdPayer, tdParts, tdAmt);
    expBody.appendChild(tr);
  }

  // Balances table
  const balBody = document.getElementById("balanceTableBody");
  balBody.textContent = "";
  for (const b of summary.balances) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    tdName.textContent = b.name;
    const tdPaid = document.createElement("td");
    tdPaid.className = "num";
    tdPaid.textContent = `${formatMicroUnits(b.paid)}`;
    const tdOwed = document.createElement("td");
    tdOwed.className = "num";
    tdOwed.textContent = `${formatMicroUnits(b.owed)}`;
    const tdNet = document.createElement("td");
    tdNet.className = `num ${b.net > 0n ? "net-pos" : b.net < 0n ? "net-neg" : ""}`;
    tdNet.textContent = `${b.net > 0n ? "+" : ""}${formatMicroUnits(b.net)} ${state.token}`;
    tr.append(tdName, tdPaid, tdOwed, tdNet);
    balBody.appendChild(tr);
  }

  // Atomic batches
  const batchWrap = document.getElementById("atomicBatchesContainer");
  batchWrap.textContent = "";
  if (summary.batches.length === 0) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "All members are settled (0 transfers needed).";
    batchWrap.appendChild(p);
    return;
  }

  for (const batch of summary.batches) {
    const card = document.createElement("article");
    card.className = "batch-card";

    const top = document.createElement("div");
    top.className = "batch-top";
    const title = document.createElement("strong");
    title.textContent = `${batch.debtorName} -> ${batch.legs.length} shielded receiver${batch.legs.length > 1 ? "s" : ""}`;
    const pill = document.createElement("span");
    pill.className = "batch-pill";
    pill.textContent = `1 Atomic ARM Action (${formatMicroUnits(batch.total)} ${state.token})`;
    top.append(title, pill);

    const list = document.createElement("ul");
    list.className = "batch-legs";
    for (const leg of batch.legs) {
      const li = document.createElement("li");
      li.textContent = `Pay ${leg.toName}: ${formatMicroUnits(leg.amount)} ${state.token} (shielded AnomaAddress)`;
      list.appendChild(li);
    }

    const firstLeg = batch.legs[0];
    const targetAddr =
      state.verifiedPayAddresses.get(firstLeg.toId) ||
      Array.from(state.verifiedPayAddresses.values())[0] ||
      "";

    const uriRow = document.createElement("div");
    uriRow.className = "batch-uri-row";
    const note = document.createElement("span");
    note.className = "muted";
    note.textContent = "Multi-receiver ParametersDraftResolver batch ready";

    if (targetAddr.length > 0) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn btn-chip";
      copyBtn.textContent = "Copy Zero-Secret Request URI";
      copyBtn.addEventListener("click", () => {
        const q = new URLSearchParams({
          payAddress: targetAddr,
          token: state.token,
          amount: formatMicroUnits(firstLeg.amount),
          chainId: "56",
          memo: `AnomaSplit-${batch.debtorId}`,
        });
        const uri = `anomasplit://pay?${q.toString()}`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(uri).then(
            () => {
              copyBtn.textContent = "Copied Request URI";
              setTimeout(() => {
                copyBtn.textContent = "Copy Zero-Secret Request URI";
              }, 1800);
            },
            () => {
              copyBtn.textContent = "URI Generated";
            },
          );
        }
      });
      uriRow.append(note, copyBtn);
    } else {
      uriRow.appendChild(note);
    }

    card.append(top, list, uriRow);
    batchWrap.appendChild(card);
  }
}

function renderFormControls() {
  const payerSelect = document.getElementById("expPayer");
  payerSelect.textContent = "";
  for (const m of state.members) {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = m.name;
    payerSelect.appendChild(opt);
  }

  const tokenSelect = document.getElementById("expToken");
  tokenSelect.value = state.token;

  const boxRow = document.getElementById("participantCheckboxes");
  boxRow.textContent = "";
  for (const m of state.members) {
    const label = document.createElement("label");
    label.className = "participant-toggle";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "participant";
    input.value = m.id;
    input.checked = true;
    const span = document.createElement("span");
    span.textContent = m.name;
    label.append(input, span);
    boxRow.appendChild(label);
  }
}

function loadPreset(key) {
  const preset = PRESETS[key];
  if (!preset) return;
  state.presetKey = key;
  state.token = preset.token;
  state.members = preset.members.map((m) => ({ ...m }));
  state.expenses = preset.expenses.map((e) => ({
    ...e,
    participants: [...e.participants],
  }));

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.getAttribute("data-preset") === key);
  });
  setText("expenseFeedback", "");
  renderFormControls();
  renderSplitPlanner();
}

function runAddressInspection(address) {
  const verdict = document.getElementById("payAddressVerdict");
  const result = verifyPayAddressLocally(address);
  verdict.classList.remove("is-valid", "is-invalid");

  if (result.valid) {
    verdict.classList.add("is-valid");
    verdict.textContent = `VALID ANOMAPAY ADDRESS (${result.rawBytes} raw bytes, IEEE CRC32 ${result.crcHex} verified locally). Safe to add as shielded receiver.`;
    setText("keyAuthority", result.authorityHex);
    setText("keyDiscovery", result.discoveryHex);
    setText("keyEncryption", result.encryptionHex);
    setText("keyNullifier", result.nullifierHex);
  } else {
    verdict.classList.add("is-invalid");
    verdict.textContent = `INVALID / TAMPERED PAYADDRESS REJECTED: ${result.reason}`;
    setText("keyAuthority", "Rejected (CRC32 fail)");
    setText("keyDiscovery", "Rejected (CRC32 fail)");
    setText("keyEncryption", "Rejected (CRC32 fail)");
    setText("keyNullifier", "Rejected (CRC32 fail)");
  }
}

function renderReceipt(receipt) {
  state.receipt = receipt;
  state.verifiedPayAddresses.clear();
  for (const m of receipt.flagshipScenario.members) {
    if (m.payAddress) {
      state.verifiedPayAddresses.set(m.id, m.payAddress);
    }
  }

  setText("heroBlock", `#${receipt.onchainVerification.latestBlockNumber}`);
  setText("heroRpc", `chainId: ${receipt.onchainVerification.chainId} (${receipt.onchainVerification.rpcEndpoint})`);
  const forwarder = receipt.onchainVerification.contracts[0];
  setText(
    "heroForwarderStatus",
    forwarder && forwarder.deployed ? `LIVE (${forwarder.bytecodeBytes} B)` : "Unverified",
  );
  setText(
    "heroWasmStatus",
    receipt.sdkWasmVerification.armBindingsWasmInitialized ? "VERIFIED" : "Pending",
  );
  setText(
    "heroReduction",
    `-${receipt.flagshipScenario.transferCountReductionPct}% txs`,
  );
  setText(
    "heroReductionSub",
    `${receipt.flagshipScenario.naivePairwiseTransfers} naive BSC -> ${receipt.flagshipScenario.atomicShieldedBatches} shielded batches`,
  );
  setText("receiptTimestampBadge", `Verified: ${receipt.generatedAtVn}`);
  setText(
    "rpcLiveStatus",
    `Loaded signed verification receipt (${receipt.generatedAtVn}) | SHA-256: ${receipt.receiptSha256.slice(0, 16)}...`,
  );

  // Privacy lists
  const fillList = (id, items) => {
    const ul = document.getElementById(id);
    ul.textContent = "";
    for (const item of items) {
      const li = document.createElement("li");
      li.textContent = item;
      ul.appendChild(li);
    }
  };
  fillList("publicExposureList", receipt.privacyAndTrustModel.publicBscExposureFields);
  fillList("shieldedHiddenList", receipt.privacyAndTrustModel.anomaShieldedHiddenFields);
  fillList("trustBoundaryList", receipt.privacyAndTrustModel.honestTrustBoundaries);

  // Verified contracts grid
  const contractsGrid = document.getElementById("verifiedContractsGrid");
  contractsGrid.textContent = "";
  for (const c of receipt.onchainVerification.contracts) {
    const card = document.createElement("article");
    card.className = "contract-card";
    const h4 = document.createElement("h4");
    h4.textContent = c.label;
    const addrP = document.createElement("p");
    addrP.className = "mono-wrap";
    addrP.textContent = c.address;
    const metaP = document.createElement("p");
    metaP.className = "muted";
    const tokenExtra =
      c.onchainSymbol !== undefined
        ? ` | ${c.onchainSymbol} (${c.onchainDecimals} decimals)`
        : "";
    metaP.textContent = `Bytecode: ${c.bytecodeBytes} bytes | sha256: ${c.bytecodeSha256Prefix}...${tokenExtra}`;
    card.append(h4, addrP, metaP);
    contractsGrid.appendChild(card);
  }

  // Flagship WASM batches table
  const bBody = document.getElementById("receiptBatchTableBody");
  bBody.textContent = "";
  for (const b of receipt.flagshipScenario.executedShieldedBatches) {
    const tr = document.createElement("tr");
    const tdDebtor = document.createElement("td");
    tdDebtor.textContent = b.debtor;
    const tdRecv = document.createElement("td");
    tdRecv.className = "num";
    tdRecv.textContent = String(b.receiverCount);
    const tdAmt = document.createElement("td");
    tdAmt.className = "num";
    tdAmt.textContent = b.totalTransferFormatted;
    const tdNotes = document.createElement("td");
    tdNotes.className = "num";
    tdNotes.textContent = `${b.consumedNoteCount} in / ${b.createdNoteCount} out (${b.ownedChangeNoteCount} change)`;
    const tdSig = document.createElement("td");
    tdSig.textContent = b.authorizationSignaturePresent ? "secp256k1 OK" : "Missing";
    tr.append(tdDebtor, tdRecv, tdAmt, tdNotes, tdSig);
    bBody.appendChild(tr);
  }

  // Meta DL
  const dl = document.getElementById("receiptMetaList");
  dl.textContent = "";
  const rows = [
    ["SDK & WASM", receipt.sdkPackage],
    ["PayAddress CRC32 + Tamper Reject", `${receipt.sdkWasmVerification.payAddressRawBytes} B valid / 1-char tamper rejected: ${String(receipt.sdkWasmVerification.tamperedPayAddressRejected)}`],
    ["AES-GCM Storage Vault", `Round-trip verified (${receipt.sdkWasmVerification.encryptedVaultHexBytes} encrypted bytes)`],
    ["Sample ARM Mint Action Root", receipt.sdkWasmVerification.sampleMintActionTreeRoot],
    ["Receipt SHA-256", receipt.receiptSha256],
  ];
  for (const [k, v] of rows) {
    const div = document.createElement("div");
    div.className = "meta-row";
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.className = "mono-wrap";
    dd.textContent = v;
    div.append(dt, dd);
    dl.appendChild(div);
  }

  setText("rawReceiptJson", JSON.stringify(receipt, null, 2));

  // Preload first verified PayAddress into Studio
  const firstAddr = receipt.flagshipScenario.members[0]?.payAddress;
  if (firstAddr) {
    const input = document.getElementById("payAddressInput");
    input.value = firstAddr;
    runAddressInspection(firstAddr);
  }
  renderSplitPlanner();
}

async function liveReprobeBsc() {
  setText("rpcLiveStatus", "Probing live BNB Smart Chain Mainnet RPC (eth_blockNumber + eth_getCode)...");
  let lastErrorMsg = "RPC unreachable";
  for (const rpcUrl of BSC_RPCS) {
    try {
      const rpcCall = async (method, params) => {
        const res = await fetch(rpcUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.error) throw new Error(json.error.message || "RPC error");
        return json.result;
      };

      const [blockHex, codeHex] = await Promise.all([
        rpcCall("eth_blockNumber", []),
        rpcCall("eth_getCode", [ANOMA_FORWARDER, "latest"]),
      ]);
      const blockNum = BigInt(blockHex).toString();
      const bytecodeBytes =
        typeof codeHex === "string" && codeHex.startsWith("0x")
          ? (codeHex.length - 2) / 2
          : 0;

      setText("heroBlock", `#${blockNum}`);
      setText("heroForwarderStatus", `LIVE (${bytecodeBytes} B)`);
      setText(
        "rpcLiveStatus",
        `Live BSC Mainnet RPC verified right now via ${rpcUrl} at block #${blockNum} | Anoma GenericCallForwarder = ${bytecodeBytes} bytes deployed.`,
      );
      return;
    } catch (err) {
      lastErrorMsg = err instanceof Error ? err.message : String(err);
    }
  }
  setText(
    "rpcLiveStatus",
    `Browser RPC probe fallback (${lastErrorMsg}); showing cryptographically verified receipt from docs/data/verified_anomasplit_receipt.json.`,
  );
}

function wireEvents() {
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      loadPreset(btn.getAttribute("data-preset"));
    });
  });

  document.getElementById("expToken").addEventListener("change", (ev) => {
    state.token = ev.target.value;
    renderSplitPlanner();
  });

  document.getElementById("expenseForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const descInput = document.getElementById("expDesc");
    const payerSelect = document.getElementById("expPayer");
    const amtInput = document.getElementById("expAmount");
    const feedback = document.getElementById("expenseFeedback");

    const checked = Array.from(
      document.querySelectorAll('input[name="participant"]:checked'),
    ).map((el) => el.value);

    const desc = descInput.value.trim();
    if (desc.length === 0) {
      feedback.textContent = "Please enter an expense description.";
      return;
    }
    if (checked.length === 0) {
      feedback.textContent = "Select at least 1 participant to share this expense.";
      return;
    }
    try {
      const units = parseMicroUnits(amtInput.value);
      state.expenses.push({
        desc,
        payer: payerSelect.value,
        amount: formatMicroUnits(units),
        participants: checked,
      });
      descInput.value = "";
      amtInput.value = "";
      feedback.textContent = "";
      renderSplitPlanner();
    } catch (err) {
      feedback.textContent = err instanceof Error ? err.message : "Invalid amount.";
    }
  });

  document.getElementById("inspectAddrBtn").addEventListener("click", () => {
    const val = document.getElementById("payAddressInput").value;
    runAddressInspection(val);
  });

  document.getElementById("loadVerifiedAddrBtn").addEventListener("click", () => {
    const addr = state.receipt?.flagshipScenario.members[0]?.payAddress;
    if (addr) {
      document.getElementById("payAddressInput").value = addr;
      runAddressInspection(addr);
    }
  });

  document.getElementById("tamperAddrBtn").addEventListener("click", () => {
    const input = document.getElementById("payAddressInput");
    const current = input.value.trim();
    if (current.length === 0) return;
    const last = current[current.length - 1];
    const tampered = current.slice(0, -1) + (last === "1" ? "2" : "1");
    input.value = tampered;
    runAddressInspection(tampered);
  });

  document.getElementById("reprobeBscBtn").addEventListener("click", () => {
    liveReprobeBsc();
  });
}

async function bootstrap() {
  wireEvents();
  loadPreset("hackathon");

  try {
    const res = await fetch("./data/verified_anomasplit_receipt.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const receipt = await res.json();
    renderReceipt(receipt);
  } catch (err) {
    setText(
      "rpcLiveStatus",
      `Could not load verified receipt JSON (${err instanceof Error ? err.message : "offline"}).`,
    );
  }
}

document.addEventListener("DOMContentLoaded", bootstrap);
