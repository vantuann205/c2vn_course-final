use aiken/interval
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Withdraw,
}
use cardano/transaction as tx
use subscription
use subscription/protocol.{
  BatchCharge, BatchCollect, BurnMember, Cancel, Charge, Init, MintAction,
  MintMember, RegistryDatum, SpendAction, TopUp, reference_name, thread_name,
  user_name, vault_datum,
}

const seed: OutputReference =
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000001",
    output_index: 0,
  }

const provider_pkh: ByteArray =
  #"11111111111111111111111111111111111111111111111111111111"

const user_pkh: ByteArray =
  #"33333333333333333333333333333333333333333333333333333333"

const policy: ByteArray =
  #"22222222222222222222222222222222222222222222222222222222"

const period_ms: Int = 600_000

const base_fee: Int = 10_000_000

fn provider() -> Address {
  Address {
    payment_credential: VerificationKey(provider_pkh),
    stake_credential: None,
  }
}

fn user() -> Address {
  Address {
    payment_credential: VerificationKey(user_pkh),
    stake_credential: None,
  }
}

fn script_addr() -> Address {
  Address {
    payment_credential: Script(policy),
    stake_credential: Some(Inline(Script(policy))),
  }
}

fn vault_output(lovelace: Int, periods: Int, deadline: Int) -> Output {
  Output {
    address: script_addr(),
    value: assets.from_lovelace(lovelace)
      |> assets.add(policy, reference_name(1), 1),
    datum: InlineDatum(vault_datum(1, periods, deadline)),
    reference_script: None,
  }
}

fn vault_input(lovelace: Int, periods: Int, deadline: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000aa",
      output_index: 0,
    },
    output: vault_output(lovelace, periods, deadline),
  }
}

fn spend_vault(
  datum_periods: Int,
  datum_deadline: Int,
  redeemer: SpendAction,
  body: tx.Transaction,
  out_ref: OutputReference,
) -> Bool {
  let datum: Data = vault_datum(1, datum_periods, datum_deadline)
  subscription.subscription.spend(
    seed,
    provider(),
    period_ms,
    base_fee,
    Some(datum),
    redeemer,
    out_ref,
    body,
  )
}

test topup_happy_path() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input],
    outputs: [vault_output(25_000_000, 1, 1_000_000)],
  }
  spend_vault(1, 1_000_000, TopUp, body, input.output_reference)
}

test topup_rejects_datum_rewrite() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input],
    outputs: [vault_output(25_000_000, 2, 1_000_000)],
  }
  !spend_vault(1, 1_000_000, TopUp, body, input.output_reference)
}

test charge_happy_path_bronze() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  spend_vault(1, 1_500_000, Charge, body, input.output_reference)
}

test charge_rejects_early() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 3_000_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  !spend_vault(1, 3_000_000, Charge, body, input.output_reference)
}

test charge_rejects_wrong_discount() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 2, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 3, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  !spend_vault(2, 1_500_000, Charge, body, input.output_reference)
}

test charge_rejects_unsigned_provider() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
  }
  !spend_vault(1, 1_500_000, Charge, body, input.output_reference)
}

test cancel_rejects_missing_user_nft() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  !spend_vault(1, 1_000_000, Cancel, body, input.output_reference)
}

test batch_charge_requires_withdraw() {
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input],
    outputs: [vault_output(20_000_000, 2, 2_600_000)],
  }
  !spend_vault(1, 1_500_000, BatchCharge, body, input.output_reference)
}

fn user_nft_input(index: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000bb",
      output_index: 0,
    },
    output: Output {
      address: user(),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(policy, user_name(index), 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn mint_policy(redeemer: MintAction, body: tx.Transaction) -> Bool {
  subscription.subscription.mint(
    seed,
    provider(),
    period_ms,
    base_fee,
    redeemer,
    policy,
    body,
  )
}

fn registry_output(next_index: Int) -> Output {
  Output {
    address: script_addr(),
    value: assets.from_lovelace(5_000_000) |> assets.add(policy, thread_name, 1),
    datum: InlineDatum(RegistryDatum { next_index }),
    reference_script: None,
  }
}

test charge_happy_path_late_slides_deadline() {
  let now = 4_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  spend_vault(1, 1_500_000, Charge, body, input.output_reference)
}

test cancel_happy_path_returns_ada() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let holder = user_nft_input(1)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input, holder],
    outputs: [
      Output {
        address: user(),
        value: assets.from_lovelace(20_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  spend_vault(1, 1_000_000, Cancel, body, input.output_reference)
}

test cancel_rejects_fake_user_nft() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let fake = user_nft_input(99)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input, fake],
    outputs: [
      Output {
        address: user(),
        value: assets.from_lovelace(20_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  !spend_vault(1, 1_000_000, Cancel, body, input.output_reference)
}

test cancel_rejects_stolen_payout() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let holder = user_nft_input(1)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input, holder],
    outputs: [
      Output {
        address: provider(),
        value: assets.from_lovelace(20_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  !spend_vault(1, 1_000_000, Cancel, body, input.output_reference)
}

test mint_init_happy_path() {
  let seed_in = Input {
    output_reference: seed,
    output: Output {
      address: user(),
      value: assets.from_lovelace(10_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    inputs: [seed_in],
    outputs: [registry_output(1)],
    mint: assets.zero |> assets.add(policy, thread_name, 1),
  }
  mint_policy(Init, body)
}

test mint_member_happy_path() {
  let now = 2_000_000
  let registry_in = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000dd",
      output_index: 0,
    },
    output: registry_output(1),
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [registry_in],
    outputs: [
      vault_output(15_000_000, 1, now + period_ms),
      registry_output(2),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), 1)
      |> assets.add(policy, user_name(1), 1),
  }
  mint_policy(MintMember, body)
}

test mint_member_rejects_skipped_index() {
  let now = 2_000_000
  let registry_in = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000dd",
      output_index: 0,
    },
    output: registry_output(1),
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [registry_in],
    outputs: [
      Output {
        address: script_addr(),
        value: assets.from_lovelace(15_000_000)
          |> assets.add(policy, reference_name(2), 1),
        datum: InlineDatum(vault_datum(2, 1, now + period_ms)),
        reference_script: None,
      },
      registry_output(2),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(2), 1)
      |> assets.add(policy, user_name(2), 1),
  }
  !mint_policy(MintMember, body)
}

test charge_rejects_double_satisfaction() {
  let now = 2_000_000
  let first = vault_input(30_000_000, 1, 1_500_000)
  let second = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000cc",
      output_index: 0,
    },
    output: Output {
      address: script_addr(),
      value: assets.from_lovelace(30_000_000)
        |> assets.add(policy, reference_name(2), 1),
      datum: InlineDatum(vault_datum(2, 1, 1_500_000)),
      reference_script: None,
    },
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [first, second],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: script_addr(),
        value: assets.from_lovelace(20_000_000)
          |> assets.add(policy, reference_name(2), 1),
        datum: InlineDatum(vault_datum(2, 2, now + period_ms)),
        reference_script: None,
      },
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  !spend_vault(1, 1_500_000, Charge, body, first.output_reference)
}

fn batch_body(provider_paid: Int) -> tx.Transaction {
  let now = 2_000_000
  let bronze = vault_input(30_000_000, 1, 1_500_000)
  let silver = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000cc",
      output_index: 0,
    },
    output: Output {
      address: script_addr(),
      value: assets.from_lovelace(30_000_000)
        |> assets.add(policy, reference_name(2), 1),
      datum: InlineDatum(vault_datum(2, 2, 1_500_000)),
      reference_script: None,
    },
  }
  let spend_redeemer: Data = BatchCharge
  let withdraw_redeemer: Data = BatchCollect
  tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [bronze, silver],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: script_addr(),
        value: assets.from_lovelace(21_000_000)
          |> assets.add(policy, reference_name(2), 1),
        datum: InlineDatum(vault_datum(2, 3, now + period_ms)),
        reference_script: None,
      },
      Output {
        address: provider(),
        value: assets.from_lovelace(provider_paid),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
    withdrawals: [Pair(Script(policy), 0)],
    redeemers: [
      Pair(Spend(bronze.output_reference), spend_redeemer),
      Pair(Spend(silver.output_reference), spend_redeemer),
      Pair(Withdraw(Script(policy)), withdraw_redeemer),
    ],
  }
}

test batch_collect_happy_path_mixed_tiers() {
  subscription.subscription.withdraw(
    seed,
    provider(),
    period_ms,
    base_fee,
    BatchCollect,
    Script(policy),
    batch_body(19_000_000),
  )
}

test batch_collect_rejects_double_satisfaction() {
  !subscription.subscription.withdraw(
    seed,
    provider(),
    period_ms,
    base_fee,
    BatchCollect,
    Script(policy),
    batch_body(10_000_000),
  )
}

test burn_member_happy_path() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let holder = user_nft_input(1)
  let body = tx.Transaction {
    ..tx.placeholder,
    inputs: [input, holder],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  mint_policy(BurnMember, body)
}

test mint_init_rejects_missing_seed() {
  let body = tx.Transaction {
    ..tx.placeholder,
    inputs: [],
    outputs: [registry_output(1)],
    mint: assets.zero |> assets.add(policy, thread_name, 1),
  }
  !mint_policy(Init, body)
}

test mint_member_rejects_underfunded_vault() {
  let now = 2_000_000
  let registry_in = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000dd",
      output_index: 0,
    },
    output: registry_output(1),
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [registry_in],
    outputs: [
      vault_output(5_000_000, 1, now + period_ms),
      registry_output(2),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), 1)
      |> assets.add(policy, user_name(1), 1),
  }
  !mint_policy(MintMember, body)
}

test charge_rejects_wide_window() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 180_001),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  !spend_vault(1, 1_500_000, Charge, body, input.output_reference)
}

test cancel_rejects_token_theft() {
  let extra_name = #"deadbeef"
  let input = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000aa",
      output_index: 0,
    },
    output: Output {
      address: script_addr(),
      value: assets.from_lovelace(20_000_000)
        |> assets.add(policy, reference_name(1), 1)
        |> assets.add(policy, extra_name, 1),
      datum: InlineDatum(vault_datum(1, 1, 1_000_000)),
      reference_script: None,
    },
  }
  let holder = user_nft_input(1)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input, holder],
    outputs: [
      Output {
        address: user(),
        value: assets.from_lovelace(20_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  !spend_vault(1, 1_000_000, Cancel, body, input.output_reference)
}

test batch_collect_rejects_nonzero_withdraw() {
  let body = tx.Transaction {
    ..batch_body(19_000_000),
    withdrawals: [Pair(Script(policy), 1)],
  }
  !subscription.subscription.withdraw(
    seed,
    provider(),
    period_ms,
    base_fee,
    BatchCollect,
    Script(policy),
    body,
  )
}

test mint_init_rejects_registry_off_script() {
  let seed_in = Input {
    output_reference: seed,
    output: Output {
      address: user(),
      value: assets.from_lovelace(10_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    inputs: [seed_in],
    outputs: [
      Output {
        address: user(),
        value: assets.from_lovelace(5_000_000)
          |> assets.add(policy, thread_name, 1),
        datum: InlineDatum(RegistryDatum { next_index: 1 }),
        reference_script: None,
      },
    ],
    mint: assets.zero |> assets.add(policy, thread_name, 1),
  }
  !mint_policy(Init, body)
}

test topup_rejects_token_theft() {
  let extra_name = #"deadbeef"
  let input = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000aa",
      output_index: 0,
    },
    output: Output {
      address: script_addr(),
      value: assets.from_lovelace(20_000_000)
        |> assets.add(policy, reference_name(1), 1)
        |> assets.add(policy, extra_name, 1),
      datum: InlineDatum(vault_datum(1, 1, 1_000_000)),
      reference_script: None,
    },
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input],
    outputs: [vault_output(25_000_000, 1, 1_000_000)],
  }
  !spend_vault(1, 1_000_000, TopUp, body, input.output_reference)
}

test charge_rejects_token_theft() {
  let now = 2_000_000
  let extra_name = #"deadbeef"
  let input = Input {
    output_reference: OutputReference {
      transaction_id: #"00000000000000000000000000000000000000000000000000000000000000aa",
      output_index: 0,
    },
    output: Output {
      address: script_addr(),
      value: assets.from_lovelace(30_000_000)
        |> assets.add(policy, reference_name(1), 1)
        |> assets.add(policy, extra_name, 1),
      datum: InlineDatum(vault_datum(1, 1, 1_500_000)),
      reference_script: None,
    },
  }
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
  }
  !spend_vault(1, 1_500_000, Charge, body, input.output_reference)
}

test charge_rejects_policy_mint() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
    mint: assets.zero |> assets.add(policy, user_name(1), 1),
  }
  !spend_vault(1, 1_500_000, Charge, body, input.output_reference)
}

test batch_charge_happy_path_with_withdraw() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(20_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
    withdrawals: [Pair(Script(policy), 0)],
  }
  spend_vault(1, 1_500_000, BatchCharge, body, input.output_reference)
}

test batch_charge_rejects_underpay() {
  let now = 2_000_000
  let input = vault_input(30_000_000, 1, 1_500_000)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(now, now + 60_000),
    inputs: [input],
    outputs: [
      vault_output(25_000_000, 2, now + period_ms),
      Output {
        address: provider(),
        value: assets.from_lovelace(base_fee),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    extra_signatories: [provider_pkh],
    withdrawals: [Pair(Script(policy), 0)],
  }
  !spend_vault(1, 1_500_000, BatchCharge, body, input.output_reference)
}

test cancel_rejects_missing_payout() {
  let input = vault_input(20_000_000, 1, 1_000_000)
  let holder = user_nft_input(1)
  let body = tx.Transaction {
    ..tx.placeholder,
    validity_range: interval.between(2_000_000, 2_060_000),
    inputs: [input, holder],
    mint: assets.zero
      |> assets.add(policy, reference_name(1), -1)
      |> assets.add(policy, user_name(1), -1),
  }
  !spend_vault(1, 1_000_000, Cancel, body, input.output_reference)
}
