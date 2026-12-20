"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { BrowserWallet, Wallet } from "@meshsdk/core";
import { Logo } from "@/components/Logo";
import { availableWallets, enableWallet } from "@/lib/mesh";
import {
  batchCollect,
  cancel,
  chargeOne,
  fetchProtocolState,
  loadDeployment,
  setupRegistry,
  subscribe,
  topUp,
} from "@/lib/tx";
import { isDeployment, unit, type Deployment } from "@/lib/contracts";
import { feeForNextPeriod, userNameHex, type VaultView } from "@/lib/protocol";

const WALLET_KEY = "c2vn.subscription.wallet";

function ada(lovelace: number) {
  return (lovelace / 1_000_000).toFixed(2);
}

function shortAddr(address: string) {
  if (address.length < 18) return address;
  return `${address.slice(0, 10)}…${address.slice(-8)}`;
}

function countdown(target: number, now: number) {
  if (!now) return "—";
  const delta = Math.max(0, target - now);
  const m = Math.floor(delta / 60000);
  const s = Math.floor((delta % 60000) / 1000);
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

function statusLabel(status: VaultView["status"]) {
  if (status === "due-funded") return "Đến hạn (Đủ số dư)";
  if (status === "due-short") return "Đến hạn (Thiếu số dư)";
  return "Còn hạn";
}

export function AppShell({ mode }: { mode: "subscriber" | "provider" }) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [walletName, setWalletName] = useState("");
  const [address, setAddress] = useState("");
  const [walletOpen, setWalletOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [vaults, setVaults] = useState<VaultView[]>([]);
  const [nextIndex, setNextIndex] = useState<number | null>(null);
  const [held, setHeld] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [prepaid, setPrepaid] = useState("25");
  const [topupAda, setTopupAda] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [txHash, setTxHash] = useState("");
  const [now, setNow] = useState(0);
  const [deploymentDraft, setDeploymentDraft] = useState("");
  const [copied, setCopied] = useState(false);

  const providerAddress =
    process.env.NEXT_PUBLIC_PROVIDER_ADDRESS || address;

  useEffect(() => {
    const installed = availableWallets();
    setWallets(installed);
    setDeployment(loadDeployment());
    const id = setInterval(() => setNow(Date.now()), 1000);
    const saved = localStorage.getItem(WALLET_KEY);
    if (saved && installed.some((item) => item.name === saved)) {
      void connect(saved);
    }
    return () => clearInterval(id);
  }, []);

  async function connect(name: string) {
    setConnecting(true);
    setError("");
    try {
      const enabled = await enableWallet(name);
      setWallet(enabled);
      setWalletName(name);
      setAddress(await enabled.getChangeAddress());
      localStorage.setItem(WALLET_KEY, name);
      setWalletOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setConnecting(false);
    }
  }

  function disconnect() {
    setWallet(null);
    setWalletName("");
    setAddress("");
    setHeld([]);
    localStorage.removeItem(WALLET_KEY);
  }

  async function refresh(dep = deployment, w = wallet) {
    if (!dep) return;
    const state = await fetchProtocolState(dep);
    setVaults(state.vaults);
    setNextIndex(state.nextIndex);
    if (w) {
      const utxos = await w.getUtxos();
      const owned = state.vaults
        .filter((v) =>
          utxos.some((u) =>
            u.output.amount.some(
              (a) =>
                a.unit === unit(dep.policyId, userNameHex(v.memberIndex)) &&
                a.quantity === "1",
            ),
          ),
        )
        .map((v) => v.memberIndex);
      setHeld(owned);
    }
  }

  useEffect(() => {
    refresh().catch((e) => setError(String(e.message ?? e)));
  }, [deployment, wallet]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError("");
    setTxHash("");
    try {
      const hash = await action();
      setTxHash(hash);
      await new Promise((r) => setTimeout(r, 4000));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const searched = useMemo(() => {
    const n = Number(search.replace("#", "").trim());
    if (!n) return null;
    return vaults.find((v) => v.memberIndex === n) ?? null;
  }, [search, vaults]);

  const mine = vaults.filter((v) => held.includes(v.memberIndex));
  const dueFunded = vaults.filter((v) => v.status === "due-funded");
  const visibleVaults = mode === "subscriber" ? mine : vaults;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-panel/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <Link href="/" className="flex items-center gap-3">
            <Logo />
            <div>
              <p className="text-lg font-semibold leading-none">Subscription Vault</p>
              <p className="mt-1 text-xs text-muted">Cardano Preprod · CIP-68 billing</p>
            </div>
          </Link>

          <nav className="flex rounded-full border border-line bg-paper p-1 text-sm">
            <Link
              href="/"
              className={`rounded-full px-4 py-1.5 ${
                mode === "subscriber" ? "bg-ink text-paper" : "text-muted"
              }`}
            >
              Subscriber
            </Link>
            <Link
              href="/provider"
              className={`rounded-full px-4 py-1.5 ${
                mode === "provider" ? "bg-ink text-paper" : "text-muted"
              }`}
            >
              Provider
            </Link>
          </nav>

          {wallet ? (
            <div className="flex items-center gap-2">
              <button
                className="rounded-full border border-line bg-paper px-4 py-2 text-sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(address);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1200);
                }}
                title={address}
              >
                {copied ? "Copied" : shortAddr(address)}
              </button>
              <button
                className="rounded-full border border-line px-4 py-2 text-sm"
                onClick={disconnect}
              >
                Disconnect
              </button>
            </div>
          ) : (
            <button
              className="rounded-full bg-copper px-5 py-2.5 text-sm font-medium text-white"
              onClick={() => {
                setWallets(availableWallets());
                setWalletOpen(true);
              }}
            >
              Connect wallet
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-8">
        <section className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-line bg-panel p-5">
            <p className="text-sm text-muted">Network</p>
            <p className="mt-1 text-xl font-semibold">Preprod</p>
            <p className="mt-2 text-sm text-muted">Cycle 10 min · Base fee 10 ADA</p>
          </div>
          <div className="rounded-2xl border border-line bg-panel p-5">
            <p className="text-sm text-muted">Registry</p>
            <p className="mt-1 text-xl font-semibold">
              {nextIndex ? `Next member #${nextIndex}` : "Not initialized"}
            </p>
            <p className="mt-2 text-sm text-muted">
              {vaults.length === 1 ? "1 vault" : `${vaults.length} vaults`} on-chain
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-panel p-5">
            <p className="text-sm text-muted">Connected role</p>
            <p className="mt-1 text-xl font-semibold">
              {mode === "provider" ? "Provider" : "Subscriber"}
            </p>
            <p className="mt-2 truncate text-sm text-muted">
              {walletName || "No wallet connected"}
            </p>
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-panel p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold">Protocol</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted">
                Initialize once from the provider wallet, then reuse the same
                deployment on the subscriber screen.
              </p>
            </div>
            {mode === "provider" && (
              <button
                disabled={!wallet || busy || !providerAddress}
                className="rounded-full bg-ink px-4 py-2 text-sm text-paper disabled:opacity-40"
                onClick={() =>
                  wallet &&
                  run(async () => {
                    const result = await setupRegistry(wallet, providerAddress);
                    setDeployment(result.deployment);
                    return result.txHash;
                  })
                }
              >
                Initialize registry
              </button>
            )}
          </div>

          {deployment && (
            <dl className="mt-4 grid gap-2 text-xs text-muted md:grid-cols-2">
              <div>
                <dt className="font-medium text-ink">Policy</dt>
                <dd className="break-all">{deployment.policyId}</dd>
              </div>
              <div>
                <dt className="font-medium text-ink">Script</dt>
                <dd className="break-all">{deployment.scriptAddress}</dd>
              </div>
            </dl>
          )}

          <textarea
            className="mt-4 h-20 w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs"
            placeholder="Paste deployment JSON to reuse an initialized registry"
            value={deploymentDraft}
            onChange={(e) => setDeploymentDraft(e.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className="rounded-full border border-line px-3 py-1.5 text-xs"
              onClick={() => {
                if (!deployment) return;
                const raw = JSON.stringify(deployment);
                setDeploymentDraft(raw);
                void navigator.clipboard.writeText(raw);
              }}
            >
              Copy deployment
            </button>
            <button
              className="rounded-full border border-line px-3 py-1.5 text-xs"
              onClick={() => {
                try {
                  const parsed: unknown = JSON.parse(deploymentDraft);
                  if (!isDeployment(parsed)) {
                    throw new Error("Deployment JSON is missing policy, script, or provider fields.");
                  }
                  localStorage.setItem(
                    "c2vn.subscription.deployment",
                    JSON.stringify(parsed),
                  );
                  setDeployment(parsed);
                  setError("");
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Load deployment
            </button>
          </div>
        </section>

        {mode === "subscriber" && (
          <section className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-line bg-panel p-5">
              <h2 className="text-lg font-semibold">Subscribe</h2>
              <label className="mt-3 block text-sm text-muted">
                Prepaid ADA locked in the vault
              </label>
              <input
                className="mt-1 w-full rounded-xl border border-line bg-paper px-3 py-2"
                value={prepaid}
                onChange={(e) => setPrepaid(e.target.value)}
              />
              <button
                disabled={!wallet || !deployment || busy}
                className="mt-4 rounded-full bg-copper px-4 py-2 text-sm text-white disabled:opacity-40"
                onClick={() =>
                  wallet &&
                  deployment &&
                  run(() => subscribe(wallet, deployment, Number(prepaid)))
                }
              >
                Pay period 1 and mint card
              </button>
            </div>
            <div className="rounded-2xl border border-line bg-panel p-5">
              <h2 className="text-lg font-semibold">Top up by member number</h2>
              <input
                className="mt-3 w-full rounded-xl border border-line bg-paper px-3 py-2"
                placeholder="Member #1"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <input
                className="mt-2 w-full rounded-xl border border-line bg-paper px-3 py-2"
                value={topupAda}
                onChange={(e) => setTopupAda(e.target.value)}
              />
              {search && !searched && (
                <p className="mt-2 text-sm text-muted">No vault matches that member number.</p>
              )}
              <button
                disabled={!wallet || !deployment || !searched || busy}
                className="mt-4 rounded-full border border-ink px-4 py-2 text-sm disabled:opacity-40"
                onClick={() =>
                  wallet &&
                  deployment &&
                  searched &&
                  run(() => topUp(wallet, deployment, searched, Number(topupAda)))
                }
              >
                Top up searched vault
              </button>
            </div>
          </section>
        )}

        <section className="grid gap-4">
          <div className="flex items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">
              {mode === "subscriber" ? "Your membership cards" : "All vaults"}
            </h2>
            <p className="text-sm text-muted">{visibleVaults.length} shown</p>
          </div>

          {visibleVaults.length === 0 && (
            <div className="rounded-2xl border border-dashed border-line bg-panel px-5 py-10 text-center">
              <p className="font-medium">
                {mode === "subscriber"
                  ? "No membership card on this wallet yet"
                  : "No vaults found for this registry"}
              </p>
              <p className="mt-2 text-sm text-muted">
                {wallet
                  ? mode === "subscriber"
                    ? "Subscribe to mint a CIP-68 card, or connect the wallet that holds the user NFT."
                    : "Initialize the registry, then wait for the first subscriber."
                  : "Connect a Preprod wallet to continue."}
              </p>
            </div>
          )}

          {visibleVaults.map((vault) => (
            <article
              key={`${vault.txHash}#${vault.outputIndex}`}
              className="grid gap-4 rounded-2xl border border-line bg-panel p-5 md:grid-cols-[200px_1fr]"
            >
              <div className={`rounded-xl p-4 text-white tier-${vault.tier.toLowerCase()}`}>
                <div className="flex items-center justify-between">
                  <Logo className="h-8 w-8" />
                  <span className="text-xs uppercase tracking-[0.16em]">CIP-68</span>
                </div>
                <p className="mt-8 text-3xl font-semibold">#{vault.memberIndex}</p>
                <p className="mt-1">{vault.tier}</p>
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-paper px-3 py-1 text-xs">
                    {statusLabel(vault.status)}
                  </span>
                  <span className="text-sm text-muted">
                    Periods paid {vault.periodsPaid}
                  </span>
                </div>
                <p className="mt-3 text-sm">
                  Vault {ada(vault.lovelace)} ADA · next fee{" "}
                  {ada(feeForNextPeriod(vault.periodsPaid))} ADA
                </p>
                <p className="mt-1 text-sm text-muted">
                  Next charge in {countdown(vault.nextChargeMs, now)}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {mode === "subscriber" && (
                    <>
                      <button
                        disabled={!wallet || busy}
                        className="rounded-full border border-line px-4 py-2 text-sm disabled:opacity-40"
                        onClick={() =>
                          wallet &&
                          deployment &&
                          run(() => topUp(wallet, deployment, vault, Number(topupAda)))
                        }
                      >
                        Top up
                      </button>
                      <button
                        disabled={!wallet || busy}
                        className="rounded-full border border-line px-4 py-2 text-sm disabled:opacity-40"
                        onClick={() =>
                          wallet &&
                          deployment &&
                          run(() => cancel(wallet, deployment, vault))
                        }
                      >
                        Cancel
                      </button>
                    </>
                  )}
                  {mode === "provider" && (
                    <button
                      disabled={!wallet || busy || vault.status !== "due-funded"}
                      className="rounded-full bg-ink px-4 py-2 text-sm text-paper disabled:opacity-40"
                      onClick={() =>
                        wallet &&
                        deployment &&
                        run(() => chargeOne(wallet, deployment, vault))
                      }
                    >
                      Charge
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </section>

        {mode === "provider" && (
          <button
            disabled={!wallet || !deployment || busy || dueFunded.length === 0}
            className="self-start rounded-full bg-copper px-5 py-3 text-white disabled:opacity-40"
            onClick={() =>
              wallet &&
              deployment &&
              run(() => batchCollect(wallet, deployment, dueFunded))
            }
          >
            Batch collect {dueFunded.length} due vaults
          </button>
        )}

        {busy && <p className="text-sm text-muted">Waiting for wallet confirmation…</p>}
        {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
        {txHash && (
          <p className="break-all text-sm">
            TxHash:{" "}
            <a
              className="text-copper underline"
              href={`https://preprod.cardanoscan.io/transaction/${txHash}`}
              target="_blank"
              rel="noreferrer"
            >
              {txHash}
            </a>
          </p>
        )}
      </main>

      {walletOpen && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-ink/40 p-4 sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-title"
            className="w-full max-w-md rounded-2xl border border-line bg-panel p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="wallet-title" className="text-lg font-semibold">
                  Connect a Preprod wallet
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Choose an installed CIP-30 wallet. Switch the wallet network to Preprod first.
                </p>
              </div>
              <button
                className="rounded-full border border-line px-3 py-1 text-sm"
                onClick={() => setWalletOpen(false)}
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid gap-2">
              {wallets.length === 0 && (
                <p className="rounded-xl bg-paper px-4 py-3 text-sm text-muted">
                  No CIP-30 wallet detected. Install Lace, Eternl, or Nami, then refresh.
                </p>
              )}
              {wallets.map((item) => (
                <button
                  key={item.name}
                  disabled={connecting}
                  className="flex items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 text-left disabled:opacity-40"
                  onClick={() => void connect(item.name)}
                >
                  {item.icon ? (
                    // Wallet icons are data URLs from the CIP-30 extension.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.icon} alt="" className="h-8 w-8 rounded-lg" />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-xs text-paper">
                      {item.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="font-medium capitalize">{item.name}</span>
                </button>
              ))}
            </div>
            {connecting && (
              <p className="mt-3 text-sm text-muted">Waiting for wallet approval…</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
