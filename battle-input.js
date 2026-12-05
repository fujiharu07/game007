// ぷちはじき — バトルの入力元（コントローラー）
//
// どの入力元も poll(state, side, dt) で、そのティックの入力を 1 つ返す。
//   { move: { x, y }, jump: boolean, drop: boolean, attack: boolean, skill: boolean }
//   jump は「押した瞬間」だけ true にする（押しっぱなしで跳びつづけない）。drop は押している間 true。
// state は読むだけで、書き換えない。状態を進めるのは battle-sim.js の step() だけ。
//
// いまある入力元
//   createLocalController … この端末のキーボード・マウス・タッチ
//   createCpuController   … CPU の判断
//   createRemoteController … ネット越しに届いた相手の入力（オンライン対戦のホスト側で使う）
"use strict";

(() => {
  const P = window.PUCHI;

  const neutral = () => ({ move: { x: 0, y: 0 }, jump: false, drop: false, attack: false, skill: false });

  // ---- この端末のプレイヤー ---------------------------------------------
  // opts.surface: クリック・タップで通常攻撃を出す範囲（バトル画面全体）
  // opts.stick / opts.jumpButton / opts.skillButton: スマホ用の画面上の操作部品
  // opts.mirror: 画面を左右反転して描いているとき true（オンライン対戦のゲスト）。
  //   キーとスティックは「画面の向き」なので、sim の座標へ直すときに左右を入れ替える
  //
  // 通常攻撃は、ボタンとスティック以外の場所をクリック・タップするか、J キー。
  // 押している間は、攻撃間隔ごとに出つづける。
  function createLocalController(opts) {
    const keys = new Set();
    const attackPointers = new Set(); // 通常攻撃のために押されている指・マウス
    let attackLatch = false; // 押してすぐ離しても、次のティックで 1 回は攻撃を出す
    let skillLatch = false;
    let jumpLatch = false;
    const stickVec = { x: 0, y: 0 };
    let stickUp = false; // スティックを上へ倒している（倒した瞬間にジャンプ）
    const listeners = [];

    function on(target, type, fn, o) {
      target.addEventListener(type, fn, o);
      listeners.push(() => target.removeEventListener(type, fn, o));
    }

    const LEFT = ["KeyA", "ArrowLeft"];
    const RIGHT = ["KeyD", "ArrowRight"];
    const DOWN = ["KeyS", "ArrowDown"];
    const JUMP = ["KeyW", "ArrowUp", "Space"];
    const HELD = new Set([...LEFT, ...RIGHT, ...DOWN, "KeyJ"]);
    const held = (codes) => codes.some((c) => keys.has(c));

    // 勝敗画面のボタンなど、バトル外の操作にはキーを奪わない
    const outside = (e) => e.target && e.target.closest && e.target.closest(".result");

    on(window, "keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || outside(e)) return;
      if (HELD.has(e.code)) {
        keys.add(e.code);
        if (e.code === "KeyJ" && !e.repeat) attackLatch = true;
        e.preventDefault();
      } else if (JUMP.includes(e.code)) {
        // 押しっぱなしの自動リピートでは跳ばない（2 段目は押し直す）
        if (!e.repeat) jumpLatch = true;
        e.preventDefault();
      } else if (e.code === "KeyE") {
        if (!e.repeat) skillLatch = true;
        e.preventDefault();
      }
    });
    on(window, "keyup", (e) => keys.delete(e.code));
    // ほかのウィンドウへ移ったら、押しっぱなし扱いを解く（キーが離されたことに気づけないため）
    on(window, "blur", () => {
      keys.clear();
      attackPointers.clear();
      stickVec.x = stickVec.y = 0;
      stickUp = false;
    });

    // 画面のクリック・タップで通常攻撃。スティック・ボタン・勝敗画面の上では出さない
    const surface = opts.surface;
    const isControl = (el) => el && el.closest && el.closest(".stick, .act-btn, .result, button");
    on(surface, "pointerdown", (e) => {
      if (isControl(e.target)) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      attackPointers.add(e.pointerId);
      attackLatch = true;
    });
    const release = (e) => attackPointers.delete(e.pointerId);
    on(window, "pointerup", release);
    on(window, "pointercancel", release);
    on(surface, "contextmenu", (e) => e.preventDefault());

    // スティック：触れた位置とスティックの中心との差を、そのまま移動の向きと強さにする。
    // 上へ倒した瞬間にジャンプ、下へ倒している間は「降りる・急降下」
    const stick = opts.stick;
    if (stick) {
      let stickId = null;
      const knob = stick.querySelector(".stick-knob");
      const update = (e) => {
        const r = stick.getBoundingClientRect();
        const radius = r.width / 2;
        let dx = (e.clientX - (r.left + radius)) / (radius * 0.75);
        let dy = (e.clientY - (r.top + radius)) / (radius * 0.75);
        const l = Math.hypot(dx, dy);
        if (l > 1) {
          dx /= l;
          dy /= l;
        }
        // 少しだけ触れた程度では動かない（遊びを持たせる）
        const dead = l < 0.15;
        stickVec.x = dead ? 0 : dx;
        stickVec.y = dead ? 0 : dy;
        // 上に倒した瞬間だけ跳ぶ。戻してからもう一度倒すと 2 段目
        const up = stickVec.y < -0.6;
        if (up && !stickUp) jumpLatch = true;
        stickUp = up || (stickUp && stickVec.y < -0.4);
        if (knob) knob.style.transform = `translate(${dx * radius * 0.55}px, ${dy * radius * 0.55}px)`;
      };
      const end = (e) => {
        if (e.pointerId !== stickId) return;
        stickId = null;
        stickVec.x = stickVec.y = 0;
        stickUp = false;
        if (knob) knob.style.transform = "";
      };
      on(stick, "pointerdown", (e) => {
        e.preventDefault();
        stickId = e.pointerId;
        stick.setPointerCapture(e.pointerId);
        update(e);
      });
      on(stick, "pointermove", (e) => {
        if (e.pointerId === stickId) update(e);
      });
      on(stick, "pointerup", end);
      on(stick, "pointercancel", end);
    }

    const pressButton = (el, down) => {
      if (!el) return;
      on(el, "pointerdown", (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        el.classList.add("pressed");
        down();
      });
      const end = () => el.classList.remove("pressed");
      on(el, "pointerup", end);
      on(el, "pointercancel", end);
    };
    pressButton(opts.jumpButton, () => (jumpLatch = true));
    pressButton(opts.skillButton, () => (skillLatch = true));

    function poll() {
      let mx = stickVec.x;
      if (held(LEFT)) mx -= 1;
      if (held(RIGHT)) mx += 1;
      mx = Math.max(-1, Math.min(1, mx));
      if (opts.mirror) mx = -mx;
      const drop = held(DOWN) || stickVec.y > 0.6;

      const input = {
        move: { x: mx, y: drop ? 1 : 0 },
        jump: jumpLatch,
        drop,
        attack: attackPointers.size > 0 || keys.has("KeyJ") || attackLatch,
        skill: skillLatch,
      };
      attackLatch = false;
      skillLatch = false;
      jumpLatch = false;
      return input;
    }

    return {
      poll,
      dispose() {
        listeners.forEach((off) => off());
      },
    };
  }

  // ---- CPU --------------------------------------------------------------
  // 0.15〜0.3 秒ごとに「どう動くか」を決め直し、その間は同じ入力を出しつづける。
  // 判断の間があるので、人が反応できる程度の強さになる。
  // ステージは壁で囲まれた部屋なので、落ちる心配はない。離れていれば走って・跳んで相手へ近づく。
  // 乱数は自前（seed つき）にして、sim の決定性をこわさないようにしている。
  function createCpuController(opts = {}) {
    let seed = (opts.seed >>> 0) || 1;
    const rand = () => {
      // xorshift32
      seed ^= seed << 13;
      seed >>>= 0;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      seed >>>= 0;
      return seed / 4294967296;
    };
    const aggression = opts.aggression ?? 0.8; // 届く距離にいるとき攻撃する確率
    const skillChance = opts.skillChance ?? 0.5; // スキルの条件がそろったとき使う確率

    let thinkT = 0;
    let plan = neutral();
    let jumpCool = 0; // 続けざまにジャンプを押さないための間
    let climbTo = null; // 高い所の相手へ登るために、足がかりにしている足場
    let apexJump = false; // 登るために跳んだ。頂点で 2 段目を出す（判断の間を待たずに、毎ティック見る）
    let hopDir = 0; // 上へ移りたい向き。足場のこの向きの端に来たら、歩いて落ちる前に跳ぶ（これも毎ティック見る）

    // 立っている足場（床なら null）
    const platUnder = (me) =>
      (me.grounded && P.BattleSim.STAGE.plats.find((p) => Math.abs(me.y - p.y) < 0.5 && me.x >= p.x0 && me.x <= p.x1)) || null;

    // 居たい横の距離：通常攻撃の当たる範囲（sim の normalProfile）から決める。
    // 近接は相手に張りつき、飛び道具は届く距離の 7 割ほどを保つ
    const preferredDistance = (prof) => (prof.close ? Math.max(26, (prof.reach - P.BattleSim.BODY_W) * 0.6) : prof.reach * 0.72);

    function think(state, side, me, foe) {
      const S = P.BattleSim;
      const R = S.ROOM;
      const ch = P.findCharacter(me.id);
      const dx = foe.x - me.x;
      const dy = foe.y - me.y; // 正なら相手が下
      const adx = Math.abs(dx);
      const toFoe = dx < 0 ? -1 : 1;
      const out = neutral();

      // ---- 立ち回り：相手へ近づき、得意な距離を保つ ----
      const prof = S.normalProfile(ch);
      const melee = prof.close;
      let pref = preferredDistance(prof);
      // 飛び道具どうしで自分のほうが射程が長ければ、相手の射程の少し外に立つ
      const foeProf = S.normalProfile(P.findCharacter(foe.id));
      if (!melee && !foeProf.close && foeProf.reach + 25 < prof.reach * 0.95) pref = Math.max(pref, foeProf.reach + 25);
      // 消えた相手（かげわたり中）は追わず、その場で出てくるのを待つ
      let mx = 0;
      if (foe.hidden) {
        // 何もしない
      } else if (adx > pref + 20) mx = toFoe;
      else if (adx < pref - 30 && !melee) {
        // 離れたいが、背中が壁なら下がらずにその場で戦う
        const back = -toFoe;
        const room = back < 0 ? me.x - R.left : R.right - me.x;
        if (room > 70) mx = back;
      }

      // 相手が 2 段ジャンプでも届かない高さにいるときは、相手に近い「1 段上の足場」を足がかりにして登る。
      // 足がかりは地上にいるときだけ選び直す（跳んでいる途中で目標が変わって、行ったり来たりしないように）
      if (me.grounded) {
        climbTo = null;
        if (!foe.hidden && dy < -150) {
          let best = Infinity;
          for (const p of S.STAGE.plats) {
            if (p.y >= me.y - 40 || p.y < me.y - 200) continue;
            const d = Math.abs((p.x0 + p.x1) / 2 - foe.x);
            if (d < best) {
              best = d;
              climbTo = p;
            }
          }
        }
      }
      if (foe.hidden || foe.down) climbTo = null;
      const canJump = jumpCool <= 0 && (me.grounded || (me.jumps > 0 && me.vy > 0));
      hopDir = 0;
      if (climbTo) {
        const p = climbTo;
        const cx = (p.x0 + p.x1) / 2;
        mx = Math.abs(cx - me.x) > 20 ? (cx < me.x ? -1 : 1) : 0;
        hopDir = mx;
        if (me.x > p.x0 - 50 && me.x < p.x1 + 50 && canJump) {
          out.jump = true;
          apexJump = me.grounded;
          jumpCool = 0.3;
        }
      } else if (!foe.hidden) {
        // 高さを合わせる：相手が上なら跳ぶ、下にいれば足場から降りる
        // 相手が上にいる間は、得意な距離より「相手の足場へ寄る」ことを優先する（真下で止まらない）
        if (dy < -60 && adx > 40) {
          mx = toFoe;
          hopDir = toFoe; // 相手のいる向きの足場の端まで来たら跳んで、隣の高い足場へ移る
        }
        if (dy < -60 && adx < 200 && canJump) {
          out.jump = true;
          apexJump = me.grounded;
          jumpCool = 0.35;
        } else if (dy > 40 && me.grounded && me.y < R.bottom && adx < 260) {
          out.drop = true;
        } else if (me.grounded && rand() < 0.04 && jumpCool <= 0) {
          out.jump = true; // ときどき跳んで、動きを読まれにくくする
          jumpCool = 0.5;
        }
      }

      // 跳んで相手の足場の高さまで来たのに、真下に相手の足場がない（このままだと下へ落ちる）なら、相手のほうへ寄って乗る
      if (!me.grounded && foe.grounded && !foe.hidden && me.y < foe.y + 10 && S.groundBelow(me.x, me.y) > foe.y + 1 && adx > 10) {
        mx = toFoe;
      }

      // 攻撃：相手のいる向きを向き、届く高さ・距離なら出す。向きを変えるため、少しだけ相手へ歩く
      // 当たる高さ・距離は技ごと（上から落とす技・柱を噴き出す技は上下に離れていても届く。回る技は後ろにも当たる）
      const heightOk = dy < 0 ? -dy <= prof.above : dy <= prof.below;
      const canHit = !foe.hidden && !foe.down && heightOk && adx <= prof.reach * (melee ? 1.05 : 0.95);
      if (canHit && rand() < aggression) {
        out.attack = true;
        if (me.dir !== toFoe && !prof.omni) mx = toFoe * 0.3;
      }

      // スキル
      if (me.skillCd <= 0 && !foe.hidden && !foe.down && rand() < skillChance) {
        const p = ch.skill.params;
        let use = false;
        switch (ch.skill.type) {
          case "dash":
            use = Math.abs(dy) < 30 && adx < p.speed * p.time * 0.9;
            break;
          case "ring":
            use = Math.hypot(dx, dy) < p.radius + 10;
            break;
          case "vine":
            use = Math.abs(dy) < 20 && adx < p.length * 0.9;
            break;
          case "spread":
            use = Math.abs(dy) < 120 && adx < p.range * 0.8;
            break;
          case "shade":
            use = adx < 280;
            break;
          case "trap":
            // 相手が近づいてくる道に置く。近すぎるとはじける前に動かれるので、少し離れているときに
            use = Math.abs(dy) < 30 && adx > 40 && adx < 120 + (p.dist ?? 50);
            break;
          case "heal": {
            // クリスタルが減っていれば戻す。まわりに相手がいれば、押し返しにも使う
            const hp = state.sides[side].members[me.mi].hp;
            const lost = P.CRYSTAL_COUNT * P.BattleSim.HP_PER_CRYSTAL - hp;
            use = lost >= (p.amount || 0) * 0.8 || (lost > 0 && Math.hypot(dx, dy) < (p.radius || 90) + 10);
            break;
          }
          case "barrier":
            // 相手が攻撃の届く所まで来たら張る
            use = Math.hypot(dx, dy) < Math.max(140, (p.radius || 90) + 40);
            break;
          case "rise":
            // 相手が頭の上か、すぐ前にいるとき
            use = adx < (p.reach || 40) + 30 && dy < 20 && dy > -((p.height || 60) + 90);
            break;
        }
        if (use) {
          out.skill = true;
          const t = ch.skill.type;
          if (me.dir !== toFoe && t !== "ring" && t !== "shade" && t !== "heal" && t !== "barrier") mx = toFoe * 0.3;
        }
      }

      out.move.x = Math.max(-1, Math.min(1, mx));
      plan = out;
    }

    function poll(state, side, dt) {
      const me = state.sides[side].fighter;
      const foe = P.BattleSim.opponentOf(state, side);
      if (state.phase !== "fight" || !me || !foe) {
        thinkT = 0.3; // 開始直後は少し様子を見る
        return neutral();
      }
      jumpCool = Math.max(0, jumpCool - dt);
      thinkT -= dt;
      if (thinkT <= 0) {
        thinkT = 0.15 + rand() * 0.15;
        think(state, side, me, foe);
      }
      const out = plan;
      // ジャンプとスキルは決めたときの 1 回だけ押す
      plan = { ...plan, jump: false, skill: false };
      // 上へ移りたい向きの足場の端まで来たら跳ぶ。判断の間に端を通り過ぎて落ちないよう、毎ティック見る
      const plat = hopDir && jumpCool <= 0 && !out.jump ? platUnder(me) : null;
      if (plat && (hopDir < 0 ? me.x - plat.x0 : plat.x1 - me.x) < 14) {
        jumpCool = 0.3;
        apexJump = true;
        return { ...out, jump: true };
      }
      // 登るジャンプの頂点で 2 段目。着地してしまったら取りやめる
      if (apexJump && !out.jump) {
        if (me.grounded) apexJump = false;
        else if (me.vy > -40 && me.jumps > 0 && me.stunT <= 0) {
          apexJump = false;
          return { ...out, jump: true };
        }
      }
      return out;
    }

    return { poll, dispose() {} };
  }

  // ---- ネット越しの相手 ---------------------------------------------------
  // 相手の端末は自分のティック番号（n）つきで、1 ティックごとに入力を送ってくる。
  // ここでは「最後に届いた入力」を返す。ただし、ジャンプ・攻撃・スキルの押した瞬間は、
  // 2 つの入力がこちらの 1 ティックのあいだに続けて届いても消えないよう、次に poll されるまで覚えておく。
  // 相手のタブが裏に回ると入力が届かなくなるので、しばらく届かなければ手を離したものとして扱う。
  const REMOTE_STALE_MS = 300;
  function createRemoteController() {
    let last = neutral();
    let lastAt = 0;
    let lastN = -1;
    let pendingAttack = false;
    let pendingSkill = false;
    let pendingJump = false;

    return {
      // n: 相手のティック番号。古いもの・同じものは捨てる
      push(n, input) {
        if (!Number.isFinite(n) || n <= lastN || !input || typeof input !== "object") return;
        lastN = n;
        last = input;
        lastAt = performance.now();
        if (input.attack) pendingAttack = true;
        if (input.skill) pendingSkill = true;
        if (input.jump) pendingJump = true;
      },
      poll() {
        if (performance.now() - lastAt > REMOTE_STALE_MS) last = neutral();
        // 形の不正は sim の sanitize がそろえる（不正対策ではなく、壊れた値で止まらないためのもの）
        const out = {
          move: last.move,
          drop: !!last.drop,
          jump: pendingJump,
          attack: !!last.attack || pendingAttack,
          skill: pendingSkill,
        };
        pendingAttack = false;
        pendingSkill = false;
        pendingJump = false;
        return out;
      },
      dispose() {},
    };
  }

  P.BattleInput = { createLocalController, createCpuController, createRemoteController, neutral };
})();
