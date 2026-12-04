// ぷちはじき — キャラクター定義と描画
// 選択画面とアクションバトルの両方から使う共通データ。
// ES Modules は file:// で開くと読み込めないため、window.PUCHI に載せて共有する。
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

  // stats の単位
  //   moveSpeed: 移動速度の基準（論理 px/秒）。横から見たバトルでは、これに 1.4 を掛けた速さで走る
  //   attack: 通常攻撃 1 発の威力（クリスタルを削る量の基準値。100 でちょうど 1 個）
  //   attackRange: 通常攻撃の届く距離（論理 px。体の前の端から）
  //   attackInterval: 通常攻撃の間隔（秒）
  //   skillPower: スキルの威力（attack と同じ基準）
  //   skillCooldown: スキルを再び使えるまでの時間（秒）
  //
  // normal.type / skill.type は技の動き方、params はその技だけが使う値（単位は論理 px・秒）。
  // 技はすべて、キャラが向いている左右の向きに出る。
  //   melee: 目の前を殴る        multi: 目の前を params.hits 回、params.gap 秒おきに引っかく（kb・angle は 1 発ごと）
  //   shot:  まっすぐ飛ぶ弾      lob:   山なりに飛び、床か相手に当たった所で params.splash の範囲に当たる
  //   beam:  一瞬で届く細い光線
  //   dash:  前へ空中でもまっすぐ突進して、通り道の相手をはね飛ばす（空中で足場へ移るのにも使える）
  //   ring:  まわりに当てて押し返す
  //   vine:  足元の地面から前へツタを伸ばし、その帯（長さ length・高さ width）にいる相手を足止めする
  //   spread: params.count 発を扇状（上下に params.spread ラジアン）に撃つ
  //   shade: 消えてから相手の背後に出て斬る
  // ふっとび：params.kb（または knockback）が基本の強さ（px/秒）、params.angle が水平から上への角度（度）。
  //   当たった側の残りクリスタルが少ないほど、この強さに最大 1.6 倍まで掛かって遠くへ飛ぶ。
  // 動きの実装は battle-sim.js にある。
  // 属性の有利・不利はまだ入れない。
  const CHARACTERS = [
    {
      id: "fire",
      name: "ホムラッチ",
      element: "fire",
      color: "#ff8a4c",
      accent: "#d9481f",
      catchphrase: "まっすぐ突っこむ、あつい切りこみ隊長",
      normal: {
        name: "ひのこパンチ",
        desc: "目の前の相手を、炎をまとった拳でなぐる。近い距離の連打が得意。",
        type: "melee",
        params: { kb: 230, angle: 35 },
      },
      skill: {
        name: "バーニングダッシュ",
        desc: "炎の尾を引いて前へ一直線に突進し、通り道の相手をはね飛ばす。空中でも使える。",
        type: "dash",
        params: { speed: 640, time: 0.34, knockback: 560, angle: 32 },
      },
      stats: { moveSpeed: 155, attack: 36, attackRange: 46, attackInterval: 0.55, skillPower: 110, skillCooldown: 7 },
    },
    {
      id: "water",
      name: "シズクル",
      element: "water",
      color: "#5cc3ff",
      accent: "#1f78c4",
      catchphrase: "距離をとって戦う、しずく形のねらい撃ち屋",
      normal: {
        name: "あわしずくショット",
        desc: "水のたまを 1 発飛ばす。遠くの相手にも届く。",
        type: "shot",
        params: { speed: 380, radius: 9, kb: 150, angle: 20 },
      },
      skill: {
        name: "うずしおリング",
        desc: "自分のまわりに渦を起こし、近くの相手を巻きこんで押し返す。",
        type: "ring",
        params: { radius: 115, knockback: 520, angle: 55 },
      },
      stats: { moveSpeed: 140, attack: 26, attackRange: 220, attackInterval: 0.75, skillPower: 90, skillCooldown: 8 },
    },
    {
      id: "wood",
      name: "モクットン",
      element: "wood",
      color: "#7ccf6a",
      accent: "#3f8a36",
      catchphrase: "どっしり構える、切り株あたまの力もち",
      normal: {
        name: "どんぐりスロー",
        desc: "かたいどんぐりを山なりに投げる。少し遅いが重い一撃。",
        type: "lob",
        params: { splash: 30, kb: 300, angle: 55 },
      },
      skill: {
        name: "からみツタ",
        desc: "足元の地面からツタを伸ばし、前方の相手の足をしばらく止める。",
        type: "vine",
        params: { length: 190, width: 70, delay: 0.3, life: 1.1, rootTime: 1.6 },
      },
      stats: { moveSpeed: 120, attack: 45, attackRange: 190, attackInterval: 0.9, skillPower: 70, skillCooldown: 10 },
    },
    {
      id: "light",
      name: "ピカリオ",
      element: "light",
      color: "#ffe066",
      accent: "#d9a400",
      catchphrase: "すばしっこく動き回る、ほし飾りの光の子",
      normal: {
        name: "きらめきビーム",
        desc: "細い光線を短く撃つ。出が早く、すばやく何度も撃てる。",
        type: "beam",
        params: { width: 6, kb: 120, angle: 15 },
      },
      skill: {
        name: "プリズムスター",
        desc: "光の星を前の 3 方向（ななめ上・まっすぐ・ななめ下）へ放ち、広い範囲を撃ち抜く。",
        type: "spread",
        params: { count: 3, spread: 0.42, speed: 430, range: 330, radius: 12, kb: 330, angle: 35 },
      },
      stats: { moveSpeed: 160, attack: 16, attackRange: 140, attackInterval: 0.55, skillPower: 80, skillCooldown: 8 },
    },
    {
      id: "dark",
      name: "ヨルモフ",
      element: "dark",
      color: "#8a6ad1",
      accent: "#4b2f8f",
      catchphrase: "かげにひそんで背後をつく、ふわふわの夜っ子",
      normal: {
        name: "シャドウクロー",
        desc: "かげの爪で引っかく。2 回つづけて当たる。",
        type: "multi",
        params: { hits: 2, gap: 0.32, kb: [70, 260], angle: [10, 40] },
      },
      skill: {
        name: "かげわたり",
        desc: "かげの中にもぐって少しのあいだ消え、出たところで相手を切り裂く。",
        type: "shade",
        params: { hideTime: 0.55, slashRange: 75, behind: 44, kb: 600, angle: 40 },
      },
      stats: { moveSpeed: 150, attack: 25, attackRange: 50, attackInterval: 0.7, skillPower: 110, skillCooldown: 9 },
    },
  ];

  function findCharacter(id) {
    return CHARACTERS.find((c) => c.id === id) || null;
  }

  // ---- 描画 ------------------------------------------------------------
  // (x, y) は「足元の中心」。影を足元に落とし、体はその上に乗せる。
  // size は体の幅のおおよその目安（論理 px）。
  // opts.shadow: 足元の影を描くか（既定 true。横から見たバトルでは、影は描画側が地面に落とす）
  // opts.look: 顔を左右どちらへ寄せるか（-1〜1。向いている向きを見せる。既定 0 = 正面）
  function drawCharacter(ctx, ch, x, y, size, t = 0, opts = {}) {
    const look = opts.look || 0;
    const r = size / 2;
    // ゆっくり上下にはずむ（影は動かさないので浮いて見える）
    const bob = Math.sin(t * 2.4) * r * 0.05;
    const cy = y - r * 0.95 + bob; // 体の中心

    ctx.save();

    // 足元の影：横長の楕円
    if (opts.shadow !== false) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.85, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 属性ごとの背面パーツ（体より奥にあるもの）
    drawBackPart(ctx, ch, x, cy, r, t);

    // 足（2 本の小さな楕円）
    ctx.fillStyle = ch.accent;
    for (const dx of [-0.38, 0.38]) {
      ctx.beginPath();
      ctx.ellipse(x + dx * r, y - r * 0.12, r * 0.22, r * 0.13, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 体：上から光が当たるように、上を明るく下を暗くする
    const body = bodyPath(ch, x, cy, r);
    const grad = ctx.createLinearGradient(x, cy - r, x, cy + r);
    grad.addColorStop(0, lighten(ch.color, 0.35));
    grad.addColorStop(0.55, ch.color);
    grad.addColorStop(1, ch.accent);
    ctx.fillStyle = grad;
    ctx.fill(body);
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    ctx.strokeStyle = darken(ch.accent, 0.25);
    ctx.stroke(body);

    // 頭の上のつや
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    ctx.beginPath();
    ctx.ellipse(x - r * 0.3, cy - r * 0.5, r * 0.22, r * 0.12, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // 属性ごとの前面パーツ（体より手前にあるもの）
    drawFrontPart(ctx, ch, x, cy, r, t);

    // 顔：体の中心より少し下に置き、向いている向きへ少し寄せる
    drawFace(ctx, ch, x + look * r * 0.22, cy + r * 0.12, r);

    ctx.restore();
  }

  function bodyPath(ch, x, cy, r) {
    const p = new Path2D();
    if (ch.id === "water") {
      // しずく形：上がとがる
      p.moveTo(x, cy - r * 1.15);
      p.bezierCurveTo(x + r * 0.35, cy - r * 0.6, x + r * 0.95, cy - r * 0.1, x + r * 0.9, cy + r * 0.3);
      p.bezierCurveTo(x + r * 0.85, cy + r * 0.85, x - r * 0.85, cy + r * 0.85, x - r * 0.9, cy + r * 0.3);
      p.bezierCurveTo(x - r * 0.95, cy - r * 0.1, x - r * 0.35, cy - r * 0.6, x, cy - r * 1.15);
      p.closePath();
    } else if (ch.id === "wood") {
      // 切り株形：少し角ばった寸胴
      roundRect(p, x - r * 0.88, cy - r * 0.8, r * 1.76, r * 1.6, r * 0.38);
    } else if (ch.id === "dark") {
      // ふわふわ形：ふちを波打たせる
      const n = 14;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rr = r * (0.92 + (i % 2 === 0 ? 0.07 : -0.03));
        const px = x + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr * 0.92;
        if (i === 0) p.moveTo(px, py);
        else p.lineTo(px, py);
      }
      p.closePath();
    } else {
      // 火・光：まるい体（少しだけ横長）
      p.ellipse(x, cy, r * 0.92, r * 0.86, 0, 0, Math.PI * 2);
    }
    return p;
  }

  function drawBackPart(ctx, ch, x, cy, r, t) {
    if (ch.id === "fire") {
      // 頭のてっぺんでゆらめく炎
      const sway = Math.sin(t * 6) * r * 0.06;
      flame(ctx, x + sway, cy - r * 0.55, r * 0.55, r * 0.75, "#ffd34d", "#ff5a1f");
      flame(ctx, x - r * 0.35 + sway, cy - r * 0.5, r * 0.3, r * 0.45, "#ffe08a", "#ff7a2f");
      flame(ctx, x + r * 0.38 + sway, cy - r * 0.5, r * 0.28, r * 0.4, "#ffe08a", "#ff7a2f");
    } else if (ch.id === "light") {
      // 背中の後光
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
    } else if (ch.id === "dark") {
      // こうもりのような小さな羽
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
    }
  }

  function drawFrontPart(ctx, ch, x, cy, r, t) {
    if (ch.id === "water") {
      // 頭の横のひれ
      ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + s * r * 0.92, cy + r * 0.05, r * 0.14, r * 0.28, s * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      // 小さな泡
      ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      const rise = (t * 0.6) % 1;
      ctx.beginPath();
      ctx.arc(x + r * 0.75, cy - r * (0.5 + rise * 0.6), r * 0.1, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ch.id === "wood") {
      // 切り株の年輪（頭の上面）と、頭から生えた葉っぱ
      ctx.strokeStyle = "rgba(90, 60, 20, 0.35)";
      ctx.lineWidth = Math.max(1, r * 0.04);
      ctx.beginPath();
      ctx.ellipse(x, cy - r * 0.62, r * 0.55, r * 0.14, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(x, cy - r * 0.62, r * 0.28, r * 0.07, 0, 0, Math.PI * 2);
      ctx.stroke();
      const sway = Math.sin(t * 3) * 0.15;
      leaf(ctx, x + r * 0.05, cy - r * 0.7, r * 0.55, -0.6 + sway, "#a6e35b", "#4e9a2a");
      leaf(ctx, x + r * 0.05, cy - r * 0.7, r * 0.45, 0.7 + sway, "#8fd64a", "#4e9a2a");
    } else if (ch.id === "light") {
      // 頭の上の星かざり
      star(ctx, x, cy - r * 1.05, r * 0.36, r * 0.15, "#fff6c2", "#e0a800");
      // ほっぺのきらきら
      star(ctx, x + r * 0.72, cy - r * 0.35, r * 0.13, r * 0.05, "#ffffff", null);
    } else if (ch.id === "dark") {
      // 頭の小さな 2 本角
      ctx.fillStyle = "#3a2466";
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + s * r * 0.3, cy - r * 0.78);
        ctx.lineTo(x + s * r * 0.48, cy - r * 1.18);
        ctx.lineTo(x + s * r * 0.55, cy - r * 0.72);
        ctx.closePath();
        ctx.fill();
      }
    } else if (ch.id === "fire") {
      // おでこの小さな火の模様
      ctx.fillStyle = "rgba(255, 240, 180, 0.85)";
      ctx.beginPath();
      ctx.moveTo(x, cy - r * 0.55);
      ctx.quadraticCurveTo(x + r * 0.12, cy - r * 0.35, x, cy - r * 0.28);
      ctx.quadraticCurveTo(x - r * 0.12, cy - r * 0.35, x, cy - r * 0.55);
      ctx.fill();
    }
  }

  function drawFace(ctx, ch, x, y, r) {
    const eyeDx = r * 0.3;
    const eyeR = r * 0.13;
    // 目（闇は細めた目、それ以外は丸い目）
    for (const s of [-1, 1]) {
      const ex = x + s * eyeDx;
      if (ch.id === "dark") {
        ctx.fillStyle = "#ffe86b";
        ctx.beginPath();
        ctx.ellipse(ex, y, eyeR * 1.1, eyeR * 0.6, s * -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#1b1030";
        ctx.beginPath();
        ctx.ellipse(ex, y, eyeR * 0.3, eyeR * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = "#26222e";
        ctx.beginPath();
        ctx.ellipse(ex, y, eyeR, eyeR * 1.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(ex - eyeR * 0.35, y - eyeR * 0.45, eyeR * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // ほっぺ
    ctx.fillStyle = "rgba(255, 120, 140, 0.35)";
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(x + s * r * 0.52, y + r * 0.2, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // 口
    ctx.strokeStyle = "#26222e";
    ctx.lineWidth = Math.max(1.2, r * 0.05);
    ctx.lineCap = "round";
    ctx.beginPath();
    if (ch.id === "fire") {
      // 元気な口（開いた口）
      ctx.fillStyle = "#7a1f12";
      ctx.arc(x, y + r * 0.2, r * 0.12, 0, Math.PI);
      ctx.fill();
    } else if (ch.id === "dark") {
      // にやり
      ctx.moveTo(x - r * 0.15, y + r * 0.22);
      ctx.quadraticCurveTo(x + r * 0.02, y + r * 0.3, x + r * 0.18, y + r * 0.16);
      ctx.stroke();
    } else {
      ctx.arc(x, y + r * 0.14, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  }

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

  function roundRect(p, x, y, w, h, rad) {
    p.moveTo(x + rad, y);
    p.arcTo(x + w, y, x + w, y + h, rad);
    p.arcTo(x + w, y + h, x, y + h, rad);
    p.arcTo(x, y + h, x, y, rad);
    p.arcTo(x, y, x + w, y, rad);
    p.closePath();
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
    CHARACTERS,
    findCharacter,
    drawCharacter,
  });
})();
