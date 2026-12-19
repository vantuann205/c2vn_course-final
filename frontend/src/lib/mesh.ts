import {
  BrowserWallet,
  KoiosProvider,
  MeshTxBuilder,
  type UTxO,
  type Wallet,
} from "@meshsdk/core";

class PreprodKoiosProvider extends KoiosProvider {
  async fetchCostModels() {
    const response = await fetch("https://preprod.koios.rest/api/v1/epoch_params?limit=1");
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

export function getProvider() {
  const url = process.env.NEXT_PUBLIC_KOIOS_URL ?? "preprod";
  if (url === "preview" || url === "guild" || url === "api") {
    return new KoiosProvider(url);
  }
  return new PreprodKoiosProvider("preprod");
}

export async function enableWallet(name: string) {
  return BrowserWallet.enable(name);
}

export function availableWallets(): Wallet[] {
  if (typeof window === "undefined") return [];
  return BrowserWallet.getInstalledWallets();
}

export async function collateralOf(wallet: BrowserWallet): Promise<UTxO> {
  const cols = await wallet.getCollateral();
  if (cols.length > 0) return cols[0];
  const utxos = await wallet.getUtxos();
  const pure = utxos.find(
    (u) =>
      u.output.amount.length === 1 &&
      u.output.amount[0].unit === "lovelace" &&
      Number(u.output.amount[0].quantity) >= 5_000_000,
  );
  if (!pure) {
    throw new Error("Need a collateral UTxO of at least 5 ADA.");
  }
  return pure;
}

export function builder() {
  const provider = getProvider();
  const txBuilder = new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    evaluator: provider,
    verbose: false,
  });
  txBuilder.txEvaluationMultiplier = 1.5;
  return txBuilder;
}
