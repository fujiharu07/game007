// ぷちはじき — CPU 同士の総当たり（1 対 1）で、キャラごとの勝率を集計する
// 使い方: node tests/balance.mjs [1 組あたりの試合数（既定 6。左右を入れ替えて半分ずつ）] [--json 出力先]
// 引き分け（時間切れ・相打ち）は 0.5 勝として数える。属性の相性（×1.2）も効いた状態で回す。
import { writeFileSync } from "node:fs";
import { loadPuchi, runCpuBattle } from "./harness.mjs";

const P = loadPuchi();
const args = process.argv.slice(2);
const games = Number(args.find((a) => /^\d+$/.test(a))) || 6;
const jsonAt = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const chars = P.CHARACTERS;
const rec = new Map(chars.map((c) => [c.id, { w: 0, n: 0, draws: 0, time: 0 }]));
const pair = {}; // pair[a][b] = a の b に対する勝ち点

let seed = 12345;
const t0 = Date.now();
for (let i = 0; i < chars.length; i++) {
  for (let j = i + 1; j < chars.length; j++) {
    const a = chars[i].id;
    const b = chars[j].id;
    for (let g = 0; g < games; g++) {
      const swap = g % 2 === 1;
      const teams = swap ? [[b], [a]] : [[a], [b]];
      const r = runCpuBattle(P, teams, { seeds: [seed++, seed++] });
      const aSide = swap ? 1 : 0;
      const aScore = r.winner === null ? 0.5 : r.winner === aSide ? 1 : 0;
      const ra = rec.get(a);
      const rb = rec.get(b);
      ra.w += aScore;
      rb.w += 1 - aScore;
      ra.n++;
      rb.n++;
      ra.time += r.time;
      rb.time += r.time;
      if (r.winner === null) {
        ra.draws++;
        rb.draws++;
      }
      ((pair[a] ||= {})[b] ||= 0);
      ((pair[b] ||= {})[a] ||= 0);
      pair[a][b] += aScore;
      pair[b][a] += 1 - aScore;
    }
  }
}

const rows = chars
  .map((c) => {
    const r = rec.get(c.id);
    return { id: c.id, name: c.name, element: c.element, rate: r.w / r.n, draws: r.draws, avgTime: r.time / r.n, n: r.n };
  })
  .sort((x, y) => y.rate - x.rate);

const pct = (v) => `${(v * 100).toFixed(1)}%`;
console.log(`総当たり：${chars.length} 体、1 組 ${games} 試合、計 ${(chars.length * (chars.length - 1) * games) / 2} 試合（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
for (const r of rows) {
  console.log(`${pct(r.rate).padStart(6)}  ${P.ELEMENTS[r.element].label}  ${r.name.padEnd(8, "　")}  引き分け ${String(r.draws).padStart(3)}  平均 ${r.avgTime.toFixed(1)} 秒`);
}
const rates = rows.map((r) => r.rate);
const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
const sd = Math.sqrt(rates.reduce((a, b) => a + (b - mean) ** 2, 0) / rates.length);
console.log(`最高 ${pct(rates[0])} / 最低 ${pct(rates[rates.length - 1])} / 標準偏差 ${pct(sd)}`);
// 帯ごとの人数
const bands = [[0, 0.35], [0.35, 0.4], [0.4, 0.45], [0.45, 0.5], [0.5, 0.55], [0.55, 0.6], [0.6, 0.65], [0.65, 1.01]];
console.log("勝率の分布: " + bands.map(([lo, hi]) => `${Math.round(lo * 100)}–${Math.round(Math.min(hi, 1) * 100)}%: ${rates.filter((v) => v >= lo && v < hi).length}`).join(" / "));
// 属性ごとの平均
const byEl = {};
for (const r of rows) (byEl[r.element] ||= []).push(r.rate);
console.log("属性ごとの平均: " + Object.entries(byEl).map(([e, v]) => `${P.ELEMENTS[e].label} ${pct(v.reduce((a, b) => a + b, 0) / v.length)}`).join(" / "));
// 片方が 9 割以上勝つ（勝ち点が試合数の 90% 以上、または 10% 以下）組み合わせの数
let lopsided = 0;
let pairs = 0;
for (let i = 0; i < chars.length; i++) {
  for (let j = i + 1; j < chars.length; j++) {
    const r = pair[chars[i].id][chars[j].id] / games;
    pairs++;
    if (r >= 0.9 || r <= 0.1) lopsided++;
  }
}
console.log(`片方が 9 割以上勝つ組み合わせ: ${lopsided} / ${pairs} 組`);
if (jsonAt) writeFileSync(jsonAt, JSON.stringify({ games, rows, pair }, null, 1));
