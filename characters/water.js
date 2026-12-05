// ぷちはじき — 水属性のキャラクター（7 体）
// 値の意味と技の type は characters.js の先頭にまとめてある。
"use strict";

window.PUCHI.define([
  {
    id: "water",
    name: "シズクル",
    element: "water",
    color: "#5cc3ff",
    accent: "#1f78c4",
    catchphrase: "距離をとって戦う、しずく形のねらい撃ち屋",
    look: { body: "drop", front: ["fins", "bubble"] },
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
]);
