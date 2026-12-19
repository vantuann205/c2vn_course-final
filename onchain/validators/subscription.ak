use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{PolicyId, lovelace_of, quantity_of, tokens}
use cardano/transaction.{
  Output, OutputReference, Spend, Transaction, Withdraw, find_input,
}
use subscription/protocol.{
  AdvanceRegistry, BatchCharge, BatchCollect, BurnMember, Cancel, Charge,
  Cip68Vault, Init, MintAction, MintMember, RegistryDatum, SpendAction, TopUp,
  VaultExtra, WithdrawAction, fee_for_next_period, has_token, min_vault_lovelace,
  paid_at_least, prefix_100, read_registry_datum, read_vault_datum,
  reference_name, thread_name, tight_window, user_name, user_name_of,
  vault_datum,
}

fn own_policy(addr: Address) -> PolicyId {
  expect Script(hash) = addr.payment_credential
  hash
}

fn provider_key(provider: Address) -> ByteArray {
  expect VerificationKey(pkh) = provider.payment_credential
  pkh
}

fn starts_with_100(name: ByteArray) -> Bool {
  bytearray.take(name, 4) == prefix_100
}

fn continues_thread(
  outputs: List<Output>,
  script_addr: Address,
  policy: PolicyId,
  next_index: Int,
) -> Bool {
  expect [out] = list.filter(
    outputs,
    fn(o) {
      o.address == script_addr && has_token(o.value, policy, thread_name, 1)
    },
  )
  read_registry_datum(out) == RegistryDatum { next_index }
}

fn vault_continuation(
  outputs: List<Output>,
  script_addr: Address,
  policy: PolicyId,
  ref_name: ByteArray,
) -> Output {
  expect [out] = list.filter(
    outputs,
    fn(o) {
      o.address == script_addr && has_token(o.value, policy, ref_name, 1)
    },
  )
  out
}

fn charge_ok(
  provider: Address,
  period_ms: Int,
  base_fee: Int,
  policy: PolicyId,
  script_addr: Address,
  own_input: Output,
  tx: Transaction,
) -> Bool {
  expect Some(bounds) = tight_window(tx.validity_range)
  let lo = bounds.1st
  let datum = read_vault_datum(own_input)
  let VaultExtra { member_index, periods_paid, next_charge_ms } = datum.extra
  let ref_name = reference_name(member_index)
  let fee = fee_for_next_period(periods_paid, base_fee)
  let continued = vault_continuation(tx.outputs, script_addr, policy, ref_name)
  let new_datum = read_vault_datum(continued)
  and {
    lo >= next_charge_ms,
    list.has(tx.extra_signatories, provider_key(provider)),
    has_token(own_input.value, policy, ref_name, 1),
    lovelace_of(continued.value) == lovelace_of(own_input.value) - fee,
    lovelace_of(continued.value) >= min_vault_lovelace,
    new_datum == vault_datum(member_index, periods_paid + 1, lo + period_ms),
    paid_at_least(tx.outputs, provider, fee),
    quantity_of(tx.mint, policy, ref_name) == 0,
    quantity_of(tx.mint, policy, user_name(member_index)) == 0,
  }
}

fn batch_withdraw_present(tx: Transaction, policy: PolicyId) -> Bool {
  list.any(tx.withdrawals, fn(pair) { pair.1st == Script(policy) })
}

fn vault_inputs(tx: Transaction, policy: PolicyId) -> List<Output> {
  list.filter_map(
    tx.inputs,
    fn(i) {
      when i.output.address.payment_credential is {
        Script(hash) ->
          if hash == policy && !has_token(
            i.output.value,
            policy,
            thread_name,
            1,
          ) {
            Some(i.output)
          } else {
            None
          }
        VerificationKey(_) -> None
      }
    },
  )
}

validator subscription(
  seed: OutputReference,
  provider: Address,
  period_ms: Int,
  base_fee: Int,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, tx: Transaction) {
    let own = tx.mint |> tokens(policy_id) |> dict.to_pairs
    when redeemer is {
      Init -> {
        expect [Pair(name, qty)] = own
        and {
          name == thread_name,
          qty == 1,
          list.any(tx.inputs, fn(i) { i.output_reference == seed }),
          list.any(
            tx.outputs,
            fn(o) {
              has_token(o.value, policy_id, thread_name, 1) && read_registry_datum(
                o,
              ) == RegistryDatum { next_index: 1 }
            },
          ),
        }
      }
      MintMember -> {
        expect [a, b] = own
        let ref_pair = if starts_with_100(a.1st) {
          a
        } else {
          b
        }
        let usr_pair = if starts_with_100(a.1st) {
          b
        } else {
          a
        }
        expect [registry_in] = list.filter(
          tx.inputs,
          fn(i) { has_token(i.output.value, policy_id, thread_name, 1) },
        )
        let RegistryDatum { next_index } = read_registry_datum(
          registry_in.output,
        )
        let ref_name = reference_name(next_index)
        let usr_name = user_name(next_index)
        expect Some(bounds) = tight_window(tx.validity_range)
        let lo = bounds.1st
        let script_addr = registry_in.output.address
        expect [vault_out] = list.filter(
          tx.outputs,
          fn(o) {
            o.address == script_addr && has_token(
              o.value,
              policy_id,
              ref_name,
              1,
            )
          },
        )
        and {
          ref_pair.1st == ref_name,
          ref_pair.2nd == 1,
          usr_pair.1st == usr_name,
          usr_pair.2nd == 1,
          read_vault_datum(vault_out) == vault_datum(
            next_index,
            1,
            lo + period_ms,
          ),
          paid_at_least(tx.outputs, provider, base_fee),
          lovelace_of(vault_out.value) >= min_vault_lovelace,
        }
      }
      BurnMember -> {
        expect [a, b] = own
        let ref_pair = if starts_with_100(a.1st) {
          a
        } else {
          b
        }
        let usr_pair = if starts_with_100(a.1st) {
          b
        } else {
          a
        }
        and {
          ref_pair.2nd == -1,
          usr_pair.2nd == -1,
          usr_pair.1st == user_name_of(ref_pair.1st),
          list.any(
            tx.inputs,
            fn(i) { has_token(i.output.value, policy_id, ref_pair.1st, 1) },
          ),
          list.any(
            tx.inputs,
            fn(i) { quantity_of(i.output.value, policy_id, usr_pair.1st) == 1 },
          ),
        }
      }
    }
  }

  spend(
    datum_opt: Option<Data>,
    redeemer: SpendAction,
    out_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(own_input) = find_input(tx.inputs, out_ref)
    let script_addr = own_input.output.address
    let policy = own_policy(script_addr)

    when redeemer is {
      AdvanceRegistry -> {
        expect Some(raw) = datum_opt
        expect datum: RegistryDatum = raw
        and {
          has_token(own_input.output.value, policy, thread_name, 1),
          continues_thread(
            tx.outputs,
            script_addr,
            policy,
            datum.next_index + 1,
          ),
          quantity_of(tx.mint, policy, reference_name(datum.next_index)) == 1,
          quantity_of(tx.mint, policy, user_name(datum.next_index)) == 1,
        }
      }
      TopUp -> {
        let datum = read_vault_datum(own_input.output)
        let ref_name = reference_name(datum.extra.member_index)
        let continued = vault_continuation(
          tx.outputs,
          script_addr,
          policy,
          ref_name,
        )
        and {
          has_token(own_input.output.value, policy, ref_name, 1),
          read_vault_datum(continued) == datum,
          lovelace_of(continued.value) > lovelace_of(own_input.output.value),
          quantity_of(tx.mint, policy, ref_name) == 0,
        }
      }
      Charge -> and {
          charge_ok(
            provider,
            period_ms,
            base_fee,
            policy,
            script_addr,
            own_input.output,
            tx,
          ),
          list.length(vault_inputs(tx, policy)) == 1,
        }
      BatchCharge -> {
        let datum = read_vault_datum(own_input.output)
        let ref_name = reference_name(datum.extra.member_index)
        let continued = vault_continuation(
          tx.outputs,
          script_addr,
          policy,
          ref_name,
        )
        and {
          batch_withdraw_present(tx, policy),
          has_token(continued.value, policy, ref_name, 1),
          read_vault_datum(continued).extra.member_index == datum.extra.member_index,
        }
      }
      Cancel -> {
        let datum = read_vault_datum(own_input.output)
        let idx = datum.extra.member_index
        let ref_name = reference_name(idx)
        let usr = user_name(idx)
        and {
          has_token(own_input.output.value, policy, ref_name, 1),
          quantity_of(tx.mint, policy, ref_name) == -1,
          quantity_of(tx.mint, policy, usr) == -1,
          list.any(
            tx.inputs,
            fn(i) { quantity_of(i.output.value, policy, usr) == 1 },
          ),
          list.length(
            list.filter(
              tx.outputs,
              fn(o) {
                o.address == script_addr && has_token(
                  o.value,
                  policy,
                  ref_name,
                  1,
                )
              },
            ),
          ) == 0,
        }
      }
    }
  }

  withdraw(redeemer: WithdrawAction, account: Credential, tx: Transaction) {
    when redeemer is {
      BatchCollect -> {
        expect Script(policy) = account
        expect Some(bounds) = tight_window(tx.validity_range)
        let lo = bounds.1st
        let inputs = vault_inputs(tx, policy)
        let n = list.length(inputs)
        let total_fee = list.foldl(
          inputs,
          0,
          fn(o, acc) {
            let datum = read_vault_datum(o)
            acc + fee_for_next_period(datum.extra.periods_paid, base_fee)
          },
        )
        let each_ok = list.all(
          inputs,
          fn(o) {
            let datum = read_vault_datum(o)
            let VaultExtra { member_index, periods_paid, next_charge_ms } = datum.extra
            let fee = fee_for_next_period(periods_paid, base_fee)
            let ref_name = reference_name(member_index)
            let continued = vault_continuation(
              tx.outputs,
              o.address,
              policy,
              ref_name,
            )
            and {
              lo >= next_charge_ms,
              lovelace_of(continued.value) == lovelace_of(o.value) - fee,
              lovelace_of(continued.value) >= min_vault_lovelace,
              read_vault_datum(continued) == vault_datum(
                member_index,
                periods_paid + 1,
                lo + period_ms,
              ),
            }
          },
        )
        let batch_spends = list.count(
          tx.redeemers,
          fn(pair) {
            when pair.1st is {
              Spend(_) -> {
                expect action: SpendAction = pair.2nd
                action == BatchCharge
              }
              _ -> False
            }
          },
        )
        and {
          n >= 1,
          each_ok,
          batch_spends == n,
          list.has(tx.extra_signatories, provider_key(provider)),
          paid_at_least(tx.outputs, provider, total_fee),
          list.length(
            list.filter(
              tx.outputs,
              fn(o) {
                when o.address.payment_credential is {
                  Script(hash) ->
                    hash == policy && !has_token(
                      o.value,
                      policy,
                      thread_name,
                      1,
                    )
                  VerificationKey(_) -> False
                }
              },
            ),
          ) == n,
          list.any(tx.redeemers, fn(pair) { pair.1st == Withdraw(account) }),
        }
      }
    }
  }

  else(_) {
    True
  }
}
