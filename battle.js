// ぷちはじき — バトル画面（ループ・描画・HUD・勝敗画面）
//
// 役割の分け方
//   battle-input.js … 入力元（この端末のプレイヤー / CPU）。毎ティック入力を 1 つ返す
//   battle-sim.js   … 入力を受け取って状態を進める（描画や DOM に触らない）
//   battle.js       … ここ。経過時間を固定ティックに刻んで sim を進め、状態を描くだけ
// 描画で使う粒子や文字の演出は、ここだけが持つ見た目用の値で、sim の状態には入れない。
//
// 遊び方（mode）は 3 つ。sim を回すのは cpu と host だけで、ゲストは sim を回さない（ホストが正）。
//   cpu   … この端末で sim を回す。相手は CPU
//   host  … この端末で sim を回す。相手の入力はネットから届く。状態のスナップショットを相手へ配る
//   guest … 自分の入力をティック番号つきで送り、届いたスナップショットを補間して描くだけ
// 描画・HUD は「自分の側（b.me）」から見た形にする。ゲストは side 1 なので、左右を反転して自分を左に置く。
// 画面は横から見た 2D。壁で囲まれた部屋（S.ROOM）を描く。画面が十分に大きければ（PC）部屋全体を
// 画面いっぱいに固定して写し、小さければ（スマホ）2 人がいつも画面に入るように追うカメラで写す。
"use strict";

(() => {
  const P = window.PUCHI;
  const S = P.BattleSim;
  const { createLocalController, createCpuController, createRemoteController } = P.BattleInput;

  const MAX_FRAME = 0.25; // 1 フレームで進める時間の上限（タブ復帰などで経過時間が跳ねたとき）
  const MAX_STEPS = 30; // 1 フレームで回すティックの上限
  const CHAR_SIZE = 46; // キャラの描画上の幅（論理 px）
  const MIN_CHAR_PX = 32; // スマホでも小さくなりすぎないように、画面上の最小の幅
  const FRAME = 34; // 部屋のまわりに描く壁・天井・床の厚み（論理 px）。画面にはここまで収める
  // カメラ：部屋全体を収めた倍率（sFit）がこれより小さい画面では、2 人を追って最大この倍率まで寄る
  const CAM_MAX = 0.72;
  const CAM_IN_RATE = 0.8; // 寄るときの速さ（1 秒あたり、残りの差のおよそこの割合を詰める）
  const CAM_IN_DEADBAND = 0.04; // 寄る先との差がこの割合を超えるまでは、寄りはじめない
  const CAM_MARGIN_X = 190; // 2 人のまわりに残す余白（頭の上の札や、技の届く先が見えるように）
  const CAM_MARGIN_Y = 170;
  const SIDE_COLOR = ["#5fd4ff", "#ff5f6d"]; // [自分, 相手]
  const SNAP_EVERY = 2; // ホストは 2 ティックごと（30Hz）にスナップショットを配る
  const INTERP_DELAY = 6; // ゲストは、届いた最新より 6 ティック（0.1 秒）前を描く。その間を補間でつなぐ
  const MAX_SNAPS = 90; // ゲストがためておくスナップショットの上限

  const $ = (id) => document.getElementById(id);
  const screenEl = $("battle-screen");
  const stage = $("battle-stage");
  const canvas = $("battle-canvas");
  const ctx = canvas.getContext("2d");
  const bannerEl = $("battle-banner");
  const resultEl = $("battle-result");
  const stickEl = $("stick");
  const jumpBtn = $("jump-btn");
  const skillBtn = $("skill-btn");
  const hudEls = [$("hud-0"), $("hud-1")];

  // 画面への写し方。sim の (x, y) を s 倍して (ox, oy) だけずらす。flip はゲストの左右反転。
  // sFit は部屋全体（壁の厚みまで）が画面に収まる倍率
  // zoomingIn はカメラが寄っている途中か
  const view = { s: 0, ox: 0, oy: 0, w: 0, h: 0, dpr: 1, charScale: 1, flip: false, sFit: 1, zoomingIn: false };
  let bgCache = null;
  let b = null; // 実行中のバトル

  // ---- 開始・終了 -------------------------------------------------------
  // team: この端末で選んだチーム（select.js の形）
  // opts（オンライン対戦のときだけ。CPU 戦は省略）:
  //   mode: "host" | "guest"
  //   teams: [[ホストの 3 体], [ゲストの 3 体]]（出撃順。ホストが決めて両者に配ったもの）
  //   send(msg): 相手へ送る
  //   onAgain(), onExit(): 勝敗画面の 2 つのボタン（再戦・メニューへ）
  function startBattle(team, opts = {}) {
    stopBattle();
    const mode = opts.mode || "cpu";
    const me = mode === "guest" ? 1 : 0;
    let teams;
    if (mode === "cpu") {
      const mine = team.members
        .slice()
        .sort((a, c) => a.order - c.order)
        .map((m) => m.id);
      teams = [mine, pickCpuTeam()];
    } else {
      teams = opts.teams;
    }
    // ゲストにとっては、ホストのスナップショットが届くまでの「最初の絵」にだけ使う
    const state = S.createBattle(teams);

    document.body.classList.add("in-battle");
    lockZoom(true);
    screenEl.hidden = false;
    resultEl.hidden = true;
    screenEl.classList.toggle("touch", prefersTouch());
    view.flip = me === 1;

    const local = createLocalController({
      surface: screenEl,
      stick: stickEl,
      jumpButton: jumpBtn,
      skillButton: skillBtn,
      mirror: view.flip,
    });
    // side ごとの入力元（sim を回す cpu / host だけが使う）
    let inputs = null;
    let remote = null;
    if (mode === "cpu") {
      // 相手側の入力元は CPU
      inputs = [local, createCpuController({ seed: (Math.random() * 0xffffffff) >>> 0 })];
    } else if (mode === "host") {
      // 相手側の入力元は、ネット越しに届いたゲストの入力
      remote = createRemoteController();
      inputs = [local, remote];
    }

    b = {
      team,
      opts,
      mode,
      me,
      foeTag: mode === "cpu" ? "CPU" : "あいて",
      foeLabel: mode === "cpu" ? "CPU" : "RIVAL",
      state,
      local,
      inputs,
      remote,
      controllers: inputs || [local], // 後片付け（dispose）するもの
      sentTick: -SNAP_EVERY, // host: 最後にスナップショットを配ったティック
      sentOver: false,
      outEvents: [], // host: 次のスナップショットに載せる出来事
      seq: 0, // guest: 送った入力のティック番号
      snaps: [], // guest: 届いたスナップショット（古い順）
      renderTick: -1, // guest: いま描いているホストのティック（小数）
      lastSnapTick: -1,
      last: performance.now(),
      acc: 0,
      fx: [],
      shake: 0,
      startAt: -1,
      hudKey: "",
      skillKey: "",
      banner: "",
      raf: 0,
    };
    buildHud();
    resize();
    b.raf = requestAnimationFrame(frame);
  }

  function stopBattle() {
    if (!b) return;
    cancelAnimationFrame(b.raf);
    b.controllers.forEach((c) => c.dispose && c.dispose());
    b = null;
    screenEl.hidden = true;
    document.body.classList.remove("in-battle");
    lockZoom(false);
    view.flip = false;
  }

  // バトル中だけ、viewport で拡大の上限を 1 倍にする。メニューで拡大したまま入っても等倍へ戻り、
  // 連打中にページが拡大されない。メニュー・選択画面では元の viewport に戻し、拡大できるままにする
  const viewportMeta = document.querySelector('meta[name="viewport"]');
  const viewportBase = viewportMeta ? viewportMeta.content : "";
  function lockZoom(on) {
    if (!viewportMeta) return;
    viewportMeta.content = on ? `${viewportBase}, maximum-scale=1, user-scalable=no` : viewportBase;
  }

  // side の色・札を、この端末から見た「自分 / 相手」で決める
  const persp = (side) => (b && side === b.me ? 0 : 1);
  const sideColor = (side) => SIDE_COLOR[persp(side)];

  // 技・弾の色は、出したキャラの色に合わせる（id がわからなければ白っぽい色）
  const charColors = (id) => {
    const ch = id && P.findCharacter(id);
    return ch ? { main: ch.color, accent: ch.accent } : { main: "#e8e8f0", accent: "#8a8aa0" };
  };
  // "#rrggbb" に不透明度を付ける
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }

  // CPU のチーム：5 体からランダムに 3 体（並び順もランダム）
  function pickCpuTeam() {
    const ids = P.CHARACTERS.map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return ids.slice(0, 3);
  }

  function prefersTouch() {
    return window.matchMedia("(pointer: coarse)").matches;
  }

  // ---- ループ -----------------------------------------------------------
  // 経過時間を固定の長さ（S.TICK）に刻んで sim を進める。フレームレートが違っても速さは変わらない
  function frame(now) {
    if (!b) return;
    let elapsed = (now - b.last) / 1000;
    b.last = now;
    if (!(elapsed > 0)) elapsed = 0;
    if (elapsed > MAX_FRAME) elapsed = MAX_FRAME;
    b.acc += elapsed;

    if (b.mode === "guest") guestTick(elapsed);
    else simTick();
    if (!b) return; // 送信に失敗して切断扱いになると、その場でバトルが閉じられる

    const st = b.state;
    updateFx(elapsed);
    updateCamera(elapsed);
    render(now / 1000);
    updateHud();
    updateBanner();
    if (st.phase === "over" && resultEl.hidden) showResult();
    b.raf = requestAnimationFrame(frame);
  }

  // cpu / host：たまった時間ぶん sim を進める
  function simTick() {
    const st = b.state;
    let steps = 0;
    while (b.acc >= S.TICK && steps < MAX_STEPS) {
      const inputs = b.inputs.map((c, side) => c.poll(st, side, S.TICK));
      S.step(st, inputs, S.TICK);
      for (const e of S.drainEvents(st)) {
        onEvent(e);
        if (b.mode === "host") b.outEvents.push(e);
      }
      b.acc -= S.TICK;
      steps++;
    }
    if (steps >= MAX_STEPS) b.acc = 0;

    if (b.mode === "host") {
      const over = st.phase === "over";
      if (st.tick - b.sentTick >= SNAP_EVERY || (over && !b.sentOver)) {
        b.sentTick = st.tick;
        if (over) b.sentOver = true;
        // 小数は 2 桁に丸めて小さくする（1 メッセージ 16KB の上限に余裕をもたせる）。丸めは見た目だけに効き、
        // ホストの sim の状態はそのまま
        const snap = JSON.parse(JSON.stringify({ t: "snap", tick: st.tick, s: st, ev: b.outEvents }, roundNum));
        b.outEvents = [];
        b.opts.send(snap);
      }
    }
  }

  function roundNum(_k, v) {
    return typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v;
  }

  // guest：1 ティックごとに自分の入力を送り、届いたスナップショットから今の絵を作る
  function guestTick(elapsed) {
    let steps = 0;
    while (b.acc >= S.TICK && steps < MAX_STEPS) {
      const inp = b.local.poll(b.state, b.me, S.TICK);
      b.seq++;
      b.opts.send({ t: "in", n: b.seq, i: JSON.parse(JSON.stringify(inp, roundNum)) });
      if (!b) return;
      b.acc -= S.TICK;
      steps++;
    }
    if (steps >= MAX_STEPS) b.acc = 0;

    const q = b.snaps;
    if (!q.length) return;
    const newest = q[q.length - 1].tick;
    const target = newest - INTERP_DELAY;
    if (b.renderTick < 0) b.renderTick = target;
    b.renderTick += elapsed / S.TICK;
    // 届く間隔のゆらぎに合わせて、描く時刻を少しずつ目標へ寄せる。大きくずれたら（タブ復帰など）一気に合わせる
    const err = target - b.renderTick;
    if (Math.abs(err) > 30) b.renderTick = target;
    else b.renderTick += err * Math.min(1, elapsed * 2);

    // 描く時刻を過ぎたスナップショットの出来事を、演出に回す
    for (const sn of q) {
      if (sn.tick > b.renderTick) break;
      if (sn.done) continue;
      sn.done = true;
      for (const e of sn.ev) onEvent(e);
    }
    // 補間に使う 2 つ（描く時刻の直前と直後）より古いものは捨てる
    while (q.length >= 2 && q[1].tick <= b.renderTick) q.shift();

    const a = q[0];
    const c = q[1];
    b.state = c && b.renderTick > a.tick ? lerpState(a.s, c.s, Math.min(1, (b.renderTick - a.tick) / (c.tick - a.tick))) : a.s;
  }

  // 2 つのスナップショットのあいだを補間した、描画用の状態を作る（位置と時刻だけ。ほかは古い方のまま）
  // 交代・瞬間移動（かげわたり）をまたぐときは、位置が跳ぶので補間しない
  function lerpState(a, c, u) {
    const mix = (p, q) => p + (q - p) * u;
    const sides = a.sides.map((sa, i) => {
      const fa = sa.fighter;
      const fc = c.sides[i] && c.sides[i].fighter;
      if (!fa || !fc || fa.id !== fc.id || fa.mi !== fc.mi || Math.hypot(fc.x - fa.x, fc.y - fa.y) > 60) return sa;
      return { ...sa, fighter: { ...fa, x: mix(fa.x, fc.x), y: mix(fa.y, fc.y) } };
    });
    const byId = new Map(c.projectiles.map((p) => [p.id, p]));
    const projectiles = a.projectiles.map((p) => {
      const q = byId.get(p.id);
      return q ? { ...p, x: mix(p.x, q.x), y: mix(p.y, q.y) } : p;
    });
    return { ...a, time: mix(a.time, c.time), sides, projectiles };
  }

  // ---- ネットから届いたもの（online.js が渡す） ----------------------------
  // host：ゲストの入力
  function receiveInput(msg) {
    if (!b || b.mode !== "host" || !msg) return;
    b.remote.push(msg.n, msg.i);
  }

  // guest：ホストのスナップショット
  function receiveSnapshot(msg) {
    if (!b || b.mode !== "guest" || !msg || !msg.s || !Number.isFinite(msg.tick)) return;
    if (msg.tick <= b.lastSnapTick) return;
    b.lastSnapTick = msg.tick;
    b.snaps.push({ tick: msg.tick, s: msg.s, ev: Array.isArray(msg.ev) ? msg.ev : [], done: false });
    if (b.snaps.length > MAX_SNAPS) b.snaps.splice(0, b.snaps.length - MAX_SNAPS);
  }

  // タブを離れている間は rAF が止まる。戻ったときに離れていた時間をまとめて進めない
  document.addEventListener("visibilitychange", () => {
    if (b && !document.hidden) b.last = performance.now();
  });

  // ---- 出来事 → 演出 ----------------------------------------------------
  function onEvent(e) {
    const st = b.state;
    switch (e.type) {
      case "start":
        b.startAt = st.time;
        break;
      case "hit": {
        const by = st.sides[e.by] && st.sides[e.by].fighter;
        const byCh = by && P.findCharacter(by.id);
        // 通常攻撃の当たりは、技ごとの色と形の粒を散らす（スキルはキャラの色の粒）
        const style = byCh && !NFX.SKILL_KINDS.has(e.kind) ? NFX.hitStyle(byCh.normal.fx) : null;
        if (style) {
          const [c1, c2, shape] = style;
          if (shape === "ring") b.fx.push({ kind: "ring", x: e.x, y: e.y, vx: 0, vy: 0, g: 0, t: 0, life: 0.3, color: c1, size: 26 });
          burst(e.x, e.y, c1, 8, 170, shape === "ring" ? "spark" : shape);
          burst(e.x, e.y, c2, 5, 120, shape === "ring" ? "star" : "spark");
        } else {
          burst(e.x, e.y, byCh ? byCh.color : "#fff", 10, 160);
        }
        // 強く飛ばされるほど大きく揺らす
        b.shake = Math.max(b.shake, e.crystalsAfter < e.crystalsBefore ? 7 : 3, Math.min(12, (e.power || 0) / 70));
        if (e.crystalsAfter < e.crystalsBefore) {
          burst(e.x, e.y, "#9fe8ff", 8, 200, "shard", 120);
          floatText(e.x, e.y - 40, `-${e.crystalsBefore - e.crystalsAfter}`, "#9fe8ff", true);
        }
        // 得意な属性で攻めた（ダメージ 1.2 倍）
        if (e.adv) {
          floatText(e.x, e.y - 72, "とくい属性！×1.2", "#ffd54a", true, "#7a2a10");
          burst(e.x, e.y, "#ffd54a", 12, 230, "spark", 60);
        }
        break;
      }
      case "heal": {
        const c = charColors(e.id);
        if (!(e.amount > 0)) break; // 満タンで使ったときは、押し返しだけ
        floatText(e.x, e.y - 56, `かいふく +${(e.amount / S.HP_PER_CRYSTAL).toFixed(1)}`, "#b8ffb0", false, "#1f5a2a");
        burst(e.x, e.y, "#b8ffb0", 14, 120, "spark", 90);
        burst(e.x, e.y, c.main, 8, 90);
        break;
      }
      case "block":
        floatText(e.x, e.y - 50, "ガード！", "#ffffff", false, "#2a3a6a");
        burst(e.x, e.y, "#e6f4ff", 10, 160);
        break;
      case "burst": {
        // バリアがはじけた：輪の形に粒を飛ばす
        const c = charColors(e.id);
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          b.fx.push({ kind: "spark", x: e.x, y: e.y, vx: Math.cos(a) * e.radius * 3, vy: Math.sin(a) * e.radius * 3, g: 0, t: 0, life: 0.3, color: i % 2 ? c.main : "#ffffff", size: 4 });
        }
        b.shake = Math.max(b.shake, 4);
        break;
      }
      case "trap": {
        const c = charColors(e.id);
        burst(e.x, e.y - 10, c.main, 16, 220, "spark", 120);
        burst(e.x, e.y - 10, "#ffffff", 8, 160, "spark", 80);
        b.shake = Math.max(b.shake, 5);
        break;
      }
      case "skill": {
        const ch = P.findCharacter(e.id);
        floatText(e.x, e.y - 70, `${ch.skill.name}！`, "#ffffff", false, ch.accent);
        burst(e.x, e.y - 20, ch.color, 14, 120);
        break;
      }
      case "appear":
        burst(e.x, e.y - 20, charColors(e.id).main, 16, 140);
        break;
      case "land":
        if (e.small) burst(e.x, e.y, "#ffd84a", 3, 60, "spark", 40);
        else burst(e.x, e.y, "#c79a5a", 8, 110, "spark", 80);
        break;
      case "pop":
        // あわが割れた：輪と、しぶき
        b.fx.push({ kind: "ring", x: e.x, y: e.y, vx: 0, vy: 0, g: 0, t: 0, life: 0.3, color: "#bff4ff", size: e.radius || 40 });
        burst(e.x, e.y, "#ffffff", 10, 140, "bubble");
        break;
      case "shatter": {
        // 落とした物が地面で砕けた
        const style = NFX.hitStyle(P.findCharacter(e.id).normal.fx) || ["#ffffff", "#ffffff", "spark"];
        burst(e.x, e.y - 4, style[0], 10, 150, style[2], 90);
        break;
      }
      case "split":
        for (const col of NFX.SPLIT_COLORS) burst(e.x, e.y, col, 3, 90, "star");
        break;
      case "jump":
        if (e.air) burst(e.x, e.y, "rgba(255,255,255,0.8)", 6, 70);
        else burst(e.x, e.y, "#d8c8a8", 5, 60, "spark", 40);
        break;
      case "bounce":
        // 壁・天井・床に叩きつけられた：当たった所に砂ぼこりと、壁から内側へはじける火花
        burst(e.x, e.y, "#e6dcff", 12, 150 + Math.min(200, e.power / 4));
        burst(e.x + e.nx * 6, e.y + e.ny * 6, "#ffd27a", 6, 120, "spark", e.ny < 0 ? 120 : 0);
        b.shake = Math.max(b.shake, Math.min(10, e.power / 90));
        break;
      case "ko":
        burst(e.x, e.y - 20, "#ffffff", 26, 260);
        burst(e.x, e.y - 20, "#9fe8ff", 14, 280, "shard");
        b.shake = 12;
        break;
    }
  }

  // ---- 見た目だけの粒子・文字 ----------------------------------------------
  // 座標は sim と同じ（x 右・y 下）。粒子には重力をかけ、文字はふわっと上がって消える
  function burst(x, y, color, n, speed, shape = "spark", up = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.6);
      b.fx.push({
        kind: shape,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - up,
        g: 600,
        t: 0,
        life: 0.35 + Math.random() * 0.3,
        color,
        size: shape === "shard" ? 5 : 3 + Math.random() * 2,
      });
    }
  }

  function floatText(x, y, text, color, big = false, outline = "rgba(20, 20, 40, 0.85)") {
    b.fx.push({ kind: "text", x, y, vx: 0, vy: -40, g: 0, t: 0, life: big ? 0.9 : 1.1, color, text, big, outline });
  }

  function updateFx(dt) {
    for (const p of b.fx) {
      p.t += dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    b.fx = b.fx.filter((p) => p.t < p.life);
    b.shake = Math.max(0, b.shake - dt * 40);

    // 通常攻撃の弾の軌跡（見た目だけ）：揺れる火・ほたる・ひとだま・稲妻は、通った跡を短く残す
    const TRAIL = { candleFlame: "#ffb04a", firefly: "#d8ff6a", hitodama: "#b0e0ff", lightning: "#fff27a", magma: "#ff5a1a", prism: "#ffffff" };
    for (const pr of b.state.projectiles) {
      const ch = P.findCharacter(pr.cid);
      const col = ch && TRAIL[ch.normal.fx];
      if (col && Math.random() < 0.7) {
        b.fx.push({ kind: ch.normal.fx === "lightning" ? "bolt" : "spark", x: pr.x, y: pr.y, vx: (Math.random() - 0.5) * 30, vy: ch.normal.fx === "candleFlame" ? -30 : 0, g: 0, t: 0, life: 0.3, color: col, size: 3 });
      }
    }

    // 突進の炎の尾、かげわたり中の煙、吹っ飛び中の煙は、そのあいだずっと出しつづける
    for (const side of b.state.sides) {
      const f = side.fighter;
      if (!f || f.down) continue;
      const a = f.action;
      const mid = f.y - S.BODY_H / 2;
      const c = charColors(f.id);
      if (a && a.kind === "dash" && Math.random() < 0.9) {
        b.fx.push({ kind: "spark", x: f.x - a.dir * 10, y: mid + (Math.random() - 0.5) * 24, vx: -a.dir * 40, vy: -20, g: 0, t: 0, life: 0.35, color: Math.random() < 0.5 ? c.main : c.accent, size: 5 + Math.random() * 4 });
      } else if (a && a.kind === "shade" && f.hidden && Math.random() < 0.5) {
        b.fx.push({ kind: "spark", x: f.x + (Math.random() - 0.5) * 24, y: mid + (Math.random() - 0.5) * 20, vx: 0, vy: -25, g: 0, t: 0, life: 0.5, color: rgba(c.accent, 0.8), size: 6 });
      } else if (a && a.kind === "rise" && Math.random() < 0.7) {
        b.fx.push({ kind: "spark", x: f.x + (Math.random() - 0.5) * 20, y: f.y, vx: 0, vy: 60, g: 0, t: 0, life: 0.3, color: c.main, size: 4 + Math.random() * 3 });
      }
      if (f.stunT > 0 && Math.hypot(f.vx, f.vy) > 380 && Math.random() < 0.8) {
        b.fx.push({ kind: "smoke", x: f.x, y: mid, vx: 0, vy: 0, g: 0, t: 0, life: 0.45, color: "rgba(255, 255, 255, 0.7)", size: 7 + Math.random() * 4 });
      }
    }
  }

  // ---- 座標変換・カメラ ----------------------------------------------------
  function resize() {
    const r = stage.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = r.width;
    view.h = r.height;
    canvas.width = Math.round(r.width * view.dpr);
    canvas.height = Math.round(r.height * view.dpr);
    const R = S.ROOM;
    view.sFit = Math.min(r.width / (R.right - R.left + FRAME * 2), r.height / (R.bottom - R.top + FRAME * 2));
    view.s = 0; // 次の updateCamera で、今の 2 人の位置に合わせて置き直す
    bgCache = null;
    if (b) updateCamera(0);
  }

  // 2 人（倒れたキャラも、消えている間も、その位置）を囲む四角に余白を足し、それが収まる倍率と中心を決める。
  // 引く（倍率を下げる）ときはすぐに、寄るときはゆっくり動かすので、吹っ飛ばされても画面の外へは出ない。
  // 中心は 2 人の真ん中。ただし壁の外を写さないように、部屋（壁の厚みまで）の内側に寄せる
  function updateCamera(dt) {
    const R = S.ROOM;
    const sMax = Math.max(view.sFit, CAM_MAX);
    let cx = (R.left + R.right) / 2;
    let cy = (R.top + R.bottom) / 2;
    if (sMax > view.sFit + 1e-6) {
      const fs = b.state.sides.map((side) => side.fighter).filter(Boolean);
      const xs = fs.map((f) => f.x);
      const ys = fs.map((f) => f.y);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      const y0 = Math.min(...ys) - S.BODY_H;
      const y1 = Math.max(...ys);
      const want = Math.min(view.w / (x1 - x0 + CAM_MARGIN_X * 2), view.h / (y1 - y0 + CAM_MARGIN_Y * 2));
      const target = Math.max(view.sFit, Math.min(sMax, want));
      if (view.s <= 0 || target < view.s) {
        view.s = target;
        view.zoomingIn = false;
      } else {
        // 寄るときは、寄る先との差が CAM_IN_DEADBAND を超えてから寄りはじめ、寄り切るまでゆっくり寄せる。
        // 連打で跳んだり近づいたりしても、画面が細かく寄り引きしないように
        if (target > view.s * (1 + CAM_IN_DEADBAND)) view.zoomingIn = true;
        if (view.zoomingIn) {
          view.s += (target - view.s) * Math.min(1, dt * CAM_IN_RATE);
          if (target <= view.s * 1.002) view.zoomingIn = false;
        }
      }
      const fit = (c, lo, hi, half) => (hi - lo <= half * 2 ? (lo + hi) / 2 : Math.max(lo + half, Math.min(hi - half, c)));
      cx = fit((x0 + x1) / 2, R.left - FRAME, R.right + FRAME, view.w / 2 / view.s);
      cy = fit((y0 + y1) / 2, R.top - FRAME, R.bottom + FRAME, view.h / 2 / view.s);
    } else {
      view.s = view.sFit;
    }
    view.ox = view.w / 2 - (view.flip ? -cx : cx) * view.s;
    view.oy = view.h / 2 - cy * view.s;
    view.charScale = Math.max(1, MIN_CHAR_PX / (CHAR_SIZE * view.s));
  }

  // ゲストは左右を反転して描く（自分を左に置く）。上下はそのまま
  const sx = (x) => view.ox + (view.flip ? -x : x) * view.s;
  const sy = (y) => view.oy + y * view.s;
  const sd = (dir) => (view.flip ? -dir : dir); // sim の左右の向き → 画面の左右の向き

  // 通常攻撃の見た目（normal-fx.js）へ渡す、今のカメラでの写し方
  const NFX = P.NormalFx;
  const fxView = (t) => ({ ctx, X: sx, Y: sy, k: view.s, size: CHAR_SIZE * view.s * view.charScale, sd, t });

  // ---- 描画 -------------------------------------------------------------
  function render(t) {
    const st = b.state;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = "#0b0e1c"; // 部屋の外（画面の余白）
    ctx.fillRect(0, 0, view.w, view.h);
    if (b.shake > 0) ctx.translate((Math.random() - 0.5) * b.shake, (Math.random() - 0.5) * b.shake);

    // 部屋の絵は、とっておいた 1 枚を今のカメラの倍率・位置で貼る
    if (!bgCache) bgCache = buildBackground();
    const R = S.ROOM;
    const u0 = Math.min(sx(R.left), sx(R.right)) - FRAME * view.s;
    ctx.drawImage(bgCache, u0, sy(R.top - FRAME), (R.right - R.left + FRAME * 2) * view.s, (R.bottom - R.top + FRAME * 2) * view.s);

    for (const z of st.zones) {
      if (z.kind === "trap") drawTrap(z, t);
      else if (z.kind === "vine") drawVine(z, t);
    }
    for (const side of st.sides) drawShadow(side.fighter);
    for (const side of st.sides) drawRing(side.fighter);
    for (const side of st.sides) drawBarrier(side.fighter, t);
    for (const side of st.sides) if (side.fighter) drawFighter(side.fighter, t);
    // 噴き出す柱（erupt）は相手の体に重なって見えるよう、キャラより手前に描く
    for (const z of st.zones) if (z.kind === "erupt") NFX.drawZone(fxView(t), z);
    for (const pr of st.projectiles) drawProjectile(pr, t);
    for (const p of b.fx) drawFx(p);
  }

  // 部屋（壁・天井・床・奥の壁・足場）は形が変わらないので、画面の大きさが変わったときだけ 1 枚の絵に描いてとっておく。
  // 絵の解像度は、カメラがいちばん寄ったときの倍率に合わせる。ゲストは左右を反転して描いておく
  function buildBackground() {
    const R = S.ROOM;
    const W = R.right - R.left + FRAME * 2;
    const H = R.bottom - R.top + FRAME * 2;
    const k = Math.min(Math.max(view.sFit, CAM_MAX) * view.dpr, 4096 / W, 4096 / H);
    const c = document.createElement("canvas");
    c.width = Math.ceil(W * k);
    c.height = Math.ceil(H * k);
    const g = c.getContext("2d");
    // sim の座標 → この絵の上の位置
    const u = (x) => (view.flip ? -x : x);
    const U0 = Math.min(u(R.left), u(R.right)) - FRAME;
    const X = (x) => (u(x) - U0) * k;
    const Y = (y) => (y - (R.top - FRAME)) * k;
    const L = Math.min(X(R.left), X(R.right));
    const Rt = Math.max(X(R.left), X(R.right));
    const T = Y(R.top);
    const Bo = Y(R.bottom);
    const n = (v) => v * k; // 長さ

    // 奥の壁：夜の室内。上が濃い藍、下へいくほど明るい紫
    const wall = g.createLinearGradient(0, T, 0, Bo);
    wall.addColorStop(0, "#241d4a");
    wall.addColorStop(1, "#4d3f82");
    g.fillStyle = wall;
    g.fillRect(L, T, Rt - L, Bo - T);
    // 壁紙：縦じまと、クリスタルの形の模様
    g.fillStyle = "rgba(255, 255, 255, 0.035)";
    for (let x = R.left + 40; x < R.right; x += 80) g.fillRect(Math.min(X(x), X(x + 30)), T, n(30), Bo - T);
    g.fillStyle = "rgba(170, 220, 255, 0.07)";
    for (let y = R.top + 120; y < R.bottom - 60; y += 160) {
      for (let x = R.left + 80 + ((y / 160) % 2) * 80; x < R.right; x += 160) {
        const px = X(x);
        const py = Y(y);
        g.beginPath();
        g.moveTo(px, py - n(14));
        g.lineTo(px + n(9), py);
        g.lineTo(px, py + n(14));
        g.lineTo(px - n(9), py);
        g.closePath();
        g.fill();
      }
    }

    // 奥の壁の高い所にある丸窓：星空と月
    const wx = X(0);
    const wy = Y(R.top + 150);
    const wr = n(86);
    g.save();
    g.beginPath();
    g.arc(wx, wy, wr, 0, Math.PI * 2);
    g.clip();
    const sky = g.createLinearGradient(0, wy - wr, 0, wy + wr);
    sky.addColorStop(0, "#0d1640");
    sky.addColorStop(1, "#2a3c86");
    g.fillStyle = sky;
    g.fillRect(wx - wr, wy - wr, wr * 2, wr * 2);
    g.fillStyle = "rgba(255, 255, 255, 0.85)";
    for (let i = 0; i < 18; i++) {
      const a = i * 2.39996;
      const rr = wr * Math.sqrt(((i * 37) % 17) / 17);
      g.fillRect(wx + Math.cos(a) * rr, wy + Math.sin(a) * rr, n(2), n(2));
    }
    g.fillStyle = "#fff4c8";
    g.beginPath();
    g.arc(wx + n(28), wy - n(22), n(26), 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#16205a";
    g.beginPath();
    g.arc(wx + n(40), wy - n(30), n(22), 0, Math.PI * 2);
    g.fill();
    g.restore();
    // 窓わく（十字の桟）
    g.strokeStyle = "#8d78c8";
    g.lineWidth = n(9);
    g.beginPath();
    g.arc(wx, wy, wr, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = n(5);
    g.beginPath();
    g.moveTo(wx - wr, wy);
    g.lineTo(wx + wr, wy);
    g.moveTo(wx, wy - wr);
    g.lineTo(wx, wy + wr);
    g.stroke();

    // 両チームの旗：出撃する側の壁ぎわに、天井から下げる
    for (let s = 0; s < 2; s++) {
      const bx = (s === 0 ? -1 : 1) * (R.right - 110);
      const x0 = X(bx - 34);
      const x1 = X(bx + 34);
      const top = T;
      const bot = Y(R.top + 190);
      g.fillStyle = sideColor(s);
      g.globalAlpha = 0.55;
      g.beginPath();
      g.moveTo(x0, top);
      g.lineTo(x1, top);
      g.lineTo(x1, bot);
      g.lineTo((x0 + x1) / 2, bot - n(26));
      g.lineTo(x0, bot);
      g.closePath();
      g.fill();
      g.globalAlpha = 0.5;
      g.fillStyle = "#ffffff";
      const mx = (x0 + x1) / 2;
      const my = Y(R.top + 90);
      g.beginPath();
      g.moveTo(mx, my - n(22));
      g.lineTo(mx + n(15), my);
      g.lineTo(mx, my + n(22));
      g.lineTo(mx - n(15), my);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    }

    // 壁のランプ：あたたかい光の輪
    for (const lx of [-560, -250, 250, 560]) {
      const px = X(lx);
      const py = Y(-470);
      const glow = g.createRadialGradient(px, py, 0, px, py, n(90));
      glow.addColorStop(0, "rgba(255, 210, 130, 0.35)");
      glow.addColorStop(1, "rgba(255, 210, 130, 0)");
      g.fillStyle = glow;
      g.fillRect(px - n(90), py - n(90), n(180), n(180));
      g.fillStyle = "#ffe2a0";
      g.beginPath();
      g.arc(px, py, n(8), 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#6b5a92";
      g.fillRect(px - n(10), py + n(7), n(20), n(5));
    }

    // 幅木（奥の壁のいちばん下）
    g.fillStyle = "#2a2150";
    g.fillRect(L, Bo - n(18), Rt - L, n(18));
    g.fillStyle = "rgba(255, 255, 255, 0.12)";
    g.fillRect(L, Bo - n(18), Rt - L, n(2));

    // 壁・天井：石のブロック。部屋の内側のふちを明るくして、ここから先へは行けないことを見せる
    const bricks = (x0, y0, w, h) => {
      g.fillStyle = "#3f3560";
      g.fillRect(x0, y0, w, h);
      g.strokeStyle = "rgba(20, 14, 40, 0.55)";
      g.lineWidth = Math.max(1, n(2));
      const bh = n(17);
      const bw = n(34);
      for (let row = 0, y = y0; y < y0 + h; row++, y += bh) {
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x0 + w, y);
        g.stroke();
        for (let x = x0 + (row % 2) * (bw / 2); x < x0 + w; x += bw) {
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x, Math.min(y + bh, y0 + h));
          g.stroke();
        }
      }
    };
    bricks(0, 0, c.width, T); // 天井
    bricks(0, T, L, Bo - T); // 左の壁
    bricks(Rt, T, c.width - Rt, Bo - T); // 右の壁
    g.fillStyle = "#a995e6";
    g.fillRect(L, T - n(4), Rt - L, n(4)); // 天井のふち
    g.fillRect(L - n(4), T, n(4), Bo - T); // 壁のふち
    g.fillRect(Rt, T, n(4), Bo - T);
    g.fillStyle = "rgba(0, 0, 0, 0.25)"; // ふちの内側に落ちる影
    g.fillRect(L, T, Rt - L, n(8));
    g.fillRect(L, T, n(8), Bo - T);
    g.fillRect(Rt - n(8), T, n(8), Bo - T);

    // 床：木の板張り
    g.fillStyle = "#a8703f";
    g.fillRect(0, Bo, c.width, c.height - Bo);
    g.fillStyle = "#e3ad6c";
    g.fillRect(0, Bo, c.width, n(5));
    g.fillStyle = "rgba(70, 40, 15, 0.45)";
    for (let x = R.left - FRAME; x < R.right + FRAME; x += 96) g.fillRect(X(x), Bo + n(5), Math.max(1, n(2)), c.height - Bo);
    g.fillRect(0, Bo + n(18), c.width, Math.max(1, n(2)));
    // 出撃位置の印
    for (let s = 0; s < 2; s++) {
      g.fillStyle = sideColor(s) + "cc";
      const px = X((s === 0 ? -1 : 1) * S.SPAWN_X);
      g.fillRect(px - n(16), Bo, n(32), n(4));
    }

    // 浮き足場：天井から鎖で吊った木の板（下からすり抜けられるので、薄く見せる）
    for (const p of S.STAGE.plats) {
      const a = Math.min(X(p.x0), X(p.x1));
      const z = Math.max(X(p.x0), X(p.x1));
      const y = Y(p.y);
      g.strokeStyle = "rgba(205, 195, 235, 0.35)";
      g.lineWidth = Math.max(1, n(2.5));
      g.setLineDash([n(6), n(4)]);
      for (const cxp of [a + n(14), z - n(14)]) {
        g.beginPath();
        g.moveTo(cxp, T);
        g.lineTo(cxp, y);
        g.stroke();
      }
      g.setLineDash([]);
      g.fillStyle = "rgba(0, 0, 0, 0.25)";
      g.fillRect(a + n(4), y + n(9), z - a - n(4), n(5));
      g.fillStyle = "#c98f55";
      g.fillRect(a, y, z - a, n(9));
      g.fillStyle = "#f0c07e";
      g.fillRect(a, y, z - a, n(3));
      g.fillStyle = "rgba(90, 50, 20, 0.5)";
      for (let q = 1; q < 4; q++) g.fillRect(a + ((z - a) * q) / 4, y + n(3), Math.max(1, n(1.5)), n(6));
    }
    return c;
  }

  // キャラの真下の面に、高さに応じて小さくなる影を落とす
  function drawShadow(f) {
    if (!f || f.down || f.hidden) return;
    const gy = S.groundBelow(f.x, f.y);
    const h = gy - f.y;
    if (h > 260) return;
    const k = 1 - h / 300;
    ctx.fillStyle = `rgba(0, 0, 0, ${0.3 * k})`;
    ctx.beginPath();
    ctx.ellipse(sx(f.x), sy(gy), 16 * view.s * view.charScale * k, 4 * view.s * view.charScale * k, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 渦（ring）・回復（heal）：体のまわりに広がる輪。色は出したキャラの色
  function drawRing(f) {
    if (!f || !f.action || (f.action.kind !== "ring" && f.action.kind !== "heal")) return;
    const a = f.action;
    const c = charColors(f.id);
    const k = Math.min(1, a.t / 0.3);
    const fade = 1 - a.t / a.dur;
    const cx = sx(f.x);
    const cy = sy(f.y - S.BODY_H / 2);
    const r = a.radius * k * view.s;
    ctx.fillStyle = a.kind === "heal" ? `rgba(160, 255, 170, ${0.22 * fade})` : rgba(c.main, 0.25 * fade);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(a.kind === "heal" ? "#9dffb0" : c.main, 0.9 * fade);
    ctx.lineWidth = Math.max(3, 7 * view.s);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.6 * fade})`;
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.4 + i * 0.25), a.t * 9 + i * 2, a.t * 9 + i * 2 + 2.2);
      ctx.stroke();
    }
  }

  // バリア：体を包む泡。切れる間際は点滅する
  function drawBarrier(f, t) {
    if (!f || f.down || f.hidden || !(f.barrierT > 0)) return;
    const c = charColors(f.id);
    const p = P.findCharacter(f.id).skill.params || {};
    if (f.barrierT < 0.5 && Math.floor(t * 12) % 2 === 0) return;
    const cx = sx(f.x);
    const cy = sy(f.y - S.BODY_H / 2);
    const r = Math.max(30 * view.s * view.charScale, (S.BODY_H * 0.8) * view.s * view.charScale);
    ctx.fillStyle = rgba(c.main, 0.18);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(2, 4 * view.s);
    ctx.strokeStyle = rgba(c.main, 0.85);
    ctx.stroke();
    // はじける範囲の目安を薄く見せる
    ctx.setLineDash([4, 6]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(c.main, 0.35);
    ctx.beginPath();
    ctx.arc(cx, cy, (p.radius || 90) * view.s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.8, -2.4 + Math.sin(t * 2) * 0.2, -1.6 + Math.sin(t * 2) * 0.2);
    ctx.stroke();
  }

  function drawFighter(f, t) {
    const st = b.state;
    const ch = P.findCharacter(f.id);
    const size = CHAR_SIZE * view.s * view.charScale;
    // 小さい画面では、絵を当たり判定より大きく描く（charScale）。壁ぎわ・天井ぎわで絵が壁に重なって
    // めり込んで見えないよう、描く位置だけ部屋の内側へ寄せる（sim の位置はそのまま）
    const R = S.ROOM;
    const wl = Math.min(sx(R.left), sx(R.right)) + size * 0.5;
    const wr = Math.max(sx(R.left), sx(R.right)) - size * 0.5;
    const px = wl < wr ? Math.max(wl, Math.min(wr, sx(f.x))) : sx(f.x);
    const py = Math.max(sy(f.y), sy(R.top) + size);
    const isMine = f.side === b.me;
    const dir = sd(f.dir);

    let alpha = 1;
    if (f.down) alpha = Math.max(0, st.phaseT / S.PHASE_TIME.ko);
    else if (f.hidden) alpha = isMine ? 0.3 : 0; // 自分は位置がわかるように薄く、相手は見えない
    else if (f.invuln > 0 && Math.floor(st.time * 16) % 2 === 0) alpha = 0.5; // 無敵中は点滅で見せる
    if (alpha <= 0) return;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 吹っ飛び中はくるくる回る。倒れたら回りながら沈む
    const cy = py - size * 0.5;
    ctx.save();
    if (f.stunT > 0 || f.down) {
      ctx.translate(px, cy);
      ctx.rotate((f.down ? 1 - alpha : f.stunT) * 9 * -dir);
      ctx.translate(-px, -cy);
    }
    P.drawCharacter(ctx, ch, px, py, size, t + f.side * 0.7, { shadow: false, look: f.down ? 0 : dir });
    // 被弾した瞬間は白く光らせる
    if (f.hitT > 0) {
      ctx.globalAlpha = alpha * (f.hitT / 0.18) * 0.6;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(px, py - size * 0.95, size * 0.5, size * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
    }
    ctx.restore();

    // 足止め中は足元にツタを巻く
    if (f.rootT > 0) {
      ctx.strokeStyle = "#3f8a36";
      ctx.lineWidth = 3;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(px, py - size * (0.08 + i * 0.14), size * 0.5, size * 0.13, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    drawAction(f, ch, size);

    // 頭の上：どちらのキャラかの札・向き・残りのクリスタル
    if (!f.down && !f.hidden) {
      const top = py - size * 2.0;
      const color = sideColor(f.side);
      ctx.font = `800 ${Math.max(10, size * 0.28)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = color;
      ctx.fillText(isMine ? "YOU" : b.foeLabel, px, top - 7);
      // 向いている向きの小さな三角（攻撃はこちらへ出る）
      const ax = px + dir * size * 0.62;
      const ay = py - size * 0.95;
      ctx.beginPath();
      ctx.moveTo(ax + dir * size * 0.16, ay);
      ctx.lineTo(ax, ay - size * 0.12);
      ctx.lineTo(ax, ay + size * 0.12);
      ctx.closePath();
      ctx.fill();
      const hp = S.memberOf(st, f).hp;
      const d = Math.max(3, size * 0.09);
      for (let i = 0; i < P.CRYSTAL_COUNT; i++) {
        const fill = Math.max(0, Math.min(1, hp / S.HP_PER_CRYSTAL - i));
        const cx = px + (i - 2) * d * 2.4;
        diamond(cx, top - 1, d, fill > 0 ? `rgba(127, 220, 255, ${0.35 + 0.65 * fill})` : "rgba(0,0,0,0.35)");
      }
    }
    ctx.restore();
  }

  function diamond(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
  }

  // 技の見た目（体の高さに出すもの）。位置は sim の当たり判定に合わせる
  function drawAction(f, ch, size) {
    const a = f.action;
    if (!a) return;
    const k = a.t / a.dur;
    const midY = sy(f.y - S.BODY_H * 0.55);
    if (a.normal) {
      NFX.drawAction(fxView(b.state.time), f, ch, S);
      return;
    }
    if (a.kind === "dash") {
      // 炎の尾：体の後ろに伸びる帯
      const g = ctx.createLinearGradient(sx(f.x - a.dir * 90), 0, sx(f.x), 0);
      g.addColorStop(0, rgba(ch.accent, 0));
      g.addColorStop(1, rgba(ch.color, 0.7));
      ctx.fillStyle = g;
      const xa = sx(f.x - a.dir * 90);
      const xb = sx(f.x);
      ctx.fillRect(Math.min(xa, xb), midY - size * 0.35, Math.abs(xb - xa), size * 0.7);
    } else if (a.kind === "rise") {
      // 打ち上げ：頭の上に弧を描く
      const p = ch.skill.params || {};
      const fade = 1 - k;
      ctx.strokeStyle = rgba(ch.color, 0.9 * fade);
      ctx.lineWidth = Math.max(3, size * 0.12);
      ctx.lineCap = "round";
      const cx = sx(f.x + a.dir * ((p.reach || 40) * 0.4));
      const cy = sy(f.y - S.BODY_H);
      const rr = ((p.height || 60) * 0.7 + 10) * view.s;
      ctx.beginPath();
      if (sd(a.dir) > 0) ctx.arc(cx, cy, rr, -Math.PI * 0.95, -Math.PI * 0.15);
      else ctx.arc(cx, cy, rr, -Math.PI * 0.85, -Math.PI * 0.05);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.8 * fade})`;
      ctx.lineWidth = Math.max(1.5, size * 0.05);
      ctx.stroke();
    } else if (a.kind === "shade" && a.appeared && !a.struck) {
      ctx.strokeStyle = rgba(ch.color, 0.9);
      ctx.lineWidth = Math.max(3, size * 0.1);
      ctx.beginPath();
      ctx.arc(sx(f.x + a.dir * 20), midY, size * 0.6, -1.2, 1.2);
      ctx.stroke();
    }
  }

  // ツタ（木のスキル）：出る前は地面の帯で場所を知らせ、出たら地面から上へ伸びる
  function drawVine(z, t) {
    const c = charColors(z.cid || "wood");
    const xa = Math.min(sx(z.x0), sx(z.x1));
    const xb = Math.max(sx(z.x0), sx(z.x1));
    const gy = sy(z.y);
    const fade = Math.min(1, (z.life - z.t) / 0.25);
    ctx.fillStyle = z.t < z.delay ? rgba(c.main, 0.25 + 0.3 * (z.t / z.delay)) : rgba(c.accent, 0.35 * fade);
    ctx.fillRect(xa, gy - 5 * view.s, xb - xa, 6 * view.s);
    if (z.t < z.delay) return;
    const grow = Math.min(1, (z.t - z.delay) / 0.15);
    ctx.strokeStyle = rgba(c.accent, fade);
    ctx.lineWidth = Math.max(2, 4 * view.s);
    ctx.lineCap = "round";
    for (let i = 0; i < 9; i++) {
      const bx = xa + ((xb - xa) * (i + 0.5)) / 9;
      const h = z.height * (0.6 + ((i * 13) % 5) * 0.1) * view.s * grow;
      const sway = Math.sin(t * 6 + i) * 4 * view.s;
      ctx.beginPath();
      ctx.moveTo(bx, gy);
      ctx.quadraticCurveTo(bx + sway * 2, gy - h * 0.5, bx + sway, gy - h);
      ctx.stroke();
    }
  }

  // 罠：地面に置いた小さなこぶ。動きだすまでは薄く、動いたら点滅して範囲の輪を見せる
  function drawTrap(z, t) {
    const c = charColors(z.cid);
    const px = sx(z.x);
    const py = sy(z.y);
    const armed = z.t >= z.delay;
    const fade = Math.min(1, (z.life - z.t) / 0.4);
    const rr = Math.max(5, 10 * view.s * view.charScale);
    ctx.save();
    ctx.globalAlpha = (armed ? 1 : 0.45) * fade;
    if (armed) {
      ctx.strokeStyle = rgba(c.main, 0.35 + 0.25 * Math.sin(t * 8));
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.arc(px, py - 8 * view.s, z.radius * view.s, Math.PI, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = c.accent;
    ctx.beginPath();
    ctx.ellipse(px, py, rr * 1.3, rr * 0.45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.main;
    ctx.beginPath();
    ctx.arc(px, py, rr, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = armed && Math.floor(t * 6) % 2 === 0 ? "#ffffff" : rgba(c.accent, 1);
    ctx.beginPath();
    ctx.arc(px, py - rr * 0.55, rr * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 弾。スキルの星（spread）だけここで描き、通常攻撃の弾は normal-fx.js がキャラごとに描き分ける
  function drawProjectile(pr, t) {
    if (pr.kind !== "star") {
      const owner = b.state.sides[pr.side] && b.state.sides[pr.side].fighter;
      NFX.drawProjectile(fxView(t), pr, S, owner);
      return;
    }
    const px = sx(pr.x);
    const py = sy(pr.y);
    const r = Math.max(4, pr.radius * view.s);
    const c = charColors(pr.cid);
    ctx.fillStyle = c.main;
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = t * 10 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r * 1.3 : r * 0.55;
      ctx.lineTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function drawFx(p) {
    const a = Math.max(0, 1 - p.t / p.life);
    const px = sx(p.x);
    const py = sy(p.y);
    ctx.save();
    ctx.globalAlpha = a;
    if (p.kind === "text") {
      const fs = Math.max(p.big ? 16 : 13, (p.big ? 26 : 18) * view.s);
      ctx.font = `900 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4;
      ctx.strokeStyle = p.outline;
      // 画面の端で切れないように、文字は四角の内側に寄せる
      const half = ctx.measureText(p.text).width / 2 + 6;
      const tx = Math.max(half, Math.min(view.w - half, px));
      const ty = Math.max(fs, Math.min(view.h - fs, py));
      ctx.strokeText(p.text, tx, ty);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, tx, ty);
    } else if (p.kind === "shard" || p.kind === "rock") {
      diamond(px, py, p.size * Math.max(0.7, view.s) * (p.kind === "rock" ? 1.2 : 1), p.color);
    } else if (p.kind === "ring") {
      // 広がる輪（閃光・天使の輪・泡が割れたとき）
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(px, py, p.size * view.s * (0.4 + (1 - a) * 0.9), 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === "bubble") {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, p.size * Math.max(0.7, view.s) * 1.2, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === "star") {
      const r = p.size * Math.max(0.7, view.s) * 1.4;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const an = p.t * 8 + (i * Math.PI) / 4;
        const rr = i % 2 ? r * 0.35 : r;
        ctx.lineTo(px + Math.cos(an) * rr, py + Math.sin(an) * rr);
      }
      ctx.fill();
    } else if (p.kind === "slash" || p.kind === "needle" || p.kind === "bolt") {
      // 進む向きの短い線（斬撃のかけら・とげ・電気）
      const sp = Math.hypot(p.vx, p.vy) || 1;
      const l = p.size * Math.max(0.7, view.s) * (p.kind === "slash" ? 3 : 2);
      const ux = (sd(Math.sign(p.vx) || 1) * Math.abs(p.vx)) / sp;
      const uy = p.vy / sp;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.kind === "needle" ? 1.5 : 2.5;
      ctx.beginPath();
      if (p.kind === "bolt") {
        ctx.moveTo(px - ux * l, py - uy * l);
        ctx.lineTo(px - uy * l * 0.4, py + ux * l * 0.4);
        ctx.lineTo(px + uy * l * 0.4, py - ux * l * 0.4);
        ctx.lineTo(px + ux * l, py + uy * l);
      } else {
        ctx.moveTo(px - ux * l, py - uy * l);
        ctx.lineTo(px + ux * l, py + uy * l);
      }
      ctx.stroke();
    } else if (p.kind === "petal" || p.kind === "leaf" || p.kind === "drop") {
      const r = p.size * Math.max(0.7, view.s);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(px, py, r * (p.kind === "drop" ? 0.8 : 1.5), r * (p.kind === "drop" ? 1.2 : 0.6), p.kind === "drop" ? 0 : p.t * 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "smoke" || p.kind === "puff") {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, p.size * Math.max(0.7, view.s) * (1.4 - a * 0.6), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, p.size * Math.max(0.7, view.s) * (0.4 + a * 0.6), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- HUD（DOM） -------------------------------------------------------
  // HUD は左が自分、右が相手
  const hudSides = () => [b.me, 1 - b.me];

  function buildHud() {
    hudSides().forEach((s, i) => {
      const side = b.state.sides[s];
      const el = hudEls[i];
      el.querySelector(".tp-tag").textContent = i === 0 ? "あなた" : b.foeTag;
      const crystals = el.querySelector(".tp-crystals");
      crystals.textContent = "";
      for (let i = 0; i < P.CRYSTAL_COUNT; i++) {
        const c = document.createElement("span");
        c.className = "hud-crystal";
        c.innerHTML = "<i></i>";
        crystals.appendChild(c);
      }
      const bench = el.querySelector(".tp-bench");
      bench.textContent = "";
      side.members.forEach((m, i) => {
        const li = document.createElement("li");
        li.className = "bench-item";
        const ch = P.findCharacter(m.id);
        li.innerHTML = `<canvas width="56" height="56" aria-hidden="true"></canvas><span class="bench-num"></span>`;
        li.style.setProperty("--char-color", ch.color);
        li.title = `${i + 1}番手 ${ch.name}`;
        const cv = li.querySelector("canvas");
        const g = cv.getContext("2d");
        P.drawCharacter(g, ch, 28, 50, 30, 0);
        bench.appendChild(li);
      });
    });
    const ch = P.findCharacter(b.state.sides[b.me].fighter.id);
    skillBtn.querySelector(".skill-name").textContent = ch.skill.name;
    b.hudKey = "";
    b.skillKey = "";
  }

  function updateHud() {
    const st = b.state;
    const key = st.sides.map((s) => `${s.active}:${s.members.map((m) => m.hp).join(",")}:${s.fighter.down}`).join("|");
    if (key !== b.hudKey) {
      b.hudKey = key;
      hudSides().forEach((s, i) => {
        const side = st.sides[s];
        const el = hudEls[i];
        const f = side.fighter;
        const ch = P.findCharacter(f.id);
        const hp = side.members[f.mi].hp;
        el.style.setProperty("--char-color", ch.color);
        el.querySelector(".tp-name").textContent = ch.name;
        el.querySelectorAll(".hud-crystal").forEach((c, i) => {
          const fill = Math.max(0, Math.min(1, hp / S.HP_PER_CRYSTAL - i));
          c.firstChild.style.height = `${fill * 100}%`;
          c.classList.toggle("empty", fill <= 0);
        });
        el.querySelectorAll(".bench-item").forEach((li, i) => {
          const m = side.members[i];
          const out = m.hp <= 0;
          li.classList.toggle("down", out);
          li.classList.toggle("active", i === f.mi && !out);
          li.querySelector(".bench-num").textContent = out ? "×" : String(S.crystalsOf(m.hp));
        });
      });
      // 交代したら、スキルボタンの名前も今のキャラに合わせる
      skillBtn.querySelector(".skill-name").textContent = P.findCharacter(st.sides[b.me].fighter.id).skill.name;
    }

    // スキルのクールダウン（自分の分だけ）
    const me = st.sides[b.me].fighter;
    const cd = P.findCharacter(me.id).stats.skillCooldown;
    const remain = me.skillCd;
    const label = remain > 0 ? remain.toFixed(1) : "";
    const ratio = Math.min(1, remain / cd);
    const sk = `${label}|${ratio.toFixed(2)}`;
    if (sk !== b.skillKey) {
      b.skillKey = sk;
      skillBtn.querySelector(".skill-cd").textContent = label;
      skillBtn.style.setProperty("--cd", ratio.toFixed(3));
      skillBtn.classList.toggle("cooling", remain > 0);
    }
  }

  function updateBanner() {
    const st = b.state;
    let text = "";
    if (st.phase === "intro") {
      text = st.phaseT > 1.6 ? "3" : st.phaseT > 0.8 ? "2" : "1";
    } else if (st.phase === "fight" && b.startAt >= 0 && st.time - b.startAt < 0.7) {
      text = "スタート！";
    } else if (st.phase === "ko") {
      const downs = st.sides.filter((s) => s.fighter.down);
      text = downs.length === 2 ? "あいうち！" : `${P.findCharacter(downs[0].fighter.id).name} ダウン！`;
    } else if (st.phase === "next") {
      text = st.phaseT > 0.5 ? "こうたい！" : "レディ…";
    }
    if (text !== b.banner) {
      b.banner = text;
      bannerEl.textContent = text;
      bannerEl.hidden = !text;
      // 文字が変わるたびに、ぽんと出るアニメーションをやり直す
      bannerEl.classList.remove("pop");
      void bannerEl.offsetWidth;
      bannerEl.classList.add("pop");
    }
  }

  // ---- 勝敗画面 ---------------------------------------------------------
  function showResult() {
    const st = b.state;
    const w = st.result.winner;
    const outcome = w === null ? "draw" : w === b.me ? "win" : "lose";
    const title = $("result-title");
    title.textContent = outcome === "win" ? "勝利！" : outcome === "lose" ? "敗北…" : "引き分け";
    resultEl.dataset.outcome = outcome;
    const left = (s) => st.sides[s].members.reduce((n, m) => n + S.crystalsOf(m.hp), 0);
    $("result-sub").textContent = `のこりクリスタル　あなた ${left(b.me)} ・ ${b.foeTag} ${left(1 - b.me)}`;
    const online = b.mode !== "cpu";
    const again = $("again");
    again.textContent = online ? "再戦する" : "もう一度";
    again.disabled = false;
    $("to-select").textContent = online ? "メニューへ" : "選択画面へ";
    $("result-note").textContent = "";
    resultEl.hidden = false;
    again.focus();
  }

  // オンライン対戦の勝敗画面に、相手の様子（再戦を待っている など）を出す
  function setResultNote(text, againDisabled) {
    $("result-note").textContent = text;
    if (againDisabled !== undefined) $("again").disabled = againDisabled;
  }

  $("again").addEventListener("click", () => {
    if (!b) return;
    if (b.opts.onAgain) b.opts.onAgain();
    else startBattle(b.team);
  });
  $("to-select").addEventListener("click", () => {
    if (b && b.opts.onExit) return b.opts.onExit();
    stopBattle();
    if (P.showSelect) P.showSelect();
  });

  // 一度でもタッチされたら、スティックとボタンを出す
  screenEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" && !screenEl.classList.contains("touch")) {
      screenEl.classList.add("touch");
    }
  });

  // スマホのブラウザによるページの拡大・長押しメニューを、バトル画面の上では止める。
  // touch-action: none だけでは、iOS Safari のダブルタップ拡大・ピンチ（gesture）を防ぎきれないことがあるため、
  // タッチそのものの既定動作を打ち消す。操作は pointer イベントで受けているので、これで攻撃やジャンプは消えない。
  // 勝敗画面のボタンは click で動くので、そこだけは打ち消さない
  const blockTouchDefault = (e) => {
    if (e.target && e.target.closest && e.target.closest(".result button")) return;
    if (e.cancelable) e.preventDefault();
  };
  for (const type of ["touchstart", "touchmove", "touchend"]) {
    screenEl.addEventListener(type, blockTouchDefault, { passive: false });
  }
  screenEl.addEventListener("dblclick", (e) => e.preventDefault());
  // iOS Safari のピンチ拡大（gesture* は Safari だけが出す）。バトル中だけ止め、メニューでは拡大できるままにする
  for (const type of ["gesturestart", "gesturechange"]) {
    document.addEventListener(type, (e) => {
      if (b) e.preventDefault();
    }, { passive: false });
  }

  new ResizeObserver(() => {
    if (b) resize();
  }).observe(stage);

  P.startBattle = startBattle;
  P.stopBattle = stopBattle;
  P.battleReceiveInput = receiveInput;
  P.battleReceiveSnapshot = receiveSnapshot;
  P.battleResultNote = setResultNote;
  // 動作確認用：実行中のバトルの状態（なければ null）と、床の座標 → 画面の位置
  P.getBattleState = () => (b ? b.state : null);
  P.battleWorldToScreen = (x, y) => {
    const r = canvas.getBoundingClientRect();
    return { x: r.left + sx(x), y: r.top + sy(y) };
  };
})();
