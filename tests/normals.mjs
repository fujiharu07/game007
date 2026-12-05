// ぷちはじき — 35 体の通常攻撃が「1 体ずつ違う」こと・挙動どおりに当たることを、ヘッドレスの sim で確かめる
// 使い方:
//   node tests/normals.mjs          … 確かめる（失敗があれば終了コード 1）
//   node tests/normals.mjs --write  … 仕様表 docs/normal-attacks.md を作り直す
//
// 確かめること
//   1. 重複がない：type＋fx（動き方＋見た目）の組が 35 体で全部違う。fx だけでも全部違う。
//      同じ type を使うのは 2 体まで。同じ type の 2 体は、sim で出した軌跡・当たる時刻・ヒット数が違う
//   2. 通常攻撃とスキルが同じ見た目にならない：通常攻撃が出す弾・地面の技・動作の種類が、スキルのものと重ならない
//   3. 見た目がそろっている：normal-fx.js に、全 fx の当たりの粒（HIT_STYLE）がある
//   4. type ごとの挙動：回る技は後ろにも当たる、舌は引き寄せる、ブーメランは帰りにも当たる、など
//   5. docs/normal-attacks.md が、いまのデータから作った表と一致している
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPuchi } from "./harness.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOC = join(ROOT, "docs", "normal-attacks.md");
const P = loadPuchi();
const S = P.BattleSim;
const HW = S.BODY_W / 2;
const NONE = { move: { x: 0, y: 0 }, jump: false, drop: false, attack: false, skill: false };
const ATTACK = { ...NONE, attack: true };

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log("NG " + msg);
};

// 攻める側（x=-200、右向き）と、動かない相手（ホムラッチ）を置いた戦いの状態
function setup(id, foeX, foeY = 0) {
  const st = S.createBattle([[id], ["fire"]]);
  st.phase = "fight";
  const [a, f] = st.sides.map((s) => s.fighter);
  a.x = -200;
  a.dir = 1;
  a.skillCd = 99;
  f.x = foeX;
  f.y = foeY;
  f.grounded = foeY === 0 || S.STAGE.plats.some((p) => p.y === foeY && foeX >= p.x0 && foeX <= p.x1);
  f.dir = -1;
  f.skillCd = 99;
  return { st, a, f };
}

// 通常攻撃を 1 回出して secs 秒回し、当たり（hit）・出た弾や地面の技の種類・動作の種類・弾の通り道を集める
function fire(st, secs = 1.6) {
  const hits = [];
  const kinds = new Set();
  const path = [];
  for (let i = 0; i < Math.round(secs / S.TICK); i++) {
    S.step(st, [i === 0 ? ATTACK : NONE, NONE], S.TICK);
    const a = st.sides[0].fighter;
    if (a.action && a.action.normal) kinds.add("action:" + a.action.kind);
    for (const pr of st.projectiles) {
      kinds.add("proj:" + pr.kind);
      if (path.length < 400) path.push([i, Math.round(pr.x), Math.round(pr.y)]);
    }
    for (const z of st.zones) kinds.add("zone:" + z.kind);
    for (const e of S.drainEvents(st)) if (e.type === "hit" && e.by === 0) hits.push({ ...e, tick: i, vx: st.sides[1].fighter.vx });
  }
  return { hits, kinds, path };
}

// ---- 動き方（type）の説明。表の「軌道」の列に使う ------------------------------------
const TYPE_INFO = {
  melee: "目の前を殴る（近接・1 発）",
  multi: "目の前を続けて引っかく（近接・連続）",
  swing: "頭の上から前まで振る（近接・弧）",
  lunge: "前へ踏みこんで突く（突進）",
  hop: "前へ跳びかかって体当たり（跳躍）",
  spin: "その場で回る（前後の範囲）",
  whip: "長いムチ。先端が強い（しなる線）",
  tongue: "舌をのばし、引き寄せる（直線・引き）",
  flash: "前へ広がる扇（範囲）",
  quake: "地面をたたき、地を這う衝撃波（地面）",
  shot: "まっすぐ飛ぶ弾（直進）",
  rapid: "小さな弾の連射（直進・連射）",
  spray: "細かい粒を扇に吐く（短い扇）",
  split: "途中で 3 本に分かれる（分裂）",
  wave: "上下に揺れて進む（波打ち）",
  homing: "相手を追って曲がる（追尾）",
  bounce: "床ではずんで転がる（バウンド）",
  boomer: "飛んで戻ってくる（往復）",
  float: "浮かんで止まり、割れる（設置・範囲）",
  cloud: "流れて漂う雲（設置）",
  orbit: "まわりを回りながら広がる（回転）",
  lob: "山なりに投げる（弧・範囲）",
  drop: "相手の真上から落とす（落下）",
  erupt: "相手の足元から噴き出す（地面から柱）",
  beam: "一瞬で届く光線（即着）",
};
const SKILL_KINDS = new Set(["dash", "ring", "heal", "vine", "star", "trap", "barrier", "rise", "shade", "cast"]);

// ---- 1. 重複がない --------------------------------------------------------------
const chars = P.CHARACTERS;
const combos = new Map();
const fxs = new Map();
const byType = new Map();
for (const ch of chars) {
  const n = ch.normal;
  if (!TYPE_INFO[n.type]) fail(`${ch.name} の通常攻撃の type「${n.type}」が一覧にない`);
  if (!n.fx) fail(`${ch.name} の通常攻撃に fx（見た目）がない`);
  const key = `${n.type}+${n.fx}`;
  if (combos.has(key)) fail(`${ch.name} と ${combos.get(key)} の通常攻撃が同じ「種類＋見た目」（${key}）`);
  combos.set(key, ch.name);
  if (fxs.has(n.fx)) fail(`${ch.name} と ${fxs.get(n.fx)} の通常攻撃の見た目（fx: ${n.fx}）が同じ`);
  fxs.set(n.fx, ch.name);
  if (!byType.has(n.type)) byType.set(n.type, []);
  byType.get(n.type).push(ch);
  if (ch.skill.name === n.name) fail(`${ch.name} の通常攻撃とスキルの名前が同じ`);
}
for (const [t, list] of byType) if (list.length > 2) fail(`type「${t}」を ${list.length} 体が使っている（2 体まで）: ${list.map((c) => c.name).join("・")}`);

// 同じ type の 2 体は、sim で出したときの振る舞い（当たる時刻・ヒット数・弾の通り道）も違うこと
const measured = new Map();
for (const ch of chars) {
  const d = S.normalProfile(ch).test;
  const { st } = setup(ch.id, -200 + d);
  const r = fire(st);
  const far = fire(setup(ch.id, 600).st, 1.4); // 相手がいないときの通り道
  measured.set(ch.id, { ...r, far, d });
}
for (const [t, list] of byType) {
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const A = measured.get(list[i].id);
      const B = measured.get(list[j].id);
      const sig = (m) => JSON.stringify([m.hits.length, m.hits[0] && m.hits[0].tick, m.far.path.slice(0, 60)]);
      if (sig(A) === sig(B)) fail(`${list[i].name} と ${list[j].name}（${t}）の振る舞いが sim の上で同じ`);
    }
  }
}
console.log(`重複: type＋fx ${combos.size} 通り・fx ${fxs.size} 通り（${chars.length} 体）、type ${byType.size} 種類（1 種類あたり最大 ${Math.max(...[...byType.values()].map((l) => l.length))} 体）`);

// ---- 2. 通常攻撃とスキルの見た目が重ならない -------------------------------------------
for (const ch of chars) {
  const m = measured.get(ch.id);
  for (const k of [...m.kinds, ...m.far.kinds]) {
    const name = k.split(":")[1];
    if (SKILL_KINDS.has(name)) fail(`${ch.name} の通常攻撃が、スキルと同じ種類の見た目（${k}）を出している`);
  }
  for (const h of m.hits) if (SKILL_KINDS.has(h.kind)) fail(`${ch.name} の通常攻撃の当たりが、スキルの当たり（${h.kind}）として扱われる`);
}

// ---- 3. normal-fx.js に全 fx の当たりの粒がある ----------------------------------------
const fxSrc = readFileSync(join(ROOT, "normal-fx.js"), "utf8");
const styled = new Set([...fxSrc.matchAll(/^\s{4}(\w+): \["#/gm)].map((m) => m[1]));
for (const [fx, name] of fxs) if (!styled.has(fx)) fail(`${name} の fx「${fx}」の当たりの粒が normal-fx.js にない`);
for (const fx of styled) if (!fxs.has(fx)) fail(`normal-fx.js の HIT_STYLE に、どのキャラも使わない fx「${fx}」がある`);

// ---- 4. 全員が当たる・type ごとの挙動 ---------------------------------------------------
let hitOk = 0;
for (const ch of chars) {
  const m = measured.get(ch.id);
  if (!m.hits.length) {
    fail(`${ch.name}（${ch.normal.type}）の通常攻撃が、${Math.round(m.d)}px 先の相手に当たらない`);
    continue;
  }
  if (m.hits[0].base !== ch.stats.attack) fail(`${ch.name} の当たりの威力 ${m.hits[0].base} が attack ${ch.stats.attack} でない`);
  hitOk++;
}
console.log(`当たり: ${hitOk} / ${chars.length} 体の通常攻撃が、止まった相手に当たる`);

// 相手を (x, y) の宙に止めたまま、通常攻撃を 1 回出して当たるか
function hitsHeld(ch, x, y, secs = 1.5) {
  const { st } = setup(ch.id, x);
  const f = st.sides[1].fighter;
  f.grounded = false;
  for (let i = 0; i < Math.round(secs / S.TICK); i++) {
    f.x = x;
    f.y = y;
    f.vx = 0;
    f.vy = 0;
    S.step(st, [i === 0 ? ATTACK : NONE, NONE], S.TICK);
    if (S.drainEvents(st).some((e) => e.type === "hit" && e.by === 0)) return true;
  }
  return false;
}

const behave = [];
const check = (ok, label) => {
  if (ok) behave.push(label);
  else fail(label);
};
for (const ch of chars) {
  const t = ch.normal.type;
  const m = measured.get(ch.id);
  const p = ch.normal.params || {};
  const R = ch.stats.attackRange;
  const name = `${ch.name}（${t}）`;
  if (t === "spin" || t === "orbit") {
    // 後ろ（左）にいる相手にも当たる
    const { st } = setup(ch.id, -200 - S.normalProfile(ch).test);
    check(fire(st).hits.length > 0, `${name}: 後ろの相手にも当たる`);
  }
  if (t === "tongue") check(m.hits[0] && m.hits[0].vx < 0, `${name}: 当たった相手を手前へ引き寄せる`);
  if (t === "boomer") {
    const legs = m.hits.map((h) => Math.sign(h.vx));
    check(m.hits.length >= 2 && legs[0] > 0 && legs[legs.length - 1] < 0, `${name}: 行きで押し、帰りで手前へ当たる（2 回）`);
  }
  if (t === "multi" || t === "rapid") check(m.hits.length === (p.hits || p.count), `${name}: ${p.hits || p.count} 回当たる`);
  if (t === "drop") {
    check(m.far.kinds.has("proj:drop") && hitsHeld(ch, -200 + R * 0.6, -60), `${name}: 60px 上の宙にいる相手に、上から落ちて当たる`);
    check(!hitsHeld(ch, -200 + R * 0.6, -200, 1), `${name}: 200px 上の相手はねらわない（別の段を一方的に撃てない）`);
  }
  if (t === "erupt") check(hitsHeld(ch, -200 + R * 0.6, -Math.min(40, (p.height || 110) - 30)), `${name}: 宙にいる相手にも柱が届く`);
  if (t === "wave") {
    const ys = m.far.path.map((q) => q[2]);
    check(Math.max(...ys) - Math.min(...ys) >= (p.amp || 20) * 1.5, `${name}: 上下に揺れて進む（振れ幅 ${Math.max(...ys) - Math.min(...ys)}px）`);
  }
  if (t === "bounce") check(m.far.path.some((q, i, arr) => i > 0 && q[2] < arr[i - 1][2] - 2 && q[0] > 20), `${name}: 床ではずむ`);
  if (t === "split") check(m.far.kinds.has("proj:splitlet"), `${name}: 途中で分かれる`);
  if (t === "homing") check(hitsHeld(ch, -200 + R * 0.6, -60), `${name}: 高さの違う相手へ曲がって当たる`);
  if (t === "hop" || t === "lunge") {
    const { st, a } = setup(ch.id, 600);
    const x0 = a.x;
    fire(st, 0.5);
    check(st.sides[0].fighter.x - x0 > 30, `${name}: 自分が前へ進む（${Math.round(st.sides[0].fighter.x - x0)}px）`);
  }
  if (t === "float" || t === "cloud") check(m.far.path.length > 50, `${name}: しばらくその場に残る`);
  if (t === "quake") check(m.far.kinds.has("proj:quake"), `${name}: 地面を這う衝撃波を出す`);
}
console.log(`挙動: ${behave.length} 件`);
for (const l of behave) console.log("  " + l);

// ---- 決定性：同じ入力なら同じ結果。状態を途中で JSON に通しても（オンラインのスナップショット）結果が変わらない ----
{
  const ids = chars.map((c) => c.id);
  let same = 0;
  for (let k = 0; k < 12; k++) {
    const teams = [[ids[(k * 3) % 35], ids[(k * 3 + 11) % 35], ids[(k * 3 + 22) % 35]], [ids[(k * 7 + 5) % 35], ids[(k * 5 + 17) % 35], ids[(k * 2 + 29) % 35]]];
    const play = (roundTrip) => {
      let st = S.createBattle(teams);
      const cpu = [P.BattleInput.createCpuController({ seed: 11 + k }), P.BattleInput.createCpuController({ seed: 97 + k })];
      for (let i = 0; i < 60 * 90 && st.phase !== "over"; i++) {
        if (roundTrip && i % 97 === 0) st = JSON.parse(JSON.stringify(st));
        S.step(st, cpu.map((c, side) => c.poll(st, side, S.TICK)), S.TICK);
        S.drainEvents(st);
      }
      return JSON.stringify(st);
    };
    if (play(false) === play(false) && play(false) === play(true)) same++;
    else fail(`決定性: チーム ${teams.join(" / ")} の試合が、くり返しや JSON を通したときに同じにならない`);
  }
  console.log(`決定性: ${same} / 12 試合（3 対 3・最長 90 秒）が、くり返しても状態を JSON に通しても同じ結果`);
}

// ---- 5. 仕様表 ------------------------------------------------------------------
function table() {
  const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, ""));
  const lines = [];
  lines.push("# 通常攻撃の仕様表");
  lines.push("");
  lines.push("35 体の通常攻撃の一覧です。`node tests/normals.mjs --write` でキャラのデータと sim から作り直します（手で書き換えない）。");
  lines.push("`node tests/normals.mjs` は、この表がいまのデータと一致しているか、通常攻撃に重複がないかを確かめます。");
  lines.push("");
  lines.push("- **種類（type）** は動き方、**見た目（fx）** は描き方（`normal-fx.js`）。type＋fx の組は 35 体で全部違い、fx だけでも全部違います。同じ type を使うのは 2 体までです。");
  lines.push("- **ダメージ** は 1 回当たったときの値（得意な属性なら ×1.2）。**射程** は `stats.attackRange`（体の前の端から。上から落とす技・柱の技は、相手をねらえる横の距離）。");
  lines.push("- **当たり** と **ヒット数** は、止まった相手を「当たる距離」に置いて 1 回出したときに sim で測った値（当たるまでの秒・1 回で当たった数）。**間隔** は次に出せるまでの秒（`attackInterval`）。");
  lines.push("- 見た目は `docs/screenshots/attack-sheet-pre.png`（当たる直前）と `attack-sheet-hit.png`（当たった直後）で見比べられます。シートは `tools/attack-sheet.html` が描きます。");
  lines.push("");
  lines.push("| 属性 | キャラ | 技 | 種類（type） | 見た目（fx） | 軌道 | 射程 | ダメージ | 当たり | ヒット数 | 間隔 | 特徴 |");
  lines.push("| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |");
  for (const ch of chars) {
    const m = measured.get(ch.id);
    const first = m.hits.length ? `${(m.hits[0].tick / 60).toFixed(2)} 秒` : "—";
    lines.push(
      `| ${P.ELEMENTS[ch.element].label} | ${ch.name} | ${ch.normal.name} | \`${ch.normal.type}\` | \`${ch.normal.fx}\` | ${TYPE_INFO[ch.normal.type]} | ${ch.stats.attackRange} | ${fmt(ch.stats.attack)} | ${first} | ${m.hits.length} | ${fmt(ch.stats.attackInterval)} | ${ch.normal.desc} |`,
    );
  }
  lines.push("");
  lines.push("## 種類（type）ごとの人数");
  lines.push("");
  lines.push("| type | 動き | キャラ |");
  lines.push("| --- | --- | --- |");
  for (const [t, list] of [...byType].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    lines.push(`| \`${t}\` | ${TYPE_INFO[t]} | ${list.map((c) => `${c.name}（\`${c.normal.fx}\`）`).join("・")} |`);
  }
  lines.push("");
  return lines.join("\n");
}

const doc = table();
if (process.argv.includes("--write")) {
  writeFileSync(DOC, doc);
  console.log(`docs/normal-attacks.md を書きました`);
} else {
  let now = "";
  try {
    now = readFileSync(DOC, "utf8");
  } catch {
    // なければ下で失敗にする
  }
  if (now !== doc) fail("docs/normal-attacks.md がいまのデータと違う（node tests/normals.mjs --write で作り直す）");
  else console.log("仕様表: docs/normal-attacks.md はいまのデータと一致");
}

console.log(failures ? `\n失敗 ${failures} 件` : "\nすべて成功");
process.exit(failures ? 1 : 0);
