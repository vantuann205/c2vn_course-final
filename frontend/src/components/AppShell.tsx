"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { BrowserWallet } from "@meshsdk/core";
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
import type { Deployment } from "@/lib/contracts";
import { feeForNextPeriod, userNameHex, type VaultView } from "@/lib/protocol";
import { unit } from "@/lib/contracts";

function ada(lovelace: number) {
  return (lovelace / 1_000_000).toFixed(2);
}

function countdown(target: number, now: number) {
  const delta = Math.max(0, target - now);
  const m = Math.floor(delta / 60000);
  const s = Math.floor((delta % 60000) / 1000);
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

export function AppShell({ mode }: { mode: "subscriber" | "provider" }) {
  const [wallets, setWallets] = useState<{ name: string }[]>([]);
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [address, setAddress] = useState("");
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

  const providerAddress =
    process.env.NEXT_PUBLIC_PROVIDER_ADDRESS || address;

  useEffect(() => {
    setWallets(availableWallets());
    setDeployment(loadDeployment());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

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

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <p className="text-sm tracking-[0.2em] text-copper uppercase">Cardano Preprod</p>
          <h1 className="font-[family-name:var(--font-geist-mono)] text-4xl">
            Subscription Vault
          </h1>
          <p className="mt-2 max-w-xl text-muted">
            Prepaid billing with CIP-68 membership cards. Cycle length is 10 minutes
            and the base fee is 10 ADA.
          </p>
        </div>
        <nav className="flex gap-3 text-sm">
          <Link className={mode === "subscriber" ? "text-copper" : "text-muted"} href="/">
            Subscriber
          </Link>
          <Link className={mode === "provider" ? "text-copper" : "text-muted"} href="/provider">
            Provider
          </Link>
        </nav>
      </header>

      <section className="mb-6 grid gap-4 md:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-3xl border border-line bg-panel p-5">
          <h2 className="mb-3 text-lg">Wallet</h2>
          <div className="flex flex-wrap gap-2">
            {wallets.map((w) => (
              <button
                key={w.name}
                className="rounded-full border border-line px-4 py-2 text-sm"
                onClick={async () => {
                  const enabled = await enableWallet(w.name);
                  setWallet(enabled);
                  setAddress(await enabled.getChangeAddress());
                }}
              >
                {w.name}
              </button>
            ))}
          </div>
          <p className="mt-3 break-all text-xs text-muted">
            {address || "Connect a CIP-30 wallet on Preprod."}
          </p>
        </div>
        <div className="rounded-3xl border border-line bg-panel p-5">
          <h2 className="mb-3 text-lg">Protocol</h2>
          <p className="text-sm text-muted">
            Next member: {nextIndex ? `#${nextIndex}` : "not initialized"}
          </p>
          {deployment && (
            <p className="mt-2 break-all text-xs text-muted">
              Policy {deployment.policyId}
              <br />
              Script {deployment.scriptAddress}
            </p>
          )}
          {mode === "provider" && (
            <button
              disabled={!wallet || busy || !providerAddress}
              className="mt-3 rounded-full bg-ink px-4 py-2 text-sm text-paper disabled:opacity-40"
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
          <textarea
            className="mt-3 h-20 w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs"
            placeholder="Paste deployment JSON to reuse an initialized registry"
            value={deploymentDraft}
            onChange={(e) => setDeploymentDraft(e.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className="rounded-full border border-line px-3 py-1 text-xs"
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
              className="rounded-full border border-line px-3 py-1 text-xs"
              onClick={() => {
                try {
                  const parsed = JSON.parse(deploymentDraft) as Deployment;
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
        </div>
      </section>

      {mode === "subscriber" && (
        <section className="mb-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-3xl border border-line bg-panel p-5">
            <h2 className="mb-3 text-lg">Subscribe</h2>
            <label className="text-sm text-muted">Prepaid ADA locked in the vault</label>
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
          <div className="rounded-3xl border border-line bg-panel p-5">
            <h2 className="mb-3 text-lg">Top up by member number</h2>
            <input
              className="w-full rounded-xl border border-line bg-paper px-3 py-2"
              placeholder="Member #1"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <input
              className="mt-2 w-full rounded-xl border border-line bg-paper px-3 py-2"
              value={topupAda}
              onChange={(e) => setTopupAda(e.target.value)}
            />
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
        {(mode === "subscriber" ? mine : vaults).map((vault) => (
          <article
            key={`${vault.txHash}#${vault.outputIndex}`}
            className="grid gap-4 rounded-3xl border border-line bg-panel p-5 md:grid-cols-[220px_1fr]"
          >
            <div className={`rounded-2xl p-4 text-white tier-${vault.tier.toLowerCase()}`}>
              <p className="text-xs uppercase tracking-[0.2em]">CIP-68</p>
              <p className="mt-6 font-[family-name:var(--font-geist-mono)] text-3xl">
                #{vault.memberIndex}
              </p>
              <p className="mt-2">{vault.tier}</p>
            </div>
            <div>
              <p className="text-sm text-muted">
                Periods paid: {vault.periodsPaid} · Vault {ada(vault.lovelace)} ADA
              </p>
              <p className="mt-1 text-sm">
                Next charge in {countdown(vault.nextChargeMs, now)} · {vault.status}
                {" · "}
                next fee {ada(feeForNextPeriod(vault.periodsPaid))} ADA
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {mode === "subscriber" && (
                  <>
                    <button
                      disabled={!wallet || busy}
                      className="rounded-full border border-line px-4 py-2 text-sm"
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
                      className="rounded-full border border-line px-4 py-2 text-sm"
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
          className="mt-6 self-start rounded-full bg-copper px-5 py-3 text-white disabled:opacity-40"
          onClick={() =>
            wallet &&
            deployment &&
            run(() => batchCollect(wallet, deployment, dueFunded.slice(0, 3)))
          }
        >
          Batch collect {Math.min(3, dueFunded.length)} due vaults
        </button>
      )}

      {busy && <p className="mt-6 text-sm text-muted">Waiting for wallet / chain...</p>}
      {error && <p className="mt-6 text-sm text-red-700">{error}</p>}
      {txHash && (
        <p className="mt-6 break-all text-sm">
          TxHash:{" "}
          <a
            className="text-copper underline"
            href={`https://preprod.cardanoscan.io/transaction/${txHash}`}
            target="_blank"
          >
            {txHash}
          </a>
        </p>
      )}
    </div>
  );
}
