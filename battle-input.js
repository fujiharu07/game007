// ぷちはじき — バトルの入力元（コントローラー）
//
// どの入力元も poll(state, side, dt) で、そのティックの入力を 1 つ返す。
//   { move: { x, y }, attack: boolean, skill: boolean, aim: { x, y } | null }
// state は読むだけで、書き換えない。状態を進めるのは battle-sim.js の step() だけ。
//
// いまある入力元
//   createLocalController … この端末のキーボード・マウス・タッチ
//   createCpuController   … CPU の判断
//   createRemoteController … ネット越しに届いた相手の入力（オンライン対戦のホスト側で使う）
"use strict";

(() => {
  const P = window.PUCHI;

  const neutral = () => ({ move: { x: 0, y: 0 }, attack: false, skill: false, aim: null });

  // ---- この端末のプレイヤー ---------------------------------------------
  // opts.canvas: マウスで狙う・クリックで攻撃する対象
  // opts.screenToWorld(clientX, clientY): 画面の位置を床の座標に直す（描画側が持つ）
  // opts.stick / opts.attackButton / opts.skillButton: スマホ用の画面上の操作部品
  // opts.mirror: 画面を左右反転して描いているとき true（オンライン対戦のゲスト）。
  //   キーとスティックは「画面の向き」なので、床の座標へ直すときに左右を入れ替える
  function createLocalController(opts) {
    const keys = new Set();
    let mouseHeld = false;
    let mousePos = null; // 最後にマウスがあった画面上の位置
    let aimByMouse = false; // 最後に狙いを決めたのがマウスかどうか
    let attackLatch = false; // 押してすぐ離しても、次のティックで 1 回は攻撃を出す
    let skillLatch = false;
    let touchAttackHeld = false;
    const stickVec = { x: 0, y: 0 };
    const listeners = [];

    function on(target, type, fn, o) {
      target.addEventListener(type, fn, o);
      listeners.push(() => target.removeEventListener(type, fn, o));
    }

    const MOVE_KEYS = {
      KeyW: [0, -1],
      ArrowUp: [0, -1],
      KeyS: [0, 1],
      ArrowDown: [0, 1],
      KeyA: [-1, 0],
      ArrowLeft: [-1, 0],
      KeyD: [1, 0],
      ArrowRight: [1, 0],
    };

    on(window, "keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code in MOVE_KEYS) {
        keys.add(e.code);
        e.preventDefault();
      } else if (e.code === "KeyE") {
        // 押しっぱなしの自動リピートでは出さない（連打は 1 回ずつ受け付け、クールダウン中は sim が無視する）
        if (!e.repeat) skillLatch = true;
        e.preventDefault();
      }
    });
    on(window, "keyup", (e) => keys.delete(e.code));
    // ほかのウィンドウへ移ったら、押しっぱなし扱いを解く（キーが離されたことに気づけないため）
    on(window, "blur", () => {
      keys.clear();
      mouseHeld = false;
      touchAttackHeld = false;
      stickVec.x = stickVec.y = 0;
    });

    const canvas = opts.canvas;
    on(canvas, "pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      mouseHeld = true;
      attackLatch = true;
      mousePos = { x: e.clientX, y: e.clientY };
      aimByMouse = true;
    });
    on(canvas, "pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      mousePos = { x: e.clientX, y: e.clientY };
      aimByMouse = true;
    });
    on(window, "pointerup", (e) => {
      if (e.pointerType === "mouse" && e.button === 0) mouseHeld = false;
    });
    on(canvas, "contextmenu", (e) => e.preventDefault());

    // スティック：触れた位置とスティックの中心との差を、そのまま移動の向きと強さにする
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
        if (knob) knob.style.transform = `translate(${dx * radius * 0.55}px, ${dy * radius * 0.55}px)`;
      };
      const release = (e) => {
        if (e.pointerId !== stickId) return;
        stickId = null;
        stickVec.x = stickVec.y = 0;
        if (knob) knob.style.transform = "";
      };
      on(stick, "pointerdown", (e) => {
        e.preventDefault();
        stickId = e.pointerId;
        stick.setPointerCapture(e.pointerId);
        aimByMouse = false;
        update(e);
      });
      on(stick, "pointermove", (e) => {
        if (e.pointerId === stickId) update(e);
      });
      on(stick, "pointerup", release);
      on(stick, "pointercancel", release);
    }

    const pressButton = (el, down, up) => {
      if (!el) return;
      on(el, "pointerdown", (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        el.classList.add("pressed");
        if (e.pointerType !== "mouse") aimByMouse = false;
        down();
      });
      const end = () => {
        el.classList.remove("pressed");
        up();
      };
      on(el, "pointerup", end);
      on(el, "pointercancel", end);
    };
    pressButton(
      opts.attackButton,
      () => {
        touchAttackHeld = true;
        attackLatch = true;
      },
      () => (touchAttackHeld = false)
    );
    pressButton(
      opts.skillButton,
      () => (skillLatch = true),
      () => {}
    );

    function poll(state, side) {
      const me = state.sides[side].fighter;
      let mx = stickVec.x;
      let my = stickVec.y;
      for (const code of keys) {
        mx += MOVE_KEYS[code][0];
        my += MOVE_KEYS[code][1];
      }
      const l = Math.hypot(mx, my);
      if (l > 1) {
        mx /= l;
        my /= l;
      }
      if (opts.mirror) mx = -mx;

      // 狙い：マウスを使っていればマウスの位置へ。そうでなければ（スマホ・キーボードだけ）相手へ自動で向ける
      let aim = null;
      if (me && aimByMouse && mousePos) {
        const w = opts.screenToWorld(mousePos.x, mousePos.y);
        aim = { x: w.x - me.x, y: w.y - me.y };
      } else if (me) {
        const foe = P.BattleSim.opponentOf(state, side);
        if (foe && !foe.hidden && !foe.down) aim = { x: foe.x - me.x, y: foe.y - me.y };
      }

      const input = {
        move: { x: mx, y: my },
        attack: mouseHeld || touchAttackHeld || attackLatch,
        skill: skillLatch,
        aim,
      };
      attackLatch = false;
      skillLatch = false;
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
  // 0.2〜0.35 秒ごとに「どう動くか」を決め直し、その間は同じ入力を出しつづける。
  // 判断の間があるので、人が反応できる程度の強さになる。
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
    const skillChance = opts.skillChance ?? 0.55; // スキルの条件がそろったとき使う確率
    const aimError = opts.aimError ?? 0.16; // 狙いのぶれ（ラジアン）

    let thinkT = 0;
    let plan = neutral();
    let strafe = 1;
    let strafeT = 0;

    // 通常攻撃の種類ごとの、居たい距離
    const PREFERRED = { melee: 28, multi: 30, shot: 175, lob: 150, beam: 120 };

    function think(state, side, me, foe) {
      const S = P.BattleSim;
      const ch = P.findCharacter(me.id);
      const st = ch.stats;
      const dx = foe.x - me.x;
      const dy = foe.y - me.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;

      // 横歩きの向きは、判断 3〜8 回ぶんごとに変える
      strafeT -= 1;
      if (strafeT <= 0) {
        strafe = rand() < 0.5 ? -1 : 1;
        strafeT = 3 + Math.floor(rand() * 6);
      }

      const melee = ch.normal.type === "melee" || ch.normal.type === "multi";
      const pref = PREFERRED[ch.normal.type] ?? 100;
      let radial = 0;
      if (dist > pref + 20) radial = 1;
      else if (dist < pref - 30) radial = -1;
      const sideways = melee ? 0.25 : 0.7;
      let mx = ux * radial + -uy * strafe * sideways;
      let my = uy * radial + ux * strafe * sideways;

      // 相手が消えている（かげわたり）ときは、その場から大きく動いて背後を取らせない
      if (foe.hidden) {
        mx = -uy * strafe;
        my = ux * strafe;
      }

      // 壁ぎわに追いつめられないよう、中央寄りへ戻る
      const k = (me.x * me.x) / (S.ARENA.rx * S.ARENA.rx) + (me.y * me.y) / (S.ARENA.ry * S.ARENA.ry);
      if (k > 0.55) {
        mx -= (me.x / S.ARENA.rx) * 1.2;
        my -= (me.y / S.ARENA.ry) * 1.2;
      }
      const ml = Math.hypot(mx, my);
      if (ml > 1) {
        mx /= ml;
        my /= ml;
      }

      const reach = st.attackRange + S.BODY_R;
      const canHit = !foe.hidden && dist <= reach * (melee ? 1.05 : 0.95);
      const attack = canHit && rand() < aggression;

      let skill = false;
      if (me.skillCd <= 0 && !foe.hidden && rand() < skillChance) {
        switch (ch.skill.type) {
          case "dash":
            skill = dist < ch.skill.params.speed * ch.skill.params.time * 0.9;
            break;
          case "ring":
            skill = dist < ch.skill.params.radius + S.BODY_R;
            break;
          case "vine":
            skill = dist < ch.skill.params.length * 0.9;
            break;
          case "spread":
            skill = dist < ch.skill.params.range * 0.8;
            break;
          case "shade":
            skill = dist < 280;
            break;
        }
      }

      const err = (rand() * 2 - 1) * aimError;
      const c = Math.cos(err);
      const s = Math.sin(err);
      plan = {
        move: { x: mx, y: my },
        attack,
        skill,
        aim: { x: ux * c - uy * s, y: ux * s + uy * c },
      };
    }

    function poll(state, side, dt) {
      const me = state.sides[side].fighter;
      const foe = P.BattleSim.opponentOf(state, side);
      if (state.phase !== "fight" || !me || !foe) {
        thinkT = 0.3; // 開始直後は少し様子を見る
        return neutral();
      }
      thinkT -= dt;
      if (thinkT <= 0) {
        thinkT = 0.2 + rand() * 0.15;
        think(state, side, me, foe);
      }
      const out = plan;
      // スキルは決めたときの 1 回だけ押す
      plan = { ...plan, skill: false };
      return out;
    }

    return { poll, dispose() {} };
  }

  // ---- ネット越しの相手 ---------------------------------------------------
  // 相手の端末は自分のティック番号（n）つきで、1 ティックごとに入力を送ってくる。
  // ここでは「最後に届いた入力」を返す。ただし、攻撃・スキルの押した瞬間は、
  // 2 つの入力がこちらの 1 ティックのあいだに続けて届いても消えないよう、次に poll されるまで覚えておく。
  // 狙い（aim）は送る側が自分の画面を見て決めたものを、そのまま使う。
  // 相手のタブが裏に回ると入力が届かなくなるので、しばらく届かなければ手を離したものとして扱う。
  const REMOTE_STALE_MS = 300;
  function createRemoteController() {
    let last = neutral();
    let lastAt = 0;
    let lastN = -1;
    let pendingAttack = false;
    let pendingSkill = false;

    return {
      // n: 相手のティック番号。古いもの・同じものは捨てる
      push(n, input) {
        if (!Number.isFinite(n) || n <= lastN || !input || typeof input !== "object") return;
        lastN = n;
        last = input;
        lastAt = performance.now();
        if (input.attack) pendingAttack = true;
        if (input.skill) pendingSkill = true;
      },
      poll() {
        if (performance.now() - lastAt > REMOTE_STALE_MS) last = neutral();
        // 形の不正は sim の sanitize がそろえる（不正対策ではなく、壊れた値で止まらないためのもの）
        const out = { move: last.move, aim: last.aim, attack: !!last.attack || pendingAttack, skill: pendingSkill };
        pendingAttack = false;
        pendingSkill = false;
        return out;
      },
      dispose() {},
    };
  }

  P.BattleInput = { createLocalController, createCpuController, createRemoteController, neutral };
})();
