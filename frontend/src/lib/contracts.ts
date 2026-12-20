import {
  applyParamsToScript,
  deserializeAddress,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  mOutputReference,
  mPubKeyAddress,
  resolveScriptHash,
  serializePlutusScript,
  serializeRewardAddress,
  type UTxO,
} from "@meshsdk/core";
import blueprint from "./plutus.json";
import {
  BASE_FEE,
  PERIOD_MS,
  THREAD_NAME_HEX,
  posixToSlot,
  posixToSlotCeil,
  referenceNameHex,
  slotToPosix,
  tierForPeriods,
  userNameHex,
  utf8Hex,
  vaultStatus,
  type VaultView,
} from "./protocol";

export type Deployment = {
  seedTxHash: string;
  seedIndex: number;
  providerAddress: string;
  scriptCbor: string;
  policyId: string;
  scriptAddress: string;
  rewardAddress: string;
};

const compiledCode = blueprint.validators[0].compiledCode;

function addressParam(bech32: string) {
  const { pubKeyHash, stakeCredentialHash } = deserializeAddress(bech32);
  return mPubKeyAddress(pubKeyHash, stakeCredentialHash);
}

export function applyDeployment(
  seedTxHash: string,
  seedIndex: number,
  providerAddress: string,
): Deployment {
  const scriptCbor = applyParamsToScript(compiledCode, [
    mOutputReference(seedTxHash, seedIndex),
    addressParam(providerAddress),
    PERIOD_MS,
    BASE_FEE,
  ]);
  const policyId = resolveScriptHash(scriptCbor, "V3");
  const { address } = serializePlutusScript(
    { code: scriptCbor, version: "V3" },
    policyId,
    0,
    true,
  );
  const rewardAddress = serializeRewardAddress(policyId, true, 0);
  return {
    seedTxHash,
    seedIndex,
    providerAddress,
    scriptCbor,
    policyId,
    scriptAddress: address,
    rewardAddress,
  };
}

export function unit(policyId: string, nameHex: string): string {
  return policyId + nameHex;
}

export function isDeployment(value: unknown): value is Deployment {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.seedTxHash === "string" &&
    row.seedTxHash.length === 64 &&
    typeof row.seedIndex === "number" &&
    typeof row.providerAddress === "string" &&
    row.providerAddress.startsWith("addr") &&
    typeof row.scriptCbor === "string" &&
    row.scriptCbor.length > 0 &&
    typeof row.policyId === "string" &&
    row.policyId.length === 56 &&
    typeof row.scriptAddress === "string" &&
    row.scriptAddress.startsWith("addr") &&
    typeof row.rewardAddress === "string" &&
    row.rewardAddress.startsWith("stake")
  );
}

export function continuingAmount(
  utxo: UTxO,
  lovelace: number,
): { unit: string; quantity: string }[] {
  return [
    { unit: "lovelace", quantity: String(lovelace) },
    ...utxo.output.amount.filter((asset) => asset.unit !== "lovelace"),
  ];
}

export function cancelPayoutAmount(
  vaultUtxo: UTxO,
  policyId: string,
  refNameHex: string,
): { unit: string; quantity: string }[] {
  const burned = unit(policyId, refNameHex);
  return vaultUtxo.output.amount.filter((asset) => asset.unit !== burned);
}

export function vaultDatum(index: number, periodsPaid: number, nextChargeMs: number) {
  const metadata = new Map<string, string>([
    [utf8Hex("name"), utf8Hex(`Member #${index}`)],
    [utf8Hex("tier"), utf8Hex(tierForPeriods(periodsPaid))],
    [utf8Hex("periods_paid"), utf8Hex(String(periodsPaid))],
    [utf8Hex("next_charge_ms"), utf8Hex(String(nextChargeMs))],
    [
      utf8Hex("discount_pct"),
      utf8Hex(periodsPaid <= 2 ? "0" : periodsPaid <= 5 ? "10" : "20"),
    ],
  ]);
  return mConStr0([metadata, 1, mConStr0([index, periodsPaid, nextChargeMs])]);
}

export function registryDatum(nextIndex: number) {
  return mConStr0([nextIndex]);
}

export const spendRedeemers = {
  advanceRegistry: mConStr0([]),
  topUp: mConStr1([]),
  charge: mConStr2([]),
  cancel: mConStr3([]),
  batchCharge: mConStr(4, []),
};

export const mintRedeemers = {
  init: mConStr0([]),
  mintMember: mConStr1([]),
  burnMember: mConStr2([]),
};

export const withdrawRedeemer = mConStr0([]);

function asInt(value: unknown): number {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "int" in value) {
    return asInt((value as { int: unknown }).int);
  }
  return Number(value);
}

export function parseVault(utxo: UTxO, policyId: string, now = Date.now()): VaultView | null {
  const datum = utxo.output.plutusData;
  if (!datum) return null;
  try {
    const decoded = deserializeDatum(datum);
    const extra = decoded.fields?.[2];
    const extraFields = extra?.fields ?? extra?.list;
    if (!extraFields || extraFields.length < 3) return null;
    const memberIndex = asInt(extraFields[0]);
    const periodsPaid = asInt(extraFields[1]);
    const nextChargeMs = asInt(extraFields[2]);
    const lovelace = Number(
      utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0,
    );
    const refUnit = unit(policyId, referenceNameHex(memberIndex));
    const hasRef = utxo.output.amount.some(
      (a) => a.unit === refUnit && a.quantity === "1",
    );
    if (!hasRef) return null;
    return {
      txHash: utxo.input.txHash,
      outputIndex: utxo.input.outputIndex,
      lovelace,
      memberIndex,
      periodsPaid,
      nextChargeMs,
      tier: tierForPeriods(periodsPaid),
      status: vaultStatus(lovelace, periodsPaid, nextChargeMs, now),
    };
  } catch {
    return null;
  }
}

export function parseRegistry(utxo: UTxO, policyId: string): number | null {
  const thread = unit(policyId, THREAD_NAME_HEX);
  const hasThread = utxo.output.amount.some(
    (a) => a.unit === thread && a.quantity === "1",
  );
  if (!hasThread || !utxo.output.plutusData) return null;
  try {
    const decoded = deserializeDatum(utxo.output.plutusData);
    return asInt(decoded.fields?.[0] ?? decoded.int ?? decoded);
  } catch {
    return null;
  }
}

export function validityWindow(minLowerMs?: number, now = Date.now()) {
  let invalidBefore = posixToSlot(now - 60_000);
  if (minLowerMs !== undefined) {
    invalidBefore = Math.max(invalidBefore, posixToSlotCeil(minLowerMs));
    if (slotToPosix(invalidBefore) < minLowerMs) invalidBefore += 1;
  }
  const lowerMs = slotToPosix(invalidBefore);
  return {
    now,
    lowerMs,
    invalidBefore,
    invalidHereafter: invalidBefore + 150,
    nextChargeMs: lowerMs + PERIOD_MS,
  };
}

export function findAssetUtxo(utxos: UTxO[], assetUnit: string): UTxO | undefined {
  return utxos.find((u) =>
    u.output.amount.some((a) => a.unit === assetUnit && a.quantity === "1"),
  );
}
