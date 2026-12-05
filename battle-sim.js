// ぷちはじき — アクションバトルのシミュレーション（ゲームの状態更新）
//
// ここは「入力を受け取って状態を 1 ティック進める」ことだけをする。
//   - DOM・描画・キーボード・タイマー・Math.random に触らない
//   - 状態（state）はただの JSON にできる値だけで持つ（関数やキャラ定義への参照を入れない）
// 同じ初期状態に同じ入力列を同じ順で渡せば、どの端末でも同じ結果になる。
// オンライン対戦では、ホストが両プレイヤーの入力をそろえて step() に渡す。
//
// 横から見た 2D のプラットフォーム対戦。キャラは重力で落ち、床に立ち、2 段ジャンプで足場へ乗る。
// ステージは床・左右の壁・天井で囲んだ長方形の部屋で、外へは出られない（落下・場外はない）。
// クリスタルが減るのは攻撃が当たったときだけ。吹っ飛ばされたキャラは壁・天井・床で跳ね返る。
// 属性の相性（characters.js の ADVANTAGE）で、得意な相手へのダメージは 1.2 倍になる（hit() で掛ける）。
//
// 入力は 1 プレイヤー 1 ティックごとに次の形（battle-input.js が作る）。
//   { move: { x, y },   // 移動。x は -1〜1（左右）。y は使わない（下は drop で渡す）
//     jump: boolean,    // このティックでジャンプを押した（押した瞬間だけ true。押しっぱなしでは続けて跳ばない）
//     drop: boolean,    // 下を押している（すり抜け床から降りる・空中で急降下）
//     attack: boolean,  // 通常攻撃したい（押しっぱなしなら、攻撃間隔ごとに出つづける）
//     skill: boolean }  // スキルを使いたい（クールダウン中は無視する）
// 攻撃の向きは、キャラが向いている向き（最後に左右へ動いた向き）。
//
// 座標は横から見た「論理 px」。x は右、y は下が正。床の上面が y = 0、キャラの (x, y) は足元の中心。
"use strict";

(() => {
  const P = window.PUCHI;

  const TICK = 1 / 60; // 1 ティックの長さ（秒）。呼び出し側はこの刻みで step() を呼ぶ

  // ステージ：四方を壁で囲んだ部屋（内側の寸法。床の上面が bottom = 0）と、
  // 浮き足場 5 枚（下からすり抜けて乗れる）。足場の高さは、1 段目のジャンプ（約 120px）か
  // 2 段ジャンプで次の段へ届くように並べている
  const ROOM = { left: -660, right: 660, top: -660, bottom: 0 };
  const STAGE = {
    plats: [
      { x0: -420, x1: -230, y: -115 },
      { x0: 230, x1: 420, y: -115 },
      { x0: -130, x1: 130, y: -230 },
      { x0: -390, x1: -200, y: -345 },
      { x0: 200, x1: 390, y: -345 },
    ],
  };

  const BODY_W = 30; // キャラの当たり判定の幅
  const BODY_H = 40; // 高さ（足元から上へ）
  const HW = BODY_W / 2;
  const HP_PER_CRYSTAL = 100; // attack 100 でクリスタル 1 個
  const INVULN = 0.3; // 被弾後の無敵時間（秒）。0.31 秒おきの連続攻撃（サメハヤのかみつき）は両方当たる。もっと細かく当てる技は params.inv で短くする
  const SPAWN_X = 300; // 出撃位置（中心からの距離）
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
  const DROP_TIME = 0.25; // すり抜け床から降りたあと、足場に乗らない時間
  // 壁・天井・床にぶつかったときの跳ね返り。吹っ飛び中でこの速さを超えていれば、反発係数を掛けて跳ね返す。
  // それより遅ければ、その向きの速さを 0 にして止まる
  const BOUNCE_MIN = 260;
  const BOUNCE_K = 0.5;

  // ふっとび：技ごとの基本の強さ（params.kb）に、残りクリスタルが少ないほど大きくなる倍率を掛ける。
  // 満タンで 1 倍、クリスタルが残り少ないほど最大 1 + KB_GROWTH 倍まで飛びやすくなる
  const KB_GROWTH = 0.6;
  const STUN_PER_KB = 0.0012; // ふっとびの強さ 1 あたりの、操作できない時間（秒）
  const MAX_STUN = 0.9;
  const LOB_GRAVITY = 1200; // どんぐりにかかる重力
  const LOB_TIME = 0.55; // どんぐりが同じ高さへ落ちるまでの時間（params.time で技ごとに変えられる）
  // hit() の結果。当たった / バリアに止められた（どちらも弾は消える）
  const HIT = 1;
  const BLOCKED = 2;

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
      barrierT: 0, // バリアの残り時間（barrier のスキル）
      bufAtk: 0, // 先行入力の残り時間
      bufSkill: 0,
      action: null,
      down: false,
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
    // こうすると処理の順番で有利・不利が出ず、相打ち（同時に倒れる）も起こりうる。
    fighters.forEach((f, s) => updateFighter(state, f, sanitize(inputs && inputs[s]), dt));
    separate(fighters[0], fighters[1]);
    updateProjectiles(state, dt);
    updateZones(state, dt);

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
    if (f.barrierT > 0) {
      f.barrierT -= dt;
      if (f.barrierT <= 0) barrierBurst(state, f); // 何も止めないまま切れたら、その場ではじける
    }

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
      if (f.grounded && surfaceUnder(f) !== "floor") {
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
    } else if (a && (a.kind === "hop" || (a.kind === "lunge" && a.t < a.go))) {
      // 跳びかかり・踏みこみの間は、前へ決まった速さで進む
      f.vx = a.dir * a.speed;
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
      // 吹っ飛ばされて落ちる勢いは、上限で切らない（下へ強く飛ばされたら、床で跳ね返る）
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
      case "heal":
      case "cast":
        return 0.3;
      case "rise":
        return 0.8;
      case "tongue":
      case "quake":
      case "flash":
        return 0.25; // 大きく出す技は、その場でふんばる
      default:
        return 0.55; // 通常攻撃の最中は少しだけ動ける
    }
  }

  // ---- 地形との当たり ---------------------------------------------------
  // 足元が乗っている面。"floor"（床）、足場の番号、または null（空中）
  function surfaceUnder(f) {
    if (Math.abs(f.y - ROOM.bottom) < 0.5) return "floor";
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

  // 壁・天井・床にぶつかったとき、跳ね返すなら true（吹っ飛び中で、ぶつかる速さ v が十分に速い）。
  // false なら、呼び出し側でその向きの速さを 0 にして止める
  function bounceOff(f, v) {
    return f.stunT > 0 && Math.abs(v) > BOUNCE_MIN;
  }

  function moveAndCollide(state, f, dt) {
    const py = f.y;
    f.x += f.vx * dt;
    f.y += f.vy * dt;

    // 部屋の壁：体が壁の内側に収まるよう押し戻す。位置を毎ティック範囲の中へ戻すので、
    // どれだけ速く飛ばされても、すり抜けたりめり込んだりしない
    const minX = ROOM.left + HW;
    const maxX = ROOM.right - HW;
    if (f.x < minX || f.x > maxX) {
      const wall = f.x < minX ? -1 : 1;
      f.x = wall < 0 ? minX : maxX;
      if (f.vx * wall > 0) {
        if (bounceOff(f, f.vx)) {
          state.events.push({ type: "bounce", side: f.side, x: f.x + wall * HW, y: f.y - BODY_H / 2, nx: -wall, ny: 0, power: Math.round(Math.abs(f.vx)) });
          f.vx = -f.vx * BOUNCE_K;
        } else {
          f.vx = 0;
        }
      }
    }
    // 天井
    const minY = ROOM.top + BODY_H;
    if (f.y < minY) {
      f.y = minY;
      if (f.vy < 0) {
        if (bounceOff(f, f.vy)) {
          state.events.push({ type: "bounce", side: f.side, x: f.x, y: ROOM.top, nx: 0, ny: 1, power: Math.round(-f.vy) });
          f.vy = -f.vy * BOUNCE_K;
        } else {
          f.vy = 0;
        }
      }
    }
    // 床：強く叩きつけられたら跳ね上がり、そうでなければ着地する
    if (f.y >= ROOM.bottom) {
      if (f.vy > 0 && !f.grounded && bounceOff(f, f.vy)) {
        state.events.push({ type: "bounce", side: f.side, x: f.x, y: ROOM.bottom, nx: 0, ny: -1, power: Math.round(f.vy) });
        f.y = ROOM.bottom;
        f.vy = -f.vy * BOUNCE_K;
      } else {
        land(state, f, ROOM.bottom);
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

    // 立っていた足場の端を越えたら落ちる。空中ジャンプはそのまま残る
    if (f.grounded && surfaceUnder(f) === null) {
      f.grounded = false;
    }
  }

  // 位置を部屋の内側へ収める（技で瞬間移動したとき・押し合いのあと）
  function clampToRoom(f) {
    f.x = Math.max(ROOM.left + HW, Math.min(ROOM.right - HW, f.x));
    f.y = Math.max(ROOM.top + BODY_H, Math.min(ROOM.bottom, f.y));
  }

  // ---- 通常攻撃 ---------------------------------------------------------
  // 通常攻撃はキャラごとに type（動き方）と params（その動きの値）を持つ。type の一覧と params の意味は
  // characters.js の先頭にある。当たったときのダメージはどれも stats.attack（得意な属性なら ×1.2）。
  // 弾・地面から出るものは state.projectiles / state.zones に、体の前に出すものは f.action に入れる。
  // どれも JSON にできる値だけで持ち、乱数は使わない（同じ入力なら同じ結果になる）。
  function startNormal(state, f, ch) {
    const st = ch.stats;
    const p = ch.normal.params || {};
    const R = st.attackRange;
    f.atkCd = st.attackInterval;
    const dir = f.dir;
    const act = (kind, dur, hits = [], extra) => {
      f.action = { kind, normal: true, t: 0, dur, hits, hi: 0, dir, ...extra };
    };
    // 弾を撃つ・投げるだけの技は、出した側の動作を短く見せる
    const shoot = (dur = 0.15) => act("shoot", dur);
    const proj = (kind, tilt, o, extra) => addProjectile(state, f, kind, dir, tilt, { dmg: st.attack, ...o }, extra);
    switch (ch.normal.type) {
      case "melee": {
        const s = p.startup ?? 0.07;
        act("punch", s + (p.recover ?? 0.15), [s]);
        break;
      }
      case "multi": {
        const hits = [];
        for (let i = 0; i < (p.hits || 2); i++) hits.push((p.startup ?? 0.06) + i * (p.gap || 0.32));
        act("claw", hits[hits.length - 1] + 0.12, hits);
        break;
      }
      case "swing": {
        const s = p.startup ?? 0.1;
        act("swing", s + (p.recover ?? 0.2), [s]);
        break;
      }
      case "shot":
        proj("shot", 0, { speed: p.speed || 380, maxDist: R, radius: p.radius || 9, kb: p.kb || 150, angle: p.angle ?? 20 });
        shoot();
        break;
      case "lob":
        throwLob(state, f, ch, dir);
        shoot(0.25);
        break;
      case "beam": {
        const s = p.startup ?? 0.03;
        act("beam", s + 0.11, [s], { len: R });
        break;
      }
      case "wave":
        // 上下に揺れながら進む弾。shape: "sine"（なめらか）/ "zigzag"（折れ線）
        proj("wave", 0, { speed: p.speed || 300, maxDist: R, radius: p.radius || 10, kb: p.kb || 150, angle: p.angle ?? 25 }, {
          y0: f.y - BODY_H * 0.55,
          amp: p.amp || 22,
          wl: p.wavelength || 90,
          zig: p.shape === "zigzag",
        });
        shoot();
        break;
      case "spray": {
        // 細かい粒を扇に吐く。粒は短い距離で消える。同時に当たっても、無敵時間で 1 発ぶんだけ効く
        const n = p.count || 4;
        const spread = p.spread || 0.3;
        for (let i = 0; i < n; i++) {
          const a = n === 1 ? 0 : -spread + (2 * spread * i) / (n - 1);
          const reach = R * (0.8 + 0.2 * (((i * 7) % n) / Math.max(1, n - 1)));
          proj("spray", a, { speed: (p.speed || 360) * (1 - 0.06 * (i % 2)), maxDist: reach, radius: p.radius || 8, kb: p.kb || 120, angle: p.angle ?? 20 }, { slot: i });
        }
        shoot(0.2);
        break;
      }
      case "rapid": {
        // n 発を gap 秒おきに撃つ（撃つ時刻は hits に入れ、progressAction で弾を出す）
        const n = p.count || 3;
        const times = [];
        for (let i = 0; i < n; i++) times.push(i * (p.gap || 0.1));
        act("rapid", times[n - 1] + 0.12, times);
        break;
      }
      case "whip": {
        const s = p.startup ?? 0.12;
        act("whip", s + (p.recover ?? 0.22), [s]);
        break;
      }
      case "tongue":
        // 舌をのばして戻す。のびている途中で先が当たったら、相手を手前へ引き寄せる
        act("tongue", (p.out || 0.14) + (p.back || 0.18), [], { struck: false });
        break;
      case "drop": {
        // 前の相手の真上（いなければ前の地点）に出て、上から落ちてくる。
        // 高さが DROP_REACH より離れた相手はねらわない（別の段の相手を一方的に撃てないように）
        const foe = opponentOf(state, f.side);
        const level = foe && Math.abs(foe.y - f.y) <= DROP_REACH;
        const along = level ? aimAlong(state, f, dir, R * 1.2, R * 0.7, (p.delay ?? 0.25) + (p.height || 240) * 0.7 / (p.fallSpeed || 900)) : R * 0.7;
        const d = Math.max(p.minDist || 30, Math.min(R, along));
        const ty = level && along !== R * 0.7 ? foe.y : f.y;
        const tx = clampX(f.x + dir * d);
        const gy = groundBelow(tx, ty - 1);
        // 近い相手ほど低い所から落とす（出が早くなる）。遠いと height いっぱいの高さから
        const fall = (p.height || 240) * (0.45 + 0.55 * Math.min(1, d / R));
        const slant = p.slant || 0; // 斜めに落とす横のずれ（後ろから前へ）
        const top = Math.max(ROOM.top + 12, gy - fall);
        state.projectiles.push({
          id: state.nextId++, side: f.side, kind: "drop", cid: f.id,
          // 斜めに落とすものは、ねらった相手の体の真ん中の高さ（aimY）で tx を通る線に沿って落ちる
          x: tx - dir * slant, y: top, top, aimY: Math.min(gy, ty) - BODY_H / 2, vx: 0, vy: 0, tx, gy, slant, dir, splash: p.splash || 0,
          t: 0, delay: p.delay ?? 0.25, fallSpeed: p.fallSpeed || 900,
          dmg: st.attack, radius: p.radius || 12, kb: p.kb || 180, angle: p.angle ?? -20,
        });
        act("summon", 0.25);
        break;
      }
      case "float":
        // ゆっくり浮かぶ泡。だんだん止まり、life 秒で割れて pop の範囲に当たる
        proj("float", 0, { speed: p.speed || 260, maxDist: 9999, radius: p.radius || 16, kb: p.kb || 160, angle: p.angle ?? 60 }, {
          t: 0, life: p.life || 1.1, drag: p.drag || 2.2, rise: p.rise || 40, pop: p.pop || 40,
        });
        shoot(0.2);
        break;
      case "erupt": {
        // 自分が立つ高さの地面の、前の相手の足元から、少しおいて柱が噴き出す（上の段の相手には柱の高さまで届く）
        const along = aimAlong(state, f, dir, R * 1.2, R * 0.7, (p.delay ?? 0.3) * 0.8);
        const d = Math.max(p.minDist || 40, Math.min(R, along));
        const tx = clampX(f.x + dir * d);
        state.zones.push({
          id: state.nextId++, side: f.side, kind: "erupt", cid: f.id,
          x: tx, y: groundBelow(tx, f.y - 1), dir,
          // 近い相手ほど早く噴き出す（遠いと delay いっぱい待つ）
          w: p.width || 50, h: p.height || 110, delay: (p.delay ?? 0.3) * (0.5 + 0.5 * Math.min(1, d / R)), active: p.active || 0.2,
          life: (p.delay ?? 0.3) + (p.active || 0.2) + 0.25,
          t: 0, done: false,
        });
        act("summon", 0.3);
        break;
      }
      case "cloud":
        // ゆっくり前へ流れて止まり、しばらくその場に漂う。ふれた相手に 1 度当たって消える
        proj("cloud", 0, { speed: p.speed || 220, maxDist: 9999, radius: p.radius || 26, kb: p.kb || 120, angle: p.angle ?? 40 }, {
          t: 0, life: p.life || 1.4, stopAt: R, x0: f.x,
        });
        shoot(0.2);
        break;
      case "spin": {
        // その場で回って、前後どちらの相手にも当てる
        const hits = [];
        for (let i = 0; i < (p.hits || 2); i++) hits.push((p.startup ?? 0.06) + i * (p.gap || 0.16));
        act("spin", hits[hits.length - 1] + 0.12, hits);
        break;
      }
      case "hop":
        // 前へ小さく跳びかかる。跳んでいる間に体が相手にふれたら当たる（1 回だけ）
        f.vy = -(p.lift || 380);
        f.grounded = false;
        f.fastFall = false;
        act("hop", p.time || 0.6, [], { struck: false, speed: p.speed || 260 });
        break;
      case "lunge":
        // 前へ短く踏みこむ。踏みこんでいる間、体の前に当たり判定を出す（1 回だけ）
        act("lunge", (p.time || 0.16) + (p.recover ?? 0.14), [], { struck: false, speed: p.speed || 520, go: p.time || 0.16 });
        break;
      case "flash": {
        const s = p.startup ?? 0.08;
        act("flash", s + 0.16, [s], { len: R });
        break;
      }
      case "homing":
        // ゆっくり曲がって相手を追う弾
        proj("homing", 0, { speed: p.speed || 220, maxDist: R, radius: p.radius || 9, kb: p.kb || 130, angle: p.angle ?? 30 }, { turn: p.turn || 2.5 });
        shoot();
        break;
      case "bounce":
        // 床・足場ではずみながら転がる玉
        proj("bounce", -(p.toss ?? 0.5), { speed: p.speed || 300, maxDist: R, radius: p.radius || 11, kb: p.kb || 180, angle: p.angle ?? 40 }, {
          bv: p.bounceV || 380, bounces: 0, maxBounces: p.bounces || 3,
        });
        shoot(0.2);
        break;
      case "boomer":
        // 前へ飛んで戻ってくる。行きと帰りで 1 回ずつ当たる。arc は行きで上へ、帰りで下へふくらむ高さ
        proj("boomer", 0, { speed: 0, maxDist: R, radius: p.radius || 11, kb: p.kb || 150, angle: p.angle ?? 30 }, {
          t: 0, T: p.time || 0.8, x0: f.x + dir * HW, y0: f.y - BODY_H * 0.55, arc: p.arc || 0, legs: [false, false], dir,
          tether: !!p.tether,
        });
        shoot(0.2);
        break;
      case "split":
        // まっすぐ飛び、splitAt まで来たら 3 本に分かれる
        proj("split", 0, { speed: p.speed || 500, maxDist: R, radius: p.radius || 8, kb: p.kb || 130, angle: p.angle ?? 15 }, {
          splitAt: p.splitAt || R * 0.4, fan: p.fan || 0.28,
        });
        shoot();
        break;
      case "orbit": {
        // 体のまわりを回りながら、だんだん外へ広がる（うずまき）玉を n 個出す
        const n = p.count || 2;
        for (let i = 0; i < n; i++) {
          state.projectiles.push({
            id: state.nextId++, side: f.side, kind: "orbit", cid: f.id, owner: f.mi,
            x: f.x, y: f.y - BODY_H / 2, vx: 0, vy: 0, t: 0, T: p.time || 0.9,
            a0: (i * Math.PI * 2) / n, w: (p.spinRate || 7) * dir, r0: p.r0 || 22, r1: R,
            dmg: st.attack, radius: p.radius || 9, kb: p.kb || 140, angle: p.angle ?? 40,
          });
        }
        act("summon", 0.2);
        break;
      }
      case "quake": {
        // 地面をたたき（目の前に当たる）、そこから地面を這う衝撃波を出す
        const s = p.startup ?? 0.18;
        act("quake", s + 0.2, [s]);
        break;
      }
    }
    state.events.push({ type: "attack", side: f.side, id: f.id, kind: ch.normal.type, x: f.x, y: f.y, dir });
  }

  const DROP_REACH = 80; // 上から落とす技がねらう、高さの差の上限
  const clampX = (x) => Math.max(ROOM.left + 12, Math.min(ROOM.right - 12, x));

  // 前の向きに maxAlong 以内に、見えている相手がいれば、その横の距離。いなければ def。
  // lead 秒後に相手がいそうな所（今の横の速さのまま LEAD_K の割合だけ進む）をねらう。
  // 置き撃ちの技が、止まった相手にだけ当たり、走ってくる相手に外れつづける、にならないように
  const LEAD_K = 0.8;
  function aimAlong(state, f, dir, maxAlong, def, lead = 0) {
    const foe = opponentOf(state, f.side);
    if (foe && !foe.hidden && !foe.down) {
      const along = (foe.x + foe.vx * lead * LEAD_K - f.x) * dir;
      if (along > 0 && along <= maxAlong) return along;
    }
    return def;
  }

  // どんぐりは山なりに飛び、床か相手に当たった所ではじける。前に相手がいれば、その足元をねらう
  function throwLob(state, f, ch, dir) {
    const st = ch.stats;
    const p = ch.normal.params || {};
    const foe = opponentOf(state, f.side);
    let dist = st.attackRange;
    if (foe && !foe.hidden && !foe.down) {
      const along = (foe.x + foe.vx * (p.time || LOB_TIME) * 0.75 * LEAD_K - f.x) * dir;
      if (along > 0 && along <= st.attackRange * 1.2) dist = Math.min(st.attackRange, Math.max(40, along));
    }
    // 近い相手ほど低く速く投げる（遠い相手には time 秒の高い弧）
    const flight = (p.time || LOB_TIME) * (0.5 + 0.5 * (dist / st.attackRange));
    state.projectiles.push({
      id: state.nextId++,
      side: f.side,
      kind: "lob",
      cid: f.id,
      x: f.x + dir * HW,
      y: f.y - BODY_H * 0.7,
      vx: (dir * dist) / flight,
      vy: -0.5 * LOB_GRAVITY * flight,
      dmg: st.attack,
      radius: p.splash || 30,
      kb: p.kb || 300,
      angle: p.angle ?? 55,
    });
  }

  // CPU と テストが使う、通常攻撃の「当たる範囲」の目安。
  //   reach: 当たる横の距離（自分の中心から相手の中心まで）
  //   above / below: 相手がこれだけ上 / 下にいても当たる（px）
  //   omni: 後ろの相手にも当たる（向きを合わせなくてよい）
  //   close: 相手に張りつく技（近接）
  //   test: テストで、止まった相手を置く距離（中心どうし）
  function normalProfile(ch) {
    const p = ch.normal.params || {};
    const R = ch.stats.attackRange;
    const near = (extra = 0) => ({ reach: HW * 2 + R + extra, above: 34, below: 34, omni: false, close: true, test: HW * 2 + (R + extra) * 0.5 });
    switch (ch.normal.type) {
      case "melee":
      case "multi":
        return near();
      case "swing":
        return { ...near(), above: (p.height || 50) + 20 };
      case "whip":
        return { ...near(), close: false, test: HW * 2 + R * 0.75 };
      case "tongue":
        return { ...near(), close: false, test: HW * 2 + R * 0.7 };
      case "lunge": {
        const go = (p.speed || 520) * (p.time || 0.16) * 0.8;
        return { ...near(go), test: HW * 2 + R * 0.5 + go * 0.5 };
      }
      case "hop": {
        const d = (p.speed || 260) * (p.time || 0.6) * 0.7;
        return { reach: HW * 2 + d, above: 60, below: 34, omni: false, close: true, test: HW * 2 + d * 0.6 };
      }
      case "spin":
        return { reach: HW * 2 + R, above: R * 0.6, below: 30, omni: true, close: true, test: HW * 2 + R * 0.4 };
      case "flash":
        return { reach: HW + R, above: 30 + R * 0.35, below: 30 + R * 0.25, omni: false, close: false, test: HW + R * 0.6 };
      case "quake":
        return { reach: HW + R, above: 10, below: 10, omni: false, close: false, test: HW + R * 0.6 };
      case "orbit":
        return { reach: R * 0.95, above: R * 0.7, below: R * 0.5, omni: true, close: false, test: R * 0.7 };
      case "lob":
        return { reach: HW + R, above: 30, below: 30, omni: false, close: false, test: R * 0.7 };
      case "drop":
        return { reach: HW + R, above: DROP_REACH, below: DROP_REACH, omni: false, close: false, test: R * 0.6 };
      case "erupt":
        return { reach: HW + R, above: (p.height || 110) - 20, below: 10, omni: false, close: false, test: R * 0.6 };
      case "wave":
        return { reach: HW + R, above: 34 + (p.amp || 22) * 0.5, below: 34 + (p.amp || 22) * 0.5, omni: false, close: false, test: R * 0.6 };
      case "homing":
        return { reach: HW + R * 0.9, above: 120, below: 90, omni: false, close: false, test: R * 0.6 };
      case "boomer":
        return { reach: HW + R, above: 34 + (p.arc || 0) * 0.6, below: 34, omni: false, close: false, test: R * 0.6 };
      case "float":
        return { reach: HW + R, above: 60, below: 20, omni: false, close: false, test: R * 0.6 };
      case "cloud":
        return { reach: HW + R, above: 40, below: 30, omni: false, close: false, test: R * 0.7 };
      case "bounce":
        return { reach: HW + R, above: 20, below: 30, omni: false, close: false, test: R * 0.6 };
      case "spray":
        return { reach: HW + R * 0.85, above: 30 + R * Math.sin(p.spread || 0.3) * 0.6, below: 30 + R * Math.sin(p.spread || 0.3) * 0.6, omni: false, close: false, test: R * 0.55 };
      default: // shot・beam・rapid・split
        return { reach: HW + R, above: 34, below: 34, omni: false, close: false, test: R * 0.6 };
    }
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
        // ツタは足元の地面から前へ伸びる。空中で使ったら、真下の足場か床に出す。壁の向こうへは伸びない
        const gy = groundBelow(f.x, f.y);
        const x0 = f.x + dir * HW;
        const x1 = Math.max(ROOM.left, Math.min(ROOM.right, x0 + dir * (p.length || 190)));
        state.zones.push({
          id: state.nextId++,
          side: f.side,
          kind: "vine",
          cid: f.id,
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
      case "trap": {
        // 前の地面に罠を置く。壁の向こうには置かない。置ける数を超えたら、古い罠から消える
        const tx = Math.max(ROOM.left + 20, Math.min(ROOM.right - 20, f.x + dir * (p.dist ?? 50)));
        state.zones.push({
          id: state.nextId++,
          side: f.side,
          kind: "trap",
          cid: f.id,
          x: tx,
          y: groundBelow(tx, f.y),
          dir,
          radius: p.radius || 40,
          delay: p.delay ?? 0.5,
          life: p.life || 6,
          t: 0,
        });
        const mine = state.zones.filter((z) => z.kind === "trap" && z.side === f.side);
        const over = mine.length - (p.max || 1);
        if (over > 0) state.zones = state.zones.filter((z) => !mine.slice(0, over).includes(z));
        f.action = { kind: "cast", t: 0, dur: 0.25, hits: [], hi: 0, dir };
        break;
      }
      case "heal": {
        // クリスタルを戻す（5 個より上へは戻らない）。少しおいて、まわりの相手を押し返す
        const m = memberOf(state, f);
        const before = m.hp;
        m.hp = Math.min(maxHp(), m.hp + (p.amount || 0));
        state.events.push({ type: "heal", side: f.side, id: f.id, x: f.x, y: f.y - BODY_H / 2, amount: m.hp - before });
        f.action = { kind: "heal", t: 0, dur: 0.45, hits: [0.15], hi: 0, dir, radius: p.radius || 90 };
        break;
      }
      case "barrier":
        // バリアは動きを止めない。張っている間に当たった攻撃を 1 度だけ止めて、はじける
        f.barrierT = p.time || 2;
        f.action = { kind: "cast", t: 0, dur: 0.2, hits: [], hi: 0, dir };
        break;
      case "rise":
        // 上へ跳び上がる。跳び上がっている間、頭の上と前に当たり判定を出す
        f.vy = -(p.lift || 620);
        f.grounded = false;
        f.fastFall = false;
        f.action = { kind: "rise", t: 0, dur: p.time || 0.4, hits: [], hi: 0, dir, struck: false };
        break;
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

  // (x, y) の真下にある、いちばん近い面（足場か床）の高さ。部屋の中なら、少なくとも床がある
  function groundBelow(x, y) {
    let best = ROOM.bottom;
    for (const p of STAGE.plats) if (x >= p.x0 && x <= p.x1 && p.y >= y - 0.5 && p.y < best) best = p.y;
    return best;
  }

  // ---- 技の進行 ---------------------------------------------------------
  function progressAction(state, f, dt) {
    const a = f.action;
    const ch = charOf(f);
    const st = ch.stats;
    a.t += dt;
    const foe = opponentOf(state, f.side);

    // 決まった時刻に当たり判定を出す技（パンチ・爪・ビーム・渦など）。連射・地面たたきは、この時刻に弾を出す
    while (a.hi < a.hits.length && a.t >= a.hits[a.hi]) {
      const i = a.hi++;
      const np = ch.normal.params || {};
      if (a.kind === "rapid") {
        // 連射：撃つ時刻ごとに小さな弾を 1 発。少しずつ上下にずらす
        const tilt = (np.jitter || 0.05) * (i % 2 === 0 ? -1 : 1) * (i === 0 ? 0 : 1);
        addProjectile(state, f, "bullet", a.dir, tilt, {
          speed: np.speed || 520, maxDist: st.attackRange, dmg: st.attack, radius: np.radius || 6, kb: pick(np.kb, i, 90), angle: np.angle ?? 15,
        }, { inv: np.inv ?? 0.08, slot: i });
        continue;
      }
      if (a.kind === "quake") {
        // 地面をたたいた瞬間：目の前に当て、地面を這う衝撃波を出す（空中では衝撃波は出ない）
        if (foe && inMeleeReach(f, foe, np.slam || 30, a.dir)) hit(state, f.side, foe, st.attack, np.kb || 200, np.angle ?? 60, a.dir, "quake");
        if (f.grounded) {
          state.projectiles.push({
            id: state.nextId++, side: f.side, kind: "quake", cid: f.id,
            x: f.x + a.dir * (HW + 10), y: f.y, vx: a.dir * (np.speed || 360), vy: 0, travel: 0, maxDist: st.attackRange,
            dmg: st.attack, radius: np.waveH || 26, kb: np.kb || 200, angle: np.angle ?? 60,
          });
        }
        continue;
      }
      if (!foe) continue;
      if (a.kind === "punch" || a.kind === "claw") {
        const kb = pick(np.kb, i, 200);
        const ang = pick(np.angle, i, 35);
        if (inMeleeReach(f, foe, st.attackRange, a.dir)) hit(state, f.side, foe, st.attack, kb, ang, a.dir, a.kind, np.inv);
      } else if (a.kind === "swing") {
        // 振り下ろし・振り上げ：頭の上から前までの扇（四角で近似）。少し後ろまで届く
        const h = np.height || 50;
        const xa = f.x - a.dir * HW * (np.back ?? 0.6);
        const xb = f.x + a.dir * (HW + st.attackRange);
        if (rectHitsBody(Math.min(xa, xb), f.y - BODY_H - h, Math.max(xa, xb), f.y + 6, foe)) {
          hit(state, f.side, foe, st.attack, np.kb || 250, np.angle ?? 40, a.dir, "swing");
        }
      } else if (a.kind === "beam") {
        const w = np.width || 6;
        const by = f.y - BODY_H * 0.55;
        const bx0 = f.x + a.dir * HW * 0.6;
        const bx1 = bx0 + a.dir * a.len;
        if (rectHitsBody(Math.min(bx0, bx1), by - w, Math.max(bx0, bx1), by + w, foe)) {
          hit(state, f.side, foe, st.attack, np.kb || 120, np.angle ?? 15, a.dir, "beam");
        }
      } else if (a.kind === "whip") {
        // ムチ：体の前から range まで、細い帯。先のほう（tip の割合より先）に当たると強く飛ぶ
        const by = f.y - BODY_H * (np.yAt ?? 0.45);
        const w = np.width || 12;
        const bx0 = f.x + a.dir * HW;
        const bx1 = bx0 + a.dir * st.attackRange;
        if (rectHitsBody(Math.min(bx0, bx1), by - w, Math.max(bx0, bx1), by + w, foe)) {
          const along = (foe.x - f.x) * a.dir - HW;
          const tip = along >= st.attackRange * (np.tip ?? 0.65);
          hit(state, f.side, foe, st.attack, tip ? np.tipKb || 280 : np.kb || 120, tip ? np.tipAngle ?? 30 : np.angle ?? 15, a.dir, tip ? "whipTip" : "whip");
        }
      } else if (a.kind === "spin") {
        // 回転：体のまわりの円。後ろの相手は後ろへ飛ばす
        const cx = f.x;
        const cy = f.y - BODY_H / 2;
        if (circleHitsBody(cx, cy, HW + st.attackRange, foe)) {
          const d = Math.abs(foe.x - f.x) < 1 ? a.dir : sign(foe.x - f.x);
          hit(state, f.side, foe, st.attack, pick(np.kb, i, 150), pick(np.angle, i, 35), d, "spin", np.inv ?? 0.12);
        }
      } else if (a.kind === "flash") {
        // 閃光：前に広がる扇。根元は狭く、先へ行くほど上下に広い
        const along = (foe.x - f.x) * a.dir;
        const cy = f.y - BODY_H * 0.55;
        const half = 14 + Math.max(0, along) * Math.tan((np.cone || 30) * DEG);
        const fy0 = foe.y - BODY_H;
        if (along > -HW && along <= HW * 2 + a.len && foe.y > cy - half && fy0 < cy + half) {
          hit(state, f.side, foe, st.attack, np.kb || 160, np.angle ?? 25, a.dir, "flash");
        }
      } else if (a.kind === "ring" || a.kind === "heal") {
        const p = ch.skill.params;
        const dx = foe.x - f.x;
        const dy = foe.y - f.y;
        if (len(dx, dy) <= a.radius + HW) {
          hit(state, f.side, foe, st.skillPower, p.knockback || p.kb || 500, p.angle ?? 55, Math.abs(dx) < 1 ? f.dir : sign(dx), a.kind);
        }
      }
    }

    if (a.normal && foe && !a.struck && (a.kind === "hop" || a.kind === "lunge" || a.kind === "tongue")) {
      const np = ch.normal.params || {};
      let touch = false;
      if (a.kind === "hop") {
        touch = a.t > 0.04 && bodiesTouch(f, foe, np.pad ?? 6);
      } else if (a.kind === "lunge") {
        touch = a.t <= a.go + 0.04 && inMeleeReach(f, foe, st.attackRange, a.dir);
      } else {
        // 舌の先：のびる間に先が届いた所。のびきったら少しだけ止まる
        const out = np.out || 0.14;
        if (a.t <= out + 0.04) {
          const ext = Math.min(1, a.t / out) * st.attackRange;
          const tx = f.x + a.dir * (HW + ext);
          const ty = f.y - BODY_H * 0.5;
          touch = circleHitsBody(tx, ty, np.radius || 10, foe) || (inMeleeReach(f, foe, Math.max(0, ext - 6), a.dir) && Math.abs(foe.y - f.y) < 20);
        }
      }
      if (touch) {
        a.struck = true;
        // 舌は相手を手前へ引き寄せる（飛ばす向きを自分のほうにする）
        const d = a.kind === "tongue" ? -a.dir : a.dir;
        hit(state, f.side, foe, st.attack, np.kb || 200, np.angle ?? 35, d, a.kind);
      }
    }
    if (a.kind === "hop" && a.t > 0.08 && f.grounded) a.t = a.dur; // 着地したら終わる
    if (a.kind === "lunge" && a.t >= a.go && a.t - dt < a.go) f.vx *= 0.3; // 踏みこみの勢いを止める

    if (a.kind === "dash") {
      const p = ch.skill.params;
      if (!a.struck && foe && bodiesTouch(f, foe, 8)) {
        // 当たっても当たらなくても（無敵中でも）、1 回の突進で判定は 1 度だけ
        a.struck = true;
        hit(state, f.side, foe, st.skillPower, p.knockback, p.angle ?? 32, a.dir, "dash");
      }
      if (a.t >= a.dur) f.vx *= 0.35; // 突進の勢いを少し残して止まる
    } else if (a.kind === "rise") {
      // 跳び上がりの前半だけ当たる。1 回の技で判定は 1 度だけ
      const p = ch.skill.params;
      if (!a.struck && foe && a.t <= (p.active || 0.3)) {
        const xa = f.x - a.dir * HW;
        const xb = f.x + a.dir * (HW + (p.reach || 40));
        if (rectHitsBody(Math.min(xa, xb), f.y - BODY_H - (p.height || 60), Math.max(xa, xb), f.y + 4, foe)) {
          a.struck = true;
          hit(state, f.side, foe, st.skillPower, p.kb || 600, p.angle ?? 80, a.dir, "rise");
        }
      }
    } else if (a.kind === "shade") {
      const p = ch.skill.params;
      if (!a.appeared && a.t >= p.hideTime) {
        a.appeared = true;
        f.hidden = false;
        if (foe && !foe.down) {
          // 相手の背中側に出る。そこが壁の向こう、または足場の外（相手が足場の端にいる）なら、相手の正面側に出る
          const blocked = (x) => x < ROOM.left + HW || x > ROOM.right - HW || (foe.grounded && groundBelow(x, foe.y) !== foe.y);
          let bx = foe.x - foe.dir * p.behind;
          if (blocked(bx)) bx = foe.x + foe.dir * p.behind;
          f.x = bx;
          f.y = foe.y;
          f.vx = 0;
          f.vy = 0;
          clampToRoom(f);
          f.grounded = foe.grounded && groundBelow(f.x, foe.y) === f.y;
          a.dir = Math.abs(foe.x - f.x) < 1 ? -foe.dir : sign(foe.x - f.x);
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
  function addProjectile(state, f, kind, dir, tilt, o, extra) {
    const vx = Math.cos(tilt) * dir * o.speed;
    const vy = Math.sin(tilt) * o.speed;
    state.projectiles.push({
      id: state.nextId++,
      side: f.side,
      kind,
      cid: f.id,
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
      ...extra,
    });
  }

  // 弾が部屋の壁・天井・床に届いたか
  function hitsRoom(x, y) {
    return x <= ROOM.left || x >= ROOM.right || y <= ROOM.top || y >= ROOM.bottom;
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
        // 相手の体に当たるか、落ちてきて足場に着くか、壁・天井・床に当たったらはじける
        let burst = foe && !foe.hidden && !foe.down && circleHitsBody(pr.x, pr.y, 8, foe);
        if (!burst && pr.vy > 0) {
          for (const s of STAGE.plats) {
            if (py <= s.y && pr.y >= s.y && pr.x >= s.x0 && pr.x <= s.x1) {
              pr.y = s.y;
              burst = true;
              break;
            }
          }
        }
        if (!burst && hitsRoom(pr.x, pr.y)) {
          pr.x = Math.max(ROOM.left, Math.min(ROOM.right, pr.x));
          pr.y = Math.max(ROOM.top, Math.min(ROOM.bottom, pr.y));
          burst = true;
        }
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
      if (!moveProjectile(state, pr, foe, dt, keep)) continue;
      // ふれたら当たる。無敵中や消えている相手には当たらず、すり抜けて飛びつづける
      if (foe && touches(pr, foe)) {
        const d = pr.kind === "orbit" || pr.kind === "drop" ? (Math.abs(foe.x - pr.x) < 2 ? pr.dir || 1 : sign(foe.x - pr.x)) : pr.kind === "boomer" ? pr.dir * (boomerLeg(pr) ? -1 : 1) : sign(pr.vx || pr.dir || 1);
        const r = hit(state, pr.side, foe, pr.dmg, pr.kb, pr.angle, d, pr.kind, pr.inv);
        if (r && pr.kind === "boomer") {
          // ブーメランは行きと帰りで 1 回ずつ。当たっても飛びつづける
          pr.legs[boomerLeg(pr)] = true;
        } else if (r) {
          if (pr.kind === "float") state.events.push({ type: "pop", side: pr.side, id: pr.cid, x: pr.x, y: pr.y, radius: pr.pop });
          continue;
        }
      }
      keep.push(pr);
    }
    state.projectiles = keep;
  }

  const boomerLeg = (pr) => (pr.t / pr.T < 0.5 ? 0 : 1);

  function touches(pr, foe) {
    if (foe.down || foe.hidden) return false;
    if (pr.kind === "boomer" && pr.legs[boomerLeg(pr)]) return false;
    if (pr.kind === "drop" && pr.t < pr.delay) return false; // 落ちはじめる前は当たらない
    if (pr.kind === "quake") return rectHitsBody(pr.x - 12, pr.y - pr.radius, pr.x + 12, pr.y + 2, foe);
    return circleHitsBody(pr.x, pr.y, pr.radius, foe);
  }

  // 弾を 1 ティック動かす。消えるなら false。新しく生まれた弾は keep へ入れる
  function moveProjectile(state, pr, foe, dt, keep) {
    switch (pr.kind) {
      case "wave": {
        // 横はまっすぐ、縦は進んだ距離に合わせて揺れる
        pr.x += pr.vx * dt;
        pr.travel += Math.abs(pr.vx) * dt;
        const u = pr.travel / pr.wl;
        const k = pr.zig ? 2 * Math.abs(2 * (u + 0.25 - Math.floor(u + 0.75))) - 1 : Math.sin(u * Math.PI * 2);
        pr.y = pr.y0 - pr.amp * k; // 上へ揺れはじめる
        // 床すれすれまで下がっても消えない（消えるのは左右の壁だけ）
        return pr.travel < pr.maxDist && pr.x > ROOM.left && pr.x < ROOM.right;
      }
      case "homing": {
        // 向きを、相手の体の中ほどへ毎秒 turn ラジアンまで曲げる（見えない相手は追わない）
        if (foe && !foe.hidden && !foe.down) {
          const want = Math.atan2(foe.y - BODY_H / 2 - pr.y, foe.x - pr.x);
          const cur = Math.atan2(pr.vy, pr.vx);
          let diff = want - cur;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const turn = Math.max(-pr.turn * dt, Math.min(pr.turn * dt, diff));
          const sp = len(pr.vx, pr.vy);
          pr.vx = Math.cos(cur + turn) * sp;
          pr.vy = Math.sin(cur + turn) * sp;
        }
        break;
      }
      case "float": {
        // だんだん遅くなり、ゆっくり浮かぶ。life 秒で割れて、まわり（pop）に当たる
        pr.t += dt;
        pr.vx *= Math.exp(-pr.drag * dt);
        pr.vy = -pr.rise;
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        if (pr.t >= pr.life || hitsRoom(pr.x, pr.y)) {
          state.events.push({ type: "pop", side: pr.side, id: pr.cid, x: pr.x, y: pr.y, radius: pr.pop });
          if (foe && !foe.down && circleHitsBody(pr.x, pr.y, pr.pop, foe)) {
            hit(state, pr.side, foe, pr.dmg, pr.kb, pr.angle, Math.abs(foe.x - pr.x) < 2 ? sign(pr.vx) : sign(foe.x - pr.x), "float");
          }
          return false;
        }
        return true;
      }
      case "cloud": {
        // 前へ流れて stopAt で止まり、life 秒たったら消える
        pr.t += dt;
        const moved = Math.abs(pr.x - pr.x0);
        if (moved < pr.stopAt) pr.x += pr.vx * dt * Math.max(0.15, 1 - moved / pr.stopAt);
        pr.y += Math.sin(pr.t * 5) * 6 * dt; // ふわふわ
        pr.x = clampX(pr.x);
        return pr.t < pr.life;
      }
      case "bounce": {
        const py = pr.y;
        pr.vy += LOB_GRAVITY * dt;
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        pr.travel += Math.abs(pr.vx) * dt;
        // 床・足場に落ちてきたら、決まった強さで跳ね返る
        if (pr.vy > 0) {
          let floorY = null;
          if (pr.y >= ROOM.bottom) floorY = ROOM.bottom;
          else for (const s of STAGE.plats) if (py <= s.y && pr.y >= s.y && pr.x >= s.x0 && pr.x <= s.x1) floorY = s.y;
          if (floorY !== null) {
            pr.y = floorY - 0.5;
            pr.vy = -pr.bv;
            pr.bounces++;
            state.events.push({ type: "land", side: pr.side, x: pr.x, y: floorY, small: true });
            if (pr.bounces > pr.maxBounces) return false;
          }
        }
        return pr.travel < pr.maxDist && pr.x > ROOM.left && pr.x < ROOM.right && pr.y > ROOM.top;
      }
      case "boomer": {
        // 発射点から前へ R まで行って戻る。arc があれば、行きで上・帰りで下へふくらむ
        pr.t += dt;
        const u = Math.min(1, pr.t / pr.T);
        pr.x = Math.max(ROOM.left + 4, Math.min(ROOM.right - 4, pr.x0 + pr.dir * pr.maxDist * Math.sin(Math.PI * u)));
        pr.y = pr.y0 - pr.arc * Math.sin(Math.PI * 2 * u);
        return u < 1;
      }
      case "split": {
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        pr.travel += len(pr.vx, pr.vy) * dt;
        if (hitsRoom(pr.x, pr.y)) return false;
        if (pr.travel >= pr.splitAt) {
          // 3 本に分かれる（色の順番 slot は描画が使う）
          const sp = len(pr.vx, pr.vy);
          const dir = sign(pr.vx);
          for (let i = 0; i < 3; i++) {
            const a = (i - 1) * pr.fan;
            keep.push({
              id: state.nextId++, side: pr.side, kind: "splitlet", cid: pr.cid, slot: i,
              x: pr.x, y: pr.y, vx: Math.cos(a) * dir * sp, vy: Math.sin(a) * sp, travel: pr.travel, maxDist: pr.maxDist,
              dmg: pr.dmg, radius: pr.radius, kb: pr.kb, angle: pr.angle,
            });
          }
          state.events.push({ type: "split", side: pr.side, id: pr.cid, x: pr.x, y: pr.y });
          return false;
        }
        return true;
      }
      case "orbit": {
        // 出した本人のまわりを回りながら外へ広がる。本人が入れ替わったら消える
        const owner = state.sides[pr.side].fighter;
        if (!owner || owner.down || owner.id !== pr.cid || owner.mi !== pr.owner) return false;
        pr.t += dt;
        const u = Math.min(1, pr.t / pr.T);
        const r = pr.r0 + (pr.r1 - pr.r0) * u;
        const a = pr.a0 + pr.w * pr.t;
        pr.x = owner.x + Math.cos(a) * r;
        pr.y = owner.y - BODY_H / 2 + Math.sin(a) * r * 0.75;
        pr.dir = sign(Math.cos(a));
        return u < 1;
      }
      case "drop": {
        // 少し待ってから落ちる。斜めのものは、着く所（tx）へ向かって横にも動く
        pr.t += dt;
        if (pr.t < pr.delay) return true;
        const total = Math.max(1, pr.aimY - pr.top);
        pr.y = Math.min(pr.gy, pr.y + pr.fallSpeed * dt);
        pr.vy = pr.fallSpeed;
        pr.x = clampX(pr.tx - pr.dir * pr.slant * (1 - (pr.y - pr.top) / total));
        if (pr.y < pr.gy) return true;
        // 地面に着いたら砕け、足元の小さな範囲（splash）に当たる
        state.events.push({ type: "shatter", side: pr.side, id: pr.cid, x: pr.x, y: pr.gy });
        if (foe && !foe.down && pr.splash > 0 && circleHitsBody(pr.x, pr.gy - 6, pr.splash, foe)) {
          hit(state, pr.side, foe, pr.dmg, pr.kb, pr.angle, Math.abs(foe.x - pr.x) < 2 ? pr.dir : sign(foe.x - pr.x), "drop");
        }
        return false;
      }
      case "quake": {
        // 地面を這う。足場の端（その先に同じ高さの地面がない）で消える
        pr.x += pr.vx * dt;
        pr.travel += Math.abs(pr.vx) * dt;
        if (pr.travel >= pr.maxDist || pr.x <= ROOM.left || pr.x >= ROOM.right) return false;
        return groundBelow(pr.x, pr.y - 1) === pr.y;
      }
      default:
        break;
    }
    // まっすぐ（shot・spray・bullet・splitlet・star・homing）
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    pr.travel += len(pr.vx, pr.vy) * dt;
    return pr.travel < pr.maxDist && !hitsRoom(pr.x, pr.y);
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
          const r = hit(state, z.side, foe, ch.stats.skillPower, 0, 0, z.dir, "vine");
          if (r === HIT) {
            foe.rootT = ch.skill.params.rootTime || 1.6;
            foe.vx = 0;
          }
          if (r) z.done = true;
        }
      } else if (z.kind === "erupt" && !z.done && z.t >= z.delay && z.t <= z.delay + z.active) {
        // 噴き出す柱：足元から上へ高さ h の帯。当たったら消えずに、見た目のため残る（当たりは 1 度だけ）
        const foe = opponentOf(state, z.side);
        if (foe && rectHitsBody(z.x - z.w / 2, z.y - z.h, z.x + z.w / 2, z.y + 4, foe)) {
          const ch = P.findCharacter(z.cid);
          const np = ch.normal.params || {};
          const d = Math.abs(foe.x - z.x) < 2 ? z.dir : sign(foe.x - z.x);
          if (hit(state, z.side, foe, ch.stats.attack, np.kb || 300, np.angle ?? 80, d, "erupt")) z.done = true;
        }
      } else if (z.kind === "trap" && z.t >= z.delay) {
        // 罠：動きだしたあと、相手の体が範囲に入ったらはじける（無敵中・消えている相手には反応しない）
        const foe = opponentOf(state, z.side);
        if (foe && !foe.down && circleHitsBody(z.x, z.y - 8, z.radius, foe)) {
          const owner = state.sides[z.side].fighter;
          const ch = P.findCharacter(owner.id);
          const p = ch.skill.params;
          const d = Math.abs(foe.x - z.x) < 2 ? -foe.dir : sign(foe.x - z.x);
          if (hit(state, z.side, foe, ch.stats.skillPower, p.kb || 450, p.angle ?? 70, d, "trap")) {
            state.events.push({ type: "trap", side: z.side, id: z.cid, x: z.x, y: z.y });
            continue; // はじけた罠は消える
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
  // inv: 当てたあとの相手の無敵時間（省略で INVULN）。連射・回転のように細かく当てる技だけが短くする
  function hit(state, bySide, target, dmg, kb, angle, dir, kind, inv) {
    if (!target || target.down || target.hidden || target.invuln > 0) return false;
    const m = memberOf(state, target);
    if (m.hp <= 0) return false;
    // バリアを張っていれば、ダメージもふっとびも受けずに止めて、バリアがはじける
    if (target.barrierT > 0) {
      target.invuln = 0.15;
      state.events.push({ type: "block", side: target.side, by: bySide, kind, x: target.x, y: target.y - BODY_H / 2 });
      barrierBurst(state, target);
      return BLOCKED;
    }
    // 属性の相性：攻める側（いま出ているキャラ）が得意な属性なら ADVANTAGE_MULT 倍。
    // 小数の誤差で「ちょうど 1.2 倍」がずれないよう、0.01 の単位に丸める
    const attacker = state.sides[bySide] && state.sides[bySide].fighter;
    const mult = attacker ? P.affinityMultiplier(charOf(attacker).element, charOf(target).element) : 1;
    const base = dmg;
    dmg = Math.round(dmg * mult * 100) / 100;
    const before = m.hp;
    m.hp = Math.max(0, m.hp - dmg);
    target.invuln = inv ?? INVULN;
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
      base,
      adv: mult > 1,
      power: Math.round(power),
      crystalsBefore: crystalsOf(before),
      crystalsAfter: crystalsOf(m.hp),
    });
    return HIT;
  }

  // バリアがはじける：まわり（radius）にいる相手を飛ばす。バリアは消える
  function barrierBurst(state, f) {
    f.barrierT = 0;
    if (f.down) return;
    const ch = charOf(f);
    const p = ch.skill.params || {};
    state.events.push({ type: "burst", side: f.side, id: f.id, x: f.x, y: f.y - BODY_H / 2, radius: p.radius || 90 });
    const foe = opponentOf(state, f.side);
    if (!foe || foe.down) return;
    const dx = foe.x - f.x;
    const dy = foe.y - f.y;
    if (len(dx, dy) <= (p.radius || 90) + HW) {
      hit(state, f.side, foe, ch.stats.skillPower, p.kb || 500, p.angle ?? 45, Math.abs(dx) < 1 ? f.dir : sign(dx), "barrier");
    }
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
    // 壁際では、押された側が壁より外へ出ないようにする
    clampToRoom(a);
    clampToRoom(b);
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
    ROOM,
    STAGE,
    SPAWN_X,
    BODY_W,
    BODY_H,
    HP_PER_CRYSTAL,
    PHASE_TIME,
    HIT,
    BLOCKED,
    NO_INPUT,
    createBattle,
    step,
    drainEvents,
    crystalsOf,
    opponentOf,
    memberOf,
    groundBelow,
    knockScale,
    normalProfile,
  };
})();
