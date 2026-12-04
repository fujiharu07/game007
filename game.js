// ぷちはじき — フリック操作のモンスターバトル（ひとり用・1 画面の試作）
// 素の JavaScript と Canvas 2D だけで動かす。絵はすべて図形描画。
"use strict";

(() => {
  // ---- 定数 ------------------------------------------------------------
  // 盤面は論理座標 W x H で計算し、表示時に画面へ合わせて拡大縮小する
  const W = 360;
  const H = 560;
  const MAX_PULL = 150; // これ以上引いても強さは変わらない（論理 px）
  const MIN_PULL = 14; // これ未満で離したら発射を取り消す（誤タップ対策）
  const MAX_SPEED = 1150; // 最大まで引いたときの初速（論理 px/秒）
  const FRICTION = 1.4; // 速度の減衰率（毎秒 e^-FRICTION 倍）
  const WALL_BOUNCE = 0.82; // 壁で跳ね返るときに残る速さの割合
  const HIT_BOUNCE = 0.9; // 敵・味方に当たって跳ね返るときに残る速さの割合
  const STOP_SPEED = 22; // これを下回ったら止まったとみなす
  const MAX_SHOT_TIME = 8; // 万一止まらないときの打ち切り（秒）
  const SUBSTEPS = 4; // 速い弾がすり抜けないように 1 フレームを分割する

  const PLAYER_DEFS = [
    { name: "モチまる", r: 22, atk: 32, color: "#ffb88a", accent: "#e0703a", shape: "ears" },
    { name: "ハネっこ", r: 19, atk: 26, color: "#9fd8ff", accent: "#3b8fd1", shape: "wings" },
    { name: "ゴロいわ", r: 25, atk: 40, color: "#c9b8f0", accent: "#7a5fc0", shape: "rock" },
  ];
  const TEAM_MAX_HP = 450;

  const ENEMY_DEFS = [
    { name: "トゲぼう", x: 80, y: 150, r: 30, hp: 170, atk: 32, cd: 2, color: "#8fcf6f", shape: "spikes" },
    { name: "オオツノ", x: 200, y: 105, r: 46, hp: 320, atk: 56, cd: 3, color: "#e77b7b", shape: "horns" },
    { name: "コケだま", x: 285, y: 225, r: 28, hp: 140, atk: 30, cd: 3, color: "#7bc4b2", shape: "moss" },
  ];
  const PLAYER_STARTS = [
    { x: 90, y: 470 },
    { x: 180, y: 495 },
    { x: 270, y: 470 },
  ];

  // ---- DOM -------------------------------------------------------------
  const canvas = document.getElementById("field");
  const ctx = canvas.getContext("2d");
  const stage = document.getElementById("stage");
  const hpFill = document.getElementById("team-hp-fill");
  const hpText = document.getElementById("team-hp-text");
  const turnInfo = document.getElementById("turn-info");
  const overlay = document.getElementById("overlay");
  const resultTitle = document.getElementById("result-title");
  const resultSub = document.getElementById("result-sub");
  const retryBtn = document.getElementById("retry");
  const enemyStatus = document.getElementById("enemy-status");

  // ---- 状態 ------------------------------------------------------------
  let state; // ゲーム全体の状態（reset で作り直す）
  let aim = null; // 引っぱり中の情報 { pointerId, sx, sy, cx, cy }
  let view = { scale: 1, dpr: 1 };

  function reset() {
    state = {
      phase: "aim", // aim → moving → enemy → aim …、終われば win / lose
      turn: 1,
      current: 0, // 今動かす味方の番号
      teamHp: TEAM_MAX_HP,
      players: PLAYER_DEFS.map((d, i) => ({
        ...d,
        x: PLAYER_STARTS[i].x,
        y: PLAYER_STARTS[i].y,
        vx: 0,
        vy: 0,
      })),
      enemies: ENEMY_DEFS.map((d) => ({
        ...d,
        maxHp: d.hp,
        cdLeft: d.cd,
        alive: true,
        touching: false, // 接触し続けている間に何度もダメージが入らないようにする
        flash: 0,
      })),
      shotTime: 0,
      shotDamage: 0,
      enemyQueue: [],
      enemyTimer: 0,
      attack: null, // 敵の攻撃演出 { enemy, target, t }
      popups: [],
      shake: 0,
      endTimer: 0,
    };
    aim = null;
    canvas.classList.remove("aiming");
    overlay.hidden = true;
    updateHud();
    updateEnemyStatus();
  }

  // ---- 表示サイズ ------------------------------------------------------
  function resize() {
    const rect = stage.getBoundingClientRect();
    const scale = Math.max(0.1, Math.min(rect.width / W, rect.height / H));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${Math.floor(W * scale)}px`;
    canvas.style.height = `${Math.floor(H * scale)}px`;
    canvas.width = Math.round(W * scale * dpr);
    canvas.height = Math.round(H * scale * dpr);
    view = { scale, dpr };
  }

  // 画面上の座標を盤面の論理座標に変換する（盤面の外でもそのまま外挿する）
  function toField(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
    };
  }

  // 引いた量を MAX_PULL で頭打ちにした「発射方向 × 強さ」を返す
  function pullVector() {
    let dx = aim.sx - aim.cx;
    let dy = aim.sy - aim.cy;
    const len = Math.hypot(dx, dy);
    if (len > MAX_PULL) {
      dx = (dx / len) * MAX_PULL;
      dy = (dy / len) * MAX_PULL;
    }
    return { dx, dy, len: Math.min(len, MAX_PULL) };
  }

  // ---- 入力（マウスとタッチを Pointer Events でまとめて扱う）---------
  canvas.addEventListener("pointerdown", (e) => {
    if (state.phase !== "aim" || aim) return; // 動いている間や 2 本目の指は無視
    e.preventDefault();
    const p = toField(e);
    aim = { pointerId: e.pointerId, sx: p.x, sy: p.y, cx: p.x, cy: p.y };
    // 盤面の外へ指を出しても追い続けられるようにする
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add("aiming");
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!aim || e.pointerId !== aim.pointerId) return;
    const p = toField(e);
    aim.cx = p.x;
    aim.cy = p.y;
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!aim || e.pointerId !== aim.pointerId) return;
    const p = toField(e);
    aim.cx = p.x;
    aim.cy = p.y;
    const { dx, dy, len } = pullVector();
    endAim();
    if (len < MIN_PULL || state.phase !== "aim") return;
    launch(dx, dy, len);
  });

  canvas.addEventListener("pointercancel", (e) => {
    if (aim && e.pointerId === aim.pointerId) endAim();
  });
  canvas.addEventListener("lostpointercapture", (e) => {
    if (aim && e.pointerId === aim.pointerId) endAim();
  });

  function endAim() {
    aim = null;
    canvas.classList.remove("aiming");
  }

  retryBtn.addEventListener("click", reset);

  // ---- 進行 ------------------------------------------------------------
  function launch(dx, dy, len) {
    const p = state.players[state.current];
    const speed = (len / MAX_PULL) * MAX_SPEED;
    p.vx = (dx / len) * speed;
    p.vy = (dy / len) * speed;
    state.phase = "moving";
    state.shotTime = 0;
    state.shotDamage = 0;
    for (const en of state.enemies) en.touching = false;
  }

  function endShot() {
    const p = state.players[state.current];
    p.vx = 0;
    p.vy = 0;
    if (state.enemies.every((en) => !en.alive)) {
      finish("win");
      return;
    }
    // 生きている敵の攻撃カウントを 1 つ進め、0 になった敵を攻撃の列に並べる
    state.enemyQueue = [];
    for (const en of state.enemies) {
      if (!en.alive) continue;
      en.cdLeft -= 1;
      if (en.cdLeft <= 0) state.enemyQueue.push(en);
    }
    state.phase = "enemy";
    state.enemyTimer = 0.25;
    state.attack = null;
  }

  function nextTurn() {
    state.turn += 1;
    state.current = (state.current + 1) % state.players.length;
    state.phase = "aim";
    updateHud();
  }

  function finish(kind) {
    state.phase = kind;
    state.endTimer = 0.6; // 結果表示までのひと呼吸
  }

  function update(dt) {
    state.shake = Math.max(0, state.shake - dt);
    for (const en of state.enemies) en.flash = Math.max(0, en.flash - dt);
    state.popups = state.popups.filter((pp) => (pp.t += dt) < 0.9);

    if (state.phase === "moving") {
      updateShot(dt);
    } else if (state.phase === "enemy") {
      updateEnemyPhase(dt);
    } else if ((state.phase === "win" || state.phase === "lose") && state.endTimer > 0) {
      state.endTimer -= dt;
      if (state.endTimer <= 0) showResult();
    }
  }

  function updateShot(dt) {
    const p = state.players[state.current];
    state.shotTime += dt;
    const h = dt / SUBSTEPS;
    for (let i = 0; i < SUBSTEPS; i++) {
      p.x += p.vx * h;
      p.y += p.vy * h;
      collideWalls(p);
      for (const en of state.enemies) {
        if (en.alive) collideEnemy(p, en);
      }
      for (const other of state.players) {
        if (other !== p) collideStatic(p, other.x, other.y, other.r);
      }
    }
    const decay = Math.exp(-FRICTION * dt);
    p.vx *= decay;
    p.vy *= decay;

    if (state.enemies.every((en) => !en.alive)) {
      endShot();
      return;
    }
    if (Math.hypot(p.vx, p.vy) < STOP_SPEED || state.shotTime > MAX_SHOT_TIME) endShot();
  }

  function collideWalls(p) {
    if (p.x < p.r) {
      p.x = p.r;
      p.vx = Math.abs(p.vx) * WALL_BOUNCE;
      p.vy *= WALL_BOUNCE;
    } else if (p.x > W - p.r) {
      p.x = W - p.r;
      p.vx = -Math.abs(p.vx) * WALL_BOUNCE;
      p.vy *= WALL_BOUNCE;
    }
    if (p.y < p.r) {
      p.y = p.r;
      p.vy = Math.abs(p.vy) * WALL_BOUNCE;
      p.vx *= WALL_BOUNCE;
    } else if (p.y > H - p.r) {
      p.y = H - p.r;
      p.vy = -Math.abs(p.vy) * WALL_BOUNCE;
      p.vx *= WALL_BOUNCE;
    }
  }

  // 動かない円との衝突。重なりを押し戻して、法線方向の速度を反転させる。
  // 当たった（重なっていた）ら true を返す
  function collideStatic(p, cx, cy, r) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dist = Math.hypot(dx, dy);
    const minDist = p.r + r;
    if (dist >= minDist) return false;
    const nx = dist > 0 ? dx / dist : 0;
    const ny = dist > 0 ? dy / dist : -1;
    p.x = cx + nx * minDist;
    p.y = cy + ny * minDist;
    const vn = p.vx * nx + p.vy * ny;
    if (vn < 0) {
      p.vx = (p.vx - 2 * vn * nx) * HIT_BOUNCE;
      p.vy = (p.vy - 2 * vn * ny) * HIT_BOUNCE;
    }
    return true;
  }

  function collideEnemy(p, en) {
    const speedBefore = Math.hypot(p.vx, p.vy);
    const hit = collideStatic(p, en.x, en.y, en.r);
    if (!hit) {
      // 少し離れたら次の接触でまたダメージが入るようにする
      if (Math.hypot(p.x - en.x, p.y - en.y) > p.r + en.r + 2) en.touching = false;
      return;
    }
    if (en.touching) return;
    en.touching = true;
    // 速いほど強く当たる。ゆっくり触れただけでも最低限は入る
    const dmg = Math.round(p.atk * (0.6 + (1.2 * speedBefore) / MAX_SPEED));
    en.hp = Math.max(0, en.hp - dmg);
    en.flash = 0.18;
    state.shotDamage += dmg;
    state.shake = 0.08;
    state.popups.push({ x: en.x, y: en.y - en.r - 6, text: `${dmg}`, color: "#fff3a0", t: 0 });
    if (en.hp <= 0) {
      en.alive = false;
      en.touching = false;
      state.popups.push({ x: en.x, y: en.y, text: "たおした！", color: "#ffffff", t: 0 });
    }
    updateEnemyStatus();
  }

  const ATTACK_TIME = 0.75;

  function updateEnemyPhase(dt) {
    if (state.attack) {
      const a = state.attack;
      const before = a.t;
      a.t += dt;
      // 光線が届いたところでダメージを入れる
      if (before < ATTACK_TIME * 0.45 && a.t >= ATTACK_TIME * 0.45) {
        state.teamHp = Math.max(0, state.teamHp - a.enemy.atk);
        state.shake = 0.25;
        state.popups.push({ x: a.target.x, y: a.target.y - a.target.r - 6, text: `-${a.enemy.atk}`, color: "#ff8f8f", t: 0 });
        updateHud();
      }
      if (a.t >= ATTACK_TIME) {
        a.enemy.cdLeft = a.enemy.cd;
        state.attack = null;
        if (state.teamHp <= 0) {
          finish("lose");
          return;
        }
      }
      return;
    }
    state.enemyTimer -= dt;
    if (state.enemyTimer > 0) return;
    const next = state.enemyQueue.shift();
    if (!next) {
      nextTurn();
      return;
    }
    const target = state.players[Math.floor(Math.random() * state.players.length)];
    state.attack = { enemy: next, target, t: 0 };
    state.enemyTimer = 0.15;
  }

  function showResult() {
    if (state.phase === "win") {
      resultTitle.textContent = "勝利！";
      resultSub.textContent = `${state.turn} ターンで全滅させた`;
    } else {
      resultTitle.textContent = "敗北…";
      const left = state.enemies.filter((en) => en.alive).length;
      resultSub.textContent = `敵が ${left} 体残っている`;
    }
    overlay.hidden = false;
    retryBtn.focus();
  }

  // ---- HUD -------------------------------------------------------------
  function updateHud() {
    const ratio = state.teamHp / TEAM_MAX_HP;
    hpFill.style.width = `${ratio * 100}%`;
    hpFill.style.backgroundColor = ratio > 0.5 ? "#6fd28b" : ratio > 0.25 ? "#f2c14e" : "#ef6a6a";
    hpText.textContent = `${state.teamHp} / ${TEAM_MAX_HP}`;
    turnInfo.textContent = `ターン ${state.turn}・${state.players[state.current].name}`;
  }

  function updateEnemyStatus() {
    enemyStatus.replaceChildren(
      ...state.enemies.map((en) => {
        const li = document.createElement("li");
        li.dataset.name = en.name;
        li.dataset.hp = String(en.hp);
        li.textContent = `${en.name} HP ${en.hp} / ${en.maxHp}`;
        return li;
      })
    );
  }

  // ---- 描画 ------------------------------------------------------------
  function draw() {
    const s = view.scale * view.dpr;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    if (state.shake > 0) {
      const m = state.shake * 24;
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }
    drawField();
    for (const en of state.enemies) if (en.alive) drawEnemy(en);
    state.players.forEach((p, i) => drawPlayer(p, i === state.current));
    if (aim && state.phase === "aim") drawGuide();
    if (state.attack) drawAttack(state.attack);
    drawPopups();
  }

  function drawField() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#3a4f6e");
    g.addColorStop(1, "#2a3a52");
    ctx.fillStyle = g;
    ctx.fillRect(-20, -20, W + 40, H + 40);
    // 床の目印（格子）
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.lineWidth = 1;
    for (let x = 40; x < W; x += 40) line(x, 0, x, H);
    for (let y = 40; y < H; y += 40) line(0, y, W, y);
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
  }

  function line(x1, y1, x2, y2) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function circle(x, y, r, fill) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function eyes(x, y, r, angry) {
    const ex = r * 0.35;
    const ey = y - r * 0.1;
    circle(x - ex, ey, r * 0.16, "#fff");
    circle(x + ex, ey, r * 0.16, "#fff");
    circle(x - ex, ey + r * 0.03, r * 0.08, "#222");
    circle(x + ex, ey + r * 0.03, r * 0.08, "#222");
    if (angry) {
      ctx.strokeStyle = "#222";
      ctx.lineWidth = Math.max(2, r * 0.07);
      line(x - ex - r * 0.18, ey - r * 0.3, x - ex + r * 0.15, ey - r * 0.18);
      line(x + ex + r * 0.18, ey - r * 0.3, x + ex - r * 0.15, ey - r * 0.18);
    }
  }

  function drawPlayer(p, active) {
    const t = performance.now() / 1000;
    if (active && state.phase === "aim") {
      // 今の番のモンスターは光の輪で示す
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + 7 + Math.sin(t * 5) * 2, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 240, 150, 0.9)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.fillStyle = p.accent;
    if (p.shape === "ears") {
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(p.x + sgn * p.r * 0.55, p.y - p.r * 0.8, p.r * 0.25, p.r * 0.45, sgn * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (p.shape === "wings") {
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(p.x + sgn * p.r * 1.0, p.y, p.r * 0.5, p.r * 0.25, sgn * -0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (p.shape === "rock") {
      ctx.beginPath();
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const rr = p.r * (1.12 + (i % 2) * 0.08);
        ctx.lineTo(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    }
    circle(p.x, p.y, p.r, p.color);
    eyes(p.x, p.y, p.r, false);
    // 口
    ctx.strokeStyle = "#5a3a2a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y + p.r * 0.25, p.r * 0.18, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  }

  function drawEnemy(en) {
    ctx.fillStyle = shade(en.color, -0.25);
    if (en.shape === "spikes") {
      ctx.beginPath();
      const n = 10;
      for (let i = 0; i < n * 2; i++) {
        const a = (i / (n * 2)) * Math.PI * 2;
        const rr = i % 2 === 0 ? en.r * 1.25 : en.r * 0.9;
        ctx.lineTo(en.x + Math.cos(a) * rr, en.y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    } else if (en.shape === "horns") {
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(en.x + sgn * en.r * 0.35, en.y - en.r * 0.75);
        ctx.lineTo(en.x + sgn * en.r * 0.95, en.y - en.r * 1.35);
        ctx.lineTo(en.x + sgn * en.r * 0.75, en.y - en.r * 0.45);
        ctx.closePath();
        ctx.fill();
      }
    } else if (en.shape === "moss") {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        circle(en.x + Math.cos(a) * en.r * 0.85, en.y + Math.sin(a) * en.r * 0.85, en.r * 0.32, shade(en.color, -0.2));
      }
    }
    circle(en.x, en.y, en.r, en.flash > 0 ? "#ffffff" : en.color);
    eyes(en.x, en.y, en.r, true);

    // HP バー
    const bw = en.r * 2;
    const bx = en.x - en.r;
    const by = en.y + en.r + 8;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(bx, by, bw, 6);
    ctx.fillStyle = "#ef6a6a";
    ctx.fillRect(bx, by, bw * (en.hp / en.maxHp), 6);

    // 攻撃までの残りターン
    const cx = en.x + en.r * 0.85;
    const cy = en.y - en.r * 0.85;
    circle(cx, cy, 11, en.cdLeft <= 1 ? "#ff5d5d" : "#1d2433");
    ctx.fillStyle = "#fff";
    ctx.font = "bold 13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(en.cdLeft), cx, cy + 1);
  }

  function drawGuide() {
    const p = state.players[state.current];
    const { dx, dy, len } = pullVector();
    if (len < MIN_PULL) return;
    const power = len / MAX_PULL;
    const ux = dx / len;
    const uy = dy / len;
    // 飛ぶ向きを点で示す（強いほど長く）
    const dots = 4 + Math.round(power * 8);
    for (let i = 1; i <= dots; i++) {
      const d = p.r + i * 14;
      circle(p.x + ux * d, p.y + uy * d, 3.2 - i * 0.12, `rgba(255,240,150,${1 - i / (dots + 2)})`);
    }
    // 強さの輪
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 12, -Math.PI / 2, -Math.PI / 2 + power * Math.PI * 2);
    ctx.strokeStyle = power >= 1 ? "#ff8a3d" : "#fff3a0";
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  function drawAttack(a) {
    const k = a.t / ATTACK_TIME;
    const en = a.enemy;
    // 溜め → 光線 → 消える
    if (k < 0.3) {
      ctx.beginPath();
      ctx.arc(en.x, en.y, en.r + 6 + k * 30, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255,90,90,${0.9 - k})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    } else {
      const reach = Math.min(1, (k - 0.3) / 0.15);
      const tx = en.x + (a.target.x - en.x) * reach;
      const ty = en.y + (a.target.y - en.y) * reach;
      ctx.strokeStyle = `rgba(255,110,110,${1 - Math.max(0, k - 0.6) * 2.5})`;
      ctx.lineWidth = 8;
      ctx.lineCap = "round";
      line(en.x, en.y, tx, ty);
      ctx.lineCap = "butt";
    }
  }

  function drawPopups() {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 18px system-ui, sans-serif";
    for (const pp of state.popups) {
      ctx.globalAlpha = 1 - pp.t / 0.9;
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillText(pp.text, pp.x + 1, pp.y - pp.t * 30 + 1);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, pp.x, pp.y - pp.t * 30);
    }
    ctx.globalAlpha = 1;
  }

  // #rrggbb の明るさを amount（-1〜1）だけ変える
  function shade(hex, amount) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.max(0, Math.min(255, Math.round(c + (amount < 0 ? c : 255 - c) * amount)));
    return `rgb(${f(n >> 16)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
  }

  // ---- ループ ----------------------------------------------------------
  let last = performance.now();
  function frame(now) {
    // タブを離れて戻ったときなどに大きく飛ばないよう、1 フレームの時間に上限を置く
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", resize);
  reset();
  resize();
  requestAnimationFrame(frame);
})();
