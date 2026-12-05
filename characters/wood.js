// ぷちはじき — 木属性のキャラクター（7 体）
// 値の意味と技の type は characters.js の先頭にまとめてある。
"use strict";

window.PUCHI.define([
  {
    id: "wood",
    name: "モクットン",
    element: "wood",
    color: "#7ccf6a",
    accent: "#3f8a36",
    catchphrase: "どっしり構える、切り株あたまの力もち",
    look: { body: "stump", front: ["rings", "leaves"] },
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
]);
