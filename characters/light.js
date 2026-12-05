// ぷちはじき — 光属性のキャラクター（7 体）
// 値の意味と技の type は characters.js の先頭にまとめてある。
"use strict";

window.PUCHI.define([
  {
    id: "light",
    name: "ピカリオ",
    element: "light",
    color: "#ffe066",
    accent: "#d9a400",
    catchphrase: "すばしっこく動き回る、ほし飾りの光の子",
    look: { body: "round", back: ["rays"], front: ["starTop", "cheekStar"] },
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
]);
