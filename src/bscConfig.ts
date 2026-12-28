import type {
  SupportedChainConfig,
  TokenRegistry,
  UserPublicKeys,
} from "@anomaorg/anoma-app-sdk";
import type { Address } from "viem";

export const ANOMASPLIT_VERSION = "1.0.0";
export const BSC_CHAIN_ID = 56;
export const BSC_NETWORK_KEY = "bsc";
export const BSC_NETWORK_NAME = "BNB Smart Chain";
export const BSC_EXPLORER_URL = "https://bscscan.com";

export const BSC_RPC_ENDPOINTS: readonly string[] = [
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-rpc.publicnode.com",
];

/**
 * Official Anoma GenericCallForwarder deployed on BNB Smart Chain (chainId 56),
 * published in AnomaPay official docs: https://docs.anoma.net/anoma-generic-calls
 */
export const ANOMA_BSC_GENERIC_CALL_FORWARDER: Address =
  "0xee4b283fA62AE445DcfDf9a34a7569a8Bc6Ba7D5";

/**
 * Canonical Binance-Peg ERC-20 stablecoins on BNB Smart Chain (chainId 56).
 * Both Binance-Peg USDC and BSC-USD (USDT) use 18 decimals on BNB Smart Chain.
 */
export const BSC_USDC_ADDRESS: Address =
  "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";

export const BSC_USDT_ADDRESS: Address =
  "0x55d398326f99059fF775485246999027B3197955";

export const BSC_USDC_TOKEN: TokenRegistry = {
  address: BSC_USDC_ADDRESS,
  decimals: 18,
  name: "Binance-Peg USD Coin",
  symbol: "USDC",
  network: BSC_NETWORK_KEY,
  feeEnabled: true,
};

export const BSC_USDT_TOKEN: TokenRegistry = {
  address: BSC_USDT_ADDRESS,
  decimals: 18,
  name: "Binance-Peg BSC-USD (USDT)",
  symbol: "USDT",
  network: BSC_NETWORK_KEY,
  feeEnabled: true,
};

export const BSC_SUPPORTED_TOKENS: readonly TokenRegistry[] = [
  BSC_USDC_TOKEN,
  BSC_USDT_TOKEN,
];

/**
 * Deterministic 64-hex verifying key placeholders used strictly for local
 * offline ARM payload planning when not fetching live session config from
 * AnomaPay's hosted transaction service. Live mainnet submission replaces
 * these with the backend `/network-config` verifying keys.
 */
export const LOCAL_SANDBOX_TRANSFER_LOGIC_VK =
  "1111111111111111111111111111111111111111111111111111111111111111";

export const LOCAL_SANDBOX_GENERIC_CALL_VK =
  "2222222222222222222222222222222222222222222222222222222222222222";

export const LOCAL_SANDBOX_PROTOCOL_ADAPTER: Address =
  "0x0000000000000000000000000000000000000056";

export function buildLocalBscChainConfig(
  feePublicKeys: UserPublicKeys,
  overrides?: {
    protocolAdapterAddress?: Address;
    forwarderAddress?: Address;
    transferLogicVerifyingKey?: string;
    genericCallLogicVerifyingKey?: string;
  },
): SupportedChainConfig {
  return {
    chainId: BSC_CHAIN_ID,
    enabled: true,
    testnet: false,
    protocolAdapterAddress:
      overrides?.protocolAdapterAddress ?? LOCAL_SANDBOX_PROTOCOL_ADAPTER,
    transferLogicVerifyingKey:
      overrides?.transferLogicVerifyingKey ?? LOCAL_SANDBOX_TRANSFER_LOGIC_VK,
    forwarderAddress:
      overrides?.forwarderAddress ?? ANOMA_BSC_GENERIC_CALL_FORWARDER,
    percentageFee: 0,
    baseFee: 0,
    resourceFee: 0,
    genericCallForwarderAddress: ANOMA_BSC_GENERIC_CALL_FORWARDER,
    genericCallLogicVerifyingKey:
      overrides?.genericCallLogicVerifyingKey ?? LOCAL_SANDBOX_GENERIC_CALL_VK,
    network: BSC_NETWORK_KEY,
    networkName: BSC_NETWORK_NAME,
    tokens: [...BSC_SUPPORTED_TOKENS],
    feePublicKeys,
    explorerUrl: BSC_EXPLORER_URL,
    explorerName: "BscScan",
  };
}

/**
 * Formats a Date in Vietnam local time (+07:00) using `gio VN` convention.
 */
export function formatVietnamTimestamp(date: Date = new Date()): string {
  const vnMillis = date.getTime() + 7 * 60 * 60 * 1000;
  const shifted = new Date(vnMillis);
  const pad2 = (n: number): string => String(n).padStart(2, "0");
  const yyyy = shifted.getUTCFullYear();
  const mm = pad2(shifted.getUTCMonth() + 1);
  const dd = pad2(shifted.getUTCDate());
  const hh = pad2(shifted.getUTCHours());
  const mi = pad2(shifted.getUTCMinutes());
  const ss = pad2(shifted.getUTCSeconds());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} gio VN (+07:00)`;
}

/**
 * Parses a positive decimal USD / token string into exact integer micro-units (10^6)
 * or arbitrary `decimals` without floating-point rounding drift.
 */
export function parseDecimalToUnits(raw: string, decimals: number): bigint {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid decimal amount: "${raw}"`);
  }
  const parts = trimmed.split(".");
  const wholePart = parts[0] ?? "0";
  const fracPart = parts[1] ?? "";
  if (fracPart.length > decimals) {
    throw new Error(
      `Amount "${raw}" exceeds supported precision of ${decimals} decimals`,
    );
  }
  const paddedFrac = fracPart.padEnd(decimals, "0");
  return BigInt(wholePart + paddedFrac);
}

/**
 * Formats an exact integer token quantity back into a human-readable fixed-precision string.
 */
export function formatUnitsExact(
  units: bigint,
  decimals: number,
  displayDecimals: number = 2,
): string {
  const negative = units < 0n;
  const absVal = negative ? -units : units;
  const divisor = 10n ** BigInt(decimals);
  const whole = absVal / divisor;
  const rem = absVal % divisor;
  const fracFull = rem.toString().padStart(decimals, "0");
  const shown =
    displayDecimals <= decimals
      ? fracFull.slice(0, displayDecimals)
      : fracFull.padEnd(displayDecimals, "0");
  const prefix = negative ? "-" : "";
  return displayDecimals > 0 ? `${prefix}${whole.toString()}.${shown}` : `${prefix}${whole.toString()}`;
}
