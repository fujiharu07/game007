// ぷちはじき — 全キャラの通常攻撃とスキルが当たるか、属性の相性の倍率が正しいかを、ヘッドレスの sim で確かめる
// 使い方: node tests/moves.mjs   （失敗があれば終了コード 1）
//
// 1 体ずつ、動かない相手（各属性の 1 体目）を技の届く位置に置いて技を出し、当たった出来事（hit）を見る。
//   - 通常攻撃は 5 属性すべての相手に当て、ダメージが「得意なら base × 1.2、そうでなければ base」ちょうどかを確かめる
//   - スキルは、type ごとに当てやすい置き方をする（罠は相手を歩かせて踏ませ、バリアは相手に殴らせる）
import { loadPuchi } from "./harness.mjs";

const P = loadPuchi();
const S = P.BattleSim;
const HW = S.BODY_W / 2;
const NONE = { move: { x: 0, y: 0 }, jump: false, drop: false, attack: false, skill: false };
const press = (o) => ({ ...NONE, ...o, move: { x: 0, y: 0, ...(o.move || {}) } });

const dummies = Object.fromEntries(P.ELEMENT_ORDER.map((el) => [el, P.CHARACTERS.find((c) => c.element === el)]));
let failures = 0;
const fail = (msg) => {
  failures++;
  console.log("NG " + msg);
};

// 戦いの状態から始め、0 が攻める側（x=-200 で右向き）、1 が受ける側（x=-200+d、左向き）
function setup(atkId, defId, d) {
  const st = S.createBattle([[atkId], [defId]]);
  st.phase = "fight";
  const [a, f] = st.sides.map((s) => s.fighter);
  a.x = -200;
  a.dir = 1;
  a.skillCd = 0;
  f.x = -200 + d;
  f.dir = -1;
  f.skillCd = 99; // 受ける側はスキルを使わない
  return { st, a, f };
}

// script(tick) が返す [攻める側の入力, 受ける側の入力] で、最長 secs 秒回す。出来事をすべて返す
function run(st, script, secs = 3) {
  const evs = [];
  const n = Math.round(secs / S.TICK);
  for (let i = 0; i < n && st.phase === "fight"; i++) {
    S.step(st, script(i), S.TICK);
    evs.push(...S.drainEvents(st));
  }
  return evs;
}

function normalDistance(ch) {
  const r = ch.stats.attackRange;
  switch (ch.normal.type) {
    case "melee":
    case "multi":
      return HW * 2 + r * 0.5;
    case "lob":
      return r * 0.7;
    default:
      return r * 0.6;
  }
}

function skillDistance(ch) {
  const p = ch.skill.params;
  switch (ch.skill.type) {
    case "dash":
      return Math.min(300, p.speed * p.time * 0.5);
    case "ring":
    case "heal":
      return Math.max(HW * 2 + 4, p.radius * 0.6);
    case "vine":
      return p.length * 0.6;
    case "spread":
      return p.range * 0.5;
    case "shade":
      return 150;
    case "trap":
      return (p.dist ?? 50) + 140;
    case "barrier":
      return HW * 2 + 20;
    case "rise":
      return HW * 2 + (p.reach || 40) * 0.4;
    default:
      return 100;
  }
}

const expected = (base, atk, def) => (P.isAdvantage(atk.element, def.element) ? Math.round(base * P.ADVANTAGE_MULT * 100) / 100 : base);

// ---- 通常攻撃：5 属性の相手それぞれに ---------------------------------------
let normalOk = 0;
let advCases = 0;
for (const ch of P.CHARACTERS) {
  for (const el of P.ELEMENT_ORDER) {
    const def = dummies[el];
    const { st, f } = setup(ch.id, def.id, normalDistance(ch));
    const hpBefore = S.memberOf(st, f).hp;
    const evs = run(st, (i) => [i === 0 ? press({ attack: true }) : NONE, NONE], 2);
    const hits = evs.filter((e) => e.type === "hit" && e.by === 0);
    if (!hits.length) {
      fail(`${ch.name}（${ch.normal.type}）の通常攻撃が ${def.name} に当たらない`);
      continue;
    }
    const h = hits[0];
    const want = expected(ch.stats.attack, ch, def);
    if (h.base !== ch.stats.attack || h.dmg !== want || h.adv !== P.isAdvantage(ch.element, def.element)) {
      fail(`${ch.name} → ${def.name}: dmg ${h.dmg}（base ${h.base}）、期待 ${want}`);
      continue;
    }
    const dealt = hits.reduce((s, e) => s + e.dmg, 0);
    const hpAfter = S.memberOf(st, f).hp;
    if (Math.abs(hpBefore - hpAfter - dealt) > 1e-9) {
      fail(`${ch.name} → ${def.name}: HP の減り ${hpBefore - hpAfter} が dmg の合計 ${dealt} と合わない`);
      continue;
    }
    if (h.adv) advCases++;
    normalOk++;
  }
}
console.log(`通常攻撃: ${normalOk} / ${P.CHARACTERS.length * 5} 件が当たり、ダメージの倍率も正しい（うち得意な組み合わせ ${advCases} 件で ×${P.ADVANTAGE_MULT}）`);

// ---- スキル --------------------------------------------------------------
let skillOk = 0;
const lines = [];
for (const ch of P.CHARACTERS) {
  // 相手は得意でも苦手でもない属性を選ぶ（倍率 1 のときの値も確かめるため）。ここでは同じ属性の 1 体目（自分なら次の属性）
  // バリアは相手に殴らせて確かめるので、相手は近接のホムラッチにする
  const t = ch.skill.type;
  const def =
    t === "barrier"
      ? P.findCharacter("fire")
      : dummies[ch.element].id !== ch.id
        ? dummies[ch.element]
        : dummies[P.ELEMENT_ORDER[(P.ELEMENT_ORDER.indexOf(ch.element) + 1) % 5]];
  const d = skillDistance(ch);
  const { st, a } = setup(ch.id, def.id, d);
  let script;
  if (t === "trap") {
    // 罠を置いたあと、相手を攻める側へ歩かせて踏ませる
    script = (i) => [i === 0 ? press({ skill: true }) : NONE, i > 40 ? press({ move: { x: -1 } }) : NONE];
  } else if (t === "barrier") {
    // バリアを張ったところへ、相手に通常攻撃を出させる
    script = (i) => [i === 0 ? press({ skill: true }) : NONE, i === 20 ? press({ attack: true }) : NONE];
  } else if (t === "heal") {
    // 先にクリスタルを 2 個ぶん減らしておき、戻るかも確かめる
    S.memberOf(st, a).hp -= 200;
    script = (i) => [i === 0 ? press({ skill: true }) : NONE, NONE];
  } else {
    script = (i) => [i === 0 ? press({ skill: true }) : NONE, NONE];
  }
  const atkF = a;
  const hpBefore = S.memberOf(st, atkF).hp;
  const evs = run(st, script, 4);
  const hits = evs.filter((e) => e.type === "hit" && e.by === 0);
  const defCh = P.findCharacter(st.sides[1].fighter.id);
  if (!evs.some((e) => e.type === "skill" && e.side === 0)) {
    fail(`${ch.name} のスキル（${t}）が出ない`);
    continue;
  }
  if (!hits.length) {
    fail(`${ch.name} のスキル（${t}）が当たらない`);
    continue;
  }
  const h = hits.find((e) => e.base === ch.stats.skillPower);
  if (!h) {
    fail(`${ch.name} のスキル（${t}）の当たりの威力が skillPower（${ch.stats.skillPower}）でない: ${hits.map((e) => e.base).join(",")}`);
    continue;
  }
  if (h.dmg !== expected(ch.stats.skillPower, ch, defCh)) {
    fail(`${ch.name} のスキルのダメージ ${h.dmg} が期待と違う`);
    continue;
  }
  let note = `${h.kind} を ${defCh.name} に ${h.dmg}`;
  if (t === "heal") {
    const healed = evs.find((e) => e.type === "heal");
    const want = Math.min(ch.skill.params.amount, P.CRYSTAL_COUNT * S.HP_PER_CRYSTAL - hpBefore);
    if (!healed || Math.abs(healed.amount - want) > 1e-9) {
      fail(`${ch.name} の回復量 ${healed && healed.amount} が期待 ${want} と違う`);
      continue;
    }
    note += `、回復 +${healed.amount}`;
  }
  if (t === "barrier") {
    const block = evs.find((e) => e.type === "block" && e.side === 0);
    if (!block) {
      fail(`${ch.name} のバリアが攻撃を止めていない`);
      continue;
    }
    if (S.memberOf(st, atkF).hp !== hpBefore) {
      fail(`${ch.name} のバリアが止めたのに HP が減った`);
      continue;
    }
    note += "（相手の攻撃を止めてはじけた）";
  }
  if (t === "vine" && !(st.sides[1].fighter.rootT > 0 || evs.some((e) => e.type === "hit" && e.kind === "vine"))) {
    fail(`${ch.name} の足止めが効いていない`);
    continue;
  }
  skillOk++;
  lines.push(`  ${P.ELEMENTS[ch.element].label} ${ch.name}: ${ch.skill.name}（${t}）→ ${note}`);
}
console.log(`スキル: ${skillOk} / ${P.CHARACTERS.length} 体が当たる`);
for (const l of lines) console.log(l);

// ---- 相性表そのもの ----------------------------------------------------------
const table = P.ELEMENT_ORDER.map((a) => P.ELEMENT_ORDER.map((d) => P.affinityMultiplier(a, d)));
console.log("相性の倍率（行が攻める側、列が受ける側。火 水 木 光 闇）");
P.ELEMENT_ORDER.forEach((a, i) => console.log(`  ${P.ELEMENTS[a].label}: ${table[i].map((v) => v.toFixed(1)).join("  ")}`));
const advCount = table.flat().filter((v) => v === P.ADVANTAGE_MULT).length;
if (advCount !== 5) fail(`得意な組み合わせが 5 つでない（${advCount}）`);
if (table.flat().some((v) => v !== 1 && v !== P.ADVANTAGE_MULT)) fail("倍率に 1 と 1.2 以外の値がある");

// 属性ごとの人数
const perEl = P.ELEMENT_ORDER.map((el) => P.CHARACTERS.filter((c) => c.element === el).length);
console.log(`キャラ数: ${P.CHARACTERS.length}（${P.ELEMENT_ORDER.map((el, i) => `${P.ELEMENTS[el].label} ${perEl[i]}`).join(" / ")}）`);

console.log(failures ? `\n失敗 ${failures} 件` : "\nすべて成功");
process.exit(failures ? 1 : 0);
