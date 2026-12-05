// ぷちはじき — 属性・相性・キャラクターの登録と描画
// 選択画面とアクションバトルの両方から使う共通データ。
// ES Modules は file:// で開くと読み込めないため、window.PUCHI に載せて共有する。
//
// キャラのデータは属性ごとに characters/<属性>.js にあり、ここの define() で登録する。
// index.html では、このファイル → characters/*.js → select.js・battle*.js の順に読み込む。
"use strict";

(() => {
  // HP は全員共通で「クリスタル 5 個」。削り切られたらその 1 体は負け
  const CRYSTAL_COUNT = 5;

  const ELEMENTS = {
    fire: { label: "火", color: "#ff7043" },
    water: { label: "水", color: "#3fa7f5" },
    wood: { label: "木", color: "#5cbf5a" },
    light: { label: "光", color: "#f5c542" },
    dark: { label: "闇", color: "#9a6be0" },
  };
  const ELEMENT_ORDER = ["fire", "water", "wood", "light", "dark"];

  // 属性の相性：攻める側の属性 → 得意な（ダメージが ADVANTAGE_MULT 倍になる）相手の属性。
  //   火 → 木 → 水 → 火 の三すくみと、光と闇はお互いに得意。
  // 苦手な相手への減少はない（得意でなければ 1 倍）。表を変えるときは、ここだけを書き換える
  const ADVANTAGE = {
    fire: ["wood"],
    wood: ["water"],
    water: ["fire"],
    light: ["dark"],
    dark: ["light"],
  };
  const ADVANTAGE_MULT = 1.2;

  function isAdvantage(atkElement, defElement) {
    return !!(ADVANTAGE[atkElement] && ADVANTAGE[atkElement].includes(defElement));
  }

  function affinityMultiplier(atkElement, defElement) {
    return isAdvantage(atkElement, defElement) ? ADVANTAGE_MULT : 1;
  }

  // ---- キャラの登録 -------------------------------------------------------
  // stats の単位
  //   moveSpeed: 移動速度の基準（論理 px/秒）。横から見たバトルでは、これに 1.4 を掛けた速さで走る
  //   attack: 通常攻撃 1 発の威力（クリスタルを削る量の基準値。100 でちょうど 1 個）
  //   attackRange: 通常攻撃の届く距離（論理 px。体の前の端から）
  //   attackInterval: 通常攻撃の間隔（秒）
  //   skillPower: スキルの威力（attack と同じ基準）
  //   skillCooldown: スキルを再び使えるまでの時間（秒）
  //
  // normal.type / skill.type は技の動き方、params はその技だけが使う値（単位は論理 px・秒）。
  // normal.fx は通常攻撃の見た目の名前（normal-fx.js が描き分ける）。35 体で 1 つずつ違う。
  // 技は（回る技を除き）キャラが向いている左右の向きに出る。startup は出るまでの時間、recover は出たあとの硬直。
  //   通常攻撃（一覧と値は docs/normal-attacks.md。tests/normals.mjs で重複がないかを確かめる）
  //   melee:  目の前を殴る                multi: 目の前を hits 回、gap 秒おきに引っかく（kb・angle は 1 発ごと）
  //   swing:  頭の上から前まで振る（height）  lunge: 前へ踏みこんで突く（speed・time）
  //   hop:    前へ跳びかかり、体でぶつかる     spin:  その場で回り、前後どちらにも当たる
  //   whip:   長いムチ。先端（tip）で当てると強く飛ぶ   tongue: 舌をのばし、当たった相手を引き寄せる
  //   flash:  前へ広がる扇（cone 度）         quake: 地面をたたき、地面を這う衝撃波を出す
  //   shot:   まっすぐ飛ぶ弾                  rapid: 小さな弾を count 発、gap 秒おきに撃つ
  //   spray:  細かい粒を扇に吐く（短い）       split: まっすぐ飛び、splitAt で 3 本に分かれる
  //   wave:   上下に揺れて進む（sine / zigzag）  homing: 相手へ曲がって追う
  //   bounce: 床ではずんで転がる               boomer: 前へ飛んで戻る（行きと帰りで当たる。tether は糸つき）
  //   float:  ゆっくり浮かぶ泡。止まって割れる  cloud: 前へ流れて漂う雲
  //   orbit:  体のまわりを回りながら広がる      lob:   山なりに飛び、床か相手に当たった所で splash の範囲に当たる
  //   drop:   相手の真上から落とす（slant で斜め）  erupt: 相手の足元から柱を噴き出す
  //   beam:   一瞬で届く細い光線
  //   スキル
  //   dash:  前へ空中でもまっすぐ突進して、通り道の相手をはね飛ばす（空中で足場へ移るのにも使える）
  //   ring:  まわりに当てて押し返す
  //   vine:  足元の地面から前へ帯（長さ length・高さ width）を伸ばし、そこにいる相手を足止めする
  //   spread: params.count 発を扇状（上下に params.spread ラジアン）に撃つ
  //   shade: 消えてから相手の背後に出て斬る
  //   trap:  前の地面に罠を置く。delay 秒で動きだし、相手が radius に入るとはじける（同時に置けるのは max 個）
  //   heal:  自分のクリスタルを amount だけ戻し、まわり（radius）の相手を押し返す
  //   barrier: time 秒のあいだバリアを張り、当たった攻撃を止める。止めたとき（止めなければ切れたとき）に
  //            radius の範囲へはじけて相手を飛ばす
  //   rise:  上へ跳び上がりながら、頭の上と前（reach・height）を打ち上げる
  // ふっとび：params.kb（または knockback）が基本の強さ（px/秒）、params.angle が水平から上への角度（度）。
  //   当たった側の残りクリスタルが少ないほど、この強さに最大 1.6 倍まで掛かって遠くへ飛ぶ。
  // 動きの実装は battle-sim.js にある。
  //
  // look は見た目（体形・目・口・足・パーツ）。描き方はこのファイルの下半分にある。
  const CHARACTERS = [];

  function define(list) {
    for (const ch of list) {
      if (CHARACTERS.some((c) => c.id === ch.id)) throw new Error(`キャラの id が重複しています: ${ch.id}`);
      CHARACTERS.push(ch);
    }
    // 一覧は属性の順にそろえる（同じ属性の中は登録した順）
    CHARACTERS.sort((a, b) => ELEMENT_ORDER.indexOf(a.element) - ELEMENT_ORDER.indexOf(b.element));
  }

  function findCharacter(id) {
    return CHARACTERS.find((c) => c.id === id) || null;
  }

  // ---- 描画 ------------------------------------------------------------
  // (x, y) は「足元の中心」。影を足元に落とし、体はその上に乗せる。
  // size は体の幅のおおよその目安（論理 px）。
  // opts.shadow: 足元の影を描くか（既定 true。横から見たバトルでは、影は描画側が地面に落とす）
  // opts.look: 顔を左右どちらへ寄せるか（-1〜1。向いている向きを見せる。既定 0 = 正面）
  //
  // 体は「体形（body）」に、背面パーツ（back）・前面パーツ（front）・目・口・足を組み合わせて描く。
  // 体形は半径 1 の単位の形で持ち、bw・bh で横・縦に伸ばす。
  function drawCharacter(ctx, ch, x, y, size, t = 0, opts = {}) {
    const L = ch.look || {};
    const look = opts.look || 0;
    const r = size / 2;
    const shape = BODIES[L.body] || BODIES.round;
    const bw = L.bw || 1;
    const bh = L.bh || 1;
    // ゆっくり上下にはずむ（影は動かさないので浮いて見える）。足のないキャラは大きめにただよう
    const floaty = L.feet === "none" || L.feet === "tentacles";
    const bob = Math.sin(t * 2.4) * r * (floaty ? 0.1 : 0.05) - (floaty ? r * 0.08 : 0);
    const cy = y - r * 0.95 + bob; // 体の中心
    // パーツが使う目安：体の上端・横の端
    const g = { x, y, cy, r, t, bw, bh, top: cy + shape.top * r * bh, side: shape.side * r * bw, look };

    ctx.save();

    // 足元の影：横長の楕円
    if (opts.shadow !== false) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.85, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 背面パーツ（体より奥にあるもの）
    for (const part of L.back || []) drawPart(ctx, ch, g, part);

    drawFeet(ctx, ch, g, L.feet || "feet");

    // 体：上から光が当たるように、上を明るく下を暗くする
    const body = new Path2D();
    body.addPath(shape.path, new DOMMatrix().translate(x, cy).scale(r * bw, r * bh));
    const grad = ctx.createLinearGradient(x, cy - r * bh, x, cy + r * bh);
    grad.addColorStop(0, lighten(ch.color, 0.35));
    grad.addColorStop(0.55, ch.color);
    grad.addColorStop(1, ch.accent);
    ctx.fillStyle = grad;
    ctx.fill(body);
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    ctx.strokeStyle = darken(ch.accent, 0.25);
    ctx.lineJoin = "round";
    ctx.stroke(body);

    // 頭の上のつや
    if (L.shine !== false) {
      const [sxo, syo] = shape.shine;
      ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
      ctx.beginPath();
      ctx.ellipse(x + sxo * r * bw, cy + syo * r * bh, r * 0.22, r * 0.12, -0.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 前面パーツ（体より手前にあるもの）
    for (const part of L.front || []) drawPart(ctx, ch, g, part);

    // 顔：体の中心より少し下に置き、向いている向きへ少し寄せる
    const faceY = cy + (L.faceY ?? shape.face) * r * bh;
    drawFace(ctx, ch, L, x + look * r * 0.22, faceY, r);

    // 顔より手前のパーツ（くちばし・ひげなど）
    for (const part of L.over || []) drawPart(ctx, ch, { ...g, fx: x + look * r * 0.22, fy: faceY }, part);

    ctx.restore();
  }

  // ---- 体形 ------------------------------------------------------------
  // path は半径 1 の単位（中心 0,0、y は下が正）。top・side は上端・横の端、face は顔の高さ、shine はつやの位置
  function unit(build) {
    const p = new Path2D();
    build(p);
    return p;
  }
  function polar(p, n, fn, sy = 1) {
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = fn(a, i);
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr * sy;
      if (i === 0) p.moveTo(px, py);
      else p.lineTo(px, py);
    }
    p.closePath();
  }
  // 角を丸めた多角形
  function roundPoly(p, pts, rad) {
    const n = pts.length;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const start = mid(pts[n - 1], pts[0]);
    p.moveTo(start[0], start[1]);
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      p.arcTo(a[0], a[1], b[0], b[1], rad);
    }
    p.closePath();
  }

  const BODIES = {
    // まるい体（少しだけ横長）
    round: { top: -0.86, side: 0.92, face: 0.12, shine: [-0.3, -0.5], path: unit((p) => p.ellipse(0, 0, 0.92, 0.86, 0, 0, Math.PI * 2)) },
    // しずく形：上がとがる
    drop: {
      top: -1.15,
      side: 0.92,
      face: 0.12,
      shine: [-0.3, -0.5],
      path: unit((p) => {
        p.moveTo(0, -1.15);
        p.bezierCurveTo(0.35, -0.6, 0.95, -0.1, 0.9, 0.3);
        p.bezierCurveTo(0.85, 0.85, -0.85, 0.85, -0.9, 0.3);
        p.bezierCurveTo(-0.95, -0.1, -0.35, -0.6, 0, -1.15);
        p.closePath();
      }),
    },
    // 切り株形：少し角ばった寸胴
    stump: { top: -0.8, side: 0.88, face: 0.12, shine: [-0.3, -0.5], path: unit((p) => roundRectPath(p, -0.88, -0.8, 1.76, 1.6, 0.38)) },
    // ふわふわ形：ふちを波打たせる
    fluffy: {
      top: -0.85,
      side: 0.95,
      face: 0.12,
      shine: [-0.3, -0.5],
      path: unit((p) => polar(p, 14, (_a, i) => 0.92 + (i % 2 === 0 ? 0.07 : -0.03), 0.92)),
    },
    // たまご形：縦に長く、上が細い
    egg: {
      top: -1.12,
      side: 0.82,
      face: 0.05,
      shine: [-0.28, -0.62],
      path: unit((p) => {
        p.moveTo(0, -1.12);
        p.bezierCurveTo(0.55, -1.12, 0.84, -0.3, 0.84, 0.22);
        p.bezierCurveTo(0.84, 0.72, 0.45, 0.88, 0, 0.88);
        p.bezierCurveTo(-0.45, 0.88, -0.84, 0.72, -0.84, 0.22);
        p.bezierCurveTo(-0.84, -0.3, -0.55, -1.12, 0, -1.12);
        p.closePath();
      }),
    },
    // ひらたいおもち形
    wide: { top: -0.48, side: 1.08, face: 0.3, shine: [-0.45, -0.18], path: unit((p) => p.ellipse(0, 0.2, 1.08, 0.68, 0, 0, Math.PI * 2)) },
    // 箱形
    box: { top: -0.78, side: 0.86, face: 0.12, shine: [-0.4, -0.5], path: unit((p) => roundRectPath(p, -0.86, -0.78, 1.72, 1.64, 0.2)) },
    // おにぎり・山の形
    tri: {
      top: -0.95,
      side: 0.9,
      face: 0.32,
      shine: [-0.2, -0.45],
      path: unit((p) => roundPoly(p, [[0, -1.2], [1.08, 0.86], [-1.08, 0.86]], 0.32)),
    },
    // つりがね形：上がまるく、すそが波打つ（おばけ・くらげ）
    bell: {
      top: -0.95,
      side: 0.86,
      face: 0.0,
      shine: [-0.3, -0.55],
      path: unit((p) => {
        p.moveTo(-0.86, 0.75);
        p.lineTo(-0.86, -0.1);
        p.bezierCurveTo(-0.86, -1.27, 0.86, -1.27, 0.86, -0.1);
        p.lineTo(0.86, 0.75);
        const n = 4;
        for (let i = 0; i < n; i++) {
          const x0 = 0.86 - (1.72 * i) / n;
          const x1 = 0.86 - (1.72 * (i + 1)) / n;
          p.quadraticCurveTo((x0 + x1) / 2, 1.05, x1, 0.75);
        }
        p.closePath();
      }),
    },
    // カプセル形：縦長（ろうそく・マッチ・サボテン）
    capsule: { top: -1.2, side: 0.62, face: -0.15, shine: [-0.22, -0.8], path: unit((p) => roundRectPath(p, -0.62, -1.2, 1.24, 2.06, 0.58)) },
    // 電球形：上が大きくまるく、下がすぼまる
    pear: {
      top: -1.02,
      side: 0.9,
      face: -0.2,
      shine: [-0.35, -0.6],
      path: unit((p) => {
        p.moveTo(-0.38, 0.86);
        p.bezierCurveTo(-0.42, 0.45, -0.92, 0.25, -0.92, -0.25);
        p.bezierCurveTo(-0.92, -0.8, -0.5, -1.02, 0, -1.02);
        p.bezierCurveTo(0.5, -1.02, 0.92, -0.8, 0.92, -0.25);
        p.bezierCurveTo(0.92, 0.25, 0.42, 0.45, 0.38, 0.86);
        p.closePath();
      }),
    },
    // ひし形（宝石）
    diamond: {
      top: -1.0,
      side: 0.92,
      face: 0.0,
      shine: [-0.25, -0.5],
      path: unit((p) => roundPoly(p, [[0, -1.18], [0.95, -0.15], [0, 0.9], [-0.95, -0.15]], 0.2)),
    },
    // そらまめ形：少し傾いた楕円
    bean: { top: -0.82, side: 0.95, face: 0.12, shine: [-0.42, -0.36], path: unit((p) => p.ellipse(0, 0, 0.98, 0.74, -0.22, 0, Math.PI * 2)) },
    // くも形：もこもこのふち
    cloud: {
      top: -0.8,
      side: 1.0,
      face: 0.1,
      shine: [-0.35, -0.45],
      path: unit((p) => polar(p, 72, (a) => 0.84 + 0.13 * Math.abs(Math.sin(a * 3.5)), 0.86)),
    },
    // 星形：角を丸めた 5 つの角
    star: {
      top: -1.0,
      side: 0.95,
      face: 0.12,
      shine: [-0.3, -0.35],
      path: unit((p) => {
        const pts = [];
        for (let i = 0; i < 10; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const rr = i % 2 === 0 ? 1.08 : 0.62;
          pts.push([Math.cos(a) * rr, Math.sin(a) * rr + 0.08]);
        }
        roundPoly(p, pts, 0.14);
      }),
    },
    // かぼちゃ形：横に広く、上下が少しくぼむ
    pumpkin: {
      top: -0.78,
      side: 1.05,
      face: 0.12,
      shine: [-0.45, -0.4],
      path: unit((p) => polar(p, 80, (a) => 0.92 + 0.07 * Math.abs(Math.sin(a * 3)) + 0.12 * Math.cos(a) ** 2, 0.8)),
    },
  };

  function roundRectPath(p, x, y, w, h, rad) {
    p.moveTo(x + rad, y);
    p.arcTo(x + w, y, x + w, y + h, rad);
    p.arcTo(x + w, y + h, x, y + h, rad);
    p.arcTo(x, y + h, x, y, rad);
    p.arcTo(x, y, x + w, y, rad);
    p.closePath();
  }

  // ---- 足 --------------------------------------------------------------
  function drawFeet(ctx, ch, g, kind) {
    const { x, y, cy, r, t } = g;
    if (kind === "none" || kind === "flat") return; // flat は足を見せない（体が床に着いている）
    ctx.fillStyle = ch.accent;
    if (kind === "tentacles") {
      // くらげの足：ゆれる細い帯
      ctx.strokeStyle = ch.accent;
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(1.5, r * 0.1);
      for (let i = 0; i < 4; i++) {
        const bx = x + (i - 1.5) * r * 0.42;
        const sway = Math.sin(t * 4 + i) * r * 0.12;
        ctx.beginPath();
        ctx.moveTo(bx, cy + r * 0.6);
        ctx.quadraticCurveTo(bx + sway, cy + r * 1.0, bx - sway * 0.5, cy + r * 1.35);
        ctx.stroke();
      }
      return;
    }
    if (kind === "legs") {
      // 細い 2 本足（鳥・虫）
      ctx.strokeStyle = darken(ch.accent, 0.2);
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      ctx.lineCap = "round";
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + s * r * 0.25, cy + r * 0.6);
        ctx.lineTo(x + s * r * 0.3, y - r * 0.05);
        ctx.lineTo(x + s * r * 0.48, y - r * 0.05);
        ctx.stroke();
      }
      return;
    }
    const wide = kind === "big" ? 1.35 : 1;
    for (const dx of [-0.38, 0.38]) {
      ctx.beginPath();
      ctx.ellipse(x + dx * r * (kind === "big" ? 1.15 : 1), y - r * 0.12, r * 0.22 * wide, r * 0.13 * wide, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---- 顔 --------------------------------------------------------------
  function drawFace(ctx, ch, L, x, y, r) {
    const eyes = L.eyes || "round";
    const eyeDx = r * 0.3 * (L.eyeGap || 1);
    const eyeR = r * 0.13 * (L.eyeSize || 1);
    const ink = L.ink || "#26222e";
    if (eyes === "one") {
      // 大きな 1 つ目
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(x, y - r * 0.05, eyeR * 2.1, eyeR * 2.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(x, y - r * 0.02, eyeR * 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(x - eyeR * 0.4, y - eyeR * 0.55, eyeR * 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (eyes === "many") {
      // 小さな目が 4 つ（2 段）
      for (const [dx, dy, k] of [[-1, 0, 1], [1, 0, 1], [-0.45, -0.55, 0.7], [0.45, -0.55, 0.7]]) {
        ctx.fillStyle = L.eyeColor || "#ff5a7a";
        ctx.beginPath();
        ctx.arc(x + dx * eyeDx, y + dy * eyeDx, eyeR * 0.75 * k, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (eyes !== "none") {
      for (const s of [-1, 1]) {
        const ex = x + s * eyeDx;
        drawEye(ctx, eyes, ex, y, eyeR, s, ink, L);
      }
    }
    // ほっぺ
    if (L.cheeks !== false) {
      ctx.fillStyle = L.cheekColor || "rgba(255, 120, 140, 0.35)";
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + s * r * 0.52, y + r * 0.2, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    drawMouth(ctx, L.mouth || "smile", x, y, r, ink, L);
  }

  function drawEye(ctx, kind, ex, y, eyeR, s, ink, L) {
    ctx.lineCap = "round";
    switch (kind) {
      case "slit":
        // 細めた光る目（闇）
        ctx.fillStyle = L.eyeColor || "#ffe86b";
        ctx.beginPath();
        ctx.ellipse(ex, y, eyeR * 1.1, eyeR * 0.6, s * -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#1b1030";
        ctx.beginPath();
        ctx.ellipse(ex, y, eyeR * 0.3, eyeR * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        return;
      case "sleepy":
        // 半分とじた目
        ctx.strokeStyle = ink;
        ctx.lineWidth = Math.max(1.2, eyeR * 0.45);
        ctx.beginPath();
        ctx.arc(ex, y - eyeR * 0.2, eyeR * 0.9, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        return;
      case "happy":
        // にっこり閉じた目（∩）
        ctx.strokeStyle = ink;
        ctx.lineWidth = Math.max(1.2, eyeR * 0.45);
        ctx.beginPath();
        ctx.arc(ex, y + eyeR * 0.4, eyeR * 0.9, 1.15 * Math.PI, 1.85 * Math.PI);
        ctx.stroke();
        return;
      case "dot":
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(ex, y, eyeR * 0.55, 0, Math.PI * 2);
        ctx.fill();
        return;
      case "ring": {
        // ふくろうの大きな輪の目
        ctx.fillStyle = L.eyeRing || "#fff6d0";
        ctx.beginPath();
        ctx.arc(ex, y, eyeR * 1.75, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = L.eyeColor || "#ffb52e";
        ctx.beginPath();
        ctx.arc(ex, y, eyeR * 1.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(ex, y, eyeR * 0.6, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      case "tri":
        // くりぬいた三角の目（光る）
        ctx.fillStyle = L.eyeColor || "#ffd54a";
        ctx.beginPath();
        ctx.moveTo(ex - eyeR * 1.1, y + eyeR * 0.8);
        ctx.lineTo(ex + eyeR * 1.1, y + eyeR * 0.8);
        ctx.lineTo(ex + s * eyeR * 0.3, y - eyeR * 1.0);
        ctx.closePath();
        ctx.fill();
        return;
      case "angry":
      case "big":
      case "round":
      default: {
        const k = kind === "big" ? 1.35 : 1;
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.ellipse(ex, y, eyeR * k, eyeR * 1.2 * k, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(ex - eyeR * 0.35 * k, y - eyeR * 0.45 * k, eyeR * 0.4 * k, 0, Math.PI * 2);
        ctx.fill();
        if (kind === "big") {
          ctx.beginPath();
          ctx.arc(ex + eyeR * 0.35, y + eyeR * 0.5, eyeR * 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
        if (kind === "angry") {
          // つり上がったまゆ
          ctx.strokeStyle = ink;
          ctx.lineWidth = Math.max(1.4, eyeR * 0.45);
          ctx.beginPath();
          ctx.moveTo(ex - s * eyeR * 1.2, y - eyeR * 2.0);
          ctx.lineTo(ex + s * eyeR * 0.9, y - eyeR * 1.4);
          ctx.stroke();
        }
      }
    }
  }

  function drawMouth(ctx, kind, x, y, r, ink, L) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1.2, r * 0.05);
    ctx.lineCap = "round";
    ctx.beginPath();
    switch (kind) {
      case "none":
        return;
      case "open":
        // 元気な口（開いた口）
        ctx.fillStyle = "#7a1f12";
        ctx.arc(x, y + r * 0.2, r * 0.12, 0, Math.PI);
        ctx.fill();
        return;
      case "grin":
        // にやり
        ctx.moveTo(x - r * 0.15, y + r * 0.22);
        ctx.quadraticCurveTo(x + r * 0.02, y + r * 0.3, x + r * 0.18, y + r * 0.16);
        ctx.stroke();
        return;
      case "fang":
        // 口と小さなきば
        ctx.arc(x, y + r * 0.14, r * 0.12, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(x + r * 0.03, y + r * 0.24);
        ctx.lineTo(x + r * 0.1, y + r * 0.24);
        ctx.lineTo(x + r * 0.065, y + r * 0.34);
        ctx.closePath();
        ctx.fill();
        return;
      case "o":
        ctx.fillStyle = "#5a2030";
        ctx.ellipse(x, y + r * 0.22, r * 0.07, r * 0.09, 0, 0, Math.PI * 2);
        ctx.fill();
        return;
      case "flat":
        ctx.moveTo(x - r * 0.1, y + r * 0.22);
        ctx.lineTo(x + r * 0.1, y + r * 0.22);
        ctx.stroke();
        return;
      case "w":
        // ねこの口（ω）
        ctx.moveTo(x - r * 0.16, y + r * 0.18);
        ctx.quadraticCurveTo(x - r * 0.08, y + r * 0.3, x, y + r * 0.18);
        ctx.quadraticCurveTo(x + r * 0.08, y + r * 0.3, x + r * 0.16, y + r * 0.18);
        ctx.stroke();
        return;
      case "wide":
        // 横に大きな口（かえる）
        ctx.fillStyle = "#8a2a3a";
        ctx.moveTo(x - r * 0.38, y + r * 0.16);
        ctx.quadraticCurveTo(x, y + r * 0.46, x + r * 0.38, y + r * 0.16);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        return;
      case "zigzag": {
        // くりぬいたぎざぎざの口（光る）
        ctx.fillStyle = L.eyeColor || "#ffd54a";
        const w = r * 0.42;
        ctx.moveTo(x - w, y + r * 0.18);
        for (let i = 0; i <= 6; i++) ctx.lineTo(x - w + (2 * w * i) / 6, y + r * (i % 2 === 0 ? 0.18 : 0.28));
        ctx.lineTo(x + w * 0.8, y + r * 0.38);
        ctx.lineTo(x - w * 0.8, y + r * 0.38);
        ctx.closePath();
        ctx.fill();
        return;
      }
      case "smile":
      default:
        ctx.arc(x, y + r * 0.14, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
    }
  }

  // ---- パーツ ------------------------------------------------------------
  // look.back / look.front / look.over に名前（または { k: 名前, ...設定 }）で並べる
  function drawPart(ctx, ch, g, part) {
    const o = typeof part === "string" ? { k: part } : part;
    const fn = PARTS[o.k];
    if (!fn) return;
    ctx.save();
    fn(ctx, ch, g, o);
    ctx.restore();
  }

  const PARTS = {
    // 頭のてっぺんでゆらめく 3 つの炎
    flames(ctx, ch, { x, cy, r, t }) {
      const sway = Math.sin(t * 6) * r * 0.06;
      flame(ctx, x + sway, cy - r * 0.55, r * 0.55, r * 0.75, "#ffd34d", "#ff5a1f");
      flame(ctx, x - r * 0.35 + sway, cy - r * 0.5, r * 0.3, r * 0.45, "#ffe08a", "#ff7a2f");
      flame(ctx, x + r * 0.38 + sway, cy - r * 0.5, r * 0.28, r * 0.4, "#ffe08a", "#ff7a2f");
    },
    // おでこの小さな火の模様
    foreheadFlame(ctx, ch, { x, cy, r }) {
      ctx.fillStyle = "rgba(255, 240, 180, 0.85)";
      ctx.beginPath();
      ctx.moveTo(x, cy - r * 0.55);
      ctx.quadraticCurveTo(x + r * 0.12, cy - r * 0.35, x, cy - r * 0.28);
      ctx.quadraticCurveTo(x - r * 0.12, cy - r * 0.35, x, cy - r * 0.55);
      ctx.fill();
    },
    // 頭の上の 1 本の炎（ろうそくの芯など）
    wick(ctx, ch, { x, top: top0, r, t }, o) {
      const k = o.size || 1;
      const top = top0 + (o.dy || 0) * r;
      ctx.strokeStyle = "#3a2a20";
      ctx.lineWidth = Math.max(1.5, r * 0.07);
      ctx.beginPath();
      ctx.moveTo(x, top + r * 0.05);
      ctx.lineTo(x, top - r * 0.14);
      ctx.stroke();
      const flick = 1 + Math.sin(t * 13) * 0.08;
      flame(ctx, x + Math.sin(t * 7) * r * 0.04, top - r * 0.08, r * 0.42 * k, r * 0.7 * k * flick, "#fff3b0", "#ff6a1f");
    },
    // 山のてっぺんの火口と、もくもくの煙
    crater(ctx, ch, { x, top, r, t }) {
      ctx.fillStyle = "#ffb03a";
      ctx.beginPath();
      ctx.ellipse(x, top + r * 0.08, r * 0.3, r * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ff5a1f";
      ctx.beginPath();
      ctx.ellipse(x, top + r * 0.1, r * 0.18, r * 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.5 + i / 3) % 1;
        ctx.fillStyle = `rgba(120, 110, 110, ${0.55 * (1 - k)})`;
        ctx.beginPath();
        ctx.arc(x + Math.sin(k * 5 + i) * r * 0.15, top - r * (0.1 + k * 0.6), r * (0.1 + k * 0.14), 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // 体の前の焼き網の線と、横の取っ手
    grill(ctx, ch, { x, cy, r, side }) {
      ctx.strokeStyle = "rgba(60, 30, 20, 0.45)";
      ctx.lineWidth = Math.max(1, r * 0.06);
      for (const dy of [-0.5, -0.32]) {
        ctx.beginPath();
        ctx.moveTo(x - side * 0.85, cy + dy * r);
        ctx.lineTo(x + side * 0.85, cy + dy * r);
        ctx.stroke();
      }
      ctx.fillStyle = "#4a4048";
      for (const s of [-1, 1]) {
        ctx.fillRect(x + s * side - (s < 0 ? r * 0.16 : 0), cy - r * 0.1, r * 0.16, r * 0.3);
      }
      // 体の中で燃える炭
      ctx.fillStyle = "rgba(255, 210, 90, 0.9)";
      ctx.beginPath();
      ctx.ellipse(x, cy + r * 0.62, r * 0.4, r * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    // 鳥のとさか（小さな炎が 3 つ）
    crest(ctx, ch, { x, top, r, t }, o) {
      const c1 = o.inner || "#ffe08a";
      const c2 = o.outer || "#ff5a1f";
      const sway = Math.sin(t * 5) * r * 0.05;
      flame(ctx, x - r * 0.18 + sway, top + r * 0.1, r * 0.22, r * 0.4, c1, c2);
      flame(ctx, x + sway, top + r * 0.08, r * 0.26, r * 0.55, c1, c2);
      flame(ctx, x + r * 0.18 + sway, top + r * 0.1, r * 0.22, r * 0.38, c1, c2);
    },
    // くちばし（顔の上に描く：look.over）
    beak(ctx, ch, { fx, fy, r, look }, o) {
      ctx.fillStyle = o.color || "#ffb52e";
      const d = look >= 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(fx - r * 0.12, fy + r * 0.12);
      ctx.lineTo(fx + d * r * 0.08 + r * 0.04, fy + r * 0.32);
      ctx.lineTo(fx + r * 0.12, fy + r * 0.12);
      ctx.closePath();
      ctx.fill();
    },
    // 横の小さな羽（ぱたぱたする）
    wingsSmall(ctx, ch, { x, cy, r, t, side }, o) {
      ctx.fillStyle = o.color || darken(ch.color, 0.1);
      const flap = Math.sin(t * 8) * 0.35;
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(x + s * side * 0.92, cy + r * 0.05);
        ctx.rotate(s * (0.5 + flap));
        ctx.beginPath();
        ctx.ellipse(s * r * 0.2, 0, r * 0.3, r * 0.15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },
    // マッチ棒の頭（体の上に乗る赤い玉）
    matchHead(ctx, ch, { x, top, r }) {
      const gr = ctx.createRadialGradient(x - r * 0.15, top - r * 0.15, r * 0.05, x, top, r * 0.55);
      gr.addColorStop(0, "#ff8a6a");
      gr.addColorStop(1, "#a3221a");
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.ellipse(x, top + r * 0.02, r * 0.62, r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    // とうがらしのへた
    stem(ctx, ch, { x, top, r, t }, o) {
      ctx.strokeStyle = o.color || "#3f8a36";
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(2, r * 0.13);
      ctx.beginPath();
      ctx.moveTo(x, top + r * 0.05);
      ctx.quadraticCurveTo(x + r * 0.05, top - r * 0.3, x + r * 0.3 + Math.sin(t * 3) * r * 0.03, top - r * 0.38);
      ctx.stroke();
      ctx.fillStyle = o.color || "#3f8a36";
      ctx.beginPath();
      ctx.ellipse(x, top + r * 0.06, r * 0.36, r * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    // 背中の後光（光の線）
    rays(ctx, ch, { x, cy, r, t }) {
      ctx.strokeStyle = "rgba(255, 236, 140, 0.8)";
      ctx.lineWidth = r * 0.08;
      const spin = t * 0.8;
      for (let i = 0; i < 8; i++) {
        const a = spin + (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * r * 1.0, cy + Math.sin(a) * r * 0.95);
        ctx.lineTo(x + Math.cos(a) * r * 1.25, cy + Math.sin(a) * r * 1.2);
        ctx.stroke();
      }
    },
    // 太陽の三角の光（背中でゆっくり回る）
    sunRays(ctx, ch, { x, cy, r, t }, o) {
      ctx.fillStyle = o.color || "#ffb02e";
      const n = 10;
      const spin = t * 0.5;
      for (let i = 0; i < n; i++) {
        const a = spin + (i / n) * Math.PI * 2;
        const w = 0.22;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a - w) * r * 0.85, cy + Math.sin(a - w) * r * 0.85);
        ctx.lineTo(x + Math.cos(a) * r * 1.3, cy + Math.sin(a) * r * 1.3);
        ctx.lineTo(x + Math.cos(a + w) * r * 0.85, cy + Math.sin(a + w) * r * 0.85);
        ctx.closePath();
        ctx.fill();
      }
    },
    // 頭の上の星かざり
    starTop(ctx, ch, { x, cy, r }) {
      star(ctx, x, cy - r * 1.05, r * 0.36, r * 0.15, "#fff6c2", "#e0a800");
    },
    // ほっぺのきらきら
    cheekStar(ctx, ch, { x, cy, r }) {
      star(ctx, x + r * 0.72, cy - r * 0.35, r * 0.13, r * 0.05, "#ffffff", null);
    },
    // まわりで光る小さな星（またたく）
    sparkles(ctx, ch, { x, cy, r, t }, o) {
      const n = o.n || 3;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.6;
        const tw = 0.5 + 0.5 * Math.sin(t * 4 + i * 2);
        star(ctx, x + Math.cos(a) * r * 1.15, cy + Math.sin(a) * r * 1.0, r * 0.13 * (0.6 + tw * 0.6), r * 0.05, o.color || "#ffffff", null);
      }
    },
    // 頭の上に浮かぶ光の輪
    haloRing(ctx, ch, { x, top, r, t }, o) {
      const lift = Math.sin(t * 3) * r * 0.04;
      ctx.strokeStyle = o.color || "#fff1a0";
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.shadowColor = "rgba(255, 240, 160, 0.9)";
      ctx.shadowBlur = r * 0.3;
      ctx.beginPath();
      ctx.ellipse(x, top - r * 0.25 + lift, r * 0.5, r * 0.14, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    // 背中の大きな羽（羽根を重ねる）
    featherWings(ctx, ch, { x, cy, r, t, side }, o) {
      const flap = Math.sin(t * 3) * 0.12;
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i === 0 ? o.color || "#ffffff" : lighten(o.color || "#f4ecd0", 0.1 * i);
          ctx.save();
          ctx.translate(x + s * side * 0.6, cy - r * 0.15);
          ctx.rotate(s * (-0.5 - flap + i * 0.38));
          ctx.beginPath();
          ctx.ellipse(s * r * 0.55, 0, r * (0.6 - i * 0.1), r * 0.18, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    },
    // 電球の口金（体の下のねじ）
    bulbBase(ctx, ch, { x, cy, r }) {
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i % 2 === 0 ? "#b8bcc8" : "#8a8f9e";
        roundRectFill(ctx, x - r * 0.4, cy + r * (0.62 + i * 0.12), r * 0.8, r * 0.13, r * 0.05);
      }
      ctx.fillStyle = "#5a5e6a";
      ctx.beginPath();
      ctx.ellipse(x, cy + r * 1.0, r * 0.18, r * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    // 電球の中のフィラメント
    filament(ctx, ch, { x, cy, r, t }) {
      ctx.strokeStyle = `rgba(255, 170, 40, ${0.6 + 0.3 * Math.sin(t * 6)})`;
      ctx.lineWidth = Math.max(1, r * 0.05);
      ctx.beginPath();
      ctx.moveTo(x - r * 0.25, cy + r * 0.45);
      for (let i = 0; i <= 6; i++) ctx.lineTo(x - r * 0.25 + (r * 0.5 * i) / 6, cy - r * 0.62 + (i % 2) * r * 0.1);
      ctx.lineTo(x + r * 0.25, cy + r * 0.45);
      ctx.stroke();
    },
    // ほたるのおしりの光
    glowTail(ctx, ch, { x, cy, r, t, side }) {
      const k = 0.6 + 0.4 * Math.sin(t * 4);
      const gx = x - side * 0.75;
      const gy = cy + r * 0.45;
      const gr = ctx.createRadialGradient(gx, gy, r * 0.05, gx, gy, r * 0.7);
      gr.addColorStop(0, `rgba(240, 255, 150, ${k})`);
      gr.addColorStop(1, "rgba(240, 255, 150, 0)");
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(gx, gy, r * 0.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f6ff9a";
      ctx.beginPath();
      ctx.ellipse(gx, gy, r * 0.3, r * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    // 触角（先に玉）
    antennae(ctx, ch, { x, top, r, t }, o) {
      ctx.strokeStyle = o.color || darken(ch.accent, 0.3);
      ctx.lineWidth = Math.max(1.2, r * 0.06);
      ctx.lineCap = "round";
      for (const s of [-1, 1]) {
        const tip = [x + s * r * (o.spread || 0.45), top - r * (o.len || 0.5) + Math.sin(t * 4 + s) * r * 0.04];
        ctx.beginPath();
        ctx.moveTo(x + s * r * 0.15, top + r * 0.1);
        ctx.quadraticCurveTo(x + s * r * 0.15, tip[1], tip[0], tip[1]);
        ctx.stroke();
        ctx.fillStyle = o.ball || ch.accent;
        ctx.beginPath();
        ctx.arc(tip[0], tip[1], r * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // 虫のすけた羽（背中）
    bugWings(ctx, ch, { x, cy, r, t }) {
      const flap = Math.sin(t * 18) * 0.2;
      ctx.fillStyle = "rgba(220, 240, 255, 0.55)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
      ctx.lineWidth = 1;
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(x + s * r * 0.3, cy - r * 0.55);
        ctx.rotate(s * (0.5 + flap));
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.4, r * 0.22, r * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    },
    // 体の前の稲妻もよう
    bolt(ctx, ch, { x, cy, r }, o) {
      ctx.fillStyle = o.color || "#fff27a";
      ctx.strokeStyle = "#b88a00";
      ctx.lineWidth = Math.max(1, r * 0.04);
      const s = o.size || 1;
      const dx = (o.dx || 0.55) * r;
      ctx.beginPath();
      ctx.moveTo(x + dx + r * 0.05 * s, cy - r * 0.55 * s);
      ctx.lineTo(x + dx - r * 0.15 * s, cy - r * 0.05 * s);
      ctx.lineTo(x + dx + r * 0.0 * s, cy - r * 0.05 * s);
      ctx.lineTo(x + dx - r * 0.1 * s, cy + r * 0.45 * s);
      ctx.lineTo(x + dx + r * 0.18 * s, cy - r * 0.15 * s);
      ctx.lineTo(x + dx + r * 0.03 * s, cy - r * 0.15 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
    // 宝石の面（ひし形の体の線）
    facets(ctx, ch, { x, cy, r, bw, bh }) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      ctx.beginPath();
      ctx.moveTo(x - r * 0.95 * bw, cy - r * 0.15 * bh);
      ctx.lineTo(x + r * 0.95 * bw, cy - r * 0.15 * bh);
      ctx.moveTo(x - r * 0.45 * bw, cy - r * 0.15 * bh);
      ctx.lineTo(x, cy - r * 1.18 * bh);
      ctx.lineTo(x + r * 0.45 * bw, cy - r * 0.15 * bh);
      ctx.stroke();
    },
    // こうもりのような小さな羽
    batWings(ctx, ch, { x, cy, r, t }) {
      ctx.fillStyle = darken(ch.accent, 0.15);
      const flap = Math.sin(t * 5) * 0.15;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + s * r * 0.7, cy - r * 0.1);
        ctx.lineTo(x + s * r * 1.45, cy - r * (0.55 + flap));
        ctx.lineTo(x + s * r * 1.25, cy - r * 0.05);
        ctx.lineTo(x + s * r * 1.4, cy + r * 0.25);
        ctx.closePath();
        ctx.fill();
      }
    },
    // 頭の小さな 2 本角
    horns(ctx, ch, { x, cy, r }, o) {
      ctx.fillStyle = o.color || "#3a2466";
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + s * r * 0.3, cy - r * 0.78);
        ctx.lineTo(x + s * r * 0.48, cy - r * 1.18);
        ctx.lineTo(x + s * r * 0.55, cy - r * 0.72);
        ctx.closePath();
        ctx.fill();
      }
    },
    // 頭の横のひれ
    fins(ctx, ch, { x, cy, r }) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + s * r * 0.92, cy + r * 0.05, r * 0.14, r * 0.28, s * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // 小さな泡（のぼっていく）
    bubble(ctx, ch, { x, cy, r, t }) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      const rise = (t * 0.6) % 1;
      ctx.beginPath();
      ctx.arc(x + r * 0.75, cy - r * (0.5 + rise * 0.6), r * 0.1, 0, Math.PI * 2);
      ctx.stroke();
    },
    // くらげの体の水玉
    jellyDots(ctx, ch, { x, cy, r }) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
      for (const [dx, dy, k] of [[-0.45, -0.55, 0.11], [0.5, -0.4, 0.08], [0.1, -0.78, 0.07]]) {
        ctx.beginPath();
        ctx.arc(x + dx * r, cy + dy * r, r * k, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // 頭の上の氷の結晶
    iceSpikes(ctx, ch, { x, top, r }) {
      ctx.fillStyle = "rgba(225, 248, 255, 0.95)";
      ctx.strokeStyle = "#7fc8ef";
      ctx.lineWidth = Math.max(1, r * 0.04);
      for (const [dx, h, w] of [[-0.35, 0.4, 0.14], [0, 0.62, 0.17], [0.35, 0.45, 0.14]]) {
        ctx.beginPath();
        ctx.moveTo(x + (dx - w) * r, top + r * 0.18);
        ctx.lineTo(x + dx * r, top - h * r);
        ctx.lineTo(x + (dx + w) * r, top + r * 0.18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    },
    // かたつむりのうずまきの殻（背中）
    shell(ctx, ch, { x, cy, r, side }, o) {
      const sx = x - side * 0.45;
      const sy = cy - r * 0.45;
      ctx.fillStyle = o.color || "#e7b26a";
      ctx.strokeStyle = o.line || "#9a6630";
      ctx.lineWidth = Math.max(1.5, r * 0.07);
      ctx.beginPath();
      ctx.arc(sx, sy, r * 0.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = i * 0.32;
        const rr = r * 0.6 * (1 - i / 44);
        const px = sx + Math.cos(a) * rr;
        const py = sy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    },
    // 頭の上でふき上がる潮
    spout(ctx, ch, { x, top, r, t }) {
      ctx.strokeStyle = "rgba(200, 236, 255, 0.9)";
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.lineCap = "round";
      const h = r * (0.55 + Math.sin(t * 5) * 0.08);
      ctx.beginPath();
      ctx.moveTo(x, top + r * 0.05);
      ctx.lineTo(x, top - h);
      ctx.stroke();
      ctx.fillStyle = "rgba(200, 236, 255, 0.9)";
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(x + s * r * (0.12 + i * 0.13), top - h + i * i * r * 0.06, r * 0.08, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
    // せびれ（頭の上の三角）
    dorsalFin(ctx, ch, { x, top, r }, o) {
      ctx.fillStyle = o.color || ch.accent;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.35, top + r * 0.2);
      ctx.quadraticCurveTo(x + r * 0.05, top - r * 0.3, x + r * 0.2, top - r * 0.6);
      ctx.quadraticCurveTo(x + r * 0.15, top - r * 0.1, x + r * 0.35, top + r * 0.2);
      ctx.closePath();
      ctx.fill();
    },
    // おなかの明るいもよう
    belly(ctx, ch, { x, cy, r, bh }, o) {
      ctx.fillStyle = o.color || "rgba(255, 255, 255, 0.55)";
      ctx.beginPath();
      ctx.ellipse(x, cy + r * (o.y ?? 0.35) * bh, r * (o.w || 0.55), r * (o.h || 0.42) * bh, 0, 0, Math.PI * 2);
      ctx.fill();
    },
    // 切り株の年輪（頭の上面）
    rings(ctx, ch, { x, cy, r }) {
      ctx.strokeStyle = "rgba(90, 60, 20, 0.35)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      ctx.beginPath();
      ctx.ellipse(x, cy - r * 0.62, r * 0.55, r * 0.14, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x, cy - r * 0.62, r * 0.28, r * 0.07, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    // 頭から生えた葉っぱ 2 枚
    leaves(ctx, ch, { x, cy, r, t }) {
      const sway = Math.sin(t * 3) * 0.15;
      leaf(ctx, x + r * 0.05, cy - r * 0.7, r * 0.55, -0.6 + sway, "#a6e35b", "#4e9a2a");
      leaf(ctx, x + r * 0.05, cy - r * 0.7, r * 0.45, 0.7 + sway, "#8fd64a", "#4e9a2a");
    },
    // 頭の上の 1 枚葉（ふたば）
    sprout(ctx, ch, { x, top, r, t }) {
      const sway = Math.sin(t * 3) * 0.12;
      leaf(ctx, x, top + r * 0.05, r * 0.42, -0.9 + sway, "#a6e35b", "#4e9a2a");
      leaf(ctx, x, top + r * 0.05, r * 0.42, 0.9 + sway, "#a6e35b", "#4e9a2a");
    },
    // きのこのかさ（白い水玉つき）
    mushroomCap(ctx, ch, { x, top, r }, o) {
      const cyc = top + r * 0.2;
      ctx.fillStyle = o.color || "#e2574c";
      ctx.strokeStyle = darken(o.color || "#e2574c", 0.35);
      ctx.lineWidth = Math.max(1.5, r * 0.05);
      ctx.beginPath();
      ctx.moveTo(x - r * 1.05, cyc + r * 0.15);
      ctx.bezierCurveTo(x - r * 1.05, cyc - r * 0.95, x + r * 1.05, cyc - r * 0.95, x + r * 1.05, cyc + r * 0.15);
      ctx.quadraticCurveTo(x, cyc + r * 0.32, x - r * 1.05, cyc + r * 0.15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      for (const [dx, dy, k] of [[-0.5, -0.15, 0.16], [0.15, -0.45, 0.13], [0.6, -0.08, 0.12]]) {
        ctx.beginPath();
        ctx.ellipse(x + dx * r, cyc + dy * r, r * k, r * k * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // サボテンのとげ（体のあちこち）
    spines(ctx, ch, { x, cy, r, bw, bh }) {
      ctx.strokeStyle = "rgba(255, 250, 220, 0.9)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      const pts = [[-0.45, -0.7], [0.4, -0.85], [-0.5, 0.3], [0.5, 0.15], [0.05, -1.0], [-0.2, 0.62], [0.35, 0.6]];
      for (const [dx, dy] of pts) {
        const px = x + dx * r * bw;
        const py = cy + dy * r * bh;
        ctx.beginPath();
        ctx.moveTo(px - r * 0.07, py - r * 0.07);
        ctx.lineTo(px + r * 0.07, py + r * 0.07);
        ctx.moveTo(px + r * 0.07, py - r * 0.07);
        ctx.lineTo(px - r * 0.07, py + r * 0.07);
        ctx.stroke();
      }
    },
    // 頭の上の小さな花
    topFlower(ctx, ch, { x, top, r }, o) {
      const fy = top - r * 0.05;
      ctx.fillStyle = o.color || "#ff8fc0";
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * r * 0.16, fy + Math.sin(a) * r * 0.16, r * 0.13, r * 0.09, a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#ffe066";
      ctx.beginPath();
      ctx.arc(x, fy, r * 0.09, 0, Math.PI * 2);
      ctx.fill();
    },
    // 顔のまわりの花びら（背中）
    petals(ctx, ch, { x, cy, r, t }, o) {
      const n = o.n || 8;
      const spin = Math.sin(t * 1.5) * 0.08;
      for (let i = 0; i < n; i++) {
        const a = spin + (i / n) * Math.PI * 2;
        ctx.fillStyle = i % 2 === 0 ? o.color || "#ff9fc8" : o.color2 || "#ffc2dd";
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * r * 0.95, cy + Math.sin(a) * r * 0.92, r * 0.42, r * 0.26, a, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // ふさふさの大きなしっぽ（背中の片側。くるんと上がる）
    bigTail(ctx, ch, { x, cy, r, t, side }, o) {
      const sway = Math.sin(t * 2.5) * 0.08;
      ctx.save();
      ctx.translate(x - side * 0.7, cy + r * 0.4);
      ctx.rotate(-0.35 + sway);
      ctx.fillStyle = o.color || darken(ch.color, 0.15);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-r * 1.0, -r * 0.2, -r * 1.05, -r * 1.5, -r * 0.35, -r * 1.65);
      ctx.bezierCurveTo(r * 0.1, -r * 1.7, r * 0.2, -r * 1.2, -r * 0.2, -r * 1.05);
      ctx.bezierCurveTo(-r * 0.5, -r * 0.8, -r * 0.1, -r * 0.3, r * 0.25, -r * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    },
    // 細いしっぽ（ねこ）
    tail(ctx, ch, { x, cy, r, t, side }, o) {
      ctx.strokeStyle = o.color || ch.accent;
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(2, r * 0.14);
      const sway = Math.sin(t * 3) * r * 0.15;
      ctx.beginPath();
      ctx.moveTo(x - side * 0.8, cy + r * 0.5);
      ctx.bezierCurveTo(x - side * 1.5, cy + r * 0.4, x - side * 1.3 + sway, cy - r * 0.6, x - side * 1.15 + sway, cy - r * 0.85);
      ctx.stroke();
    },
    // 耳（shape: cat / round / bunny / tuft）
    ears(ctx, ch, { x, top, r, t }, o) {
      const shape = o.shape || "cat";
      ctx.fillStyle = o.color || ch.color;
      ctx.strokeStyle = darken(ch.accent, 0.25);
      ctx.lineWidth = Math.max(1.2, r * 0.05);
      for (const s of [-1, 1]) {
        ctx.beginPath();
        if (shape === "round") {
          ctx.arc(x + s * r * 0.55, top + r * 0.12, r * 0.24, 0, Math.PI * 2);
        } else if (shape === "bunny") {
          const tilt = s * (0.15 + Math.sin(t * 2 + s) * 0.05);
          ctx.ellipse(x + s * r * 0.3, top - r * 0.38, r * 0.16, r * 0.5, tilt, 0, Math.PI * 2);
        } else if (shape === "tuft") {
          ctx.moveTo(x + s * r * 0.35, top + r * 0.2);
          ctx.lineTo(x + s * r * 0.78, top - r * 0.42);
          ctx.lineTo(x + s * r * 0.72, top + r * 0.3);
          ctx.closePath();
        } else {
          ctx.moveTo(x + s * r * 0.2, top + r * 0.2);
          ctx.lineTo(x + s * r * 0.58, top - r * 0.38);
          ctx.lineTo(x + s * r * 0.75, top + r * 0.3);
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
        if (o.inner) {
          ctx.fillStyle = o.inner;
          ctx.beginPath();
          if (shape === "round") ctx.arc(x + s * r * 0.55, top + r * 0.12, r * 0.12, 0, Math.PI * 2);
          else {
            ctx.moveTo(x + s * r * 0.32, top + r * 0.2);
            ctx.lineTo(x + s * r * 0.56, top - r * 0.2);
            ctx.lineTo(x + s * r * 0.66, top + r * 0.25);
            ctx.closePath();
          }
          ctx.fill();
          ctx.fillStyle = o.color || ch.color;
        }
      }
    },
    // かぶとむしの角（おでこから上へ）
    beetleHorn(ctx, ch, { x, top, r }, o) {
      ctx.fillStyle = o.color || "#5a3a22";
      ctx.beginPath();
      ctx.moveTo(x - r * 0.18, top + r * 0.25);
      ctx.quadraticCurveTo(x - r * 0.1, top - r * 0.6, x + r * 0.05, top - r * 0.85);
      ctx.lineTo(x + r * 0.3, top - r * 0.95);
      ctx.lineTo(x + r * 0.12, top - r * 0.62);
      ctx.quadraticCurveTo(x + r * 0.15, top - r * 0.1, x + r * 0.18, top + r * 0.25);
      ctx.closePath();
      ctx.fill();
    },
    // 背中の羽の合わせ目（甲虫）
    shellLine(ctx, ch, { x, cy, r }) {
      ctx.strokeStyle = "rgba(30, 20, 10, 0.4)";
      ctx.lineWidth = Math.max(1, r * 0.05);
      ctx.beginPath();
      ctx.moveTo(x, cy - r * 0.78);
      ctx.lineTo(x, cy - r * 0.3);
      ctx.stroke();
    },
    // たけのこの皮のすじ
    sheath(ctx, ch, { x, cy, r }) {
      ctx.strokeStyle = "rgba(80, 50, 20, 0.45)";
      ctx.lineWidth = Math.max(1, r * 0.05);
      for (const dy of [-0.55, 0.0]) {
        ctx.beginPath();
        ctx.moveTo(x - r * 0.75 - dy * 0.3 * r, cy + (dy + 0.25) * r);
        ctx.quadraticCurveTo(x, cy + (dy - 0.1) * r, x + r * 0.75 + dy * 0.3 * r, cy + (dy + 0.25) * r);
        ctx.stroke();
      }
    },
    // 三日月かざり（頭の上）
    crescent(ctx, ch, { x, top, r, t }, o) {
      const cyc = top - r * 0.2 + Math.sin(t * 2) * r * 0.03;
      ctx.fillStyle = o.color || "#ffe9a0";
      ctx.beginPath();
      ctx.arc(x, cyc, r * 0.34, 0, Math.PI * 2);
      ctx.arc(x + r * 0.16, cyc - r * 0.08, r * 0.28, 0, Math.PI * 2, true);
      ctx.fill("evenodd");
    },
    // くもの脚（背中の左右 3 本ずつ）
    spiderLegs(ctx, ch, { x, cy, r, t }) {
      ctx.strokeStyle = darken(ch.accent, 0.3);
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      ctx.lineCap = "round";
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const wig = Math.sin(t * 6 + i * 1.7 + s) * r * 0.05;
          const by = cy + r * (-0.1 + i * 0.28);
          ctx.beginPath();
          ctx.moveTo(x + s * r * 0.6, by);
          ctx.lineTo(x + s * r * 1.15, by - r * 0.35 + wig);
          ctx.lineTo(x + s * r * 1.3, by + r * 0.45 + wig);
          ctx.stroke();
        }
      }
    },
    // かぼちゃのたてのすじと、へた
    pumpkin(ctx, ch, { x, cy, r, top }) {
      ctx.strokeStyle = "rgba(90, 40, 10, 0.35)";
      ctx.lineWidth = Math.max(1, r * 0.05);
      for (const dx of [-0.55, 0, 0.55]) {
        ctx.beginPath();
        ctx.moveTo(x + dx * r * 0.6, top + r * 0.1);
        ctx.quadraticCurveTo(x + dx * r * 1.3, cy, x + dx * r * 0.6, cy + r * 0.75);
        ctx.stroke();
      }
      ctx.fillStyle = "#4e6a2a";
      roundRectFill(ctx, x - r * 0.1, top - r * 0.3, r * 0.2, r * 0.38, r * 0.06);
    },
    // ゆれるナイトキャップ風のとんがり帽子
    hat(ctx, ch, { x, top, r, t }, o) {
      const sway = Math.sin(t * 2) * r * 0.08;
      ctx.fillStyle = o.color || "#3b2a6e";
      ctx.beginPath();
      ctx.moveTo(x - r * 0.62, top + r * 0.2);
      ctx.quadraticCurveTo(x - r * 0.1, top - r * 0.5, x + r * 0.45 + sway, top - r * 0.85);
      ctx.quadraticCurveTo(x + r * 0.2, top - r * 0.3, x + r * 0.62, top + r * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = o.band || "#ffd54a";
      ctx.beginPath();
      ctx.arc(x + r * 0.45 + sway, top - r * 0.85, r * 0.1, 0, Math.PI * 2);
      ctx.fill();
    },
    // 首に巻いたスカーフ
    scarf(ctx, ch, { x, cy, r, t, side }, o) {
      ctx.fillStyle = o.color || "#d83a5a";
      ctx.beginPath();
      ctx.ellipse(x, cy + r * 0.48, side * 0.85, r * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
      const flap = Math.sin(t * 6) * r * 0.06;
      ctx.beginPath();
      ctx.moveTo(x - side * 0.5, cy + r * 0.5);
      ctx.lineTo(x - side * 1.05, cy + r * 0.62 + flap);
      ctx.lineTo(x - side * 0.95, cy + r * 0.82 + flap);
      ctx.lineTo(x - side * 0.4, cy + r * 0.6);
      ctx.closePath();
      ctx.fill();
    },
    // おでこの宝石
    gem(ctx, ch, { x, cy, r }, o) {
      ctx.fillStyle = o.color || "#ff6ad5";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      const gy = cy + (o.y ?? -0.45) * r;
      ctx.beginPath();
      ctx.moveTo(x, gy - r * 0.14);
      ctx.lineTo(x + r * 0.11, gy);
      ctx.lineTo(x, gy + r * 0.14);
      ctx.lineTo(x - r * 0.11, gy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
    // ちょうちょ結びのリボン（頭の横）
    bow(ctx, ch, { x, top, r }, o) {
      ctx.fillStyle = o.color || "#ff6f9a";
      const bx = x + r * 0.45;
      const by = top + r * 0.15;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + s * r * 0.3, by - r * 0.17);
        ctx.lineTo(bx + s * r * 0.3, by + r * 0.17);
        ctx.closePath();
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(bx, by, r * 0.07, 0, Math.PI * 2);
      ctx.fill();
    },
    // ひげ（顔の上に描く：look.over）
    whiskers(ctx, ch, { fx, fy, r }, o) {
      ctx.strokeStyle = o.color || "rgba(255, 255, 255, 0.7)";
      ctx.lineWidth = Math.max(1, r * 0.03);
      for (const s of [-1, 1]) {
        for (const dy of [-0.02, 0.08]) {
          ctx.beginPath();
          ctx.moveTo(fx + s * r * 0.45, fy + r * (0.14 + dy));
          ctx.lineTo(fx + s * r * 0.85, fy + r * (0.1 + dy * 2));
          ctx.stroke();
        }
      }
    },
    // かえるの目：頭の上の 2 つのこぶに目がある
    frogEyes(ctx, ch, { x, top, r, look }) {
      for (const s of [-1, 1]) {
        const ex = x + s * r * 0.45;
        const ey = top + r * 0.05;
        ctx.fillStyle = ch.color;
        ctx.strokeStyle = darken(ch.accent, 0.25);
        ctx.lineWidth = Math.max(1.2, r * 0.05);
        ctx.beginPath();
        ctx.arc(ex, ey, r * 0.3, Math.PI * 0.9, Math.PI * 2.1);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(ex, ey, r * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#26222e";
        ctx.beginPath();
        ctx.arc(ex + look * r * 0.06, ey, r * 0.11, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    // おでこの三角の白い布（おばけ）
    ghostBand(ctx, ch, { x, top, r }) {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "rgba(90, 70, 140, 0.6)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      const by = top + r * 0.2;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.22, by);
      ctx.lineTo(x + r * 0.22, by);
      ctx.lineTo(x, by + r * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
    // ゴーグル（顔の上に描く：look.over）
    goggles(ctx, ch, { fx, fy, r }, o) {
      ctx.strokeStyle = o.color || "#4a3a30";
      ctx.lineWidth = Math.max(1.5, r * 0.07);
      ctx.beginPath();
      ctx.moveTo(fx - r * 0.9, fy - r * 0.05);
      ctx.lineTo(fx + r * 0.9, fy - r * 0.05);
      ctx.stroke();
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(fx + s * r * 0.3, fy, r * 0.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
  };

  // ---- 図形の部品 --------------------------------------------------------
  function flame(ctx, x, baseY, w, h, inner, outer) {
    const g = ctx.createLinearGradient(x, baseY - h, x, baseY);
    g.addColorStop(0, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x, baseY - h);
    ctx.quadraticCurveTo(x + w * 0.7, baseY - h * 0.4, x + w * 0.5, baseY);
    ctx.lineTo(x - w * 0.5, baseY);
    ctx.quadraticCurveTo(x - w * 0.7, baseY - h * 0.4, x, baseY - h);
    ctx.fill();
  }

  function leaf(ctx, x, y, len, angle, fill, vein) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.35, -len * 0.45, 0, -len);
    ctx.quadraticCurveTo(-len * 0.35, -len * 0.45, 0, 0);
    ctx.fill();
    ctx.strokeStyle = vein;
    ctx.lineWidth = Math.max(1, len * 0.06);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -len * 0.85);
    ctx.stroke();
    ctx.restore();
  }

  function star(ctx, x, y, outer, inner, fill, stroke) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? outer : inner;
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = Math.max(1, outer * 0.1);
      ctx.stroke();
    }
  }

  function roundRectFill(ctx, x, y, w, h, rad) {
    const p = new Path2D();
    roundRectPath(p, x, y, w, h, rad);
    ctx.fill(p);
  }

  function mix(hex, target, amount) {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    const out = ch.map((v) => Math.round(v + (target - v) * amount));
    return `rgb(${out[0]}, ${out[1]}, ${out[2]})`;
  }
  const lighten = (hex, a) => mix(hex, 255, a);
  const darken = (hex, a) => mix(hex, 0, a);

  window.PUCHI = Object.assign(window.PUCHI || {}, {
    CRYSTAL_COUNT,
    ELEMENTS,
    ELEMENT_ORDER,
    ADVANTAGE,
    ADVANTAGE_MULT,
    isAdvantage,
    affinityMultiplier,
    CHARACTERS,
    define,
    findCharacter,
    drawCharacter,
  });
})();
