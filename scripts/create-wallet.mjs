import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KoiosProvider, MeshWallet } from "../frontend/node_modules/@meshsdk/core/dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const secretsDir = join(root, "scripts", ".secrets");
const walletPath = join(secretsDir, "wallet.json");
const provider = new KoiosProvider("preprod");

mkdirSync(secretsDir, { recursive: true });

let mnemonic;
let created = false;
if (existsSync(walletPath)) {
  mnemonic = JSON.parse(readFileSync(walletPath, "utf8")).mnemonic;
} else {
  mnemonic = MeshWallet.brew();
  created = true;
}

if (!Array.isArray(mnemonic) || mnemonic.length < 12) {
  throw new Error("Wallet mnemonic is missing or invalid.");
}

const wallet = new MeshWallet({
  networkId: 0,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: mnemonic },
});
await wallet.init();

const address = await wallet.getChangeAddress();
const addresses = wallet.getAddresses();
const payload = {
  network: "preprod",
  mnemonic,
  address,
  rewardAddress: addresses.rewardAddressBech32,
};

writeFileSync(walletPath, JSON.stringify(payload, null, 2));

let lovelace = "0";
try {
  const utxos = await wallet.getUtxos();
  lovelace = utxos
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n)
    .toString();
} catch {
  lovelace = "0";
}

console.log(
  JSON.stringify(
    {
      created,
      address,
      rewardAddress: addresses.rewardAddressBech32,
      lovelace,
      ada: Number(lovelace) / 1_000_000,
    },
    null,
    2,
  ),
);
