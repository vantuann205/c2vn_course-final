use subscription/protocol.{
  discount_bps, fee_for_next_period, reference_name, tier_for_periods, user_name,
  user_name_of,
}

const base_fee: Int = 10_000_000

test fee_bronze_period_2() {
  fee_for_next_period(1, base_fee) == 10_000_000
}

test fee_silver_period_3() {
  fee_for_next_period(2, base_fee) == 9_000_000
}

test fee_silver_period_5() {
  fee_for_next_period(4, base_fee) == 9_000_000
}

test fee_gold_period_6() {
  fee_for_next_period(5, base_fee) == 8_000_000
}

test fee_gold_later() {
  fee_for_next_period(12, base_fee) == 8_000_000
}

test tier_bronze() {
  tier_for_periods(1) == "Bronze" && tier_for_periods(2) == "Bronze"
}

test tier_silver() {
  tier_for_periods(3) == "Silver" && tier_for_periods(5) == "Silver"
}

test tier_gold() {
  tier_for_periods(6) == "Gold"
}

test discount_table() {
  discount_bps(1) == 0 && discount_bps(3) == 10 && discount_bps(6) == 20
}

test cip68_names_match() {
  user_name_of(reference_name(7)) == user_name(7)
}

test fee_never_exceeds_base_across_tiers() {
  fee_for_next_period(0, base_fee) <= base_fee && fee_for_next_period(
    1,
    base_fee,
  ) <= base_fee && fee_for_next_period(2, base_fee) <= base_fee && fee_for_next_period(
    5,
    base_fee,
  ) <= base_fee && fee_for_next_period(20, base_fee) <= base_fee
}

test discount_is_monotonic() {
  fee_for_next_period(1, base_fee) >= fee_for_next_period(2, base_fee) && fee_for_next_period(
    2,
    base_fee,
  ) >= fee_for_next_period(5, base_fee)
}
