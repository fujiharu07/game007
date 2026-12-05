// ぷちはじき — 火属性のキャラクター（7 体）
// 値の意味と技の type は characters.js の先頭にまとめてある。
"use strict";

window.PUCHI.define([
  {
    id: "fire",
    name: "ホムラッチ",
    element: "fire",
    color: "#ff8a4c",
    accent: "#d9481f",
    catchphrase: "まっすぐ突っこむ、あつい切りこみ隊長",
    look: { body: "round", back: ["flames"], front: ["foreheadFlame"], mouth: "open" },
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
]);
