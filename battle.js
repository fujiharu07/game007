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
"use strict";

(() => {
  const P = window.PUCHI;
  const S = P.BattleSim;
  const { createLocalController, createCpuController, createRemoteController } = P.BattleInput;

  const MAX_FRAME = 0.25; // 1 フレームで進める時間の上限（タブ復帰などで経過時間が跳ねたとき）
  const MAX_STEPS = 30; // 1 フレームで回すティックの上限
  const CHAR_SIZE = 42; // キャラの描画上の幅（論理 px）
  const MIN_CHAR_PX = 30; // スマホでも小さくなりすぎないように、画面上の最小の幅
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
  const attackBtn = $("attack-btn");
  const skillBtn = $("skill-btn");
  const hudEls = [$("hud-0"), $("hud-1")];

  // 画面への写し方。床の (x, y) を、横はそのまま、縦は tilt 倍に潰して斜め見下ろしに見せる
  const view = { s: 1, ox: 0, oy: 0, tilt: 0.55, w: 0, h: 0, dpr: 1, charScale: 1, flip: false };
  let floorCache = null;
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
    screenEl.hidden = false;
    resultEl.hidden = true;
    screenEl.classList.toggle("touch", prefersTouch());
    view.flip = me === 1;

    const local = createLocalController({
      canvas,
      screenToWorld,
      stick: stickEl,
      attackButton: attackBtn,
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
    view.flip = false;
  }

  // side の色・札を、この端末から見た「自分 / 相手」で決める
  const persp = (side) => (b && side === b.me ? 0 : 1);
  const sideColor = (side) => SIDE_COLOR[persp(side)];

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
      // 狙い（aim）は、この端末に見えている状態をもとにここで決めて送る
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
  function lerpState(a, c, u) {
    const mix = (p, q) => p + (q - p) * u;
    const sides = a.sides.map((sa, i) => {
      const fa = sa.fighter;
      const fc = c.sides[i] && c.sides[i].fighter;
      // 交代・瞬間移動（かげわたり）をまたぐときは補間しない
      if (!fa || !fc || fa.id !== fc.id || fa.mi !== fc.mi || Math.hypot(fc.x - fa.x, fc.y - fa.y) > 60) return sa;
      return { ...sa, fighter: { ...fa, x: mix(fa.x, fc.x), y: mix(fa.y, fc.y) } };
    });
    const byId = new Map(c.projectiles.map((p) => [p.id, p]));
    const projectiles = a.projectiles.map((p) => {
      const q = byId.get(p.id);
      return q ? { ...p, x: mix(p.x, q.x), y: mix(p.y, q.y), z: mix(p.z || 0, q.z || 0) } : p;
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
        const color = by ? P.findCharacter(by.id).color : "#fff";
        burst(e.x, e.y, 22, color, 10, 120);
        b.shake = Math.max(b.shake, e.crystalsAfter < e.crystalsBefore ? 7 : 3);
        if (e.crystalsAfter < e.crystalsBefore) {
          burst(e.x, e.y, 30, "#9fe8ff", 8, 160, "shard");
          floatText(e.x, e.y, 64, `-${e.crystalsBefore - e.crystalsAfter}`, "#9fe8ff", true);
        }
        break;
      }
      case "skill": {
        const ch = P.findCharacter(e.id);
        floatText(e.x, e.y, 78, `${ch.skill.name}！`, "#ffffff", false, ch.accent);
        burst(e.x, e.y, 10, ch.color, 14, 90);
        break;
      }
      case "appear":
        burst(e.x, e.y, 16, "#9a6be0", 16, 110);
        break;
      case "land":
        burst(e.x, e.y, 2, "#c79a5a", 8, 70);
        break;
      case "ko":
        burst(e.x, e.y, 24, "#ffffff", 26, 200);
        burst(e.x, e.y, 24, "#9fe8ff", 14, 220, "shard");
        b.shake = 12;
        break;
    }
  }

  // ---- 見た目だけの粒子・文字 ----------------------------------------------
  function burst(x, y, z, color, n, speed, shape = "spark") {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.6);
      b.fx.push({
        kind: shape,
        x,
        y,
        z,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp * 0.7,
        vz: 60 + Math.random() * 120,
        t: 0,
        life: 0.35 + Math.random() * 0.3,
        color,
        size: shape === "shard" ? 5 : 3 + Math.random() * 2,
        rot: Math.random() * 6,
      });
    }
  }

  function floatText(x, y, z, text, color, big = false, outline = "rgba(20, 20, 40, 0.85)") {
    b.fx.push({ kind: "text", x, y, z, vx: 0, vy: 0, vz: 40, t: 0, life: big ? 0.8 : 1.1, color, text, big, outline });
  }

  function updateFx(dt) {
    for (const p of b.fx) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind !== "text") {
        p.vz -= 420 * dt;
        if (p.z < 0) {
          p.z = 0;
          p.vz *= -0.3;
          p.vx *= 0.6;
          p.vy *= 0.6;
        }
      }
    }
    b.fx = b.fx.filter((p) => p.t < p.life);
    b.shake = Math.max(0, b.shake - dt * 40);

    // 突進の炎の尾と、かげわたり中の煙は、技の最中ずっと出しつづける
    for (const side of b.state.sides) {
      const f = side.fighter;
      if (!f || !f.action) continue;
      if (f.action.kind === "dash" && Math.random() < 0.9) {
        b.fx.push({ kind: "spark", x: f.x, y: f.y, z: 8 + Math.random() * 20, vx: 0, vy: 0, vz: 30, t: 0, life: 0.35, color: Math.random() < 0.5 ? "#ffb347" : "#ff5a1f", size: 5 + Math.random() * 4, rot: 0 });
      } else if (f.action.kind === "shade" && f.hidden && Math.random() < 0.5) {
        b.fx.push({ kind: "spark", x: f.x + (Math.random() - 0.5) * 20, y: f.y, z: 4, vx: 0, vy: 0, vz: 25, t: 0, life: 0.5, color: "rgba(80, 50, 140, 0.8)", size: 6, rot: 0 });
      }
    }
  }

  // ---- 座標変換 ---------------------------------------------------------
  function resize() {
    const r = stage.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = r.width;
    view.h = r.height;
    canvas.width = Math.round(r.width * view.dpr);
    canvas.height = Math.round(r.height * view.dpr);

    const { rx, ry } = S.ARENA;
    const headroom = 74; // 奥の端に立ったキャラの頭が切れない余白
    const rim = 18; // アリーナの側面の厚み
    // 縦長の画面では少し真上寄りから見下ろして、縦の空きを使う
    const fitW = (r.width - 12) / (2 * rx);
    view.tilt = Math.max(0.55, Math.min(0.9, ((r.height / fitW) - headroom - rim) / (2 * ry)));
    const fitH = (r.height - 8) / (2 * ry * view.tilt + headroom + rim);
    view.s = Math.min(fitW, fitH, 1.8);
    const total = (2 * ry * view.tilt + headroom + rim) * view.s;
    view.ox = r.width / 2;
    view.oy = (r.height - total) / 2 + (headroom + ry * view.tilt) * view.s;
    view.charScale = Math.max(1, MIN_CHAR_PX / (CHAR_SIZE * view.s));
    floorCache = null;
  }

  const sx = (x) => view.ox + (view.flip ? -x : x) * view.s;
  const sy = (y, z = 0) => view.oy + (y * view.tilt - z) * view.s;

  function screenToWorld(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const x = (clientX - r.left - view.ox) / view.s;
    return {
      x: view.flip ? -x : x,
      y: (clientY - r.top - view.oy) / (view.s * view.tilt),
    };
  }

  // ---- 描画 -------------------------------------------------------------
  function render(t) {
    const st = b.state;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    if (b.shake > 0) ctx.translate((Math.random() - 0.5) * b.shake, (Math.random() - 0.5) * b.shake);

    if (!floorCache) floorCache = buildFloor();
    ctx.drawImage(floorCache, 0, 0, view.w, view.h);

    // 床に貼りつくもの（ツタ・渦・弾の影・着地点）は、キャラより先に描く
    for (const z of st.zones) drawVine(z, t);
    for (const side of st.sides) drawFloorAction(side.fighter);
    for (const pr of st.projectiles) drawProjectileShadow(pr);

    // 立っているもの（キャラ・弾）は、奥（y が小さい）から手前へ順に描く
    const items = [];
    for (const side of st.sides) if (side.fighter) items.push({ y: side.fighter.y, draw: () => drawFighter(side.fighter, t) });
    for (const pr of st.projectiles) items.push({ y: pr.y, draw: () => drawProjectile(pr, t) });
    for (const p of b.fx) items.push({ y: p.y + 0.5, draw: () => drawFx(p) });
    items.sort((a, c) => a.y - c.y);
    for (const it of items) it.draw();
  }

  // 床は形が変わらないので、画面の大きさが変わったときだけ描き直してとっておく
  function buildFloor() {
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = canvas.height;
    const g = c.getContext("2d");
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const { rx, ry } = S.ARENA;
    const ex = rx * view.s;
    const ey = ry * view.tilt * view.s;
    const rim = 18 * view.s;

    // 背景
    const bg = g.createLinearGradient(0, 0, 0, view.h);
    bg.addColorStop(0, "#1a2140");
    bg.addColorStop(1, "#2a2346");
    g.fillStyle = bg;
    g.fillRect(0, 0, view.w, view.h);

    // アリーナの側面（厚み）：下にずらした楕円と、そのあいだの帯
    g.fillStyle = "#4a3a5e";
    g.beginPath();
    g.ellipse(view.ox, view.oy + rim, ex, ey, 0, 0, Math.PI * 2);
    g.fill();
    g.fillRect(view.ox - ex, view.oy, ex * 2, rim);
    const side = g.createLinearGradient(0, view.oy, 0, view.oy + ey + rim);
    side.addColorStop(0, "rgba(0,0,0,0)");
    side.addColorStop(1, "rgba(0,0,0,0.35)");
    g.fillStyle = side;
    g.beginPath();
    g.ellipse(view.ox, view.oy + rim, ex, ey, 0, 0, Math.PI);
    g.fill();

    // 上面：中央が明るい芝のような床
    const top = g.createRadialGradient(view.ox, view.oy - ey * 0.3, ex * 0.1, view.ox, view.oy, ex);
    top.addColorStop(0, "#8fd19e");
    top.addColorStop(1, "#4f9a73");
    g.fillStyle = top;
    g.beginPath();
    g.ellipse(view.ox, view.oy, ex, ey, 0, 0, Math.PI * 2);
    g.fill();

    // 斜めのグリッド（床の上で 45 度に引いた線を、そのまま斜め見下ろしに写す）
    g.save();
    g.beginPath();
    g.ellipse(view.ox, view.oy, ex, ey, 0, 0, Math.PI * 2);
    g.clip();
    g.strokeStyle = "rgba(255,255,255,0.13)";
    g.lineWidth = 1;
    const span = rx + ry;
    for (let k = -span; k <= span; k += 50) {
      for (const sgn of [1, -1]) {
        g.beginPath();
        g.moveTo(sx(-span + k), sy(-span * sgn));
        g.lineTo(sx(span + k), sy(span * sgn));
        g.stroke();
      }
    }
    // 中央の円と出撃位置の印
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.lineWidth = 2;
    g.beginPath();
    g.ellipse(view.ox, view.oy, 50 * view.s, 50 * view.tilt * view.s, 0, 0, Math.PI * 2);
    g.stroke();
    for (let s = 0; s < 2; s++) {
      g.strokeStyle = sideColor(s) + "88";
      g.beginPath();
      g.ellipse(sx(s === 0 ? -170 : 170), sy(0), 26 * view.s, 26 * view.tilt * view.s, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();

    // ふち
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(view.ox, view.oy, ex, ey, 0, 0, Math.PI * 2);
    g.stroke();
    return c;
  }

  function ellipseAt(x, y, rw, rh = rw) {
    ctx.beginPath();
    ctx.ellipse(sx(x), sy(y), Math.max(0.1, rw * view.s), Math.max(0.1, rh * view.tilt * view.s), 0, 0, Math.PI * 2);
  }

  function drawFighter(f, t) {
    const st = b.state;
    const ch = P.findCharacter(f.id);
    const px = sx(f.x);
    const py = sy(f.y);
    const size = CHAR_SIZE * view.s * view.charScale;
    const isMine = f.side === b.me;

    let alpha = 1;
    if (f.down) alpha = Math.max(0, st.phaseT / S.PHASE_TIME.ko);
    else if (f.hidden) alpha = isMine ? 0.3 : 0; // 自分は位置がわかるように薄く、相手は見えない
    else if (f.invuln > 0 && Math.floor(st.time * 16) % 2 === 0) alpha = 0.5; // 被弾直後の無敵を点滅で見せる
    if (alpha <= 0) return;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 足元のチーム色の輪と、向いている向きの矢印
    ctx.strokeStyle = sideColor(f.side);
    ctx.lineWidth = 2.5;
    ellipseAt(f.x, f.y, S.BODY_R + 4);
    ctx.stroke();
    if (!f.down) {
      const ax = f.x + f.face.x * (S.BODY_R + 12);
      const ay = f.y + f.face.y * (S.BODY_R + 12);
      const nx = -f.face.y;
      const ny = f.face.x;
      ctx.fillStyle = sideColor(f.side);
      ctx.beginPath();
      ctx.moveTo(sx(ax + f.face.x * 8), sy(ay + f.face.y * 8));
      ctx.lineTo(sx(ax + nx * 6), sy(ay + ny * 6));
      ctx.lineTo(sx(ax - nx * 6), sy(ay - ny * 6));
      ctx.closePath();
      ctx.fill();
    }

    // 倒れたら沈みこむ
    const sink = f.down ? (1 - alpha) * size * 0.5 : 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px - size * 2, 0, size * 4, py + 2);
    if (f.down) ctx.clip();
    P.drawCharacter(ctx, ch, px, py + sink, size, t + f.side * 0.7);
    ctx.restore();

    // 被弾した瞬間は白く光らせる
    if (f.hitT > 0) {
      ctx.globalAlpha = alpha * (f.hitT / 0.18) * 0.6;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(px, py - size * 0.95, size * 0.5, size * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
    }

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

    drawAction(f, ch, px, py, size);

    // 頭の上：どちらのキャラかの札と、残りのクリスタル
    if (!f.down && !f.hidden) {
      const top = py - size * 2.05;
      ctx.font = `800 ${Math.max(10, size * 0.28)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = sideColor(f.side);
      ctx.fillText(isMine ? "YOU" : b.foeLabel, px, top - 7);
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

  // 技の見た目（体の高さに出すもの）
  function drawAction(f, ch, px, py, size) {
    const a = f.action;
    if (!a) return;
    const chest = size * 0.9;
    const k = a.t / a.dur;
    if (a.kind === "punch") {
      const reach = ch.stats.attackRange;
      ctx.fillStyle = `rgba(255, 140, 60, ${0.75 * (1 - k)})`;
      ctx.beginPath();
      const cx = sx(f.x + a.dir.x * reach * 0.8);
      const cy = sy(f.y + a.dir.y * reach * 0.8) - chest * 0.6;
      ctx.arc(cx, cy, size * (0.25 + k * 0.25), 0, Math.PI * 2);
      ctx.fill();
    } else if (a.kind === "claw") {
      // 爪あとを当たるたびに描く
      ctx.strokeStyle = `rgba(200, 160, 255, ${0.9 * (1 - (a.t % 0.32) / 0.32)})`;
      ctx.lineWidth = Math.max(2, size * 0.07);
      const reach = ch.stats.attackRange * 0.8;
      const cx = sx(f.x + a.dir.x * reach);
      const cy = sy(f.y + a.dir.y * reach) - chest * 0.6;
      const flip = a.hi % 2 === 0 ? 1 : -1;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.3 * flip + i * size * 0.14, cy - size * 0.3);
        ctx.lineTo(cx + size * 0.3 * flip + i * size * 0.14, cy + size * 0.3);
        ctx.stroke();
      }
    } else if (a.kind === "beam") {
      const x0 = sx(f.x + a.dir.x * 10);
      const y0 = sy(f.y + a.dir.y * 10) - chest * 0.6;
      const x1 = sx(f.x + a.dir.x * a.len);
      const y1 = sy(f.y + a.dir.y * a.len) - chest * 0.6;
      ctx.lineCap = "round";
      ctx.strokeStyle = `rgba(255, 230, 120, ${0.5 * (1 - k)})`;
      ctx.lineWidth = Math.max(6, size * 0.3);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 240, ${1 - k})`;
      ctx.lineWidth = Math.max(2, size * 0.08);
      ctx.stroke();
    }
  }

  // 床に出る技の見た目（渦・突進の向き）
  function drawFloorAction(f) {
    if (!f || !f.action) return;
    const a = f.action;
    if (a.kind === "ring") {
      const k = Math.min(1, a.t / 0.3);
      ctx.strokeStyle = `rgba(120, 210, 255, ${0.9 * (1 - a.t / a.dur)})`;
      ctx.lineWidth = Math.max(3, 8 * view.s);
      ellipseAt(f.x, f.y, a.radius * k);
      ctx.stroke();
      ctx.fillStyle = `rgba(80, 170, 255, ${0.25 * (1 - a.t / a.dur)})`;
      ellipseAt(f.x, f.y, a.radius * k);
      ctx.fill();
      // 渦の筋
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.6 * (1 - a.t / a.dur)})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const r = a.radius * k * (0.4 + i * 0.25);
        ctx.beginPath();
        ctx.ellipse(sx(f.x), sy(f.y), r * view.s, r * view.tilt * view.s, 0, a.t * 9 + i * 2, a.t * 9 + i * 2 + 2.2);
        ctx.stroke();
      }
    }
  }

  function drawVine(z, t) {
    const nx = -z.dir.y;
    const ny = z.dir.x;
    const corner = (along, across) => [sx(z.x + z.dir.x * along + nx * across), sy(z.y + z.dir.y * along + ny * across)];
    const w = z.width / 2;
    const fade = Math.min(1, (z.life - z.t) / 0.25);
    // 出る前は、どこに出るかを薄い帯で知らせる
    ctx.fillStyle = z.t < z.delay ? `rgba(120, 220, 90, ${0.18 + 0.2 * (z.t / z.delay)})` : `rgba(60, 140, 50, ${0.35 * fade})`;
    ctx.beginPath();
    const pts = [corner(0, -w), corner(z.length, -w), corner(z.length, w), corner(0, w)];
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
    ctx.closePath();
    ctx.fill();
    if (z.t < z.delay) return;
    // 地面から伸びるツタ
    const grow = Math.min(1, (z.t - z.delay) / 0.15);
    ctx.strokeStyle = `rgba(70, 160, 50, ${fade})`;
    ctx.lineWidth = Math.max(2, 4 * view.s);
    ctx.lineCap = "round";
    for (let i = 0; i < 9; i++) {
      const along = (z.length * (i + 0.5)) / 9;
      const across = ((i * 37) % 7) / 7 * z.width - w;
      const [bx, by] = corner(along, across * 0.8);
      const h = (20 + ((i * 13) % 5) * 6) * view.s * grow;
      const sway = Math.sin(t * 6 + i) * 4 * view.s;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + sway * 2, by - h * 0.5, bx + sway, by - h);
      ctx.stroke();
    }
  }

  function drawProjectileShadow(pr) {
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ellipseAt(pr.x, pr.y, 7);
    ctx.fill();
    if (pr.kind === "lob") {
      // どんぐりの落ちる場所
      ctx.strokeStyle = "rgba(255, 220, 150, 0.7)";
      ctx.lineWidth = 2;
      ellipseAt(pr.tx, pr.ty, pr.radius);
      ctx.stroke();
    }
  }

  function drawProjectile(pr, t) {
    const z = 14 + (pr.z || 0);
    const px = sx(pr.x);
    const py = sy(pr.y, z);
    const r = Math.max(4, pr.radius * view.s);
    if (pr.kind === "shot") {
      const g = ctx.createRadialGradient(px - r * 0.3, py - r * 0.3, r * 0.1, px, py, r);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.4, "#9fdcff");
      g.addColorStop(1, "#2f8fd8");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.kind === "star") {
      ctx.fillStyle = "#fff1a8";
      ctx.strokeStyle = "#e0a800";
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
    } else if (pr.kind === "lob") {
      const ar = Math.max(5, 9 * view.s);
      ctx.fillStyle = "#a0662e";
      ctx.beginPath();
      ctx.ellipse(px, py + ar * 0.2, ar * 0.8, ar, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#5c3a1a";
      ctx.beginPath();
      ctx.ellipse(px, py - ar * 0.55, ar * 0.95, ar * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawFx(p) {
    const a = Math.max(0, 1 - p.t / p.life);
    const px = sx(p.x);
    const py = sy(p.y, p.z);
    ctx.save();
    ctx.globalAlpha = a;
    if (p.kind === "text") {
      const fs = Math.max(p.big ? 16 : 13, (p.big ? 24 : 18) * view.s);
      ctx.font = `900 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4;
      ctx.strokeStyle = p.outline;
      ctx.strokeText(p.text, px, py);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, px, py);
    } else if (p.kind === "shard") {
      diamond(px, py, p.size * Math.max(0.7, view.s), p.color);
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
