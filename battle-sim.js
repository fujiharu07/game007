// ぷちはじき — アクションバトルのシミュレーション（ゲームの状態更新）
//
// ここは「入力を受け取って状態を 1 ティック進める」ことだけをする。
//   - DOM・描画・キーボード・タイマー・Math.random に触らない
//   - 状態（state）はただの JSON にできる値だけで持つ（関数やキャラ定義への参照を入れない）
// 同じ初期状態に同じ入力列を同じ順で渡せば、どの端末でも同じ結果になる。
// オンライン対戦では、両プレイヤーの入力をそろえてから step() に渡せばよい。
//
// 入力は 1 プレイヤー 1 ティックごとに次の形（battle-input.js が作る）。
//   { move: { x, y },   // 移動。長さ 0〜1（スティックのアナログ値もそのまま入る）
//     attack: boolean,  // 通常攻撃したい（押しっぱなしなら、攻撃間隔ごとに出つづける）
//     skill: boolean,   // スキルを使いたい（クールダウン中は無視する）
//     aim: { x, y } | null }  // 向き。null なら移動の向きを使う
//
// 座標は床を真上から見た「論理 px」。x は右、y は奥から手前。描画側で斜めに潰して 2.5D に見せる。
"use strict";

(() => {
  const P = window.PUCHI;

  const TICK = 1 / 60; // 1 ティックの長さ（秒）。呼び出し側はこの刻みで step() を呼ぶ
  const ARENA = { rx: 300, ry: 200 }; // 楕円形のアリーナの半径
  const BODY_R = 18; // キャラの当たり判定の半径
  const HP_PER_CRYSTAL = 100; // attack 100 でクリスタル 1 個
  const INVULN = 0.3; // 被弾後の無敵時間（秒）。闇の 2 連爪（0.32 秒間隔）は両方当たる
  const SPAWN_X = 170; // 出撃位置（中心からの距離）
  const FIRST_SKILL_CD = 3; // 出撃直後のスキルのクールダウン
  const KNOCK_DAMP = 7;
  const INPUT_BUFFER = 0.2; // 技の最中に押された攻撃・スキルを、この秒数だけ覚えておいて、終わりしだい出す // はね飛ばされた勢いの減り方（大きいほどすぐ止まる）
  const PHASE_TIME = { intro: 2.4, ko: 1.5, next: 1.4 };

  const NO_INPUT = Object.freeze({ move: Object.freeze({ x: 0, y: 0 }), attack: false, skill: false, aim: null });

  const charOf = (f) => P.findCharacter(f.id);
  const crystalsOf = (hp) => Math.ceil(hp / HP_PER_CRYSTAL - 1e-9);
  const len = (x, y) => Math.hypot(x, y);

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
        members: ids.map((id) => ({ id, hp: P.CRYSTAL_COUNT * HP_PER_CRYSTAL })),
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
      vx: 0, // はね飛ばされた勢い
      vy: 0,
      face: { x: dir, y: 0 },
      moving: false,
      atkCd: 0,
      skillCd: FIRST_SKILL_CD,
      invuln: 0,
      rootT: 0, // 足止めの残り時間
      hitT: 0, // 被弾の点滅用
      hidden: false, // 闇のかげわたり中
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
    let mx = num(inp.move && inp.move.x);
    let my = num(inp.move && inp.move.y);
    const ml = len(mx, my);
    if (ml > 1) {
      mx /= ml;
      my /= ml;
    }
    let aim = null;
    if (inp.aim) {
      const ax = num(inp.aim.x);
      const ay = num(inp.aim.y);
      const al = len(ax, ay);
      if (al > 1e-6) aim = { x: ax / al, y: ay / al };
    }
    return { move: { x: mx, y: my }, attack: !!inp.attack, skill: !!inp.skill, aim };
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

    const mlen = len(inp.move.x, inp.move.y);
    f.moving = mlen > 0.1;
    // 技の最中は向きを固定する（突進の途中で曲がらない、など）
    if (!f.action) {
      if (inp.aim) f.face = inp.aim;
      else if (f.moving) f.face = { x: inp.move.x / mlen, y: inp.move.y / mlen };
    }

    f.bufAtk = inp.attack ? INPUT_BUFFER : Math.max(0, f.bufAtk - dt);
    f.bufSkill = inp.skill ? INPUT_BUFFER : Math.max(0, f.bufSkill - dt);
    // スキルは通常攻撃の動作を打ち消して出せる（攻撃の途中で押したスキルが出ない、をなくす）
    if (f.action && f.action.normal && f.bufSkill > 0 && f.skillCd <= 0) {
      f.action = null;
      if (inp.aim) f.face = inp.aim;
    }
    if (f.action) progressAction(state, f, dt);
    if (!f.action) {
      if (f.bufSkill > 0 && f.skillCd <= 0) {
        f.bufSkill = 0;
        startSkill(state, f, ch);
      } else if (f.bufAtk > 0 && f.atkCd <= 0) {
        f.bufAtk = 0;
        startNormal(state, f, ch);
      }
    }

    let speed = st.moveSpeed * moveFactor(f);
    if (f.rootT > 0) speed = 0;
    f.x += (inp.move.x * speed + f.vx) * dt;
    f.y += (inp.move.y * speed + f.vy) * dt;
    const damp = Math.exp(-KNOCK_DAMP * dt);
    f.vx *= damp;
    f.vy *= damp;
    clampToArena(f);
  }

  function moveFactor(f) {
    const a = f.action;
    if (!a) return 1;
    switch (a.kind) {
      case "dash":
        return 0; // 突進中は progressAction で動かす
      case "shade":
        return a.appeared ? 0.2 : 1.25; // 消えている間は少し速く動ける
      case "ring":
      case "cast":
        return 0.3;
      default:
        return 0.45; // 通常攻撃の最中は少しだけ動ける
    }
  }

  // ---- 通常攻撃 ---------------------------------------------------------
  function startNormal(state, f, ch) {
    const st = ch.stats;
    const p = ch.normal.params || {};
    f.atkCd = st.attackInterval;
    const face = { ...f.face };
    switch (ch.normal.type) {
      case "melee":
        f.action = { kind: "punch", normal: true, t: 0, dur: 0.22, hits: [0.07], hi: 0, dir: face };
        break;
      case "multi": {
        const hits = [];
        for (let i = 0; i < (p.hits || 2); i++) hits.push(0.06 + i * (p.gap || 0.32));
        f.action = { kind: "claw", normal: true, t: 0, dur: hits[hits.length - 1] + 0.12, hits, hi: 0, dir: face };
        break;
      }
      case "shot":
        addProjectile(state, f, "shot", face, {
          speed: p.speed || 380,
          maxDist: st.attackRange,
          dmg: st.attack,
          radius: p.radius || 9,
          kb: 90,
        });
        f.action = { kind: "shoot", normal: true, t: 0, dur: 0.15, hits: [], hi: 0, dir: face };
        break;
      case "lob":
        throwLob(state, f, ch, face);
        f.action = { kind: "throw", normal: true, t: 0, dur: 0.25, hits: [], hi: 0, dir: face };
        break;
      case "beam":
        f.action = { kind: "beam", normal: true, t: 0, dur: 0.14, hits: [0.03], hi: 0, dir: face, len: st.attackRange };
        break;
    }
    state.events.push({ type: "attack", side: f.side, id: f.id });
  }

  // どんぐりは山なりに飛び、落ちた所で当たる。狙った向きの近くに相手がいれば、
  // その手前に落とす（スマホでも当てやすいように、向きのずれは 35 度まで許す）
  function throwLob(state, f, ch, dir) {
    const st = ch.stats;
    const p = ch.normal.params || {};
    const foe = opponentOf(state, f.side);
    let dist = st.attackRange;
    if (foe && !foe.hidden) {
      const dx = foe.x - f.x;
      const dy = foe.y - f.y;
      const along = dx * dir.x + dy * dir.y;
      const d = len(dx, dy);
      if (d > 1 && along / d > Math.cos((35 * Math.PI) / 180)) dist = Math.min(st.attackRange, Math.max(40, along));
    }
    state.projectiles.push({
      id: state.nextId++,
      side: f.side,
      kind: "lob",
      x: f.x,
      y: f.y,
      z: 0,
      sx: f.x,
      sy: f.y,
      tx: f.x + dir.x * dist,
      ty: f.y + dir.y * dist,
      t: 0,
      dur: 0.32 + dist / 520,
      peak: p.peak || 70,
      dmg: st.attack,
      radius: p.splash || 30,
    });
  }

  // ---- スキル -----------------------------------------------------------
  function startSkill(state, f, ch) {
    const st = ch.stats;
    const p = ch.skill.params || {};
    f.skillCd = st.skillCooldown;
    const face = { ...f.face };
    switch (ch.skill.type) {
      case "dash":
        f.action = { kind: "dash", t: 0, dur: p.time || 0.34, hits: [], hi: 0, dir: face, struck: false };
        break;
      case "ring":
        f.action = { kind: "ring", t: 0, dur: 0.5, hits: [0.12], hi: 0, dir: face, radius: p.radius || 115 };
        break;
      case "vine":
        state.zones.push({
          id: state.nextId++,
          side: f.side,
          kind: "vine",
          x: f.x + face.x * BODY_R,
          y: f.y + face.y * BODY_R,
          dir: face,
          length: p.length || 190,
          width: p.width || 70,
          delay: p.delay || 0.3,
          life: p.life || 1.1,
          t: 0,
          done: false,
        });
        f.action = { kind: "cast", t: 0, dur: 0.3, hits: [], hi: 0, dir: face };
        break;
      case "spread": {
        const n = p.count || 3;
        const spread = p.spread || 0.42;
        const base = Math.atan2(face.y, face.x);
        for (let i = 0; i < n; i++) {
          const a = base + (n === 1 ? 0 : -spread + (2 * spread * i) / (n - 1));
          addProjectile(state, f, "star", { x: Math.cos(a), y: Math.sin(a) }, {
            speed: p.speed || 430,
            maxDist: p.range || 330,
            dmg: st.skillPower,
            radius: p.radius || 12,
            kb: 160,
          });
        }
        f.action = { kind: "cast", t: 0, dur: 0.25, hits: [], hi: 0, dir: face };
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
          dir: face,
          appeared: false,
          struck: false,
        };
        break;
    }
    state.events.push({ type: "skill", side: f.side, id: f.id, x: f.x, y: f.y });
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
      a.hi++;
      if (!foe) continue;
      if (a.kind === "punch" || a.kind === "claw") {
        if (inMeleeReach(f, foe, st.attackRange, a.dir)) hit(state, f, foe, st.attack, a.dir.x * 120, a.dir.y * 120, a.kind);
      } else if (a.kind === "beam") {
        const w = (ch.normal.params && ch.normal.params.width) || 6;
        const sx = f.x + a.dir.x * BODY_R * 0.6;
        const sy = f.y + a.dir.y * BODY_R * 0.6;
        if (segDist(foe.x, foe.y, sx, sy, sx + a.dir.x * a.len, sy + a.dir.y * a.len) <= BODY_R + w) {
          hit(state, f, foe, st.attack, a.dir.x * 60, a.dir.y * 60, "beam");
        }
      } else if (a.kind === "ring") {
        const dx = foe.x - f.x;
        const dy = foe.y - f.y;
        const d = len(dx, dy) || 1;
        if (d <= a.radius + BODY_R) {
          const kb = ch.skill.params.knockback || 460;
          hit(state, f, foe, st.skillPower, (dx / d) * kb, (dy / d) * kb, "ring");
        }
      }
    }

    if (a.kind === "dash") {
      const p = ch.skill.params;
      f.x += a.dir.x * p.speed * dt;
      f.y += a.dir.y * p.speed * dt;
      if (!a.struck && foe && len(foe.x - f.x, foe.y - f.y) <= BODY_R * 2 + 8) {
        // 当たっても当たらなくても（無敵中でも）、1 回の突進で判定は 1 度だけ
        a.struck = true;
        hit(state, f, foe, st.skillPower, a.dir.x * p.knockback, a.dir.y * p.knockback, "dash");
      }
    } else if (a.kind === "shade") {
      const p = ch.skill.params;
      if (!a.appeared && a.t >= p.hideTime) {
        a.appeared = true;
        f.hidden = false;
        if (foe) {
          // 相手の背中側に出る。壁で出られないときは、相手をはさんだ反対側に出る
          let bx = foe.x - foe.face.x * p.behind;
          let by = foe.y - foe.face.y * p.behind;
          if (!insideArena(bx, by)) {
            bx = foe.x + foe.face.x * p.behind;
            by = foe.y + foe.face.y * p.behind;
          }
          f.x = bx;
          f.y = by;
          const d = len(foe.x - f.x, foe.y - f.y) || 1;
          a.dir = { x: (foe.x - f.x) / d, y: (foe.y - f.y) / d };
          f.face = a.dir;
          clampToArena(f);
        }
        state.events.push({ type: "appear", side: f.side, id: f.id, x: f.x, y: f.y });
      }
      if (a.appeared && !a.struck && a.t >= p.hideTime + 0.1) {
        a.struck = true;
        if (foe && len(foe.x - f.x, foe.y - f.y) <= p.slashRange) {
          hit(state, f, foe, st.skillPower, a.dir.x * 200, a.dir.y * 200, "shade");
        }
      }
    }

    if (a.t >= a.dur) {
      if (a.kind === "shade") f.hidden = false;
      f.action = null;
    }
  }

  function inMeleeReach(f, foe, range, dir) {
    const dx = foe.x - f.x;
    const dy = foe.y - f.y;
    const d = len(dx, dy);
    if (d > range + BODY_R) return false;
    if (d < BODY_R * 1.5) return true; // くっついていれば向きは問わない
    return (dx * dir.x + dy * dir.y) / d >= Math.cos((70 * Math.PI) / 180);
  }

  // ---- 弾 ---------------------------------------------------------------
  function addProjectile(state, f, kind, dir, o) {
    state.projectiles.push({
      id: state.nextId++,
      side: f.side,
      kind,
      x: f.x + dir.x * BODY_R,
      y: f.y + dir.y * BODY_R,
      z: 0,
      vx: dir.x * o.speed,
      vy: dir.y * o.speed,
      travel: 0,
      maxDist: o.maxDist,
      dmg: o.dmg,
      radius: o.radius,
      kb: o.kb,
    });
  }

  function updateProjectiles(state, dt) {
    const keep = [];
    for (const pr of state.projectiles) {
      const foe = opponentOf(state, pr.side);
      if (pr.kind === "lob") {
        pr.t += dt;
        const u = Math.min(1, pr.t / pr.dur);
        pr.x = pr.sx + (pr.tx - pr.sx) * u;
        pr.y = pr.sy + (pr.ty - pr.sy) * u;
        pr.z = 4 * pr.peak * u * (1 - u);
        if (u >= 1) {
          state.events.push({ type: "land", side: pr.side, x: pr.x, y: pr.y });
          if (foe && len(foe.x - pr.x, foe.y - pr.y) <= pr.radius + BODY_R) {
            const d = len(foe.x - pr.x, foe.y - pr.y) || 1;
            hit(state, null, foe, pr.dmg, ((foe.x - pr.x) / d) * 100, ((foe.y - pr.y) / d) * 100, "lob", pr.side);
          }
          continue;
        }
        keep.push(pr);
        continue;
      }
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.travel += len(pr.vx, pr.vy) * dt;
      if (pr.travel >= pr.maxDist || !insideArena(pr.x, pr.y)) continue;
      if (foe && len(foe.x - pr.x, foe.y - pr.y) <= pr.radius + BODY_R) {
        const sp = len(pr.vx, pr.vy) || 1;
        // 無敵中や消えている相手には当たらず、すり抜けて飛びつづける
        if (hit(state, null, foe, pr.dmg, (pr.vx / sp) * pr.kb, (pr.vy / sp) * pr.kb, pr.kind, pr.side)) continue;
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
        if (foe) {
          const dx = foe.x - z.x;
          const dy = foe.y - z.y;
          const along = dx * z.dir.x + dy * z.dir.y;
          const across = Math.abs(dx * z.dir.y - dy * z.dir.x);
          if (along >= -BODY_R && along <= z.length + BODY_R && across <= z.width / 2 + BODY_R * 0.5) {
            const owner = state.sides[z.side].fighter;
            const ch = P.findCharacter(owner.id);
            // ツタは一度つかまえたら消える。つかまえられないまま life が過ぎても消える
            if (hit(state, null, foe, ch.stats.skillPower, 0, 0, "vine", z.side)) {
              foe.rootT = ch.skill.params.rootTime || 1.6;
              foe.vx = 0;
              foe.vy = 0;
              z.done = true;
            }
          }
        }
      }
      if (z.t < z.life) keep.push(z);
    }
    state.zones = keep;
  }

  // ---- 被弾 -------------------------------------------------------------
  // 当たったら true。無敵中・消えている・すでに倒れている相手には当たらない
  function hit(state, attacker, target, dmg, kbx, kby, kind, side) {
    if (!target || target.down || target.hidden || target.invuln > 0) return false;
    const m = memberOf(state, target);
    if (m.hp <= 0) return false;
    const before = m.hp;
    m.hp = Math.max(0, m.hp - dmg);
    target.invuln = INVULN;
    target.hitT = 0.18;
    if (target.rootT <= 0) {
      target.vx += kbx;
      target.vy += kby;
    }
    state.events.push({
      type: "hit",
      side: target.side,
      by: attacker ? attacker.side : side,
      kind,
      x: target.x,
      y: target.y,
      dmg,
      crystalsBefore: crystalsOf(before),
      crystalsAfter: crystalsOf(m.hp),
    });
    return true;
  }

  // ---- 位置の補正 -------------------------------------------------------
  function insideArena(x, y) {
    const ax = ARENA.rx - BODY_R;
    const ay = ARENA.ry - BODY_R;
    return (x * x) / (ax * ax) + (y * y) / (ay * ay) <= 1;
  }

  function clampToArena(f) {
    const ax = ARENA.rx - BODY_R;
    const ay = ARENA.ry - BODY_R;
    const k = (f.x * f.x) / (ax * ax) + (f.y * f.y) / (ay * ay);
    if (k > 1) {
      const s = 1 / Math.sqrt(k);
      f.x *= s;
      f.y *= s;
      // 壁にぶつかったら、はね飛ばされた勢いを殺す
      f.vx *= 0.3;
      f.vy *= 0.3;
    }
  }

  // 2 体が重ならないように押し分ける
  function separate(a, b) {
    if (!a || !b || a.down || b.down || a.hidden || b.hidden) return;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let d = len(dx, dy);
    const min = BODY_R * 2;
    if (d >= min) return;
    if (d < 1e-6) {
      dx = a.side === 0 ? 1 : -1;
      dy = 0;
      d = 1;
    }
    const push = (min - d) / 2;
    a.x -= (dx / d) * push;
    a.y -= (dy / d) * push;
    b.x += (dx / d) * push;
    b.y += (dy / d) * push;
    clampToArena(a);
    clampToArena(b);
  }

  // ---- 補助 -------------------------------------------------------------
  function segDist(px, py, ax, ay, bx, by) {
    const vx = bx - ax;
    const vy = by - ay;
    const l2 = vx * vx + vy * vy || 1;
    const u = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2));
    return len(px - (ax + vx * u), py - (ay + vy * u));
  }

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
    ARENA,
    BODY_R,
    HP_PER_CRYSTAL,
    PHASE_TIME,
    NO_INPUT,
    createBattle,
    step,
    drainEvents,
    crystalsOf,
    opponentOf,
    memberOf,
    insideArena,
  };
})();
