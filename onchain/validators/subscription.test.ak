use aiken/interval
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, Input, NoDatum, Output, OutputReference}
use cardano/transaction as tx
use subscription
use subscription/protocol.{
  BatchCharge, Cancel, Charge, SpendAction, TopUp, reference_name, user_name,
  vault_datum,
}

const seed: OutputReference =
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000001",
    output_index: 0,
  }

const provider_pkh: ByteArray =
  #"11111111111111111111111111111111111111111111111111111111"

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
