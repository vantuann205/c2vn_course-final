import assert from "node:assert/strict";
import test from "node:test";
import {
  BASE_FEE,
  MIN_VAULT_LOVELACE,
  PREFIX_100,
  PREFIX_222,
  feeForNextPeriod,
  posixToSlot,
  referenceNameHex,
  slotToPosix,
  tierForPeriods,
  userNameHex,
  vaultStatus,
} from "./protocol";
import { isDeployment } from "./contracts";

test("period fees follow the bronze silver gold table", () => {
  assert.equal(feeForNextPeriod(0), BASE_FEE);
  assert.equal(feeForNextPeriod(1), BASE_FEE);
  assert.equal(feeForNextPeriod(2), 9_000_000);
  assert.equal(feeForNextPeriod(4), 9_000_000);
  assert.equal(feeForNextPeriod(5), 8_000_000);
});

test("tiers upgrade after paid periods", () => {
  assert.equal(tierForPeriods(1), "Bronze");
  assert.equal(tierForPeriods(2), "Bronze");
  assert.equal(tierForPeriods(3), "Silver");
  assert.equal(tierForPeriods(5), "Silver");
  assert.equal(tierForPeriods(6), "Gold");
});

test("due vaults keep min-UTxO after the next fee", () => {
  const now = 1_000_000;
  assert.equal(vaultStatus(20_000_000, 1, now + 1, now), "active");
  assert.equal(
    vaultStatus(MIN_VAULT_LOVELACE + BASE_FEE, 1, now, now),
    "due-funded",
  );
  assert.equal(
    vaultStatus(MIN_VAULT_LOVELACE + BASE_FEE - 1, 1, now, now),
    "due-short",
  );
});

test("CIP-68 names use the 100 and 222 labels", () => {
  assert.equal(referenceNameHex(12), `${PREFIX_100}3132`);
  assert.equal(userNameHex(12), `${PREFIX_222}3132`);
});

test("preprod slots round-trip through posix time", () => {
  const posix = 1_800_000_000_000;
  assert.equal(slotToPosix(posixToSlot(posix)), posix);
});

test("validity window stays inside the 180s on-chain limit", async () => {
  const { validityWindow } = await import("./contracts");
  const window = validityWindow(undefined, 1_800_000_000_000);
  const spanMs = (window.invalidHereafter - window.invalidBefore) * 1000;
  assert.equal(spanMs <= 180_000, true);
  assert.equal(window.nextChargeMs, window.lowerMs + 600_000);
});

test("deployment JSON requires policy and script fields", () => {
  assert.equal(isDeployment({ policyId: "abc" }), false);
  assert.equal(
    isDeployment({
      seedTxHash: "a".repeat(64),
      seedIndex: 0,
      providerAddress: "addr_test1provider",
      scriptCbor: "5901",
      policyId: "b".repeat(56),
      scriptAddress: "addr_test1script",
      rewardAddress: "stake_test1script",
    }),
    true,
  );
});
