import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  KoiosProvider,
  MeshTxBuilder,
  MeshWallet,
  resolvePaymentKeyHash,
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
} from "../src/lib/contracts";
import {
  BASE_FEE,
  MIN_VAULT_LOVELACE,
  PERIOD_MS,
  THREAD_NAME_HEX,
  feeForNextPeriod,
  referenceNameHex,
  userNameHex,
  type VaultView,
} from "../src/lib/protocol";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const secretsDir = join(root, "scripts", ".secrets");
const walletPath = join(secretsDir, "wallet.json");
const deploymentPath = join(secretsDir, "deployment.json");
const resultsPath = join(secretsDir, "results.json");
const KOIOS = "https://preprod.koios.rest/api/v1";

type CliWallet = MeshWallet;

type ResultRow = {
  step: string;
  txHash: string;
  feeLovelace?: string;
  exUnits?: { mem: number; steps: number }[];
};

class PreprodKoiosProvider extends KoiosProvider {
  async fetchCostModels() {
    const response = await fetch(`${KOIOS}/epoch_params?limit=1`);
    if (!response.ok) {
      throw new Error("Unable to fetch Preprod cost models.");
    }
    const data = (await response.json()) as Array<{
      cost_models: { PlutusV1: number[]; PlutusV2: number[]; PlutusV3: number[] };
    }>;
    const models = data[0]?.cost_models;
    if (!models) throw new Error("Preprod cost models are missing.");
    return [models.PlutusV1, models.PlutusV2, models.PlutusV3];
  }
}

function provider() {
  return new PreprodKoiosProvider("preprod");
}

function builder() {
  const p = provider();
  const txBuilder = new MeshTxBuilder({
    fetcher: p,
    submitter: p,
    evaluator: p,
    verbose: false,
  });
  txBuilder.txEvaluationMultiplier = 1.5;
  return txBuilder;
}

function loadWalletFile() {
  if (!existsSync(walletPath)) {
    throw new Error("Missing scripts/.secrets/wallet.json. Run create-wallet first.");
  }
  return JSON.parse(readFileSync(walletPath, "utf8")) as {
    mnemonic: string[];
    address: string;
  };
}

async function openWallet(): Promise<CliWallet> {
  const saved = loadWalletFile();
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider(),
    submitter: provider(),
    key: { type: "mnemonic", words: saved.mnemonic },
  });
  await wallet.init();
  return wallet;
}

function loadDeployment(): Deployment | null {
  if (!existsSync(deploymentPath)) return null;
  return JSON.parse(readFileSync(deploymentPath, "utf8")) as Deployment;
}

function saveDeployment(deployment: Deployment) {
  mkdirSync(secretsDir, { recursive: true });
  writeFileSync(deploymentPath, JSON.stringify(deployment, null, 2));
}

function loadResults(): ResultRow[] {
  if (!existsSync(resultsPath)) return [];
  return JSON.parse(readFileSync(resultsPath, "utf8")) as ResultRow[];
}

function saveResult(row: ResultRow) {
  const rows = loadResults().filter((item) => item.step !== row.step);
  rows.push(row);
  writeFileSync(resultsPath, JSON.stringify(rows, null, 2));
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTx(txHash: string) {
  for (let i = 0; i < 60; i++) {
    try {
      const statusRes = await fetch(`${KOIOS}/tx_status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ _tx_hashes: [txHash] }),
      });
      const statusData = (await statusRes.json()) as Array<{
        num_confirmations?: number | null;
      }>;
      const confirmations = statusData[0]?.num_confirmations ?? 0;
      if (confirmations && confirmations > 0) {
        const res = await fetch(`${KOIOS}/tx_info`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            _tx_hashes: [txHash],
            _inputs: true,
            _scripts: true,
          }),
        });
        const data = (await res.json()) as unknown[];
        if (Array.isArray(data) && data.length > 0) {
          return data[0] as Record<string, unknown>;
        }
      }
    } catch {
      // keep polling
    }
    await sleep(6_000);
  }
  throw new Error(`Timed out waiting for ${txHash}`);
}

async function txMeta(txHash: string) {
  const info = await waitForTx(txHash);
  const fee = String(info.fee ?? "");
  const contracts = Array.isArray(info.plutus_contracts) ? info.plutus_contracts : [];
  const exUnits = contracts.map((item) => {
    const row = item as {
      input?: { redeemer?: { unit?: { mem?: string | number; steps?: string | number } } };
    };
    return {
      mem: Number(row.input?.redeemer?.unit?.mem ?? 0),
      steps: Number(row.input?.redeemer?.unit?.steps ?? 0),
    };
  });
  return { feeLovelace: fee, exUnits };
}

async function collateralOf(wallet: CliWallet): Promise<UTxO> {
  const cols = await wallet.getCollateral();
  if (cols.length > 0) return cols[0];
  const utxos = await wallet.getUtxos();
  const pure = utxos.find(
    (u) =>
      u.output.amount.length === 1 &&
      u.output.amount[0].unit === "lovelace" &&
      Number(u.output.amount[0].quantity) >= 5_000_000,
  );
  if (!pure) throw new Error("Need a collateral UTxO of at least 5 ADA.");
  return pure;
}

function sameUtxo(a: UTxO, b: UTxO) {
  return a.input.txHash === b.input.txHash && a.input.outputIndex === b.input.outputIndex;
}

async function walletContext(wallet: CliWallet) {
  const [allUtxos, changeAddress, collateral] = await Promise.all([
    wallet.getUtxos(),
    wallet.getChangeAddress(),
    collateralOf(wallet),
  ]);
  const utxos = allUtxos.filter((u) => !sameUtxo(u, collateral));
  return { utxos, changeAddress, collateral };
}

async function ensureSpendableUtxos(wallet: CliWallet) {
  const utxos = await wallet.getUtxos();
  const changeAddress = await wallet.getChangeAddress();
  const pure = utxos.filter(
    (u) =>
      u.output.amount.length === 1 &&
      u.output.amount[0].unit === "lovelace",
  );
  const hasCollateral = pure.some((u) => Number(u.output.amount[0].quantity) >= 5_000_000 && Number(u.output.amount[0].quantity) <= 15_000_000);
  if (pure.length >= 2 && hasCollateral) return;

  const unsigned = await builder()
    .txOut(changeAddress, [{ unit: "lovelace", quantity: "10000000" }])
    .txOut(changeAddress, [{ unit: "lovelace", quantity: "20000000" }])
    .changeAddress(changeAddress)
    .selectUtxosFrom(utxos)
    .complete();
  const txHash = await signAndSubmit(wallet, unsigned);
  console.log(`Split UTxOs: ${txHash}`);
  await waitForTx(txHash);
  await sleep(8_000);
}

async function signAndSubmit(wallet: CliWallet, unsigned: string) {
  const signed = await wallet.signTx(unsigned, false, true);
  try {
    const txHash = await wallet.submitTx(signed);
    console.log(`Submitted ${txHash}`);
    return txHash;
  } catch (error) {
    console.error("Submit failed", error);
    throw error;
  }
}

async function fetchProtocolState(deployment: Deployment) {
  const utxos = await provider().fetchAddressUTxOs(deployment.scriptAddress);
  const registryUtxo = utxos.find((u) => parseRegistry(u, deployment.policyId) !== null);
  const nextIndex = registryUtxo ? parseRegistry(registryUtxo, deployment.policyId) : null;
  const vaults = utxos
    .map((u) => parseVault(u, deployment.policyId))
    .filter((v): v is VaultView => v !== null)
    .sort((a, b) => a.memberIndex - b.memberIndex);
  return { utxos, registryUtxo, nextIndex, vaults };
}

function vaultUtxo(utxos: UTxO[], vault: VaultView): UTxO {
  const found = utxos.find(
    (u) => u.input.txHash === vault.txHash && u.input.outputIndex === vault.outputIndex,
  );
  if (!found) throw new Error(`Vault Member #${vault.memberIndex} not found.`);
  return found;
}

async function record(step: string, txHash: string) {
  console.log(`${step}: ${txHash}`);
  const meta = await txMeta(txHash);
  saveResult({ step, txHash, ...meta });
  await sleep(8_000);
  return txHash;
}

async function setupRegistry(wallet: CliWallet, providerAddress: string) {
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const seed = [...utxos]
    .filter((u) => !sameUtxo(u, collateral))
    .sort(
    (a, b) =>
      Number(b.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? 0) -
      Number(a.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? 0),
  )[0];
  if (!seed) throw new Error("Wallet has no UTxO to use as the one-shot seed.");

  const deployment = applyDeployment(seed.input.txHash, seed.input.outputIndex, providerAddress);
  const window = validityWindow();
  const unsigned = await builder()
    .txIn(seed.input.txHash, seed.input.outputIndex, seed.output.amount, seed.output.address)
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
          !(u.input.txHash === seed.input.txHash && u.input.outputIndex === seed.input.outputIndex),
      ),
    )
    .complete();

  const txHash = await signAndSubmit(wallet, unsigned);
  saveDeployment(deployment);
  return { txHash, deployment };
}

async function subscribe(wallet: CliWallet, deployment: Deployment, prepaidAda: number) {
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
  const unsigned = await builder()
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
    .txOut(deployment.providerAddress, [{ unit: "lovelace", quantity: String(BASE_FEE) }])
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: String(prepaid) },
      { unit: unit(deployment.policyId, referenceNameHex(index)), quantity: "1" },
    ])
    .txOutInlineDatumValue(vaultDatum(index, 1, window.nextChargeMs))
    .txOut(deployment.scriptAddress, [
      { unit: "lovelace", quantity: "5000000" },
      { unit: unit(deployment.policyId, THREAD_NAME_HEX), quantity: "1" },
    ])
    .txOutInlineDatumValue(registryDatum(index + 1))
    .txOut(changeAddress, [
      { unit: unit(deployment.policyId, userNameHex(index)), quantity: "1" },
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

async function topUp(wallet: CliWallet, deployment: Deployment, vault: VaultView, extraAda: number) {
  const state = await fetchProtocolState(deployment);
  const current = vaultUtxo(state.utxos, vault);
  const extra = Math.round(extraAda * 1_000_000);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const window = validityWindow();
  const unsigned = await builder()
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
      { unit: unit(deployment.policyId, referenceNameHex(vault.memberIndex)), quantity: "1" },
    ])
    .txOutInlineDatumValue(vaultDatum(vault.memberIndex, vault.periodsPaid, vault.nextChargeMs))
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

async function cancel(wallet: CliWallet, deployment: Deployment, vault: VaultView) {
  const state = await fetchProtocolState(deployment);
  const current = vaultUtxo(state.utxos, vault);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const userUnit = unit(deployment.policyId, userNameHex(vault.memberIndex));
  const userUtxo = findAssetUtxo(utxos, userUnit);
  if (!userUtxo) throw new Error("This wallet does not hold the user NFT (222).");
  const window = validityWindow();
  const unsigned = await builder()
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

async function chargeOne(wallet: CliWallet, deployment: Deployment, vault: VaultView) {
  const state = await fetchProtocolState(deployment);
  const current = vaultUtxo(state.utxos, vault);
  const fee = feeForNextPeriod(vault.periodsPaid);
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const window = validityWindow(vault.nextChargeMs);
  const unsigned = await builder()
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
      { unit: unit(deployment.policyId, referenceNameHex(vault.memberIndex)), quantity: "1" },
    ])
    .txOutInlineDatumValue(
      vaultDatum(vault.memberIndex, vault.periodsPaid + 1, window.nextChargeMs),
    )
    .txOut(deployment.providerAddress, [{ unit: "lovelace", quantity: String(fee) }])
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

async function batchCollect(wallet: CliWallet, deployment: Deployment, vaults: VaultView[]) {
  if (vaults.length !== 3) throw new Error("Batch Collect needs exactly 3 due-funded vaults.");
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
        { unit: unit(deployment.policyId, referenceNameHex(vault.memberIndex)), quantity: "1" },
      ])
      .txOutInlineDatumValue(
        vaultDatum(vault.memberIndex, vault.periodsPaid + 1, window.nextChargeMs),
      );
  }
  const unsigned = await tx
    .withdrawalPlutusScriptV3()
    .withdrawal(deployment.rewardAddress, "0")
    .withdrawalScript(deployment.scriptCbor)
    .withdrawalRedeemerValue(withdrawRedeemer)
    .txOut(deployment.providerAddress, [{ unit: "lovelace", quantity: String(total) }])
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

async function status() {
  const wallet = await openWallet();
  const address = await wallet.getChangeAddress();
  const utxos = await wallet.getUtxos();
  const lovelace = utxos
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
  const deployment = loadDeployment();
  const state = deployment ? await fetchProtocolState(deployment) : null;
  console.log(
    JSON.stringify(
      {
        address,
        utxoCount: utxos.length,
        ada: Number(lovelace) / 1_000_000,
        deployment,
        vaults: state?.vaults ?? [],
        results: loadResults(),
      },
      null,
      2,
    ),
  );
}

async function waitUntil(ms: number, label: string) {
  while (Date.now() < ms) {
    const left = Math.ceil((ms - Date.now()) / 1000);
    console.log(`Waiting ${left}s for ${label}...`);
    await sleep(Math.min(30_000, Math.max(1_000, ms - Date.now())));
  }
}

async function registerStake(wallet: CliWallet, deployment: Deployment) {
  const { utxos, changeAddress, collateral } = await walletContext(wallet);
  const window = validityWindow();
  const unsigned = await builder()
    .registerStakeCertificate(deployment.rewardAddress)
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

async function recoverOldVaults() {
  const wallet = await openWallet();
  const deployment = loadDeployment();
  if (!deployment) throw new Error("No deployment to recover.");
  let state = await fetchProtocolState(deployment);
  for (const vault of state.vaults) {
    const txHash = await cancel(wallet, deployment, vault);
    console.log(`Recover member #${vault.memberIndex}: ${txHash}`);
    await waitForTx(txHash);
    await sleep(8_000);
    state = await fetchProtocolState(deployment);
  }
}

async function runDemo() {
  const wallet = await openWallet();
  const address = await wallet.getChangeAddress();
  const utxos = await wallet.getUtxos();
  const lovelace = utxos
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
  if (lovelace < 140_000_000n) {
    throw new Error(`Need at least 140 tADA, wallet currently has ${Number(lovelace) / 1_000_000}.`);
  }

  await ensureSpendableUtxos(wallet);

  let deployment = loadDeployment();
  if (!deployment) {
    const setup = await setupRegistry(wallet, address);
    deployment = setup.deployment;
    await record("Initialize registry", setup.txHash);
  }

  if (!loadResults().some((row) => row.step === "Register stake")) {
    const txHash = await registerStake(wallet, deployment);
    await record("Register stake", txHash);
  }

  let state = await fetchProtocolState(deployment);
  while ((state.nextIndex ?? 1) <= 3) {
    const index = state.nextIndex ?? 1;
    const prepaid = index === 1 ? 40 : 25;
    const txHash = await subscribe(wallet, deployment, prepaid);
    await record(`Subscribe member #${index}`, txHash);
    state = await fetchProtocolState(deployment);
  }

  const member1 = state.vaults.find((v) => v.memberIndex === 1);
  if (!member1) throw new Error("Member #1 vault missing.");
  if (!loadResults().some((row) => row.step === "Top up")) {
    const txHash = await topUp(wallet, deployment, member1, 5);
    await record("Top up", txHash);
    state = await fetchProtocolState(deployment);
  }

  const dueAt = Math.max(...state.vaults.map((v) => v.nextChargeMs)) + 60_000;
  await waitUntil(dueAt, "first billing period");
  state = await fetchProtocolState(deployment);

  if (!loadResults().some((row) => row.step === "Batch collect 3 vaults")) {
    const due = state.vaults.filter((v) => v.status === "due-funded").slice(0, 3);
    const txHash = await batchCollect(wallet, deployment, due);
    await record("Batch collect 3 vaults", txHash);
    state = await fetchProtocolState(deployment);
  }

  const afterBatch = state.vaults.find((v) => v.memberIndex === 1);
  if (!afterBatch) throw new Error("Member #1 missing after batch.");
  await waitUntil(afterBatch.nextChargeMs + 60_000, "second billing period");
  state = await fetchProtocolState(deployment);
  const silver = state.vaults.find((v) => v.memberIndex === 1);
  if (!silver) throw new Error("Member #1 missing for on-time charge.");
  if (!loadResults().some((row) => row.step === "Charge on time")) {
    const txHash = await chargeOne(wallet, deployment, silver);
    await record("Charge on time", txHash);
    state = await fetchProtocolState(deployment);
  }

  const charged = state.vaults.find((v) => v.memberIndex === 1);
  if (!charged) throw new Error("Member #1 missing for late charge.");
  await waitUntil(charged.nextChargeMs + PERIOD_MS + 60_000, "missed billing window");
  state = await fetchProtocolState(deployment);
  const late = state.vaults.find((v) => v.memberIndex === 1);
  if (!late) throw new Error("Member #1 missing for late charge.");
  if (!loadResults().some((row) => row.step === "Charge after a missed window")) {
    const txHash = await chargeOne(wallet, deployment, late);
    await record("Charge after a missed window", txHash);
    state = await fetchProtocolState(deployment);
  }

  const cancelTarget = state.vaults.find((v) => v.memberIndex === 2);
  if (!cancelTarget) throw new Error("Member #2 missing for cancel.");
  if (!loadResults().some((row) => row.step === "Cancel")) {
    const txHash = await cancel(wallet, deployment, cancelTarget);
    await record("Cancel", txHash);
  }

  console.log(JSON.stringify(loadResults(), null, 2));
}

async function main() {
  const command = process.argv[2] ?? "status";
  if (command === "status") {
    await status();
  } else if (command === "run") {
    await runDemo();
  } else if (command === "recover") {
    await recoverOldVaults();
  } else if (command === "cancel") {
    const wallet = await openWallet();
    const deployment = loadDeployment();
    if (!deployment) throw new Error("No deployment.");
    const state = await fetchProtocolState(deployment);
    const member2 = state.vaults.find((v) => v.memberIndex === 2);
    if (!member2) throw new Error("Member #2 missing.");
    const txHash = await cancel(wallet, deployment, member2);
    await record("Cancel", txHash);
  } else if (command === "topup") {
    const wallet = await openWallet();
    const deployment = loadDeployment();
    if (!deployment) throw new Error("No deployment.");
    const state = await fetchProtocolState(deployment);
    const member1 = state.vaults.find((v) => v.memberIndex === 1);
    if (!member1) throw new Error("Member #1 missing.");
    const txHash = await topUp(wallet, deployment, member1, 5);
    await record("Top up", txHash);
  } else {
    throw new Error("Usage: npx tsx cli/demo.ts status|run|recover|topup");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
