import {
  BrowserWallet,
  KoiosProvider,
  MeshTxBuilder,
  type UTxO,
  type Wallet,
} from "@meshsdk/core";

export function getProvider() {
  const url =
    process.env.NEXT_PUBLIC_KOIOS_URL ?? "https://preprod.koios.rest/api/v1";
  return new KoiosProvider(url);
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
  return new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    evaluator: provider,
    verbose: false,
  });
}
