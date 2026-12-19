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

Fill these hashes after running the demo on Preprod.

| Step | TxHash |
| --- | --- |
| Initialize registry | |
| Subscribe member #1 | |
| Subscribe member #2 | |
| Subscribe member #3 | |
| Top up | |
| Charge on time | |
| Charge after a missed window | |
| Batch collect 3 vaults | |
| Cancel | |

Explorer: `https://preprod.cardanoscan.io/transaction/<txhash>`

## Design notes

- The validator is parameterized by a one-shot seed UTxO, provider address, period, and base fee.
- Vault addresses use the script itself as the stake credential so Batch Collect can withdraw zero ADA from that reward account.
- Membership indices increase sequentially from the registry thread token `VaultThread`.
- CIP-68 metadata stores name, tier, periods paid, next charge time, and discount percent.
