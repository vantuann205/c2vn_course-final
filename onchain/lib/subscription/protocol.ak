use aiken/collection/list
use aiken/interval.{Finite, Interval}
use aiken/primitive/bytearray
use aiken/primitive/int
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId, Value, lovelace_of, quantity_of}
use cardano/transaction.{InlineDatum, Output}

/// CIP-68 label prefixes (4 bytes).
pub const prefix_100: ByteArray = #"000643b0"

pub const prefix_222: ByteArray = #"000de140"

/// State-thread token that tracks the next membership serial.
pub const thread_name: AssetName = "VaultThread"

/// Tight validity window so `next_charge_ms` cannot be pushed far ahead.
pub const max_validity_span_ms: Int = 180_000

/// Conservative continuing-output floor (min-UTxO plus a safety buffer).
pub const min_vault_lovelace: Int = 3_000_000

pub type RegistryDatum {
  next_index: Int,
}

pub type VaultExtra {
  member_index: Int,
  periods_paid: Int,
  next_charge_ms: Int,
}

/// CIP-68 reference datum stored on the vault UTxO together with prepaid ADA.
pub type Cip68Vault {
  metadata: Pairs<ByteArray, ByteArray>,
  version: Int,
  extra: VaultExtra,
}

pub type MintAction {
  Init
  MintMember
  BurnMember
}

pub type SpendAction {
  AdvanceRegistry
  TopUp
  Charge
  Cancel
  BatchCharge
}

pub type WithdrawAction {
  BatchCollect
}

pub fn fee_for_next_period(periods_paid: Int, base_fee: Int) -> Int {
  let next = periods_paid + 1
  if next <= 2 {
    base_fee
  } else if next <= 5 {
    base_fee * 9 / 10
  } else {
    base_fee * 8 / 10
  }
}

pub fn tier_for_periods(periods_paid: Int) -> ByteArray {
  if periods_paid <= 2 {
    "Bronze"
  } else if periods_paid <= 5 {
    "Silver"
  } else {
    "Gold"
  }
}

pub fn discount_bps(periods_paid: Int) -> Int {
  if periods_paid <= 2 {
    0
  } else if periods_paid <= 5 {
    10
  } else {
    20
  }
}

pub fn member_suffix(index: Int) -> ByteArray {
  bytearray.from_string(int.to_string(index))
}

pub fn reference_name(index: Int) -> AssetName {
  bytearray.concat(prefix_100, member_suffix(index))
}

pub fn user_name(index: Int) -> AssetName {
  bytearray.concat(prefix_222, member_suffix(index))
}

pub fn user_name_of(reference: AssetName) -> AssetName {
  bytearray.concat(prefix_222, bytearray.drop(reference, 4))
}

pub fn finite_bounds(range: Interval) -> Option<(Int, Int)> {
  when (range.lower_bound.bound_type, range.upper_bound.bound_type) is {
    (Finite(lo), Finite(hi)) -> Some((lo, hi))
    _ -> None
  }
}

pub fn tight_window(range: Interval) -> Option<(Int, Int)> {
  when finite_bounds(range) is {
    Some((lo, hi)) ->
      if hi >= lo && hi - lo <= max_validity_span_ms {
        Some((lo, hi))
      } else {
        None
      }
    None -> None
  }
}

pub fn metadata_pairs(
  index: Int,
  periods_paid: Int,
  next_charge_ms: Int,
) -> Pairs<ByteArray, ByteArray> {
  [
    Pair("name", bytearray.concat("Member #", member_suffix(index))),
    Pair("tier", tier_for_periods(periods_paid)),
    Pair("periods_paid", bytearray.from_string(int.to_string(periods_paid))),
    Pair("next_charge_ms", bytearray.from_string(int.to_string(next_charge_ms))),
    Pair(
      "discount_pct",
      bytearray.from_string(int.to_string(discount_bps(periods_paid))),
    ),
  ]
}

pub fn vault_datum(
  index: Int,
  periods_paid: Int,
  next_charge_ms: Int,
) -> Cip68Vault {
  Cip68Vault {
    metadata: metadata_pairs(index, periods_paid, next_charge_ms),
    version: 1,
    extra: VaultExtra { member_index: index, periods_paid, next_charge_ms },
  }
}

pub fn read_vault_datum(output: Output) -> Cip68Vault {
  expect InlineDatum(raw) = output.datum
  expect datum: Cip68Vault = raw
  datum
}

pub fn read_registry_datum(output: Output) -> RegistryDatum {
  expect InlineDatum(raw) = output.datum
  expect datum: RegistryDatum = raw
  datum
}

pub fn paid_to(outputs: List<Output>, addr: Address) -> Int {
  list.foldl(
    outputs,
    0,
    fn(o, acc) {
      if o.address == addr {
        acc + lovelace_of(o.value)
      } else {
        acc
      }
    },
  )
}

pub fn paid_at_least(outputs: List<Output>, addr: Address, amount: Int) -> Bool {
  paid_to(outputs, addr) >= amount
}

pub fn has_token(
  value: Value,
  policy: PolicyId,
  name: AssetName,
  qty: Int,
) -> Bool {
  quantity_of(value, policy, name) == qty
}

pub fn script_outputs(
  outputs: List<Output>,
  script_addr: Address,
) -> List<Output> {
  list.filter(outputs, fn(o) { o.address == script_addr })
}
