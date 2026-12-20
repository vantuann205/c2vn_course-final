export function utf8Hex(value: string): string {
  return Array.from(new TextEncoder().encode(value))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const PERIOD_MS = 600_000;
export const BASE_FEE = 10_000_000;
export const MIN_VAULT_LOVELACE = 3_000_000;
export const THREAD_NAME_HEX = utf8Hex("VaultThread");
export const PREFIX_100 = "000643b0";
export const PREFIX_222 = "000de140";

export const PREPROD_ZERO_TIME = 1_654_041_600_000 + 1_728_000_000;
export const PREPROD_ZERO_SLOT = 86_400;

export function posixToSlot(posixMs: number): number {
  return PREPROD_ZERO_SLOT + Math.floor((posixMs - PREPROD_ZERO_TIME) / 1000);
}

export function posixToSlotCeil(posixMs: number): number {
  return PREPROD_ZERO_SLOT + Math.ceil((posixMs - PREPROD_ZERO_TIME) / 1000);
}

export function slotToPosix(slot: number): number {
  return PREPROD_ZERO_TIME + (slot - PREPROD_ZERO_SLOT) * 1000;
}

export function feeForNextPeriod(periodsPaid: number): number {
  const next = periodsPaid + 1;
  if (next <= 2) return BASE_FEE;
  if (next <= 5) return 9_000_000;
  return 8_000_000;
}

export function vaultStatus(
  lovelace: number,
  periodsPaid: number,
  nextChargeMs: number,
  now = Date.now(),
): VaultView["status"] {
  const due = now >= nextChargeMs;
  const funded = lovelace - feeForNextPeriod(periodsPaid) >= MIN_VAULT_LOVELACE;
  if (!due) return "active";
  return funded ? "due-funded" : "due-short";
}

export function tierForPeriods(periodsPaid: number): "Bronze" | "Silver" | "Gold" {
  if (periodsPaid <= 2) return "Bronze";
  if (periodsPaid <= 5) return "Silver";
  return "Gold";
}

export function memberSuffixHex(index: number): string {
  return utf8Hex(String(index));
}

export function referenceNameHex(index: number): string {
  return PREFIX_100 + memberSuffixHex(index);
}

export function userNameHex(index: number): string {
  return PREFIX_222 + memberSuffixHex(index);
}

export type VaultView = {
  txHash: string;
  outputIndex: number;
  lovelace: number;
  memberIndex: number;
  periodsPaid: number;
  nextChargeMs: number;
  tier: "Bronze" | "Silver" | "Gold";
  status: "active" | "due-funded" | "due-short";
};
