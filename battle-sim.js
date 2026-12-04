// ぷちはじき — アクションバトルのシミュレーション（ゲームの状態更新）
//
// ここは「入力を受け取って状態を 1 ティック進める」ことだけをする。
//   - DOM・描画・キーボード・タイマー・Math.random に触らない
//   - 状態（state）はただの JSON にできる値だけで持つ（関数やキャラ定義への参照を入れない）
// 同じ初期状態に同じ入力列を同じ順で渡せば、どの端末でも同じ結果になる。
// オンライン対戦では、ホストが両プレイヤーの入力をそろえて step() に渡す。
//
// 横から見た 2D のプラットフォーム対戦。キャラは重力で落ち、床に立ち、2 段ジャンプで足場へ乗る。
// 攻撃が当たるとクリスタルが減り、相手は吹っ飛ぶ。画面の外（場外）へ出るとクリスタルが 1 個減って、
// 上から復帰する。
//
// 入力は 1 プレイヤー 1 ティックごとに次の形（battle-input.js が作る）。
//   { move: { x, y },   // 移動。x は -1〜1（左右）。y は使わない（下は drop で渡す）
//     jump: boolean,    // このティックでジャンプを押した（押した瞬間だけ true。押しっぱなしでは続けて跳ばない）
//     drop: boolean,    // 下を押している（すり抜け床から降りる・空中で急降下）
//     attack: boolean,  // 通常攻撃したい（押しっぱなしなら、攻撃間隔ごとに出つづける）
//     skill: boolean }  // スキルを使いたい（クールダウン中は無視する）
// 攻撃の向きは、キャラが向いている向き（最後に左右へ動いた向き）。
//
// 座標は横から見た「論理 px」。x は右、y は下が正。主床の上面が y = 0、キャラの (x, y) は足元の中心。
"use strict";

(() => {
  const P = window.PUCHI;

  const TICK = 1 / 60; // 1 ティックの長さ（秒）。呼び出し側はこの刻みで step() を呼ぶ

  // ステージ：中央の島（下からも横からも通れない）と、浮き足場 3 枚（下からすり抜けて乗れる）
  const STAGE = {
    main: { x0: -260, x1: 260, y: 0, bottom: 70 },
    plats: [
      { x0: -200, x1: -80, y: -105 },
      { x0: 80, x1: 200, y: -105 },
      { x0: -60, x1: 60, y: -200 },
    ],
  };
  // 場外の線。描画側はこの四角をそのまま画面に収めるので、「画面の外へ出たら場外」になる
  const BLAST = { left: -430, right: 430, top: -390, bottom: 250 };

  const BODY_W = 30; // キャラの当たり判定の幅
  const BODY_H = 40; // 高さ（足元から上へ）
  const HW = BODY_W / 2;
  const HP_PER_CRYSTAL = 100; // attack 100 でクリスタル 1 個
  const INVULN = 0.3; // 被弾後の無敵時間（秒）。闇の 2 連爪（0.32 秒間隔）は両方当たる
  const RESPAWN_INVULN = 2; // 場外から復帰したあとの無敵時間
  const SPAWN_X = 150; // 出撃位置（中心からの距離）
  const RESPAWN = { x: 140, y: -280 }; // 復帰位置。ここから浮き足場へ落ちてくる
  const FIRST_SKILL_CD = 3; // 出撃直後のスキルのクールダウン
  const INPUT_BUFFER = 0.2; // 技の最中に押された攻撃・スキルを、この秒数だけ覚えておいて、終わりしだい出す

  const GRAVITY = 1500;
  const MAX_FALL = 640;
  const FAST_FALL = 900; // 空中で下を押したときの落下速度
  const JUMP_V = 600; // 地上ジャンプの初速（約 120px 上がる）
  const AIR_JUMP_V = 540; // 2 段目
  const AIR_JUMPS = 1; // 空中で跳べる回数（地上ジャンプと合わせて 2 段）
  const RUN_SCALE = 1.4; // moveSpeed に掛けて走る速さにする
  const GROUND_ACC = 2600;
  const AIR_ACC = 1100;
  const WALL_HW = 4; // 主島の側面との当たりに使う、体の半分の幅
  const LEDGE_SNAP = 28; // 主島の側面にぶつかったとき、足が上面からこの距離以内なら上へ引き上げる
  const DROP_TIME = 0.25; // すり抜け床から降りたあと、足場に乗らない時間

  // ふっとび：技ごとの基本の強さ（params.kb）に、残りクリスタルが少ないほど大きくなる倍率を掛ける。
  // 満タンで 1 倍、クリスタルが残り少ないほど最大 1 + KB_GROWTH 倍まで飛びやすくなる
  const KB_GROWTH = 0.6;
  const STUN_PER_KB = 0.0012; // ふっとびの強さ 1 あたりの、操作できない時間（秒）
  const MAX_STUN = 0.9;
  const LOB_GRAVITY = 1200; // どんぐりにかかる重力
  const LOB_TIME = 0.55; // どんぐりが同じ高さへ落ちるまでの時間

  const PHASE_TIME = { intro: 2.4, ko: 1.5, next: 1.4 };

  const NO_INPUT = Object.freeze({
    move: Object.freeze({ x: 0, y: 0 }),
    jump: false,
    drop: false,
    attack: false,
    skill: false,
  });

  const charOf = (f) => P.findCharacter(f.id);
  const crystalsOf = (hp) => Math.ceil(hp / HP_PER_CRYSTAL - 1e-9);
  const maxHp = () => P.CRYSTAL_COUNT * HP_PER_CRYSTAL;
  const len = (x, y) => Math.hypot(x, y);
  const sign = (v) => (v < 0 ? -1 : 1);
  const DEG = Math.PI / 180;

  // ---- 生成 -----------------------------------------------------------
  // teams: [[自分の 3 体の id], [相手の 3 体の id]]。並び順が出撃順。全員クリスタル 5 個から始まる
  function createBattle(teams) {
    const state = {
      tick: 0,
      time: 0,
      phase: "intro", // intro → fight → ko → (next → fight …) → over
      phaseT: PHASE_TIME.intro,
      nextId: 1,
      sides: teams.map((ids) => ({
        members: ids.map((id) => ({ id, hp: maxHp() })),
        active: 0,
        fighter: null,
      })),
      projectiles: [],
      zones: [],
      events: [], // 描画側が演出に使う出来事。呼び出し側が drainEvents() で取り出す
      result: null, // { winner: 0 | 1 | null }（null は引き分け）
    };
    state.sides.forEach((side, s) => {
      side.fighter = spawnFighter(s, 0, side.members[0].id);
    });
    return state;
  }

  function spawnFighter(side, mi, id) {
    const dir = side === 0 ? 1 : -1;
    return {
      side,
      mi, // members の何番目か
      id,
      x: -dir * SPAWN_X,
      y: 0,
      vx: 0,
      vy: 0,
      dir, // 向いている向き（1 = 右、-1 = 左）。攻撃はこの向きに出る
      grounded: true,
      jumps: AIR_JUMPS, // 残りの空中ジャンプ
      dropT: 0,
      fastFall: false,
      moving: false,
      atkCd: 0,
      skillCd: FIRST_SKILL_CD,
      invuln: 0,
      stunT: 0, // 吹っ飛ばされて操作できない残り時間
      rootT: 0, // 足止めの残り時間
      hitT: 0, // 被弾の点滅用
      hidden: false, // 闇のかげわたり中
      bufAtk: 0, // 先行入力の残り時間
      bufSkill: 0,
      action: null,
      down: false,
      gone: false, // 場外でクリスタルが尽きた（画面の外にいるので描かない）
    };
  }

  // ---- 1 ティック進める -------------------------------------------------
  function step(state, inputs, dt = TICK) {
    state.tick++;
    state.time += dt;
    if (state.phase === "over") return;
    if (state.phase !== "fight") {
      state.phaseT -= dt;
      if (state.phaseT <= 0) advancePhase(state);
      return;
    }

    const fighters = state.sides.map((s) => s.fighter);
    // 両者の行動を同じティックの中で処理し、倒れたかどうかはティックの最後にまとめて判定する。
    // こうすると処理の順番で有利・不利が出ず、相打ち（同時に倒れる・同時に場外）も起こりうる。
    fighters.forEach((f, s) => updateFighter(state, f, sanitize(inputs && inputs[s]), dt));
    separate(fighters[0], fighters[1]);
    updateProjectiles(state, dt);
    updateZones(state, dt);
    fighters.forEach((f) => checkBlast(state, f));

    let anyDown = false;
    for (const f of fighters) {
      if (memberOf(state, f).hp <= 0) {
        f.down = true;
        f.hidden = false;
        f.action = null;
        anyDown = true;
        state.events.push({ type: "ko", side: f.side, id: f.id, x: f.x, y: f.y });
      }
    }
    if (anyDown) {
      state.phase = "ko";
      state.phaseT = PHASE_TIME.ko;
      state.projectiles.length = 0;
      state.zones.length = 0;
    }
  }

  function advancePhase(state) {
    if (state.phase === "intro" || state.phase === "next") {
      state.phase = "fight";
      state.events.push({ type: "start" });
      return;
    }
    if (state.phase !== "ko") return;

    const wiped = state.sides.map((side) => {
      if (!side.fighter.down) return false;
      side.active++;
      return side.active >= side.members.length;
    });
    if (wiped[0] || wiped[1]) {
      state.phase = "over";
      state.result = { winner: wiped[0] && wiped[1] ? null : wiped[0] ? 1 : 0 };
      state.events.push({ type: "over", winner: state.result.winner });
      return;
    }
    // 倒れた側は次の 1 体が出る。勝ち残った側は、残りのクリスタルとスキルのクールダウンをそのまま持ち越して、出撃位置へ戻る
    state.sides.forEach((side, s) => {
      if (side.fighter.down) {
        side.fighter = spawnFighter(s, side.active, side.members[side.active].id);
        state.events.push({ type: "enter", side: s, id: side.fighter.id });
      } else {
        const keep = side.fighter;
        const fresh = spawnFighter(s, keep.mi, keep.id);
        fresh.skillCd = keep.skillCd;
        side.fighter = fresh;
      }
    });
    state.phase = "next";
    state.phaseT = PHASE_TIME.next;
  }

  // ネットや CPU から来た入力を、そのまま信用せずに形をそろえる
  function sanitize(inp) {
    if (!inp) return NO_INPUT;
    const num = (v) => (Number.isFinite(v) ? v : 0);
    const mx = Math.max(-1, Math.min(1, num(inp.move && inp.move.x)));
    const my = Math.max(-1, Math.min(1, num(inp.move && inp.move.y)));
    return {
      move: { x: mx, y: my },
      jump: !!inp.jump,
      drop: !!inp.drop,
      attack: !!inp.attack,
      skill: !!inp.skill,
    };
  }

  // ---- キャラ 1 体の更新 ------------------------------------------------
  function updateFighter(state, f, inp, dt) {
    const ch = charOf(f);
    const st = ch.stats;
    f.atkCd = Math.max(0, f.atkCd - dt);
    f.skillCd = Math.max(0, f.skillCd - dt);
    f.invuln = Math.max(0, f.invuln - dt);
    f.rootT = Math.max(0, f.rootT - dt);
    f.hitT = Math.max(0, f.hitT - dt);
    f.dropT = Math.max(0, f.dropT - dt);
    f.stunT = Math.max(0, f.stunT - dt);

    const stunned = f.stunT > 0;
    const rooted = f.rootT > 0;
    const mx = stunned || rooted ? 0 : inp.move.x;
    f.moving = Math.abs(mx) > 0.1;
    // 技の最中は向きを固定する（突進の途中で振り向かない、など）
    if (!f.action && f.moving) f.dir = sign(mx);

    if (!stunned) {
      f.bufAtk = inp.attack ? INPUT_BUFFER : Math.max(0, f.bufAtk - dt);
      f.bufSkill = inp.skill ? INPUT_BUFFER : Math.max(0, f.bufSkill - dt);
    } else {
      f.bufAtk = 0;
      f.bufSkill = 0;
    }

    // ジャンプ：地上なら 1 段目、空中なら残りの空中ジャンプを使う。通常攻撃の最中でも跳べる
    const canAct = !stunned && !rooted && (!f.action || f.action.normal);
    if (inp.jump && canAct) {
      if (f.grounded) {
        f.vy = -JUMP_V;
        f.grounded = false;
        state.events.push({ type: "jump", side: f.side, x: f.x, y: f.y, air: false });
      } else if (f.jumps > 0) {
        f.jumps--;
        f.vy = -AIR_JUMP_V;
        f.fastFall = false;
        state.events.push({ type: "jump", side: f.side, x: f.x, y: f.y, air: true });
      }
    }
    // 下：すり抜け床の上なら降りる。空中で落ちはじめていれば急降下
    if (inp.drop && !stunned) {
      if (f.grounded && surfaceUnder(f) !== "main") {
        f.grounded = false;
        f.dropT = DROP_TIME;
        f.y += 1;
      } else if (!f.grounded && f.vy > -120) {
        f.fastFall = true;
      }
    }

    // スキルは通常攻撃の動作を打ち消して出せる（攻撃の途中で押したスキルが出ない、をなくす）
    if (f.action && f.action.normal && f.bufSkill > 0 && f.skillCd <= 0) f.action = null;
    if (f.action) progressAction(state, f, dt);
    if (!f.action && !stunned) {
      if (f.bufSkill > 0 && f.skillCd <= 0) {
        f.bufSkill = 0;
        startSkill(state, f, ch);
      } else if (f.bufAtk > 0 && f.atkCd <= 0) {
        f.bufAtk = 0;
        startNormal(state, f, ch);
      }
    }

    // 横の動き：入力の速さへ加速度で寄せる。吹っ飛び中は操作できず、勢いがゆっくり落ちる
    const a = f.action;
    if (a && a.kind === "dash") {
      f.vx = a.dir * ch.skill.params.speed;
    } else if (stunned) {
      // 空中では勢いがゆっくり落ち、地面に着いたら摩擦で止まる
      f.vx *= Math.exp((f.grounded ? -6 : -0.8) * dt);
    } else {
      const target = mx * st.moveSpeed * RUN_SCALE * moveFactor(f);
      const acc = (f.grounded ? GROUND_ACC : AIR_ACC) * dt;
      f.vx += Math.max(-acc, Math.min(acc, target - f.vx));
    }
    if (rooted && f.grounded) f.vx = 0;

    // 縦の動き：重力。突進中・消えている間は宙に浮いたまま
    if ((a && a.kind === "dash") || f.hidden) {
      f.vy = 0;
    } else if (!f.grounded) {
      f.vy += GRAVITY * dt;
      const cap = f.fastFall ? FAST_FALL : MAX_FALL;
      // 吹っ飛ばされて落ちる勢いは、上限で切らない（下へ強く飛ばされたら、そのまま場外へ行く）
      if (f.fastFall && f.vy < FAST_FALL) f.vy = Math.max(f.vy, FAST_FALL * 0.6);
      if (!stunned && f.vy > cap) f.vy = cap;
    }

    moveAndCollide(state, f, dt);
  }

  function moveFactor(f) {
    const a = f.action;
    if (!a) return 1;
    switch (a.kind) {
      case "shade":
        return a.appeared ? 0.2 : 1.25; // 消えている間は少し速く動ける
      case "ring":
      case "cast":
        return 0.3;
      default:
        return 0.55; // 通常攻撃の最中は少しだけ動ける
    }
  }

  // ---- 地形との当たり ---------------------------------------------------
  // 足元が乗っている面。"main"（主島）、足場の番号、または null（空中）
  function surfaceUnder(f) {
    const m = STAGE.main;
    if (Math.abs(f.y - m.y) < 0.5 && f.x >= m.x0 && f.x <= m.x1) return "main";
    for (let i = 0; i < STAGE.plats.length; i++) {
      const p = STAGE.plats[i];
      if (Math.abs(f.y - p.y) < 0.5 && f.x >= p.x0 && f.x <= p.x1) return i;
    }
    return null;
  }

  function land(state, f, y) {
    const wasAir = !f.grounded;
    f.y = y;
    f.vy = 0;
    f.grounded = true;
    f.jumps = AIR_JUMPS;
    f.fastFall = false;
    if (wasAir) state.events.push({ type: "touch", side: f.side, x: f.x, y });
  }

  function moveAndCollide(state, f, dt) {
    const px = f.x;
    const py = f.y;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    const m = STAGE.main;

    // 主島：上からは立てる。横からはぶつかる（上面のすぐ下なら引き上げる）。下からは頭を打つ。
    // 横の壁は体の中心の近く（WALL_HW）だけで当てる。体の幅で当てると、端から歩いて落ちるときに角へ引っかかるため
    const overlapX = f.x + WALL_HW > m.x0 && f.x - WALL_HW < m.x1;
    const overlapY = f.y > m.y && f.y - BODY_H < m.bottom;
    if (overlapX && overlapY) {
      if (py <= m.y + 0.5) {
        // 前のティックでは上面より上にいた：上面の範囲なら着地、範囲の外なら角をかすめて落ちていく
        if (f.x >= m.x0 && f.x <= m.x1) land(state, f, m.y);
        else f.x = f.x < 0 ? m.x0 - WALL_HW : m.x1 + WALL_HW;
      } else if (py - BODY_H >= m.bottom - 0.5) {
        f.y = m.bottom + BODY_H;
        if (f.vy < 0) f.vy = 0;
      } else if (f.y - m.y <= LEDGE_SNAP && f.stunT <= 0) {
        // 崖っぷちにつかまって上がる（復帰しやすくする）
        f.x = Math.max(m.x0 + 2, Math.min(m.x1 - 2, f.x));
        land(state, f, m.y);
      } else {
        // 横の壁：来た側の外へ押し出す
        f.x = px < 0 ? m.x0 - WALL_HW : m.x1 + WALL_HW;
        f.vx = 0;
      }
    }

    // すり抜け床：落ちてきて、前のティックで面より上にいたときだけ乗る
    if (!f.grounded && f.vy >= 0 && f.dropT <= 0 && !f.hidden) {
      for (const p of STAGE.plats) {
        if (py <= p.y + 0.5 && f.y >= p.y && f.x >= p.x0 && f.x <= p.x1) {
          land(state, f, p.y);
          break;
        }
      }
    }

    // 立っていた面の端を越えたら落ちる。空中ジャンプはそのまま残る
    if (f.grounded && surfaceUnder(f) === null) {
      f.grounded = false;
    }
  }

  // ---- 場外 -------------------------------------------------------------
  function checkBlast(state, f) {
    if (!f || f.down) return;
    if (f.x >= BLAST.left && f.x <= BLAST.right && f.y >= BLAST.top && f.y <= BLAST.bottom) return;
    const m = memberOf(state, f);
    const before = m.hp;
    m.hp = Math.max(0, m.hp - HP_PER_CRYSTAL);
    const ex = Math.max(BLAST.left, Math.min(BLAST.right, f.x));
    const ey = Math.max(BLAST.top, Math.min(BLAST.bottom, f.y));
    state.events.push({
      type: "ringout",
      side: f.side,
      id: f.id,
      x: ex,
      y: ey,
      crystalsBefore: crystalsOf(before),
      crystalsAfter: crystalsOf(m.hp),
    });
    if (m.hp <= 0) {
      // 最後のクリスタルを場外で失った。画面の外にいるので、見えている端に置いて描かない
      f.x = ex;
      f.y = ey;
      f.gone = true;
      return;
    }
    // 復帰：上空に戻して、しばらく無敵にする。スキルのクールダウンは持ち越す
    const dir = f.side === 0 ? 1 : -1;
    Object.assign(f, {
      x: -dir * RESPAWN.x,
      y: RESPAWN.y,
      vx: 0,
      vy: 0,
      dir,
      grounded: false,
      jumps: AIR_JUMPS,
      dropT: 0,
      fastFall: false,
      stunT: 0,
      rootT: 0,
      hitT: 0,
      hidden: false,
      action: null,
      invuln: RESPAWN_INVULN,
    });
    state.events.push({ type: "respawn", side: f.side, id: f.id, x: f.x, y: f.y });
  }

  // ---- 通常攻撃 ---------------------------------------------------------
  function startNormal(state, f, ch) {
    const st = ch.stats;
    const p = ch.normal.params || {};
    f.atkCd = st.attackInterval;
    const dir = f.dir;
    switch (ch.normal.type) {
      case "melee":
        f.action = { kind: "punch", normal: true, t: 0, dur: 0.22, hits: [0.07], hi: 0, dir };
        break;
      case "multi": {
        const hits = [];
        for (let i = 0; i < (p.hits || 2); i++) hits.push(0.06 + i * (p.gap || 0.32));
        f.action = { kind: "claw", normal: true, t: 0, dur: hits[hits.length - 1] + 0.12, hits, hi: 0, dir };
        break;
      }
      case "shot":
        addProjectile(state, f, "shot", dir, 0, {
          speed: p.speed || 380,
          maxDist: st.attackRange,
          dmg: st.attack,
          radius: p.radius || 9,
          kb: p.kb || 150,
          angle: p.angle ?? 20,
        });
        f.action = { kind: "shoot", normal: true, t: 0, dur: 0.15, hits: [], hi: 0, dir };
        break;
      case "lob":
        throwLob(state, f, ch, dir);
        f.action = { kind: "throw", normal: true, t: 0, dur: 0.25, hits: [], hi: 0, dir };
        break;
      case "beam":
        f.action = { kind: "beam", normal: true, t: 0, dur: 0.14, hits: [0.03], hi: 0, dir, len: st.attackRange };
        break;
    }
    state.events.push({ type: "attack", side: f.side, id: f.id });
  }

  // どんぐりは山なりに飛び、床か相手に当たった所ではじける。前に相手がいれば、その足元をねらう
  function throwLob(state, f, ch, dir) {
    const st = ch.stats;
    const p = ch.normal.params || {};
    const foe = opponentOf(state, f.side);
    let dist = st.attackRange;
    if (foe && !foe.hidden && !foe.down) {
      const along = (foe.x - f.x) * dir;
      if (along > 0 && along <= st.attackRange * 1.2) dist = Math.min(st.attackRange, Math.max(40, along));
    }
    state.projectiles.push({
      id: state.nextId++,
      side: f.side,
      kind: "lob",
      x: f.x + dir * HW,
      y: f.y - BODY_H * 0.7,
      vx: (dir * dist) / LOB_TIME,
      vy: -0.5 * LOB_GRAVITY * LOB_TIME,
      dmg: st.attack,
      radius: p.splash || 30,
      kb: p.kb || 300,
      angle: p.angle ?? 55,
    });
  }

  // ---- スキル -----------------------------------------------------------
  function startSkill(state, f, ch) {
    const st = ch.stats;
    const p = ch.skill.params || {};
    f.skillCd = st.skillCooldown;
    const dir = f.dir;
    switch (ch.skill.type) {
      case "dash":
        f.action = { kind: "dash", t: 0, dur: p.time || 0.34, hits: [], hi: 0, dir, struck: false };
        f.fastFall = false;
        break;
      case "ring":
        f.action = { kind: "ring", t: 0, dur: 0.5, hits: [0.12], hi: 0, dir, radius: p.radius || 115 };
        break;
      case "vine": {
        // ツタは足元の地面から前へ伸びる。空中で使ったら、真下の地面に出す（地面がなければその高さ）
        const gy = groundBelow(f.x, f.y);
        const x0 = f.x + dir * HW;
        const x1 = x0 + dir * (p.length || 190);
        state.zones.push({
          id: state.nextId++,
          side: f.side,
          kind: "vine",
          x0: Math.min(x0, x1),
          x1: Math.max(x0, x1),
          y: gy,
          dir,
          height: p.width || 70,
          delay: p.delay || 0.3,
          life: p.life || 1.1,
          t: 0,
          done: false,
        });
        f.action = { kind: "cast", t: 0, dur: 0.3, hits: [], hi: 0, dir };
        break;
      }
      case "spread": {
        const n = p.count || 3;
        const spread = p.spread || 0.42;
        for (let i = 0; i < n; i++) {
          const a = n === 1 ? 0 : -spread + (2 * spread * i) / (n - 1);
          addProjectile(state, f, "star", dir, a, {
            speed: p.speed || 430,
            maxDist: p.range || 330,
            dmg: st.skillPower,
            radius: p.radius || 12,
            kb: p.kb || 330,
            angle: p.angle ?? 35,
          });
        }
        f.action = { kind: "cast", t: 0, dur: 0.25, hits: [], hi: 0, dir };
        break;
      }
      case "shade":
        f.hidden = true;
        f.action = {
          kind: "shade",
          t: 0,
          dur: (p.hideTime || 0.55) + 0.35,
          hits: [],
          hi: 0,
          dir,
          appeared: false,
          struck: false,
        };
        break;
    }
    state.events.push({ type: "skill", side: f.side, id: f.id, x: f.x, y: f.y });
  }

  // (x, y) の真下にある、いちばん近い面の高さ。なければ y のまま
  function groundBelow(x, y) {
    let best = Infinity;
    const m = STAGE.main;
    if (x >= m.x0 && x <= m.x1 && m.y >= y - 0.5) best = m.y;
    for (const p of STAGE.plats) if (x >= p.x0 && x <= p.x1 && p.y >= y - 0.5 && p.y < best) best = p.y;
    return best === Infinity ? y : best;
  }

  // ---- 技の進行 ---------------------------------------------------------
  function progressAction(state, f, dt) {
    const a = f.action;
    const ch = charOf(f);
    const st = ch.stats;
    a.t += dt;
    const foe = opponentOf(state, f.side);

    // 決まった時刻に当たり判定を出す技（パンチ・爪・ビーム・渦）
    while (a.hi < a.hits.length && a.t >= a.hits[a.hi]) {
      const i = a.hi++;
      if (!foe) continue;
      if (a.kind === "punch" || a.kind === "claw") {
        const p = ch.normal.params || {};
        const kb = pick(p.kb, i, 200);
        const ang = pick(p.angle, i, 35);
        if (inMeleeReach(f, foe, st.attackRange, a.dir)) hit(state, f.side, foe, st.attack, kb, ang, a.dir, a.kind);
      } else if (a.kind === "beam") {
        const p = ch.normal.params || {};
        const w = p.width || 6;
        const by = f.y - BODY_H * 0.55;
        const bx0 = f.x + a.dir * HW * 0.6;
        const bx1 = bx0 + a.dir * a.len;
        if (rectHitsBody(Math.min(bx0, bx1), by - w, Math.max(bx0, bx1), by + w, foe)) {
          hit(state, f.side, foe, st.attack, p.kb || 120, p.angle ?? 15, a.dir, "beam");
        }
      } else if (a.kind === "ring") {
        const p = ch.skill.params;
        const dx = foe.x - f.x;
        const dy = foe.y - f.y;
        if (len(dx, dy) <= a.radius + HW) {
          hit(state, f.side, foe, st.skillPower, p.knockback || 500, p.angle ?? 55, Math.abs(dx) < 1 ? f.dir : sign(dx), "ring");
        }
      }
    }

    if (a.kind === "dash") {
      const p = ch.skill.params;
      if (!a.struck && foe && bodiesTouch(f, foe, 8)) {
        // 当たっても当たらなくても（無敵中でも）、1 回の突進で判定は 1 度だけ
        a.struck = true;
        hit(state, f.side, foe, st.skillPower, p.knockback, p.angle ?? 32, a.dir, "dash");
      }
      if (a.t >= a.dur) f.vx *= 0.35; // 突進の勢いを少し残して止まる
    } else if (a.kind === "shade") {
      const p = ch.skill.params;
      if (!a.appeared && a.t >= p.hideTime) {
        a.appeared = true;
        f.hidden = false;
        if (foe && !foe.down) {
          // 相手の背中側に出る。そこに足場がない（相手が床の端にいる）ときは、相手の正面側に出る
          let bx = foe.x - foe.dir * p.behind;
          if (foe.grounded && groundBelow(bx, foe.y) !== foe.y) bx = foe.x + foe.dir * p.behind;
          f.x = bx;
          f.y = foe.y;
          f.vx = 0;
          f.vy = 0;
          f.grounded = foe.grounded && groundBelow(bx, foe.y) === foe.y;
          a.dir = sign(foe.x - f.x);
          f.dir = a.dir;
        }
        state.events.push({ type: "appear", side: f.side, id: f.id, x: f.x, y: f.y });
      }
      if (a.appeared && !a.struck && a.t >= p.hideTime + 0.1) {
        a.struck = true;
        if (foe && len(foe.x - f.x, foe.y - f.y) <= p.slashRange) {
          hit(state, f.side, foe, st.skillPower, p.kb || 600, p.angle ?? 40, a.dir, "shade");
        }
      }
    }

    if (a.t >= a.dur) {
      if (a.kind === "shade") f.hidden = false;
      f.action = null;
    }
  }

  // 値が配列なら i 番目（2 連爪の 1 発目と 2 発目で変える）、数ならそのまま
  function pick(v, i, def) {
    if (Array.isArray(v)) return v[Math.min(i, v.length - 1)] ?? def;
    return v ?? def;
  }

  // 目の前の四角（体の前端から range まで、体の高さ）に相手の体が入っているか。くっついていても当たる
  function inMeleeReach(f, foe, range, dir) {
    const xa = f.x;
    const xb = f.x + dir * (HW + range);
    return rectHitsBody(Math.min(xa, xb), f.y - BODY_H - 8, Math.max(xa, xb), f.y + 6, foe);
  }

  function rectHitsBody(x0, y0, x1, y1, t) {
    return t.x + HW > x0 && t.x - HW < x1 && t.y > y0 && t.y - BODY_H < y1;
  }

  function bodiesTouch(a, b, pad) {
    return Math.abs(a.x - b.x) < BODY_W + pad && Math.abs(a.y - b.y) < BODY_H + pad;
  }

  function circleHitsBody(cx, cy, r, t) {
    const nx = Math.max(t.x - HW, Math.min(t.x + HW, cx));
    const ny = Math.max(t.y - BODY_H, Math.min(t.y, cy));
    return len(cx - nx, cy - ny) <= r;
  }

  // ---- 弾 ---------------------------------------------------------------
  // dir: 左右の向き。tilt: 水平から上下へ傾ける角度（ラジアン。正で下向き）
  function addProjectile(state, f, kind, dir, tilt, o) {
    const vx = Math.cos(tilt) * dir * o.speed;
    const vy = Math.sin(tilt) * o.speed;
    state.projectiles.push({
      id: state.nextId++,
      side: f.side,
      kind,
      x: f.x + dir * HW,
      y: f.y - BODY_H * 0.55,
      vx,
      vy,
      travel: 0,
      maxDist: o.maxDist,
      dmg: o.dmg,
      radius: o.radius,
      kb: o.kb,
      angle: o.angle,
    });
  }

  function insideMain(x, y) {
    const m = STAGE.main;
    return x > m.x0 && x < m.x1 && y > m.y && y < m.bottom;
  }

  function outOfBlast(x, y) {
    return x < BLAST.left || x > BLAST.right || y < BLAST.top || y > BLAST.bottom;
  }

  function updateProjectiles(state, dt) {
    const keep = [];
    for (const pr of state.projectiles) {
      const foe = opponentOf(state, pr.side);
      if (pr.kind === "lob") {
        const py = pr.y;
        pr.vy += LOB_GRAVITY * dt;
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        if (outOfBlast(pr.x, pr.y)) continue;
        // 相手の体に当たるか、落ちてきて床・足場に着いたらはじける
        let burst = foe && !foe.hidden && !foe.down && circleHitsBody(pr.x, pr.y, 8, foe);
        if (!burst && pr.vy > 0) {
          const m = STAGE.main;
          const surfaces = [m, ...STAGE.plats];
          for (const s of surfaces) {
            if (py <= s.y && pr.y >= s.y && pr.x >= s.x0 && pr.x <= s.x1) {
              pr.y = s.y;
              burst = true;
              break;
            }
          }
        }
        if (!burst && insideMain(pr.x, pr.y)) burst = true;
        if (!burst) {
          keep.push(pr);
          continue;
        }
        state.events.push({ type: "land", side: pr.side, x: pr.x, y: pr.y });
        if (foe && circleHitsBody(pr.x, pr.y, pr.radius, foe)) {
          const d = Math.abs(foe.x - pr.x) < 2 ? sign(pr.vx) : sign(foe.x - pr.x);
          hit(state, pr.side, foe, pr.dmg, pr.kb, pr.angle, d, "lob");
        }
        continue;
      }
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.travel += len(pr.vx, pr.vy) * dt;
      if (pr.travel >= pr.maxDist || outOfBlast(pr.x, pr.y) || insideMain(pr.x, pr.y)) continue;
      if (foe && circleHitsBody(pr.x, pr.y, pr.radius, foe)) {
        // 無敵中や消えている相手には当たらず、すり抜けて飛びつづける
        if (hit(state, pr.side, foe, pr.dmg, pr.kb, pr.angle, sign(pr.vx), pr.kind)) continue;
      }
      keep.push(pr);
    }
    state.projectiles = keep;
  }

  // ---- 地面に残る技（ツタ） ----------------------------------------------
  function updateZones(state, dt) {
    const keep = [];
    for (const z of state.zones) {
      z.t += dt;
      if (z.kind === "vine" && !z.done && z.t >= z.delay) {
        const foe = opponentOf(state, z.side);
        if (foe && rectHitsBody(z.x0, z.y - z.height, z.x1, z.y + 4, foe)) {
          const owner = state.sides[z.side].fighter;
          const ch = P.findCharacter(owner.id);
          // ツタは一度つかまえたら消える。つかまえられないまま life が過ぎても消える
          if (hit(state, z.side, foe, ch.stats.skillPower, 0, 0, z.dir, "vine")) {
            foe.rootT = ch.skill.params.rootTime || 1.6;
            foe.vx = 0;
            z.done = true;
          }
        }
      }
      if (z.t < z.life) keep.push(z);
    }
    state.zones = keep;
  }

  // ---- 被弾 -------------------------------------------------------------
  // 当たったら true。無敵中・消えている・すでに倒れている相手には当たらない。
  // kb: ふっとびの基本の強さ（px/秒）。angle: 水平から上への角度（度）。dir: 飛ばす左右の向き
  function hit(state, bySide, target, dmg, kb, angle, dir, kind) {
    if (!target || target.down || target.hidden || target.invuln > 0) return false;
    const m = memberOf(state, target);
    if (m.hp <= 0) return false;
    const before = m.hp;
    m.hp = Math.max(0, m.hp - dmg);
    target.invuln = INVULN;
    target.hitT = 0.18;
    let power = 0;
    if (kb > 0) {
      power = kb * knockScale(m.hp);
      target.vx = dir * power * Math.cos(angle * DEG);
      target.vy = -power * Math.sin(angle * DEG);
      if (target.vy < 0) target.grounded = false;
      target.stunT = Math.min(MAX_STUN, power * STUN_PER_KB);
      target.rootT = 0;
      target.fastFall = false;
      // 吹っ飛ばされたら、出していた技は止まる
      if (target.action) {
        if (target.action.kind === "shade") target.hidden = false;
        target.action = null;
      }
    }
    state.events.push({
      type: "hit",
      side: target.side,
      by: bySide,
      kind,
      x: target.x,
      y: target.y - BODY_H / 2,
      dmg,
      power: Math.round(power),
      crystalsBefore: crystalsOf(before),
      crystalsAfter: crystalsOf(m.hp),
    });
    return true;
  }

  // 残りの HP が少ないほど遠くへ飛ぶ。満タンで 1 倍、0 に近いほど 1 + KB_GROWTH 倍
  function knockScale(hp) {
    return 1 + KB_GROWTH * (1 - Math.max(0, hp) / maxHp());
  }

  // ---- 2 体の押し合い ----------------------------------------------------
  // 地上で重なったときだけ、左右に少しずつ押し分ける（空中や吹っ飛び中はすれ違える）
  function separate(a, b) {
    if (!a || !b || a.down || b.down || a.hidden || b.hidden) return;
    if (!a.grounded || !b.grounded || a.stunT > 0 || b.stunT > 0) return;
    if (Math.abs(a.y - b.y) > 1) return;
    let dx = b.x - a.x;
    const overlap = BODY_W - Math.abs(dx);
    if (overlap <= 0) return;
    if (Math.abs(dx) < 1e-6) dx = a.side === 0 ? 1 : -1;
    const push = Math.min(2, overlap / 2);
    a.x -= sign(dx) * push;
    b.x += sign(dx) * push;
  }

  // ---- 補助 -------------------------------------------------------------
  function opponentOf(state, side) {
    return state.sides[1 - side].fighter;
  }

  function memberOf(state, f) {
    return state.sides[f.side].members[f.mi];
  }

  function drainEvents(state) {
    return state.events.splice(0, state.events.length);
  }

  P.BattleSim = {
    TICK,
    STAGE,
    BLAST,
    BODY_W,
    BODY_H,
    HP_PER_CRYSTAL,
    PHASE_TIME,
    NO_INPUT,
    createBattle,
    step,
    drainEvents,
    crystalsOf,
    opponentOf,
    memberOf,
    groundBelow,
    knockScale,
  };
})();
