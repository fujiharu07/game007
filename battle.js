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
// 画面は横から見た 2D。場外の線（S.BLAST）の四角を、そのまま画面に収めて描く。
"use strict";

(() => {
  const P = window.PUCHI;
  const S = P.BattleSim;
  const { createLocalController, createCpuController, createRemoteController } = P.BattleInput;

  const MAX_FRAME = 0.25; // 1 フレームで進める時間の上限（タブ復帰などで経過時間が跳ねたとき）
  const MAX_STEPS = 30; // 1 フレームで回すティックの上限
  const CHAR_SIZE = 46; // キャラの描画上の幅（論理 px）
  const MIN_CHAR_PX = 32; // スマホでも小さくなりすぎないように、画面上の最小の幅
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

  // 画面への写し方。sim の (x, y) を s 倍して (ox, oy) だけずらす。flip はゲストの左右反転
  const view = { s: 1, ox: 0, oy: 0, w: 0, h: 0, dpr: 1, charScale: 1, flip: false };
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
  // 交代・復帰・瞬間移動（かげわたり）をまたぐときは、位置が跳ぶので補間しない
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
        const color = by ? P.findCharacter(by.id).color : "#fff";
        burst(e.x, e.y, color, 10, 160);
        // 強く飛ばされるほど大きく揺らす
        b.shake = Math.max(b.shake, e.crystalsAfter < e.crystalsBefore ? 7 : 3, Math.min(12, (e.power || 0) / 70));
        if (e.crystalsAfter < e.crystalsBefore) {
          burst(e.x, e.y, "#9fe8ff", 8, 200, "shard", 120);
          floatText(e.x, e.y - 40, `-${e.crystalsBefore - e.crystalsAfter}`, "#9fe8ff", true);
        }
        break;
      }
      case "skill": {
        const ch = P.findCharacter(e.id);
        floatText(e.x, e.y - 70, `${ch.skill.name}！`, "#ffffff", false, ch.accent);
        burst(e.x, e.y - 20, ch.color, 14, 120);
        break;
      }
      case "appear":
        burst(e.x, e.y - 20, "#9a6be0", 16, 140);
        break;
      case "land":
        burst(e.x, e.y, "#c79a5a", 8, 110, "spark", 80);
        break;
      case "jump":
        if (e.air) burst(e.x, e.y, "rgba(255,255,255,0.8)", 6, 70);
        else burst(e.x, e.y, "#d8c8a8", 5, 60, "spark", 40);
        break;
      case "ringout": {
        // 出た端から内側へ向かう閃光と、「場外！」の文字
        const B = S.BLAST;
        let angle;
        if (e.x <= B.left + 1 || e.x >= B.right - 1) angle = sd(e.x < 0 ? 1 : -1) > 0 ? 0 : Math.PI;
        else angle = e.y < 0 ? Math.PI / 2 : -Math.PI / 2;
        const color = sideColor(e.side) + "cc";
        b.fx.push({ kind: "flash", x: e.x, y: e.y, vx: 0, vy: 0, g: 0, t: 0, life: 0.6, color, angle });
        burst(e.x, e.y, "#9fe8ff", 18, 260, "shard");
        floatText(e.x, e.y, `場外！ -${e.crystalsBefore - e.crystalsAfter}`, "#ffffff", true, sideColor(e.side));
        b.shake = 14;
        break;
      }
      case "respawn":
        burst(e.x, e.y - 20, "#ffffff", 16, 120);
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

    // 突進の炎の尾、かげわたり中の煙、吹っ飛び中の煙は、そのあいだずっと出しつづける
    for (const side of b.state.sides) {
      const f = side.fighter;
      if (!f || f.down) continue;
      const a = f.action;
      const mid = f.y - S.BODY_H / 2;
      if (a && a.kind === "dash" && Math.random() < 0.9) {
        b.fx.push({ kind: "spark", x: f.x - a.dir * 10, y: mid + (Math.random() - 0.5) * 24, vx: -a.dir * 40, vy: -20, g: 0, t: 0, life: 0.35, color: Math.random() < 0.5 ? "#ffb347" : "#ff5a1f", size: 5 + Math.random() * 4 });
      } else if (a && a.kind === "shade" && f.hidden && Math.random() < 0.5) {
        b.fx.push({ kind: "spark", x: f.x + (Math.random() - 0.5) * 24, y: mid + (Math.random() - 0.5) * 20, vx: 0, vy: -25, g: 0, t: 0, life: 0.5, color: "rgba(80, 50, 140, 0.8)", size: 6 });
      }
      if (f.stunT > 0 && Math.hypot(f.vx, f.vy) > 380 && Math.random() < 0.8) {
        b.fx.push({ kind: "smoke", x: f.x, y: mid, vx: 0, vy: 0, g: 0, t: 0, life: 0.45, color: "rgba(255, 255, 255, 0.7)", size: 7 + Math.random() * 4 });
      }
    }
  }

  // ---- 座標変換 ---------------------------------------------------------
  // 場外の線（S.BLAST の四角）を、そのまま画面いっぱいに収める。四角の外は暗く塗る
  function resize() {
    const r = stage.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = r.width;
    view.h = r.height;
    canvas.width = Math.round(r.width * view.dpr);
    canvas.height = Math.round(r.height * view.dpr);

    const B = S.BLAST;
    const bw = B.right - B.left;
    const bh = B.bottom - B.top;
    view.s = Math.min(r.width / bw, r.height / bh);
    view.ox = r.width / 2 - ((B.left + B.right) / 2) * view.s;
    view.oy = r.height / 2 - ((B.top + B.bottom) / 2) * view.s;
    view.charScale = Math.max(1, MIN_CHAR_PX / (CHAR_SIZE * view.s));
    bgCache = null;
  }

  // ゲストは左右を反転して描く（自分を左に置く）。上下はそのまま
  const sx = (x) => view.ox + (view.flip ? -x : x) * view.s;
  const sy = (y) => view.oy + y * view.s;
  const sd = (dir) => (view.flip ? -dir : dir); // sim の左右の向き → 画面の左右の向き

  // ---- 描画 -------------------------------------------------------------
  function render(t) {
    const st = b.state;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    if (b.shake > 0) ctx.translate((Math.random() - 0.5) * b.shake, (Math.random() - 0.5) * b.shake);

    if (!bgCache) bgCache = buildBackground();
    ctx.drawImage(bgCache, 0, 0, view.w, view.h);

    for (const z of st.zones) drawVine(z, t);
    for (const side of st.sides) drawShadow(side.fighter);
    for (const side of st.sides) drawRing(side.fighter);
    for (const side of st.sides) if (side.fighter) drawFighter(side.fighter, t);
    for (const pr of st.projectiles) drawProjectile(pr, t);
    for (const p of b.fx) drawFx(p);
  }

  // 背景とステージは形が変わらないので、画面の大きさが変わったときだけ描き直してとっておく
  function buildBackground() {
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = canvas.height;
    const g = c.getContext("2d");
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const B = S.BLAST;
    const L = Math.min(sx(B.left), sx(B.right));
    const R = Math.max(sx(B.left), sx(B.right));
    const T = sy(B.top);
    const Bo = sy(B.bottom);

    // 場外の線の外側（画面の余白）
    g.fillStyle = "#10142a";
    g.fillRect(0, 0, view.w, view.h);

    // 空：夕方の空のグラデーション
    const sky = g.createLinearGradient(0, T, 0, Bo);
    sky.addColorStop(0, "#2b2f66");
    sky.addColorStop(0.55, "#5a5aa0");
    sky.addColorStop(0.8, "#e59a8c");
    sky.addColorStop(1, "#f4c48a");
    g.fillStyle = sky;
    g.fillRect(L, T, R - L, Bo - T);

    g.save();
    g.beginPath();
    g.rect(L, T, R - L, Bo - T);
    g.clip();

    // 星
    g.fillStyle = "rgba(255,255,255,0.7)";
    for (let i = 0; i < 40; i++) {
      const x = B.left + ((i * 97) % (B.right - B.left));
      const y = B.top + ((i * 53) % 260);
      g.fillRect(sx(x), sy(y), 1.5, 1.5);
    }
    // 遠くの丘（2 段）
    const hills = (base, amp, color, k) => {
      g.fillStyle = color;
      g.beginPath();
      // 左右反転（ゲスト）でも崩れないよう、始点と終点も sx で写す
      g.moveTo(sx(B.left), Bo);
      for (let x = B.left; x <= B.right; x += 20) g.lineTo(sx(x), sy(base - amp * (0.5 + 0.5 * Math.sin(x * k + base))));
      g.lineTo(sx(B.right), Bo);
      g.closePath();
      g.fill();
    };
    hills(150, 90, "rgba(70, 60, 120, 0.55)", 0.011);
    hills(220, 70, "rgba(50, 45, 95, 0.75)", 0.017);
    // 雲
    g.fillStyle = "rgba(255, 255, 255, 0.18)";
    for (const [x, y, w] of [[-330, -300, 90], [210, -340, 120], [-60, -380, 70], [360, -150, 80], [-400, -120, 60]]) {
      g.beginPath();
      g.ellipse(sx(x), sy(y), w * view.s, w * 0.28 * view.s, 0, 0, Math.PI * 2);
      g.ellipse(sx(x + w * 0.35), sy(y - w * 0.15), w * 0.5 * view.s, w * 0.25 * view.s, 0, 0, Math.PI * 2);
      g.fill();
    }

    // 中央の島：草の上面と、下へすぼまる岩の体
    const m = S.STAGE.main;
    const x0 = Math.min(sx(m.x0), sx(m.x1));
    const x1 = Math.max(sx(m.x0), sx(m.x1));
    const top = sy(m.y);
    const bot = sy(m.bottom);
    const rock = g.createLinearGradient(0, top, 0, bot + 60 * view.s);
    rock.addColorStop(0, "#7a5a44");
    rock.addColorStop(1, "#3a2a2a");
    g.fillStyle = rock;
    g.beginPath();
    g.moveTo(x0, top);
    g.lineTo(x1, top);
    g.lineTo(x1, bot);
    g.quadraticCurveTo((x0 + x1) / 2 + 40 * view.s, bot + 110 * view.s, (x0 + x1) / 2, bot + 120 * view.s);
    g.quadraticCurveTo((x0 + x1) / 2 - 50 * view.s, bot + 100 * view.s, x0, bot);
    g.closePath();
    g.fill();
    // 岩の筋
    g.strokeStyle = "rgba(0,0,0,0.18)";
    g.lineWidth = Math.max(1, 2 * view.s);
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo(x0 + (x1 - x0) * (i / 4), top + 14 * view.s);
      g.lineTo(x0 + (x1 - x0) * (i / 4) + 10 * view.s, bot + (30 - i * 6) * view.s);
      g.stroke();
    }
    // 草
    g.fillStyle = "#6fcf6a";
    g.fillRect(x0, top, x1 - x0, 12 * view.s);
    g.fillStyle = "#4fae55";
    g.fillRect(x0, top + 9 * view.s, x1 - x0, 5 * view.s);
    g.fillStyle = "#a8ef8e";
    g.fillRect(x0, top, x1 - x0, 3 * view.s);
    // 出撃位置の印
    for (let s = 0; s < 2; s++) {
      g.fillStyle = sideColor(s) + "aa";
      const px = sx(s === 0 ? -150 : 150);
      g.fillRect(px - 14 * view.s, top + 1, 28 * view.s, 3 * view.s);
    }

    // 浮き足場：雲の上の木の板（下からすり抜けられるので、薄く見せる）
    for (const p of S.STAGE.plats) {
      const a = Math.min(sx(p.x0), sx(p.x1));
      const z = Math.max(sx(p.x0), sx(p.x1));
      const y = sy(p.y);
      g.fillStyle = "rgba(255,255,255,0.35)";
      g.beginPath();
      g.ellipse((a + z) / 2, y + 12 * view.s, (z - a) / 2 + 6 * view.s, 10 * view.s, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#c98f55";
      g.fillRect(a, y, z - a, 7 * view.s);
      g.fillStyle = "#f0c07e";
      g.fillRect(a, y, z - a, 2.5 * view.s);
      g.fillStyle = "rgba(90, 50, 20, 0.5)";
      for (let k = 1; k < 4; k++) g.fillRect(a + ((z - a) * k) / 4, y + 2, 1.5, 5 * view.s);
    }
    g.restore();

    // 場外の線：四角のふちを赤い点線で示す
    g.strokeStyle = "rgba(255, 95, 109, 0.55)";
    g.lineWidth = 2;
    g.setLineDash([8, 6]);
    g.strokeRect(L + 1, T + 1, R - L - 2, Bo - T - 2);
    g.setLineDash([]);
    return c;
  }

  // キャラの真下の面に、高さに応じて小さくなる影を落とす
  function drawShadow(f) {
    if (!f || f.down || f.hidden || f.gone) return;
    const gy = S.groundBelow(f.x, f.y);
    if (gy === f.y && !f.grounded) return; // 真下に面がない
    const h = gy - f.y;
    if (h > 260) return;
    const k = 1 - h / 300;
    ctx.fillStyle = `rgba(0, 0, 0, ${0.3 * k})`;
    ctx.beginPath();
    ctx.ellipse(sx(f.x), sy(gy), 16 * view.s * view.charScale * k, 4 * view.s * view.charScale * k, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 渦（水のスキル）：体のまわりに広がる輪
  function drawRing(f) {
    if (!f || !f.action || f.action.kind !== "ring") return;
    const a = f.action;
    const k = Math.min(1, a.t / 0.3);
    const fade = 1 - a.t / a.dur;
    const cx = sx(f.x);
    const cy = sy(f.y - S.BODY_H / 2);
    const r = a.radius * k * view.s;
    ctx.fillStyle = `rgba(80, 170, 255, ${0.25 * fade})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(120, 210, 255, ${0.9 * fade})`;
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

  function drawFighter(f, t) {
    const st = b.state;
    if (f.gone) return;
    const ch = P.findCharacter(f.id);
    const px = sx(f.x);
    const py = sy(f.y);
    const size = CHAR_SIZE * view.s * view.charScale;
    const isMine = f.side === b.me;
    const dir = sd(f.dir);

    let alpha = 1;
    if (f.down) alpha = Math.max(0, st.phaseT / S.PHASE_TIME.ko);
    else if (f.hidden) alpha = isMine ? 0.3 : 0; // 自分は位置がわかるように薄く、相手は見えない
    else if (f.invuln > 0 && Math.floor(st.time * 16) % 2 === 0) alpha = 0.5; // 無敵中は点滅で見せる
    if (alpha <= 0) return;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 復帰したばかりの無敵中は、足元に光の輪を出す
    if (!f.down && f.invuln > 0.35) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, f.invuln) * 0.8})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(px, py + 2, size * 0.6, size * 0.15, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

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
    const HW = S.BODY_W / 2;
    const midY = sy(f.y - S.BODY_H * 0.55);
    if (a.kind === "punch") {
      const reach = ch.stats.attackRange;
      ctx.fillStyle = `rgba(255, 140, 60, ${0.8 * (1 - k)})`;
      ctx.beginPath();
      ctx.arc(sx(f.x + a.dir * (HW + reach * 0.6)), midY, size * (0.25 + k * 0.3), 0, Math.PI * 2);
      ctx.fill();
    } else if (a.kind === "claw") {
      // 爪あとを当たるたびに描く
      ctx.strokeStyle = `rgba(200, 160, 255, ${0.9 * (1 - (a.t % 0.32) / 0.32)})`;
      ctx.lineWidth = Math.max(2, size * 0.07);
      const cx = sx(f.x + a.dir * (HW + ch.stats.attackRange * 0.5));
      const flip = a.hi % 2 === 0 ? 1 : -1;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.3 * flip + i * size * 0.14, midY - size * 0.3);
        ctx.lineTo(cx + size * 0.3 * flip + i * size * 0.14, midY + size * 0.3);
        ctx.stroke();
      }
    } else if (a.kind === "beam") {
      const x0 = sx(f.x + a.dir * HW * 0.6);
      const x1 = sx(f.x + a.dir * (HW * 0.6 + a.len));
      ctx.lineCap = "round";
      ctx.strokeStyle = `rgba(255, 230, 120, ${0.5 * (1 - k)})`;
      ctx.lineWidth = Math.max(6, 14 * view.s);
      ctx.beginPath();
      ctx.moveTo(x0, midY);
      ctx.lineTo(x1, midY);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 240, ${1 - k})`;
      ctx.lineWidth = Math.max(2, 4 * view.s);
      ctx.stroke();
    } else if (a.kind === "dash") {
      // 炎の尾：体の後ろに伸びる帯
      const g = ctx.createLinearGradient(sx(f.x - a.dir * 90), 0, sx(f.x), 0);
      g.addColorStop(0, "rgba(255, 90, 31, 0)");
      g.addColorStop(1, "rgba(255, 180, 70, 0.7)");
      ctx.fillStyle = g;
      const xa = sx(f.x - a.dir * 90);
      const xb = sx(f.x);
      ctx.fillRect(Math.min(xa, xb), midY - size * 0.35, Math.abs(xb - xa), size * 0.7);
    } else if (a.kind === "shade" && a.appeared && !a.struck) {
      ctx.strokeStyle = "rgba(200, 160, 255, 0.9)";
      ctx.lineWidth = Math.max(3, size * 0.1);
      ctx.beginPath();
      ctx.arc(sx(f.x + a.dir * 20), midY, size * 0.6, -1.2, 1.2);
      ctx.stroke();
    }
  }

  // ツタ（木のスキル）：出る前は地面の帯で場所を知らせ、出たら地面から上へ伸びる
  function drawVine(z, t) {
    const xa = Math.min(sx(z.x0), sx(z.x1));
    const xb = Math.max(sx(z.x0), sx(z.x1));
    const gy = sy(z.y);
    const fade = Math.min(1, (z.life - z.t) / 0.25);
    ctx.fillStyle = z.t < z.delay ? `rgba(120, 220, 90, ${0.25 + 0.3 * (z.t / z.delay)})` : `rgba(60, 140, 50, ${0.35 * fade})`;
    ctx.fillRect(xa, gy - 5 * view.s, xb - xa, 6 * view.s);
    if (z.t < z.delay) return;
    const grow = Math.min(1, (z.t - z.delay) / 0.15);
    ctx.strokeStyle = `rgba(70, 160, 50, ${fade})`;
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

  function drawProjectile(pr, t) {
    const px = sx(pr.x);
    const py = sy(pr.y);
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
      // どんぐり：回りながら飛ぶ
      const ar = Math.max(5, 9 * view.s);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(t * 8 * Math.sign(sd(pr.vx || 1)));
      ctx.fillStyle = "#a0662e";
      ctx.beginPath();
      ctx.ellipse(0, ar * 0.2, ar * 0.8, ar, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#5c3a1a";
      ctx.beginPath();
      ctx.ellipse(0, -ar * 0.55, ar * 0.95, ar * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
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
    } else if (p.kind === "shard") {
      diamond(px, py, p.size * Math.max(0.7, view.s), p.color);
    } else if (p.kind === "smoke") {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, p.size * Math.max(0.7, view.s) * (1.4 - a * 0.6), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "flash") {
      // 場外の閃光：出た端から画面の内側へ向かう光の扇
      ctx.fillStyle = p.color;
      ctx.translate(px, py);
      ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      const L = 260 * view.s * (0.6 + 0.4 * (1 - a));
      ctx.lineTo(L, -L * 0.45);
      ctx.lineTo(L, L * 0.45);
      ctx.closePath();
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
