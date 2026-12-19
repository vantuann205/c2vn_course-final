import {
  resolvePaymentKeyHash,
  type BrowserWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  applyDeployment,
  findAssetUtxo,
  mintRedeemers,
  parseRegistry,
  parseVault,
  registryDatum,
  spendRedeemers,
  unit,
  validityWindow,
  vaultDatum,
  withdrawRedeemer,
  type Deployment,
} from "./contracts";
import { builder, collateralOf, getProvider } from "./mesh";
import {
  BASE_FEE,
  MIN_VAULT_LOVELACE,
  THREAD_NAME_HEX,
  feeForNextPeriod,
  referenceNameHex,
  userNameHex,
  type VaultView,
} from "./protocol";

const STORAGE_KEY = "c2vn.subscription.deployment";

export function loadDeployment(): Deployment | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Deployment) : null;
}

export function saveDeployment(deployment: Deployment) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(deployment));
}

async function signAndSubmit(wallet: BrowserWallet, unsigned: string) {
  const signed = await wallet.signTx(unsigned);
  return wallet.submitTx(signed);
}

async function walletContext(wallet: BrowserWallet) {
  const [utxos, changeAddress, collateral] = await Promise.all([
    wallet.getUtxos(),
    wallet.getChangeAddress(),
    collateralOf(wallet),
  ]);
  return { utxos, changeAddress, collateral };
}

export async function setupRegistry(wallet: BrowserWallet, providerAddress: string) {
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const seed = [...utxos].sort(
    (a, b) =>
      Number(b.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? 0) -
      Number(a.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? 0),
  )[0];
  if (!seed) throw new Error("Wallet has no UTxO to use as the one-shot seed.");

  const deployment = applyDeployment(
    seed.input.txHash,
    seed.input.outputIndex,
    providerAddress,
  );
  const window = validityWindow();
  const tx = builder();
  const unsigned = await tx
    .txIn(
      seed.input.txHash,
      seed.input.outputIndex,
      seed.output.amount,
      seed.output.address,
    )
    .mintPlutusScriptV3()
    .mint("1", deployment.policyId, THREAD_NAME_HEX)
    .mintingScript(deployment.scriptCbor)
    .mintRedeemerValue(mintRedeemers.init)
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: "5000000" },
      { unit: unit(deployment.policyId, THREAD_NAME_HEX), quantity: "1" },
    ])
    .txOutInlineDatumValue(registryDatum(1))
    .invalidBefore(window.invalidBefore)
    .invalidHereafter(window.invalidHereafter)
    .changeAddress(changeAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(
      utxos.filter(
        (u) =>
          !(
            u.input.txHash === seed.input.txHash &&
            u.input.outputIndex === seed.input.outputIndex
          ),
      ),
    )
    .complete();

  const txHash = await signAndSubmit(wallet, unsigned);
  saveDeployment(deployment);
  return { txHash, deployment };
}

export async function fetchProtocolState(deployment: Deployment) {
  const provider = getProvider();
  const utxos = await provider.fetchAddressUTxOs(deployment.scriptAddress);
  const registryUtxo = utxos.find((u) => parseRegistry(u, deployment.policyId) !== null);
  const nextIndex = registryUtxo
    ? parseRegistry(registryUtxo, deployment.policyId)
    : null;
  const vaults = utxos
    .map((u) => parseVault(u, deployment.policyId))
    .filter((v): v is VaultView => v !== null)
    .sort((a, b) => a.memberIndex - b.memberIndex);
  return { utxos, registryUtxo, nextIndex, vaults };
}

export async function subscribe(
  wallet: BrowserWallet,
  deployment: Deployment,
  prepaidAda: number,
) {
  const state = await fetchProtocolState(deployment);
  if (!state.registryUtxo || state.nextIndex === null) {
    throw new Error("Registry is not initialized.");
  }
  const prepaid = Math.round(prepaidAda * 1_000_000);
  if (prepaid < MIN_VAULT_LOVELACE) {
    throw new Error("Prepaid vault balance must cover min-UTxO.");
  }
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const window = validityWindow();
  const index = state.nextIndex;
  const registry = state.registryUtxo;
  const tx = builder();
  const unsigned = await tx
    .spendingPlutusScriptV3()
    .txIn(
      registry.input.txHash,
      registry.input.outputIndex,
      registry.output.amount,
      registry.output.address,
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(spendRedeemers.advanceRegistry)
    .txInScript(deployment.scriptCbor)
    .mintPlutusScriptV3()
    .mint("1", deployment.policyId, referenceNameHex(index))
    .mintingScript(deployment.scriptCbor)
    .mintRedeemerValue(mintRedeemers.mintMember)
    .mintPlutusScriptV3()
    .mint("1", deployment.policyId, userNameHex(index))
    .mintingScript(deployment.scriptCbor)
    .mintRedeemerValue(mintRedeemers.mintMember)
    .txOut(deployment.providerAddress, [
      { unit: "lovelace", quantity: String(BASE_FEE) },
    ])
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: String(prepaid) },
      {
        unit: unit(deployment.policyId, referenceNameHex(index)),
        quantity: "1",
      },
    ])
    .txOutInlineDatumValue(vaultDatum(index, 1, window.nextChargeMs))
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: "5000000" },
      { unit: unit(deployment.policyId, THREAD_NAME_HEX), quantity: "1" },
    ])
    .txOutInlineDatumValue(registryDatum(index + 1))
    .txOut(changeAddress, [
      {
        unit: unit(deployment.policyId, userNameHex(index)),
        quantity: "1",
      },
    ])
    .invalidBefore(window.invalidBefore)
    .invalidHereafter(window.invalidHereafter)
    .changeAddress(changeAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(utxos)
    .complete();
  return signAndSubmit(wallet, unsigned);
}

function vaultUtxo(utxos: UTxO[], vault: VaultView): UTxO {
  const found = utxos.find(
    (u) =>
      u.input.txHash === vault.txHash &&
      u.input.outputIndex === vault.outputIndex,
  );
  if (!found) throw new Error(`Vault Member #${vault.memberIndex} not found.`);
  return found;
}

export async function topUp(
  wallet: BrowserWallet,
  deployment: Deployment,
  vault: VaultView,
  extraAda: number,
) {
  const state = await fetchProtocolState(deployment);
  const current = vaultUtxo(state.utxos, vault);
  const extra = Math.round(extraAda * 1_000_000);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const window = validityWindow();
  const tx = builder();
  const unsigned = await tx
    .spendingPlutusScriptV3()
    .txIn(
      current.input.txHash,
      current.input.outputIndex,
      current.output.amount,
      current.output.address,
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(spendRedeemers.topUp)
    .txInScript(deployment.scriptCbor)
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: String(vault.lovelace + extra) },
      {
        unit: unit(deployment.policyId, referenceNameHex(vault.memberIndex)),
        quantity: "1",
      },
    ])
    .txOutInlineDatumValue(
      vaultDatum(vault.memberIndex, vault.periodsPaid, vault.nextChargeMs),
    )
    .invalidBefore(window.invalidBefore)
    .invalidHereafter(window.invalidHereafter)
    .changeAddress(changeAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(utxos)
    .complete();
  return signAndSubmit(wallet, unsigned);
}

export async function cancel(
  wallet: BrowserWallet,
  deployment: Deployment,
  vault: VaultView,
) {
  const state = await fetchProtocolState(deployment);
  const current = vaultUtxo(state.utxos, vault);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const userUnit = unit(deployment.policyId, userNameHex(vault.memberIndex));
  const userUtxo = findAssetUtxo(utxos, userUnit);
  if (!userUtxo) throw new Error("This wallet does not hold the user NFT (222).");
  const window = validityWindow();
  const tx = builder();
  const unsigned = await tx
    .spendingPlutusScriptV3()
    .txIn(
      current.input.txHash,
      current.input.outputIndex,
      current.output.amount,
      current.output.address,
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(spendRedeemers.cancel)
    .txInScript(deployment.scriptCbor)
    .txIn(
      userUtxo.input.txHash,
      userUtxo.input.outputIndex,
      userUtxo.output.amount,
      userUtxo.output.address,
    )
    .mintPlutusScriptV3()
    .mint("-1", deployment.policyId, referenceNameHex(vault.memberIndex))
    .mintingScript(deployment.scriptCbor)
    .mintRedeemerValue(mintRedeemers.burnMember)
    .mintPlutusScriptV3()
    .mint("-1", deployment.policyId, userNameHex(vault.memberIndex))
    .mintingScript(deployment.scriptCbor)
    .mintRedeemerValue(mintRedeemers.burnMember)
    .invalidBefore(window.invalidBefore)
    .invalidHereafter(window.invalidHereafter)
    .changeAddress(changeAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(utxos)
    .complete();
  return signAndSubmit(wallet, unsigned);
}

export async function chargeOne(
  wallet: BrowserWallet,
  deployment: Deployment,
  vault: VaultView,
) {
  const state = await fetchProtocolState(deployment);
  const current = vaultUtxo(state.utxos, vault);
  const fee = feeForNextPeriod(vault.periodsPaid);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const window = validityWindow(vault.nextChargeMs);
  const tx = builder();
  const unsigned = await tx
    .spendingPlutusScriptV3()
    .txIn(
      current.input.txHash,
      current.input.outputIndex,
      current.output.amount,
      current.output.address,
    )
    .txInInlineDatumPresent()
    .txInRedeemerValue(spendRedeemers.charge)
    .txInScript(deployment.scriptCbor)
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: String(vault.lovelace - fee) },
      {
        unit: unit(deployment.policyId, referenceNameHex(vault.memberIndex)),
        quantity: "1",
      },
    ])
    .txOutInlineDatumValue(
      vaultDatum(vault.memberIndex, vault.periodsPaid + 1, window.nextChargeMs),
    )
    .txOut(deployment.providerAddress, [
      { unit: "lovelace", quantity: String(fee) },
    ])
    .requiredSignerHash(resolvePaymentKeyHash(deployment.providerAddress))
    .invalidBefore(window.invalidBefore)
    .invalidHereafter(window.invalidHereafter)
    .changeAddress(changeAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(utxos)
    .complete();
  return signAndSubmit(wallet, unsigned);
}

export async function batchCollect(
  wallet: BrowserWallet,
  deployment: Deployment,
  vaults: VaultView[],
) {
  if (vaults.length === 0) throw new Error("No due vaults selected.");
  const state = await fetchProtocolState(deployment);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const minLower = Math.max(...vaults.map((vault) => vault.nextChargeMs));
  const window = validityWindow(minLower);
  const tx = builder();
  let total = 0;
  for (const vault of vaults) {
    const current = vaultUtxo(state.utxos, vault);
    const fee = feeForNextPeriod(vault.periodsPaid);
    total += fee;
    tx.spendingPlutusScriptV3()
      .txIn(
      current.input.txHash,
      current.input.outputIndex,
      current.output.amount,
      current.output.address,
    )
      .txInInlineDatumPresent()
      .txInRedeemerValue(spendRedeemers.batchCharge)
      .txInScript(deployment.scriptCbor)
      .txOut(deployment.scriptAddress, [
        { unit: "lovelace", quantity: String(vault.lovelace - fee) },
        {
          unit: unit(deployment.policyId, referenceNameHex(vault.memberIndex)),
          quantity: "1",
        },
      ])
      .txOutInlineDatumValue(
        vaultDatum(vault.memberIndex, vault.periodsPaid + 1, window.nextChargeMs),
      );
  }
  const stakeInfo = await getProvider()
    .fetchAccountInfo(deployment.rewardAddress)
    .catch(() => null);
  if (!stakeInfo?.active) {
    tx.registerStakeCertificate(deployment.rewardAddress);
  }
  const unsigned = await tx
    .withdrawalPlutusScriptV3()
    .withdrawal(deployment.rewardAddress, "0")
    .withdrawalScript(deployment.scriptCbor)
    .withdrawalRedeemerValue(withdrawRedeemer)
    .txOut(deployment.providerAddress, [
      { unit: "lovelace", quantity: String(total) },
    ])
    .requiredSignerHash(resolvePaymentKeyHash(deployment.providerAddress))
    .invalidBefore(window.invalidBefore)
    .invalidHereafter(window.invalidHereafter)
    .changeAddress(changeAddress)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(utxos)
    .complete();
  return signAndSubmit(wallet, unsigned);
}
