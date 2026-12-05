// ぷちはじき — 闇属性のキャラクター（7 体）
// 値の意味と技の type は characters.js の先頭にまとめてある。
"use strict";

window.PUCHI.define([
  {
    id: "dark",
    name: "ヨルモフ",
    element: "dark",
    color: "#8a6ad1",
    accent: "#4b2f8f",
    catchphrase: "かげにひそんで背後をつく、ふわふわの夜っ子",
    look: { body: "fluffy", back: ["batWings"], front: ["horns"], eyes: "slit", mouth: "grin" },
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
]);
