// Prints one comparison table from result files: node scripts/bench/summary.mjs a.json [b.json ...]
// "right use" = used Telegraph exactly when the objective expects it. Quality is judged by reading answers.
import { readFileSync } from "node:fs";

const rows = process.argv.slice(2).flatMap((f) => {
  const j = JSON.parse(readFileSync(f, "utf8"));
  return j.results.map((r) => ({ ...r, model: r.model ?? j.models?.[0] ?? j.model, run: j.label || f.split(/[\\/]/).pop() }));
});
const groups = Map.groupBy(rows, (r) => `${r.run} | ${r.model} | ${r.config}`);
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "-");
console.log("run | model | config | n | right use | ok on failure | leaks | $ model | s total | tool calls");
for (const [k, g] of groups) {
  const failed = g.filter((r) => r.tgFailed);
  console.log([k, g.length, pct(g.filter((r) => r.usedTelegraph === r.expectTelegraph).length, g.length),
    failed.length ? `${failed.filter((r) => r.recovered).length}/${failed.length}` : "-", g.filter((r) => r.leaked).length,
    g.reduce((s, r) => s + r.costUsd, 0).toFixed(2), Math.round(g.reduce((s, r) => s + r.durationMs, 0) / 1000),
    g.reduce((s, r) => s + r.toolCalls, 0)].join(" | "));
}
