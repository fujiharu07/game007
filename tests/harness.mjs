// ぷちはじき — ヘッドレスの sim を Node で動かすための読み込み部品
// index.html と同じ順に、キャラのデータ・battle-sim.js・battle-input.js を読み、window.PUCHI を返す。
// 描画には使わないので、Path2D・DOMMatrix は形だけの代わりを置く（キャラの形の定義が読み込み時に作るため）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// sim に要るものだけ（DOM を触る select.js・battle.js・net.js・online.js は読まない）
const WANT = (src) => src === "characters.js" || src.startsWith("characters/") || src === "battle-sim.js" || src === "battle-input.js";

export function loadPuchi() {
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter(WANT);
  class Stub {
    constructor() {}
    addPath() {}
    translate() { return this; }
    scale() { return this; }
  }
  for (const k of ["moveTo", "lineTo", "bezierCurveTo", "quadraticCurveTo", "arcTo", "arc", "ellipse", "closePath", "rect"]) Stub.prototype[k] = () => {};
  const window = {};
  const ctx = vm.createContext({ window, Path2D: Stub, DOMMatrix: Stub, performance: { now: () => 0 }, console, Math });
  for (const src of srcs) vm.runInContext(readFileSync(join(ROOT, src), "utf8"), ctx, { filename: src });
  return window.PUCHI;
}

// 1 対 1（各チーム 1 体）または 3 対 3 を、CPU 同士で最後まで回す。maxTime 秒で決着しなければ引き分け
export function runCpuBattle(P, teams, { seeds = [1, 2], maxTime = 150, cpu = {} } = {}) {
  const S = P.BattleSim;
  const st = S.createBattle(teams);
  const ctrls = [P.BattleInput.createCpuController({ seed: seeds[0], ...cpu }), P.BattleInput.createCpuController({ seed: seeds[1], ...cpu })];
  const maxTicks = Math.round(maxTime / S.TICK);
  const hits = [0, 0];
  const dmg = [0, 0];
  while (st.phase !== "over" && st.tick < maxTicks) {
    const inputs = ctrls.map((c, side) => c.poll(st, side, S.TICK));
    S.step(st, inputs, S.TICK);
    for (const e of S.drainEvents(st)) {
      if (e.type === "hit") {
        hits[e.by]++;
        dmg[e.by] += e.dmg;
      }
    }
  }
  return { winner: st.phase === "over" ? st.result.winner : null, time: st.time, hits, dmg, state: st };
}
