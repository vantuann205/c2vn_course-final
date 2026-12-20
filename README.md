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

`aiken check` covers 46 unit tests (0 warnings expected), including subscribe, late charge, fake-NFT cancel, stolen cancel payout, cancel token theft, registry lock, missing seed, underfunded mint, token conservation, nonzero withdraw, and Double Satisfaction.

Off-chain protocol tests:

```bash
cd frontend
npm test
```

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

Live dApp: [https://c2vn-course-final.pages.dev](https://c2vn-course-final.pages.dev).

## How to use

1. Connect the provider wallet and click **Initialize registry**.
2. Copy the deployment JSON if the subscriber uses another browser profile.
3. Connect a subscriber wallet, subscribe with prepaid ADA, and confirm the CIP-68 card.
4. Top up by member number if the vault needs more ADA.
5. Wait until the 10-minute countdown reaches zero.
6. On the provider page, **Charge** one due vault, or **Batch collect** every due-funded vault.
7. Cancel from the subscriber page while the wallet still holds the user NFT.

Charge and batch transactions require the provider payment key as a required signer.

## Preprod transactions

These hashes were recorded on Cardano Preprod with the current validator.

| Field | Value |
| --- | --- |
| Compiled policy hash | `ce0bfccb7f7ff8537ea09b687a98a60c42560bd5edfcd8f09dc51938` |
| Policy ID | `3630e7e1da2b33d52ee5dd4f31034cf5b62a72254626afbb93f65136` |
| Script address | `addr_test1xqmrpelpmg4n84fwuhw57vgrfn6mv2njy4rzdtamj0m9zd3kxrn7rk3tx02jaewafucsxn84kc48yf2xy6hmhylk2ymqee6kka` |

| Step | TxHash |
| --- | --- |
| Initialize registry | `0e8ec28ae26bd40e23b294fec6e8e349a1386c800016182da74b82d4754c3221` |
| Register script stake | `313415e2c168a69d0397c07294eb4005a4f5adb017876bc7da0bc317a3446162` |
| Subscribe member #1 | `b04c376db438a315e89f6d977269e325444ce1f565509e82f8a94b541a080667` |
| Subscribe member #2 | `5801afc0974b6dbfeec7b76c950fd573fa4c5233eea3e191849da12618280cd4` |
| Subscribe member #3 | `0598f96ac775869e41373527ebc7ef69ad35287c79dd6239dafd7102926651f2` |
| Top up | `d940b6ac5fdff8e3e67fc0eeebb73b40acf2697510b26b6f6e850434aa185d3d` |
| Batch collect 3 vaults | `ebad0efac810e5f5d4b3137f5d2b238abb4734dd20f10de92dddf1cff223a722` |
| Charge on time | `3d1e2c944648f7bdea4694803af6bcffca946c7beae4f338249385d6755866c1` |
| Charge after a missed window | `6bcb3195056107b5da639a6f4b8c94f2d72050cf8e9dfcbe8459209f65a9d139` |
| Cancel | `1ae0e1b5080793fbeef7def75ccf2844c5ad6fdce1b5929bcf0723637b6dc592` |

Explorer: `https://preprod.cardanoscan.io/transaction/<txhash>`

| Step | Fee (ADA) | ExUnits (mem / steps) |
| --- | --- | --- |
| Initialize registry | 0.515799 | mint 207496 / 66035338 |
| Register script stake | 0.171001 | none |
| Subscribe member #1 | 0.640886 | spend 397156 / 139316907; mint 1006965 / 343944178 |
| Subscribe member #2 | 0.630235 | spend 397156 / 139316907; mint 930411 / 323385694 |
| Subscribe member #3 | 0.629003 | spend 385474 / 131584476; mint 930411 / 323385694 |
| Top up | 0.540398 | spend 413037 / 143255946 |
| Batch collect 3 vaults | 1.366727 | spend 791368 / 273577261; spend 808198 / 284915241; spend 836710 / 303985651; reward 7000000 / 3000000000 |
| Charge on time | 0.572253 | spend 792465 / 266160156 |
| Charge after a missed window | 0.571637 | spend 786624 / 262293940 |
| Cancel | 0.558691 | spend 510630 / 163875781; mint 215055 / 60390802 |

The on-time charge ran on member #1 after Batch Collect, so that charge used the Silver fee for period 3. The late charge ran after a full missed period and slid `next_charge_ms` from the transaction lower bound.

## Design notes

- The validator is parameterized by a one-shot seed UTxO, provider address, period, and base fee.
- Init locks the `VaultThread` registry at the script payment address with the script stake credential. MintMember refuses a registry that sits on a wallet address.
- MintMember requires the vault to hold at least min-UTxO plus the next period fee so the first charge cannot strand the UTxO.
- Vault addresses use the script itself as the stake credential so Batch Collect can withdraw zero ADA from that reward account. The stake credential is registered once before the first withdrawal. Withdraw must be exactly 0 ADA from that script credential.
- Membership indices increase sequentially from the registry thread token `VaultThread`.
- CIP-68 metadata stores name, tier, periods paid, next charge time, and discount percent.
- Top-up, Charge, and Batch Collect keep every native asset on the continuing vault. Only lovelace may change.
- Cancel burns both CIP-68 tokens and returns the remaining vault ADA, plus any extra vault tokens, to the wallet that holds the unique user NFT.
- Charge and Batch Collect reject Double Satisfaction: a single Charge may spend only one vault, and Batch Collect must pay the summed discounted fees. BatchCharge re-checks the same fee, deadline, and min-UTxO rules as Charge.
- Tight validity windows fail closed (`False`) instead of crashing the script. Unused script purposes fail. Stake registration is the only certificate the publish handler accepts.

## Security checks covered by tests

- Early charge, missing provider signature, and wrong Silver discount
- Late charge sliding the next deadline from the transaction lower bound
- Charge with a validity window longer than 180 seconds
- Cancel without the user NFT, with a fake NFT, with a stolen payout, with no payout, or with leftover vault tokens stolen
- Registry minted without the seed UTxO or to a wallet address
- Subscribe vault funded below min-UTxO plus the next fee
- Token theft during top-up or charge
- Policy mint during charge
- Charge Double Satisfaction across two vaults
- Batch Collect mixed Bronze/Silver fees, underpayment, and nonzero withdrawal
- Validity windows that are unbounded or longer than 180 seconds
