use aiken/interval
use subscription/protocol.{max_validity_span_ms, tight_window}

test tight_window_accepts_short_range() {
  tight_window(interval.between(1_000, 1_000 + max_validity_span_ms)) == Some(
    (1_000, 1_000 + max_validity_span_ms),
  )
}

test tight_window_rejects_wide_range() {
  tight_window(interval.between(1_000, 1_000 + max_validity_span_ms + 1)) == None
}

test tight_window_rejects_unbounded() {
  tight_window(interval.everything) == None
}
