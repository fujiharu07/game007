// ぷちはじき — 通常攻撃の見た目（技の動作・弾・地面から出るもの・当たったときの粒の種類）
//
// 35 体の通常攻撃は、キャラごとに normal.fx（見た目の名前）を 1 つずつ持ち、ここで fx ごとに描き分ける。
// 位置は sim の当たり判定に合わせる。battle.js（バトル画面）と tools/attack-sheet.html（見比べ用のシート）の両方から使う。
//
// 呼び出し側は、座標の写し方 v を渡す。
//   v.ctx   … 描く先の 2D コンテキスト
//   v.X(x), v.Y(y) … sim の座標 → 画面の座標
//   v.k     … sim の 1px が画面の何 px か
//   v.size  … キャラの描画上の幅（画面 px）
//   v.sd(dir) … sim の左右の向き → 画面の左右の向き（ゲストは左右を反転して描くため）
//   v.t     … 時刻（秒。揺れ・点滅に使う）
// ここでは sim の状態を書き換えない。乱数は見た目にだけ使ってよいが、ここでは使わない（シートが毎回同じ絵になるように）。
"use strict";

(() => {
  const P = window.PUCHI;
  const TAU = Math.PI * 2;

  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const fxOf = (id) => {
    const ch = id && P.findCharacter(id);
    return ch ? ch.normal.fx : "";
  };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  // ---- 小さな形の部品 ------------------------------------------------------
  function circle(c, x, y, r, fill) {
    c.fillStyle = fill;
    c.beginPath();
    c.arc(x, y, Math.max(0.5, r), 0, TAU);
    c.fill();
  }
  function glow(c, x, y, r, color, a = 1) {
    const g = c.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
    g.addColorStop(0, rgba(color, 0.9 * a));
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, Math.max(1, r), 0, TAU);
    c.fill();
  }
  function star(c, x, y, r, n, inner, rot, fill, stroke) {
    c.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i * Math.PI) / n;
      const rr = i % 2 === 0 ? r : r * inner;
      c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 1.5;
      c.stroke();
    }
  }
  // 炎のしずく形（先が dir の反対へ流れる）。ang は先の向き（ラジアン）
  function flame(c, x, y, r, ang, outer, inner) {
    for (const [col, s] of [[outer, 1], [inner, 0.55]]) {
      const rr = r * s;
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(x + Math.cos(ang) * rr * 2.2, y + Math.sin(ang) * rr * 2.2);
      c.arc(x, y, rr, ang + Math.PI / 2, ang - Math.PI / 2);
      c.closePath();
      c.fill();
    }
  }

  // ---- 技の動作（体の前に出すもの） ---------------------------------------------
  // f: 戦っているキャラ。ch: そのキャラの定義。S: BattleSim
  function drawAction(v, f, ch, S) {
    const a = f.action;
    if (!a || !a.normal) return;
    const c = v.ctx;
    const p = ch.normal.params || {};
    const fx = ch.normal.fx;
    const HW = S.BODY_W / 2;
    const R = ch.stats.attackRange;
    const d = v.sd(a.dir); // 画面の向き
    const k = clamp01(a.t / a.dur);
    const midY = v.Y(f.y - S.BODY_H * 0.55);
    const fx0 = v.X(f.x);
    const at = (along) => fx0 + d * along * v.k; // 体の中心から前へ along（sim px）の画面 x
    const s = v.size;
    c.save();
    c.lineCap = "round";
    c.lineJoin = "round";
    switch (fx) {
      case "flameFist": {
        // 炎の拳：前へ突き出る拳と、うしろへ流れる炎
        const ext = clamp01(a.t / (p.startup || 0.05));
        const x = at(HW + R * 0.55 * ext);
        const fade = 1 - clamp01((a.t - (p.startup || 0.05)) / 0.15);
        c.globalAlpha = fade;
        for (let i = 0; i < 3; i++) flame(c, x - d * (8 + i * 7) * v.k, midY + (i - 1) * 5 * v.k, s * (0.16 - i * 0.03), d > 0 ? Math.PI : 0, "#ff7a2a", "#ffe066");
        circle(c, x, midY, s * 0.2, "#ff9a4a");
        c.strokeStyle = "#a8341a";
        c.lineWidth = 2;
        c.stroke();
        for (let i = 0; i < 3; i++) {
          c.beginPath();
          c.moveTo(x + d * s * 0.08, midY + (i - 1) * s * 0.08);
          c.lineTo(x + d * s * 0.18, midY + (i - 1) * s * 0.08);
          c.stroke();
        }
        break;
      }
      case "pumpkinHead": {
        // かぼちゃずつき：ためている間は後ろへ反る線、出たら前に重い衝撃の星形
        const su = p.startup || 0.2;
        if (a.t < su) {
          c.strokeStyle = rgba("#ffd54a", 0.8);
          c.lineWidth = Math.max(2, s * 0.06);
          for (let i = 0; i < 3; i++) {
            c.beginPath();
            c.arc(fx0, midY, s * (0.6 + i * 0.12), d > 0 ? Math.PI * 0.75 : -Math.PI * 0.25, d > 0 ? Math.PI * 1.25 : Math.PI * 0.25);
            c.stroke();
          }
        } else {
          const u = clamp01((a.t - su) / 0.18);
          c.globalAlpha = 1 - u;
          const x = at(HW + R * 0.6);
          star(c, x, midY, s * (0.35 + u * 0.2), 7, 0.45, 0.3, "#ff9a2a", "#4e2a80");
          star(c, x, midY, s * (0.18 + u * 0.1), 7, 0.45, 0.3, "#ffe680");
        }
        break;
      }
      case "jaws": {
        // サメのあご：上下の歯が前で閉じる。かむたびに開き直す
        const gap = p.gap || 0.31;
        const u = clamp01(((a.t - (p.startup || 0.08) + gap) % gap) / 0.12);
        const open = 1 - u;
        const x = at(HW + R * 0.55);
        const w = s * 0.42;
        for (const sy of [-1, 1]) {
          const y = midY + sy * (4 + open * s * 0.35) * 1;
          c.fillStyle = "#2a5a80";
          c.beginPath();
          c.ellipse(x, y, w, s * 0.1, 0, sy < 0 ? Math.PI : 0, sy < 0 ? TAU : Math.PI);
          c.fill();
          c.fillStyle = "#ffffff";
          for (let i = 0; i < 5; i++) {
            const tx = x - w * 0.8 + (i * w * 1.6) / 4;
            c.beginPath();
            c.moveTo(tx - s * 0.06, y);
            c.lineTo(tx + s * 0.06, y);
            c.lineTo(tx, y - sy * s * 0.13);
            c.closePath();
            c.fill();
          }
        }
        break;
      }
      case "catScratch": {
        // 黒ねこ：細く速い 3 本の引っかき。1 回ごとに向きを変える
        const gap = p.gap || 0.18;
        const u = clamp01(((a.t - (p.startup || 0.05) + gap) % gap) / gap);
        const flip = a.hi % 2 === 0 ? 1 : -1;
        const x = at(HW + R * 0.5);
        c.strokeStyle = rgba("#7affc8", 0.95 * (1 - u));
        c.lineWidth = Math.max(1.5, s * 0.045);
        for (let i = -1; i <= 1; i++) {
          c.beginPath();
          c.moveTo(x - s * 0.3 * flip + i * s * 0.1, midY - s * 0.32);
          c.quadraticCurveTo(x + i * s * 0.1 + d * s * 0.12, midY, x + s * 0.3 * flip + i * s * 0.1, midY + s * 0.32);
          c.stroke();
        }
        c.strokeStyle = rgba("#d83a5a", 0.7 * (1 - u));
        c.lineWidth = 1;
        c.stroke();
        break;
      }
      case "matchSword":
      case "shadowCrescent": {
        // 振る技：体を中心にした弧。マッチは上から前へ振り下ろす火の弧、ヨルモフは下から上への三日月
        const down = fx === "matchSword";
        const su = p.startup || 0.1;
        const u = clamp01(a.t / (su + 0.08));
        const fade = 1 - clamp01((a.t - su - 0.05) / 0.2);
        const rr = (HW + R) * v.k;
        const from = down ? -Math.PI * 0.62 : Math.PI * 0.35;
        const to = down ? Math.PI * 0.15 : -Math.PI * 0.55;
        const cur = from + (to - from) * u;
        const cy = down ? midY : midY + s * 0.1;
        const toScreen = (ang) => (d > 0 ? ang : Math.PI - ang);
        c.globalAlpha = fade;
        c.lineWidth = Math.max(4, s * (down ? 0.22 : 0.28));
        c.strokeStyle = down ? rgba("#ff7a2a", 0.85) : rgba("#4b2f8f", 0.85);
        c.beginPath();
        c.arc(fx0, cy, rr, toScreen(from), toScreen(cur), (d > 0) !== down ? true : false);
        c.stroke();
        c.lineWidth = Math.max(1.5, s * 0.07);
        c.strokeStyle = down ? "#ffe680" : "#d8c8ff";
        c.stroke();
        const tipX = fx0 + Math.cos(toScreen(cur)) * rr;
        const tipY = cy + Math.sin(toScreen(cur)) * rr;
        if (down) flame(c, tipX, tipY, s * 0.14, toScreen(cur) - d * Math.PI / 2, "#ff5a2a", "#ffe066");
        else star(c, tipX, tipY, s * 0.14, 4, 0.35, 0, "#ffffff");
        break;
      }
      case "sparkBeam":
      case "owlGaze": {
        const su = p.startup ?? 0.03;
        const x0 = at(HW * 0.6);
        const x1 = at(HW * 0.6 + a.len);
        if (fx === "owlGaze" && a.t < su) {
          // ためる間：両目が光る
          const g = a.t / su;
          for (const ey of [-1, 1]) glow(c, fx0 + d * s * 0.12, midY - s * 0.08 + ey * 0, s * (0.15 + 0.2 * g), "#c08aff", 1);
          for (const ex of [-1, 1]) circle(c, fx0 + ex * s * 0.16 + d * s * 0.05, midY - s * 0.12, s * 0.08 * g + 1, "#ffffff");
          break;
        }
        const u = clamp01((a.t - su) / 0.12);
        c.globalAlpha = 1 - u;
        if (fx === "sparkBeam") {
          c.strokeStyle = rgba("#ffe066", 0.6);
          c.lineWidth = Math.max(4, 9 * v.k);
          c.beginPath();
          c.moveTo(x0, midY);
          c.lineTo(x1, midY);
          c.stroke();
          c.strokeStyle = "#fffbe0";
          c.lineWidth = Math.max(1.5, 3 * v.k);
          c.stroke();
          star(c, x1, midY, s * 0.26, 4, 0.3, v.t * 6, "#fff6a0");
          star(c, x0 + (x1 - x0) * 0.5, midY, s * 0.12, 4, 0.3, 0.8, "#ffffff");
        } else {
          // 2 本の闇の光線：外側が紫、芯が黒っぽい
          for (const off of [-0.22, 0.22]) {
            const y = midY + off * s;
            c.strokeStyle = rgba("#a070ff", 0.55);
            c.lineWidth = Math.max(4, 8 * v.k);
            c.beginPath();
            c.moveTo(x0, y);
            c.lineTo(x1, y);
            c.stroke();
            c.strokeStyle = "#2a1550";
            c.lineWidth = Math.max(1.5, 3 * v.k);
            c.stroke();
          }
          circle(c, x1, midY, s * 0.16, rgba("#a070ff", 0.6));
        }
        break;
      }
      case "tentacle": {
        // クラゲの触手：しなる曲線。のびきると先がぴりっと光る
        const su = p.startup || 0.14;
        const ext = a.t < su ? (a.t / su) * 0.85 : 1 - clamp01((a.t - su - 0.06) / 0.2) * 0.8;
        const y = v.Y(f.y - S.BODY_H * (p.yAt ?? 0.45));
        const x0 = at(HW * 0.5);
        const x1 = at(HW + R * ext);
        const sway = Math.sin(a.t * 30) * s * 0.18;
        c.strokeStyle = rgba("#a8dcff", 0.9);
        c.lineWidth = Math.max(3, s * 0.13);
        c.beginPath();
        c.moveTo(x0, y);
        c.bezierCurveTo(x0 + (x1 - x0) * 0.35, y - s * 0.45, x0 + (x1 - x0) * 0.65, y + s * 0.35 + sway, x1, y);
        c.stroke();
        c.strokeStyle = rgba("#5a8fd6", 0.9);
        c.lineWidth = Math.max(1, s * 0.04);
        c.stroke();
        if (a.t >= su && a.t < su + 0.12) {
          c.strokeStyle = "#fff27a";
          c.lineWidth = 2;
          for (let i = 0; i < 4; i++) {
            const an = i * 1.6 + a.t * 40;
            c.beginPath();
            c.moveTo(x1, y);
            c.lineTo(x1 + Math.cos(an) * s * 0.3, y + Math.sin(an) * s * 0.3);
            c.stroke();
          }
        }
        break;
      }
      case "frogTongue": {
        // かえるの舌：まっすぐのびて、先が丸い
        const out = p.out || 0.13;
        const back = p.back || 0.2;
        const ext = a.t < out ? a.t / out : 1 - clamp01((a.t - out) / back);
        const y = midY + s * 0.12;
        const x0 = at(HW * 0.5);
        const x1 = at(HW + R * ext);
        c.strokeStyle = "#ff7aa0";
        c.lineWidth = Math.max(3, s * 0.14);
        c.beginPath();
        c.moveTo(x0, y);
        c.lineTo(x1, y);
        c.stroke();
        circle(c, x1, y, s * 0.13, "#ff5a88");
        circle(c, x1 - d * s * 0.03, y - s * 0.04, s * 0.04, "#ffd0dc");
        break;
      }
      case "cactusSpin": {
        // サボテンの回転：体のまわりをとげの輪が回る
        const rr = (HW + R) * v.k;
        const fade = 1 - clamp01((a.t - a.dur + 0.12) / 0.12);
        c.globalAlpha = fade;
        c.strokeStyle = rgba("#5fb85a", 0.5);
        c.lineWidth = Math.max(2, s * 0.08);
        c.beginPath();
        c.arc(fx0, v.Y(f.y - S.BODY_H / 2), rr * 0.8, 0, TAU);
        c.stroke();
        for (let i = 0; i < 8; i++) {
          const an = a.t * 22 * d + (i * TAU) / 8;
          const cx = fx0 + Math.cos(an) * rr * 0.8;
          const cy = v.Y(f.y - S.BODY_H / 2) + Math.sin(an) * rr * 0.8;
          c.fillStyle = i % 2 ? "#2f7a33" : "#e8f5c8";
          c.beginPath();
          c.moveTo(cx + Math.cos(an) * s * 0.2, cy + Math.sin(an) * s * 0.2);
          c.lineTo(cx + Math.cos(an + 1.6) * s * 0.06, cy + Math.sin(an + 1.6) * s * 0.06);
          c.lineTo(cx + Math.cos(an - 1.6) * s * 0.06, cy + Math.sin(an - 1.6) * s * 0.06);
          c.closePath();
          c.fill();
        }
        break;
      }
      case "squirrelHop": {
        // リスの跳びかかり：後ろに弧の残像、前に大きな前歯
        c.strokeStyle = rgba("#a8c86a", 0.6);
        c.lineWidth = Math.max(2, s * 0.07);
        for (let i = 1; i <= 3; i++) {
          c.beginPath();
          c.arc(fx0 - d * i * s * 0.25, midY + i * s * 0.08, s * 0.3, 0, TAU);
          c.globalAlpha = 0.5 / i;
          c.stroke();
        }
        c.globalAlpha = 1;
        const x = at(HW + 6);
        c.fillStyle = "#fffbe8";
        c.strokeStyle = "#5e7a2a";
        c.lineWidth = 1.5;
        for (const o of [-1, 1]) {
          c.beginPath();
          c.rect(x + o * s * 0.05 - s * 0.045, midY, s * 0.09, s * 0.16);
          c.fill();
          c.stroke();
        }
        break;
      }
      case "hornThrust": {
        // かぶと虫の角：前へ鋭く伸びるくさびと、後ろへ流れる速さの線
        const go = a.go || 0.14;
        const ext = clamp01(a.t / go);
        const fade = 1 - clamp01((a.t - go) / 0.16);
        c.globalAlpha = fade;
        const x0 = at(HW * 0.6);
        const x1 = at(HW + R * (0.5 + 0.5 * ext));
        c.fillStyle = "#3a3a2a";
        c.beginPath();
        c.moveTo(x0, midY - s * 0.14);
        c.lineTo(x1, midY - s * 0.02);
        c.lineTo(x0, midY + s * 0.1);
        c.closePath();
        c.fill();
        c.strokeStyle = "#d8ffb0";
        c.lineWidth = 1.5;
        c.stroke();
        c.strokeStyle = rgba("#ffffff", 0.7);
        for (let i = 0; i < 4; i++) {
          const y = midY + (i - 1.5) * s * 0.2;
          c.beginPath();
          c.moveTo(fx0 - d * s * 0.4, y);
          c.lineTo(fx0 - d * s * (0.9 + i * 0.1), y);
          c.stroke();
        }
        break;
      }
      case "bulbFlash": {
        // 電球の閃光：前へ広がる扇。中心から放射の線
        const su = p.startup || 0.1;
        if (a.t < su) {
          glow(c, fx0, v.Y(f.y - S.BODY_H * 0.8), s * (0.3 + 0.5 * (a.t / su)), "#fff3a6");
          break;
        }
        const u = clamp01((a.t - su) / 0.16);
        const len = (HW * 2 + a.len) * v.k;
        const half = (p.cone || 28) * (Math.PI / 180);
        const base = d > 0 ? 0 : Math.PI;
        const g = c.createRadialGradient(fx0, midY, 0, fx0, midY, len);
        g.addColorStop(0, rgba("#ffffff", 0.95 * (1 - u)));
        g.addColorStop(0.5, rgba("#fff3a6", 0.6 * (1 - u)));
        g.addColorStop(1, rgba("#ffd000", 0));
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(fx0, midY);
        c.arc(fx0, midY, len, base - half, base + half);
        c.closePath();
        c.fill();
        c.strokeStyle = rgba("#ffffff", 0.8 * (1 - u));
        c.lineWidth = 2;
        for (let i = -2; i <= 2; i++) {
          const an = base + (i * half) / 2.5;
          c.beginPath();
          c.moveTo(fx0 + Math.cos(an) * len * 0.2, midY + Math.sin(an) * len * 0.2);
          c.lineTo(fx0 + Math.cos(an) * len * (0.7 + u * 0.3), midY + Math.sin(an) * len * (0.7 + u * 0.3));
          c.stroke();
        }
        break;
      }
      case "grillSlam": {
        // 火ばちの網：振り上げて、前の地面へたたきつける（赤く焼けた格子）
        const su = p.startup || 0.2;
        const u = clamp01(a.t / su);
        const gx = at(HW + 14);
        const gy = v.Y(f.y) - (1 - u) * s * 0.9;
        const w = s * 0.5;
        c.save();
        c.translate(gx, gy);
        c.rotate(d * (1 - u) * -0.9);
        c.fillStyle = rgba("#3a1a10", 0.85);
        c.fillRect(-w / 2, -w * 0.25, w, w * 0.25);
        c.strokeStyle = a.t >= su ? "#ffcf3a" : "#ff6a2a";
        c.lineWidth = 2;
        for (let i = 0; i <= 4; i++) {
          c.beginPath();
          c.moveTo(-w / 2 + (i * w) / 4, -w * 0.25);
          c.lineTo(-w / 2 + (i * w) / 4, 0);
          c.stroke();
        }
        c.restore();
        if (a.t >= su) {
          c.globalAlpha = 1 - clamp01((a.t - su) / 0.2);
          glow(c, gx, v.Y(f.y), s * 0.7, "#ff8a2a");
        }
        break;
      }
      case "chiliSeed": {
        // 連射の口もと：撃つたびに小さく光る
        const gap = p.gap || 0.1;
        const u = (a.t % gap) / gap;
        glow(c, at(HW + 4), midY, s * 0.25 * (1 - u), "#ff4a3a");
        break;
      }
      case "icicle":
        glow(c, fx0, v.Y(f.y - S.BODY_H - 10), s * 0.4 * (1 - k), "#d8f4ff");
        star(c, fx0, v.Y(f.y - S.BODY_H - 10), s * 0.18 * (1 - k), 6, 0.4, 0, "#ffffff");
        break;
      case "moonShard":
        glow(c, fx0, v.Y(f.y - S.BODY_H - 10), s * 0.45 * (1 - k), "#ffe9a0");
        break;
      case "spout":
      case "bloom":
        glow(c, at(HW), v.Y(f.y - 6), s * 0.35 * (1 - k), fx === "spout" ? "#5aa8ff" : "#ff9fc8");
        break;
      case "hitodama":
        glow(c, fx0, midY, s * 0.6 * (1 - k), "#9ad8ff");
        break;
      default:
        // 弾を投げる・撃つだけの技：手もとが少し光る
        glow(c, at(HW + 4), midY, s * 0.22 * (1 - k), ch.color);
    }
    c.restore();
  }

  // ---- 弾 -----------------------------------------------------------------
  const SPLIT_COLORS = ["#ff5a7a", "#6aff9a", "#6ab8ff"];

  function drawProjectile(v, pr, S, owner) {
    const c = v.ctx;
    const fx = fxOf(pr.cid);
    const x = v.X(pr.x);
    const y = v.Y(pr.y);
    const k = v.k;
    const r = Math.max(3, pr.radius * k);
    const d = v.sd(Math.sign(pr.vx || pr.dir || 1) || 1);
    c.save();
    c.lineCap = "round";
    switch (pr.kind) {
      case "shot":
        if (fx === "leafShuriken") {
          // 笹の葉の手裏剣：4 枚の葉が回る
          c.translate(x, y);
          c.rotate(v.t * 22);
          for (let i = 0; i < 4; i++) {
            c.rotate(Math.PI / 2);
            c.fillStyle = i % 2 ? "#8ab83a" : "#c8e06a";
            c.beginPath();
            c.ellipse(r * 0.9, 0, r * 0.95, r * 0.32, 0, 0, TAU);
            c.fill();
          }
          circle(c, 0, 0, r * 0.25, "#4a5a1a");
        } else {
          // 水のしずく：進む向きに丸い頭、後ろがとがる
          c.translate(x, y);
          c.scale(d, 1);
          const g = c.createRadialGradient(r * 0.2, -r * 0.3, r * 0.1, 0, 0, r * 1.2);
          g.addColorStop(0, "#ffffff");
          g.addColorStop(0.4, "#7ad4ff");
          g.addColorStop(1, "#1f78c4");
          c.fillStyle = g;
          c.beginPath();
          c.moveTo(-r * 2.2, 0);
          c.quadraticCurveTo(-r * 0.6, -r * 1.05, r * 0.2, -r);
          c.arc(r * 0.2, 0, r, -Math.PI / 2, Math.PI / 2);
          c.quadraticCurveTo(-r * 0.6, r * 1.05, -r * 2.2, 0);
          c.fill();
        }
        break;
      case "wave":
        if (fx === "lightning") {
          // 稲妻：進む向きにとがった折れ線の矢
          c.translate(x, y);
          c.scale(d, 1);
          c.fillStyle = "#fff27a";
          c.strokeStyle = "#c8a020";
          c.lineWidth = 1.5;
          c.beginPath();
          const z = r * 1.3;
          c.moveTo(z * 1.6, 0);
          c.lineTo(-z * 0.2, -z * 0.9);
          c.lineTo(-z * 0.1, -z * 0.2);
          c.lineTo(-z * 1.6, -z * 0.4);
          c.lineTo(z * 0.2, z * 0.9);
          c.lineTo(z * 0.1, z * 0.2);
          c.closePath();
          c.fill();
          c.stroke();
          glow(c, 0, 0, z * 2, "#fff6a0", 0.6);
        } else {
          // ろうそくの火：ゆらめく炎のしずく（先は上）
          const fl = 1 + Math.sin(v.t * 30 + pr.id) * 0.12;
          glow(c, x, y, r * 2.4, "#ffb04a", 0.5);
          flame(c, x, y, r * 0.85 * fl, -Math.PI / 2 - d * 0.5, "#ff8a2a", "#fff2b0");
        }
        break;
      case "spray": {
        // 火の粉：飛ぶほど小さく、赤くなる
        const u = clamp01(pr.travel / pr.maxDist);
        circle(c, x, y, r * (1.2 - u * 0.7), u < 0.5 ? "#ffd04a" : "#ff6a2a");
        circle(c, x, y, r * (0.5 - u * 0.3), "#fffbe0");
        break;
      }
      case "bullet":
        // 唐辛子の種（赤いさや）：細長く、緑のへたつき
        c.translate(x, y);
        c.scale(d, 1);
        c.fillStyle = "#ff3a2a";
        c.beginPath();
        c.ellipse(0, 0, r * 1.6, r * 0.7, 0, 0, TAU);
        c.fill();
        c.fillStyle = "#3a9a2a";
        c.fillRect(-r * 1.9, -r * 0.4, r * 0.5, r * 0.8);
        c.strokeStyle = rgba("#ff8a4a", 0.6);
        c.lineWidth = r * 0.8;
        c.beginPath();
        c.moveTo(-r * 2.2, 0);
        c.lineTo(-r * 5, 0);
        c.stroke();
        break;
      case "lob":
        if (fx === "acorn") {
          const ar = Math.max(5, 9 * k);
          c.translate(x, y);
          c.rotate(v.t * 8 * d);
          c.fillStyle = "#a0662e";
          c.beginPath();
          c.ellipse(0, ar * 0.2, ar * 0.8, ar, 0, 0, TAU);
          c.fill();
          c.fillStyle = "#5c3a1a";
          c.beginPath();
          c.ellipse(0, -ar * 0.55, ar * 0.95, ar * 0.45, 0, 0, TAU);
          c.fill();
        } else {
          // 溶岩のかたまり：ごつごつの黒い石に、赤く光るひび
          const ar = Math.max(6, 12 * k);
          glow(c, x, y, ar * 2.2, "#ff5a1a", 0.6);
          c.translate(x, y);
          c.rotate(v.t * 4);
          c.fillStyle = "#4a2418";
          c.beginPath();
          for (let i = 0; i < 7; i++) {
            const an = (i * TAU) / 7;
            const rr = ar * (0.8 + ((i * 5) % 3) * 0.12);
            c.lineTo(Math.cos(an) * rr, Math.sin(an) * rr);
          }
          c.closePath();
          c.fill();
          c.strokeStyle = "#ffb03a";
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(-ar * 0.5, -ar * 0.2);
          c.lineTo(0, ar * 0.1);
          c.lineTo(ar * 0.4, -ar * 0.4);
          c.moveTo(0, ar * 0.1);
          c.lineTo(ar * 0.1, ar * 0.6);
          c.stroke();
        }
        break;
      case "drop": {
        // 落ちる前は、落ちる所に印（つららは影と氷の割れ目、月は星の輪）
        // 斜めに落ちるものは、ねらった高さ（aimY）で tx を通り、そのまま地面まで進んだ所に着く
        const landX = pr.slant && pr.aimY > pr.top ? pr.tx + pr.dir * pr.slant * ((pr.gy - pr.aimY) / (pr.aimY - pr.top)) : pr.tx;
        const gx = v.X(landX);
        const gy = v.Y(pr.gy);
        const wait = pr.t < pr.delay;
        const pulse = 0.5 + 0.5 * Math.sin(v.t * 20);
        if (fx === "icicle") {
          c.fillStyle = rgba("#5aaed8", 0.35 + 0.2 * pulse);
          c.beginPath();
          c.ellipse(gx, gy, 16 * k + 4, 4 * k + 2, 0, 0, TAU);
          c.fill();
          // 天井側の生えぎわ
          c.translate(x, y);
          const h = Math.max(14, 34 * k);
          const w = Math.max(5, 10 * k);
          c.fillStyle = "#e8f8ff";
          c.strokeStyle = "#5aaed8";
          c.lineWidth = 1.5;
          c.beginPath();
          c.moveTo(-w, -h * 0.5);
          c.lineTo(w, -h * 0.5);
          c.lineTo(0, h * 0.6);
          c.closePath();
          c.fill();
          c.stroke();
          c.fillStyle = "rgba(255,255,255,0.8)";
          c.fillRect(-w * 0.4, -h * 0.4, w * 0.3, h * 0.6);
          if (wait) {
            c.globalAlpha = 0.6;
            c.strokeStyle = "#ffffff";
            c.beginPath();
            c.moveTo(-w * 2, -h * 0.5);
            c.lineTo(w * 2, -h * 0.5);
            c.stroke();
          }
        } else {
          c.strokeStyle = rgba("#ffe9a0", 0.4 + 0.4 * pulse);
          c.setLineDash([3, 4]);
          c.lineWidth = 1.5;
          c.beginPath();
          c.ellipse(gx, gy, 22 * k + 4, 6 * k + 2, 0, 0, TAU);
          c.stroke();
          c.setLineDash([]);
          // 三日月のかけら：光る三日月が回りながら斜めに落ちる
          const mr = Math.max(7, 16 * k);
          glow(c, x, y, mr * 2, "#fff2a8", 0.7);
          c.translate(x, y);
          c.rotate(v.t * 5 * d);
          c.fillStyle = "#ffe9a0";
          c.beginPath();
          c.arc(0, 0, mr, 0.4, TAU - 0.4);
          c.arc(mr * 0.45, 0, mr * 0.75, TAU - 0.9, 0.9, true);
          c.closePath();
          c.fill();
          // 落ちてくる線（斜め）
          if (!wait) {
            c.rotate(-v.t * 5 * d);
            c.strokeStyle = rgba("#ffe9a0", 0.5);
            c.lineWidth = 2;
            c.beginPath();
            c.moveTo(0, 0);
            c.lineTo(-d * mr * 1.5, -mr * 3);
            c.stroke();
          }
        }
        break;
      }
      case "float": {
        // あわ：大きくて透ける泡。ふるふる揺れる。割れる間際は点滅
        const wob = 1 + Math.sin(v.t * 14 + pr.id) * 0.06;
        const near = pr.life - pr.t < 0.25 && Math.floor(v.t * 20) % 2 === 0;
        c.translate(x, y);
        c.scale(wob, 2 - wob);
        c.fillStyle = rgba("#bff4ff", near ? 0.45 : 0.25);
        c.strokeStyle = rgba("#ffffff", 0.9);
        c.lineWidth = 2;
        c.beginPath();
        c.arc(0, 0, r, 0, TAU);
        c.fill();
        c.stroke();
        c.strokeStyle = rgba("#ff9adf", 0.5);
        c.beginPath();
        c.arc(0, 0, r * 0.82, 0.3, 1.6);
        c.stroke();
        circle(c, -r * 0.4, -r * 0.4, r * 0.18, "rgba(255,255,255,0.9)");
        break;
      }
      case "cloud": {
        // 胞子の雲：もこもこの粒と、こぼれる胞子
        const fade = clamp01((pr.life - pr.t) / 0.3);
        c.globalAlpha = fade;
        const parts = [[0, 0, 1], [-0.6, 0.15, 0.7], [0.6, 0.12, 0.72], [-0.25, -0.4, 0.62], [0.3, -0.35, 0.6]];
        for (const [ox, oy, s] of parts) circle(c, x + ox * r, y + oy * r, r * 0.6 * s, rgba("#e8dcb0", 0.85));
        for (const [ox, oy, s] of parts) circle(c, x + ox * r - r * 0.1, y + oy * r - r * 0.12, r * 0.3 * s, rgba("#fff8e0", 0.7));
        for (let i = 0; i < 6; i++) {
          const an = i * 1.1 + v.t * 2;
          circle(c, x + Math.cos(an) * r * 0.9, y + r * 0.4 + ((v.t * 30 + i * 9) % (r * 1.2)), 1.8, "#4fae4a");
        }
        break;
      }
      case "homing": {
        // ほたる：小さな体と、光るおしり。羽がはばたく
        glow(c, x - d * r * 0.6, y + r * 0.2, r * 2.6, "#d8ff6a", 0.9);
        circle(c, x - d * r * 0.6, y + r * 0.2, r * 0.6, "#f6ff9a");
        c.fillStyle = "#4a4a2a";
        c.beginPath();
        c.ellipse(x + d * r * 0.3, y, r * 0.6, r * 0.4, 0, 0, TAU);
        c.fill();
        const flap = Math.abs(Math.sin(v.t * 40)) * r * 0.8;
        c.fillStyle = rgba("#ffffff", 0.7);
        c.beginPath();
        c.ellipse(x, y - r * 0.4, r * 0.5, flap * 0.6 + 1, 0, 0, TAU);
        c.fill();
        break;
      }
      case "bounce": {
        // お日さま玉：回る光の筋と、にこにこ顔
        const br = Math.max(6, pr.radius * k);
        c.translate(x, y);
        c.rotate(v.t * 6 * d);
        star(c, 0, 0, br * 1.55, 8, 0.65, 0, "#ffb02e");
        circle(c, 0, 0, br, "#ffd84a");
        c.rotate(-v.t * 6 * d);
        circle(c, -br * 0.3, -br * 0.1, br * 0.1, "#7a4a00");
        circle(c, br * 0.3, -br * 0.1, br * 0.1, "#7a4a00");
        c.strokeStyle = "#7a4a00";
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(0, br * 0.1, br * 0.35, 0.3, Math.PI - 0.3);
        c.stroke();
        break;
      }
      case "boomer":
        if (pr.tether) {
          // ヨーヨー：本人の手もとから糸を引く、うずまき模様の玉
          if (owner) {
            c.strokeStyle = rgba("#ffffff", 0.75);
            c.lineWidth = 1;
            c.beginPath();
            c.moveTo(v.X(owner.x), v.Y(owner.y - S.BODY_H * 0.55));
            c.lineTo(x, y);
            c.stroke();
          }
          c.translate(x, y);
          c.rotate(v.t * 25 * d);
          circle(c, 0, 0, r, "#5a3a6a");
          c.strokeStyle = "#ff6ab0";
          c.lineWidth = 1.5;
          c.beginPath();
          for (let i = 0; i < 20; i++) {
            const an = i * 0.6;
            c.lineTo(Math.cos(an) * r * (i / 20), Math.sin(an) * r * (i / 20));
          }
          c.stroke();
        } else {
          // 天使の輪：金色の輪が回りながら飛ぶ（斜めの楕円）
          c.translate(x, y);
          const sq = 0.35 + 0.25 * Math.abs(Math.sin(v.t * 10));
          glow(c, 0, 0, r * 2, "#fff2a0", 0.6);
          c.strokeStyle = "#ffd84a";
          c.lineWidth = Math.max(3, r * 0.45);
          c.beginPath();
          c.ellipse(0, 0, r * 1.2, r * 1.2 * sq, -0.3 * d, 0, TAU);
          c.stroke();
          c.strokeStyle = "#fffbe0";
          c.lineWidth = 1.5;
          c.stroke();
        }
        break;
      case "split":
        // 分かれる前：白い宝石形と、虹色のきらめき
        c.translate(x, y);
        c.rotate(v.t * 12);
        star(c, 0, 0, r * 1.6, 4, 0.45, 0, "#ffffff", "#d4a42a");
        for (let i = 0; i < 3; i++) circle(c, Math.cos(i * 2.1) * r * 1.3, Math.sin(i * 2.1) * r * 1.3, 2, SPLIT_COLORS[i]);
        break;
      case "splitlet": {
        // 分かれた光：色ごとの細い光の筋
        const col = SPLIT_COLORS[pr.slot % 3];
        const ang = Math.atan2(pr.vy, v.sd(1) * pr.vx);
        c.translate(x, y);
        c.rotate(ang);
        c.strokeStyle = rgba(col, 0.5);
        c.lineWidth = r * 1.4;
        c.beginPath();
        c.moveTo(-r * 4, 0);
        c.lineTo(r, 0);
        c.stroke();
        c.strokeStyle = "#ffffff";
        c.lineWidth = 2;
        c.stroke();
        break;
      }
      case "orbit": {
        // ひとだま：青白い炎。しっぽは回る向きと逆へ流れる
        const tailAng = pr.a0 + pr.w * pr.t + (pr.w > 0 ? -1 : 1) * (Math.PI / 2) * v.sd(1);
        glow(c, x, y, r * 2.4, "#9ad8ff", 0.6);
        flame(c, x, y, r * 0.9, Math.atan2(Math.sin(tailAng), v.sd(1) * Math.cos(tailAng)), "#b0e0ff", "#ffffff");
        break;
      }
      case "quake": {
        // 熱波：地面を這う赤い弧が重なる
        c.globalAlpha = 1 - clamp01(pr.travel / pr.maxDist) * 0.6;
        for (let i = 0; i < 3; i++) {
          const h = (pr.radius - i * 6) * k;
          c.strokeStyle = i === 0 ? "#ff5a1a" : i === 1 ? "#ffa03a" : "#ffe066";
          c.lineWidth = Math.max(2, 4 * k);
          c.beginPath();
          c.ellipse(x - d * i * 6 * k, y, Math.max(3, 10 * k), Math.max(3, h), 0, Math.PI, TAU);
          c.stroke();
        }
        break;
      }
      default:
        circle(c, x, y, r, "#ffffff");
    }
    c.restore();
  }

  // ---- 地面から出るもの（erupt） ------------------------------------------------
  function drawZone(v, z) {
    if (z.kind !== "erupt") return false;
    const c = v.ctx;
    const fx = fxOf(z.cid);
    const x = v.X(z.x);
    const gy = v.Y(z.y);
    const w = z.w * v.k;
    const pre = z.t < z.delay;
    c.save();
    if (fx === "spout") {
      if (pre) {
        // 噴き出す前：地面のさざ波
        const u = z.t / z.delay;
        c.strokeStyle = rgba("#5aa8ff", 0.8);
        c.lineWidth = 2;
        for (let i = 0; i < 2; i++) {
          c.beginPath();
          c.ellipse(x, gy, w * (0.3 + u * 0.4 + i * 0.25), 4 * v.k + 1, 0, 0, TAU);
          c.stroke();
        }
      } else {
        const u = clamp01((z.t - z.delay) / 0.12);
        const fade = clamp01((z.life - z.t) / 0.25);
        const h = z.h * v.k * u;
        c.globalAlpha = fade;
        const g = c.createLinearGradient(0, gy - h, 0, gy);
        g.addColorStop(0, rgba("#e0f4ff", 0.9));
        g.addColorStop(1, rgba("#3d7fd6", 0.85));
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(x - w * 0.5, gy);
        c.lineTo(x - w * 0.35, gy - h);
        c.lineTo(x + w * 0.35, gy - h);
        c.lineTo(x + w * 0.5, gy);
        c.closePath();
        c.fill();
        // 上でしぶきが広がる
        for (let i = 0; i < 5; i++) circle(c, x + (i - 2) * w * 0.25, gy - h - Math.abs(i - 2) * -3 - 6, w * 0.16, rgba("#ffffff", 0.85));
      }
    } else {
      // 花：つぼみが出て、ぱっと開く（花びら 5 枚）
      const grow = pre ? z.t / z.delay : 1;
      const open = pre ? 0 : clamp01((z.t - z.delay) / 0.1);
      const fade = clamp01((z.life - z.t) / 0.25);
      c.globalAlpha = fade;
      const stem = z.h * v.k * (0.4 + 0.6 * open) * grow;
      c.strokeStyle = "#4e9a2a";
      c.lineWidth = Math.max(2, 4 * v.k);
      c.beginPath();
      c.moveTo(x, gy);
      c.lineTo(x, gy - stem);
      c.stroke();
      const pr = w * 0.45 * (0.3 + 0.7 * open);
      for (let i = 0; i < 5; i++) {
        const an = (i * TAU) / 5 - Math.PI / 2 + v.t * 2;
        c.fillStyle = i % 2 ? "#ff9fc8" : "#ffd0e4";
        c.beginPath();
        c.ellipse(x + Math.cos(an) * pr * 0.6, gy - stem + Math.sin(an) * pr * 0.6, pr * 0.55, pr * 0.3, an, 0, TAU);
        c.fill();
      }
      circle(c, x, gy - stem, pr * 0.3 + 2, "#ffe066");
    }
    c.restore();
    return true;
  }

  // ---- 当たったときの粒 ----------------------------------------------------------
  // fx ごとの、粒の色 2 つと形（battle.js の drawFx が描く形の名前）
  const HIT_STYLE = {
    flameFist: ["#ff7a2a", "#ffe066", "ember"],
    candleFlame: ["#ffb04a", "#fff2b0", "ember"],
    magma: ["#ff5a1a", "#4a2418", "rock"],
    grillSlam: ["#ff6a2a", "#ffcf3a", "ember"],
    flameBreath: ["#ffd04a", "#ff6a2a", "ember"],
    matchSword: ["#ff7a2a", "#ffffff", "slash"],
    chiliSeed: ["#ff3a2a", "#3a9a2a", "spark"],
    waterDrop: ["#7ad4ff", "#ffffff", "drop"],
    tentacle: ["#fff27a", "#a8dcff", "bolt"],
    icicle: ["#e8f8ff", "#5aaed8", "shard"],
    bubble: ["#bff4ff", "#ffffff", "bubble"],
    frogTongue: ["#ff7aa0", "#ffd0dc", "spark"],
    spout: ["#5aa8ff", "#ffffff", "drop"],
    jaws: ["#ffffff", "#2a5a80", "shard"],
    acorn: ["#a0662e", "#5c3a1a", "rock"],
    spores: ["#e8dcb0", "#4fae4a", "puff"],
    cactusSpin: ["#5fb85a", "#e8f5c8", "needle"],
    bloom: ["#ff9fc8", "#ffd0e4", "petal"],
    squirrelHop: ["#a8c86a", "#fffbe8", "leaf"],
    hornThrust: ["#d8ffb0", "#3a3a2a", "slash"],
    leafShuriken: ["#8ab83a", "#c8e06a", "leaf"],
    sparkBeam: ["#fff6a0", "#ffffff", "star"],
    bulbFlash: ["#ffffff", "#fff3a6", "ring"],
    firefly: ["#d8ff6a", "#f6ff9a", "spark"],
    sunBall: ["#ffd84a", "#ffb02e", "star"],
    haloRing: ["#ffd84a", "#fffbe0", "ring"],
    lightning: ["#fff27a", "#ffffff", "bolt"],
    prism: ["#ff5a7a", "#6ab8ff", "star"],
    shadowCrescent: ["#a070ff", "#2a1550", "slash"],
    hitodama: ["#9ad8ff", "#ffffff", "puff"],
    catScratch: ["#7affc8", "#d83a5a", "slash"],
    owlGaze: ["#a070ff", "#2a1550", "ring"],
    moonShard: ["#ffe9a0", "#fff2a8", "star"],
    yoyo: ["#ff6ab0", "#5a3a6a", "spark"],
    pumpkinHead: ["#ff9a2a", "#4e2a80", "rock"],
  };
  // スキルの当たり（sim の hit の kind）。これ以外の kind は通常攻撃の当たり
  const SKILL_KINDS = new Set(["dash", "ring", "heal", "vine", "star", "trap", "barrier", "rise", "shade"]);
  function hitStyle(fx) {
    return HIT_STYLE[fx] || null;
  }

  P.NormalFx = { drawAction, drawProjectile, drawZone, hitStyle, SKILL_KINDS, HIT_STYLE, SPLIT_COLORS };
})();
