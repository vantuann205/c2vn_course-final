# Web3 Subscription Vault

Cardano2VN final assessment: prepaid subscriptions with CIP-68 membership cards on Cardano Preprod.

The protocol uses one parameterized Aiken multi-validator for minting, vault spending, and batch collection. Each subscriber locks prepaid ADA in a vault UTxO, receives a CIP-68 user token `(222)`, and the vault keeps the matching reference token `(100)`. The provider charges due vaults, including a withdraw-zero **Batch Collect** of several vaults in one transaction.

## Protocol parameters

| Parameter | Value |
| --- | --- |
| Network | Preprod |
| Billing period | 600,000 ms (10 minutes) |
| Base fee | 10 ADA |
| Bronze | periods 1-2, 10 ADA |
| Silver | periods 3-5, 9 ADA |
| Gold | periods 6+, 8 ADA |
| Validity window | at most 180 seconds |
| Minimum vault balance | 3 ADA |

Late charges slide the next deadline from the transaction lower bound plus one period.

## Repository layout

- `onchain/` Aiken validator, unit tests, and `plutus.json`
- `frontend/` Next.js + MeshJS subscriber and provider UI

## Prerequisites

- Aiken `v1.1.22`
- Node.js 20+
- A CIP-30 wallet on Preprod with tADA
- At least one collateral UTxO of 5 ADA or more

## On-chain checks

```bash
cd onchain
aiken check
aiken build
```

`aiken check` currently covers 21 unit tests.

## Run the dApp

```bash
cd frontend
copy .env.example .env.local
```

Set `NEXT_PUBLIC_PROVIDER_ADDRESS` to the provider Preprod address. If it is empty, the connected wallet address is used.

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) for the subscriber view and [http://localhost:3000/provider](http://localhost:3000/provider) for the provider view.

## Demo flow

1. Connect the provider wallet and click **Initialize registry**.
2. Copy the deployment JSON if the subscriber uses another browser profile.
3. Connect a subscriber wallet, subscribe with prepaid ADA, and confirm the CIP-68 card.
4. Top up by member number if the vault needs more ADA.
5. Wait until the 10-minute countdown reaches zero.
6. On the provider page, **Charge** one due vault, or **Batch collect** up to 3 due-funded vaults.
7. Cancel from the subscriber page while the wallet still holds the user NFT.

Charge and batch transactions require the provider payment key as a required signer.

## Preprod transactions

These hashes are from the Preprod demo. Policy ID: `3d4846e48c8cdb4678e974ce7af290cb728d1185ff2e9b08621aed37`.

| Step | TxHash |
| --- | --- |
| Initialize registry | `0db78642ed0961b80c92b0ef4df00f3d18f24f82a80edaa36f4c54d860fecbd1` |
| Register script stake | `8e4af52662cfc8eede66dd03fb943fefe28884fbe9144a26495320a9c4445cc5` |
| Subscribe member #1 | `5879beec00bf27b31b50d594edf9f59ae72896b8de69ebf98a20f1c565545c3b` |
| Subscribe member #2 | `ec266df2c76b04afc6d1879cac94f5356748f3d3a3243581ad8b533aed690ecf` |
| Subscribe member #3 | `fe460ca8f33859a8a1a7db2229d12ffeb7097d2dbe161b82885408cfd2cfc8bc` |
| Top up | `ba57b7822b6f411deef85a20d509308e74a10462880d4e36068b322c7af60a1d` |
| Batch collect 3 vaults | `9ae6dedeb6798851111833e3181f42870d347a516692512342c06e75106979e7` |
| Charge on time | `885feac62868d7464b857a0f5d735118c6da794bb51527681c12db2ac00620d3` |
| Charge after a missed window | `6bf55fa98e8a6eb666e73e1a15b61aa2110aa02bac7e72527ea66e9f43142eb4` |
| Cancel | `96a1a270057cf477e25e881f07c75dc4d4f7c369222d8bbfc7867eb80acc6f51` |

Explorer: `https://preprod.cardanoscan.io/transaction/<txhash>`

| Step | Fee (ADA) | ExUnits (mem / steps) |
| --- | --- | --- |
| Initialize registry | 0.439263 | mint 121854 / 37876332 |
| Register script stake | 0.171001 | none |
| Subscribe member #1 | 0.530236 | spend 328888 / 111446968; mint 657646 / 224022832 |
| Subscribe member #2 | 0.540659 | spend 334729 / 115313184; mint 720571 / 241333312 |
| Subscribe member #3 | 0.537108 | spend 334729 / 115313184; mint 695053 / 234480484 |
| Top up | 0.462303 | spend 355885 / 117049992 |
| Batch collect 3 vaults | 1.194782 | spend 413623 / 144236737; spend 420157 / 148363620; spend 432532 / 156356718; reward 7000000 / 3000000000 |
| Charge on time | 0.504762 | spend 782731 / 256320765 |
| Charge after a missed window | 0.503618 | spend 788572 / 260186980 |
| Cancel | 0.469233 | spend 348777 / 105727266; mint 192378 / 54374262 |

The on-time charge ran on member #1 after Batch Collect, so that charge used the Silver fee for period 3.

## Design notes

- The validator is parameterized by a one-shot seed UTxO, provider address, period, and base fee.
- Vault addresses use the script itself as the stake credential so Batch Collect can withdraw zero ADA from that reward account. The stake credential is registered once before the first withdrawal.
- Membership indices increase sequentially from the registry thread token `VaultThread`.
- CIP-68 metadata stores name, tier, periods paid, next charge time, and discount percent.
