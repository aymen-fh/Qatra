# Edge vs cloud benchmarks (spec §5.3)

Same script, same seeded test sets, two machines: `ml/benchmarks/run_benchmark.py --location edge|cloud --out result.json`, then import with `python -m app.cli_benchmark --file result.json` or `POST /security/benchmarks`. Charts: Security → IDS model (`/security/benchmarks?purpose=ids`), Admin → AI model (`/admin/benchmarks?purpose=irrigation`). CSV: `/security/benchmarks/export?purpose=ids`.
Metrics: latency p50/p95 per single request, accuracy, macro-F1, CPU % (process time / wall time of the run), peak RSS MB. Energy: not measured.

## Honest status
Only a **laptop run** has been made (stand-in for the cloud server): HTTP detector p50 ≈ 0.10 ms, flow detector ≈ 0.03 ms, irrigation RF ≈ 29 ms per prediction (sklearn single-row overhead). **No Banana Pi result exists**: run the script on the board and import it; until then the dashboards show a notice that edge data is missing. Never quote the laptop numbers as the "cloud" result in the thesis without naming the machine (stored in the row notes). Accuracy values come from synthetic data.
