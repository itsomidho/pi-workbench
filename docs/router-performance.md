# Router policy performance

The router loads and validates one capability policy snapshot per physical routing
request, including retries and sticky continuations. Filtering and scoring reuse
that snapshot. Advisor selection also gets one fresh snapshot per invocation.
There is no cross-request cache: edits, missing files, and validation/read failures
are evaluated again on the next request. Ranking, inline model metadata precedence,
stage restrictions, overrides, and failed-candidate quarantine remain unchanged.

## Workbench commands

| Command | Purpose |
| --- | --- |
| `piw model-capabilities validate [path]` | Validate a policy without provider requests. |
| `/router-status` | Inspect the effective role and historical physical response model; not a latency benchmark. |

The benchmark below is a standalone developer script, not a Workbench CLI subcommand.

## Reproduce

```bash
node scripts/router-benchmark.mjs
# Optional: run exactly the same benchmark against another source checkout.
node scripts/router-benchmark.mjs /path/to/baseline-checkout
```

The script uses disposable synthetic policies and models; it never contacts a
provider, reads private policies, or changes saved settings. It measures user-request
selection with all synthetic models eligible, no stage allowlist, and equal model
scores. It asserts stable selection, counts policy reads, and prints JSON with
p50, p95, and maximum elapsed times. Each case has two warmups and 12 timed samples.
This is not a CI timing threshold.

## Measured comparison

Baseline: commit `3e9c61d` (v0.5.33), before request-scoped snapshot reuse.
Both runs used the same script on Node v22.21.1, Linux x64, Intel Core i5-1235U.
The OS cache was warm; timings include synchronous policy I/O, parsing, validation,
filtering and scoring, but exclude module/process startup and provider requests.

| Synthetic models | Baseline p50 | Optimized p50 | Policy reads before → after |
| ---: | ---: | ---: | ---: |
| 6 | 2.198 ms | 0.518 ms | 26 → 1 |
| 100 | 109.525 ms | 1.171 ms | 402 → 1 |
| 500 | 2992.950 ms | 3.784 ms | 2002 → 1 |

The baseline repeatedly validated the whole policy for each candidate, making
policy processing roughly quadratic when policy and eligible-candidate counts grow
together. Reusing a snapshot removes that repeated work. Ranking still sorts the
eligible candidates. These synthetic results do not predict end-to-end model
latency, fallback provider availability, or cold-disk performance.

Regression tests in `scripts/model-router.test.mjs` assert one policy read across
user, continuation, retry, and Advisor paths; consistent within-request selection;
reloading and rejection after policy changes; and existing fail-closed behavior.
Real-Pi fallback and exhaustion coverage remains in
`scripts/router-runtime-integration.test.mjs`.
