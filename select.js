// ぷちはじき — キャラクター選択画面
// 35 体から 3 体を選び、出撃順（1 番手 → 3 番手）を決める。決定するとバトル（battle.js）へ進む。
// 一覧は属性のタブ（全部・火・水・木・光・闇）で絞り込め、一覧の枠の中でスクロールする。
// オンライン対戦中は、決定したチームを online.js へ渡し、相手の決定を待ってから始める。
"use strict";

(() => {
  const { CHARACTERS, ELEMENTS, ELEMENT_ORDER, ADVANTAGE, ADVANTAGE_MULT, CRYSTAL_COUNT, findCharacter, drawCharacter } = window.PUCHI;
  const TEAM_SIZE = 3;
  // 決定したチームを次の画面（バトル）へ渡すための保存先
  const STORAGE_KEY = "puchi.team";

  // 能力値をバーで見せるときの上限（全キャラの最大値に少し余裕をもたせる）
  const STAT_VIEW = [
    { key: "moveSpeed", label: "移動速度", max: 180, unit: "" },
    { key: "attack", label: "攻撃力", max: 60, unit: "" },
    { key: "attackRange", label: "射程", max: 260, unit: "" },
    // クールダウンは短いほど強いので、バーは逆向き（短いほど長いバー）にする
    { key: "skillCooldown", label: "スキル CT", max: 12, unit: "秒", invert: true },
  ];

  // ---- 状態 ------------------------------------------------------------
  const state = {
    focus: CHARACTERS[0].id, // 詳細を表示しているキャラ
    team: [], // 選んだキャラの id。並び順がそのまま出撃順
    filter: "all", // 一覧の絞り込み："all" か属性
  };

  // ---- DOM -------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const selectScreen = $("select-screen");
  const roster = $("roster");
  const slots = $("team-slots");
  const teamCount = $("team-count");
  const toggleBtn = $("toggle-member");
  const decideBtn = $("decide");
  const note = $("detail-note");
  const detailArt = document.querySelector(".detail-art");
  const tabs = $("element-tabs");
  const rosterCount = $("roster-count");

  // ---- 属性のタブ（全部・火・水・木・光・闇） -----------------------------------
  for (const key of ["all", ...ELEMENT_ORDER]) {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "tab";
    tab.dataset.filter = key;
    tab.setAttribute("role", "tab");
    const n = key === "all" ? CHARACTERS.length : CHARACTERS.filter((c) => c.element === key).length;
    tab.textContent = key === "all" ? `全部 ${n}` : `${ELEMENTS[key].label} ${n}`;
    if (key !== "all") tab.style.setProperty("--elem-color", ELEMENTS[key].color);
    tab.addEventListener("click", () => {
      state.filter = key;
      render();
      roster.scrollTop = 0;
    });
    tabs.appendChild(tab);
  }

  // ---- 一覧（全キャラのカード）は最初に 1 回だけ作る ---------------------------
  for (const ch of CHARACTERS) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.dataset.id = ch.id;
    card.style.setProperty("--char-color", ch.color);
    card.style.setProperty("--elem-color", ELEMENTS[ch.element].color);
    card.innerHTML = `
      <span class="order-badge" hidden></span>
      <canvas class="art" aria-hidden="true"></canvas>
      <span class="card-name"></span>
      <span class="element-badge small"></span>`;
    card.querySelector(".art").dataset.id = ch.id;
    card.querySelector(".card-name").textContent = ch.name;
    card.querySelector(".element-badge").textContent = ELEMENTS[ch.element].label;
    card.addEventListener("click", () => {
      state.focus = ch.id;
      render();
      showDetail();
    });
    roster.appendChild(card);
  }

  // ---- 操作 ------------------------------------------------------------
  function addMember(id) {
    if (state.team.length >= TEAM_SIZE) return false;
    if (state.team.includes(id)) return false; // 同じキャラは 2 度入れない
    state.team.push(id);
    return true;
  }

  function removeMember(id) {
    state.team = state.team.filter((m) => m !== id);
  }

  // 出撃順を 1 つ前（-1）または後ろ（+1）の仲間と入れ替える
  function moveMember(index, dir) {
    const j = index + dir;
    if (j < 0 || j >= state.team.length) return;
    [state.team[index], state.team[j]] = [state.team[j], state.team[index]];
  }

  toggleBtn.addEventListener("click", () => {
    if (state.team.includes(state.focus)) removeMember(state.focus);
    else addMember(state.focus);
    render();
  });

  slots.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const index = Number(btn.dataset.index);
    const id = state.team[index];
    if (!id) return;
    const action = btn.dataset.action;
    if (action === "remove") removeMember(id);
    else if (action === "up") moveMember(index, -1);
    else if (action === "down") moveMember(index, 1);
    else if (action === "focus") state.focus = id;
    render();
    if (action === "focus") showDetail();
  });

  // スマホ幅では詳細が一覧の下にあるので、見える位置まで送る
  function showDetail() {
    $("detail").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  decideBtn.addEventListener("click", () => {
    if (state.team.length !== TEAM_SIZE) return;
    const team = buildTeam();
    window.PUCHI.team = team;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(team));
    } catch {
      // プライベートモードなどで保存できなくても、window.PUCHI.team で渡せる
    }
    if (window.PUCHI.Online && window.PUCHI.Online.decide(team)) return;
    selectScreen.hidden = true;
    window.PUCHI.startBattle(team);
  });

  // バトルから戻るときの入口。選んだ 3 体はそのまま残し、少しだけ直せるようにする
  window.PUCHI.showSelect = () => {
    selectScreen.hidden = false;
    render();
    decideBtn.focus();
  };

  // 次の画面へ渡すチームの形。HP はクリスタル 5 個から始まり、バトル中は持ち越す
  function buildTeam() {
    return {
      members: state.team.map((id, i) => ({
        order: i + 1,
        id,
        crystals: CRYSTAL_COUNT,
      })),
    };
  }

  // 次の画面から、保存したチームを読み出すための入口
  window.PUCHI.loadTeam = () => {
    if (window.PUCHI.team) return window.PUCHI.team;
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  // ---- 表示 ------------------------------------------------------------
  function render() {
    renderSlots();
    renderRoster();
    renderDetail();
    const n = state.team.length;
    teamCount.textContent = `${n} / ${TEAM_SIZE}`;
    decideBtn.disabled = n !== TEAM_SIZE;
    decideBtn.textContent = n === TEAM_SIZE ? "決定" : `決定（あと ${TEAM_SIZE - n} 体）`;
    fitCanvases();
  }

  function renderSlots() {
    slots.textContent = "";
    for (let i = 0; i < TEAM_SIZE; i++) {
      const id = state.team[i];
      const ch = id ? findCharacter(id) : null;
      const li = document.createElement("li");
      li.className = "slot" + (ch ? " filled" : "");
      if (ch) li.style.setProperty("--char-color", ch.color);
      const label = `<span class="slot-order">${i + 1}番手</span>`;
      if (!ch) {
        li.innerHTML = `${label}<span class="slot-empty">未選択</span>`;
      } else {
        li.innerHTML = `${label}
          <button type="button" class="slot-body" data-action="focus" data-index="${i}" aria-label="${ch.name}の詳細を見る">
            <canvas class="art" data-id="${ch.id}" aria-hidden="true"></canvas>
            <span class="slot-name">${ch.name}</span>
          </button>
          <span class="slot-tools">
            <button type="button" class="tool" data-action="up" data-index="${i}" aria-label="${ch.name}を前へ" ${i === 0 ? "disabled" : ""}>◀</button>
            <button type="button" class="tool remove" data-action="remove" data-index="${i}" aria-label="${ch.name}を外す">×</button>
            <button type="button" class="tool" data-action="down" data-index="${i}" aria-label="${ch.name}を後ろへ" ${i === state.team.length - 1 ? "disabled" : ""}>▶</button>
          </span>`;
      }
      slots.appendChild(li);
    }
  }

  function renderRoster() {
    for (const tab of tabs.children) {
      const on = tab.dataset.filter === state.filter;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    }
    let shown = 0;
    for (const card of roster.children) {
      const id = card.dataset.id;
      const visible = state.filter === "all" || findCharacter(id).element === state.filter;
      card.hidden = !visible;
      if (visible) shown++;
      const order = state.team.indexOf(id);
      const badge = card.querySelector(".order-badge");
      badge.hidden = order < 0;
      badge.textContent = order >= 0 ? String(order + 1) : "";
      card.classList.toggle("in-team", order >= 0);
      card.classList.toggle("focused", id === state.focus);
      card.setAttribute("aria-pressed", id === state.focus ? "true" : "false");
      const ch = findCharacter(id);
      card.setAttribute(
        "aria-label",
        `${ch.name}（${ELEMENTS[ch.element].label}）${order >= 0 ? `・${order + 1}番手` : ""}`
      );
    }
    rosterCount.textContent = state.filter === "all" ? `${shown} 体` : `${ELEMENTS[state.filter].label}属性 ${shown} 体`;
  }

  // 得意な属性（こちらの攻撃が ×1.2）と、苦手な属性（相手の攻撃が ×1.2）を、属性の札で見せる
  function renderAffinity(ch) {
    const strong = ADVANTAGE[ch.element] || [];
    const weak = ELEMENT_ORDER.filter((e) => (ADVANTAGE[e] || []).includes(ch.element));
    const badges = (list) => list.map((e) => `<span class="element-badge small" style="--elem-color:${ELEMENTS[e].color}">${ELEMENTS[e].label}</span>`).join("");
    $("detail-affinity").innerHTML = `
      <dt>とくい</dt><dd>${badges(strong)}<span class="aff-note">への攻撃が ×${ADVANTAGE_MULT}</span></dd>
      <dt>にがて</dt><dd>${badges(weak)}<span class="aff-note">からの攻撃が ×${ADVANTAGE_MULT}</span></dd>`;
  }

  function renderDetail() {
    const ch = findCharacter(state.focus);
    const elem = ELEMENTS[ch.element];
    const detail = $("detail");
    detail.style.setProperty("--char-color", ch.color);
    detail.style.setProperty("--elem-color", elem.color);
    detailArt.dataset.id = ch.id;

    $("detail-element").textContent = `${elem.label}属性`;
    $("detail-name").textContent = ch.name;
    $("detail-catch").textContent = ch.catchphrase;
    $("detail-normal-name").textContent = ch.normal.name;
    $("detail-normal-desc").textContent = ch.normal.desc;
    $("detail-skill-name").textContent = ch.skill.name;
    $("detail-skill-desc").textContent = ch.skill.desc;
    renderAffinity(ch);

    const crystals = $("detail-crystals");
    crystals.textContent = "";
    for (let i = 0; i < CRYSTAL_COUNT; i++) {
      const c = document.createElement("span");
      c.className = "crystal";
      crystals.appendChild(c);
    }

    const stats = $("detail-stats");
    stats.textContent = "";
    for (const s of STAT_VIEW) {
      const v = ch.stats[s.key];
      const ratio = s.invert ? 1 - v / s.max : v / s.max;
      const li = document.createElement("li");
      li.innerHTML = `<span class="stat-label"></span><span class="stat-bar"><span class="stat-fill"></span></span><span class="stat-num"></span>`;
      li.querySelector(".stat-label").textContent = s.label;
      li.querySelector(".stat-fill").style.width = `${Math.max(0.08, Math.min(1, ratio)) * 100}%`;
      li.querySelector(".stat-num").textContent = `${v}${s.unit}`;
      stats.appendChild(li);
    }

    const order = state.team.indexOf(ch.id);
    const full = state.team.length >= TEAM_SIZE;
    if (order >= 0) {
      toggleBtn.textContent = `チームから外す（${order + 1}番手）`;
      toggleBtn.disabled = false;
      toggleBtn.classList.add("is-remove");
      note.textContent = "";
    } else {
      toggleBtn.textContent = `${state.team.length + 1}番手にする`;
      toggleBtn.disabled = full;
      toggleBtn.classList.remove("is-remove");
      note.textContent = full ? "3 体そろっています。入れ替えるときは、先に誰かを外してください。" : "";
      if (full) toggleBtn.textContent = "チームは満員です";
    }
  }

  // ---- キャラの描画（全 canvas をまとめてアニメーションさせる） ----------------
  // canvas の表示サイズに合わせて内部解像度を揃える（高 DPI でもぼやけないように）
  function fitCanvases() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const cv of document.querySelectorAll("canvas[data-id]")) {
      const w = Math.round(cv.clientWidth * dpr);
      const h = Math.round(cv.clientHeight * dpr);
      if (w > 0 && h > 0 && (cv.width !== w || cv.height !== h)) {
        cv.width = w;
        cv.height = h;
      }
    }
  }

  function paint(cv, t) {
    const ch = findCharacter(cv.dataset.id);
    if (!ch || cv.width === 0 || !cv.offsetParent) return; // 非表示の画面は描かない
    const ctx = cv.getContext("2d");
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    // 頭の飾り（炎・星）がはみ出さない大きさにする
    const size = Math.min(h * 0.6, w * 0.6);
    drawCharacter(ctx, ch, w / 2, h * 0.86, size, t);
  }

  function frame(now) {
    const t = now / 1000;
    // バトル中は選択画面を描かない
    if (!selectScreen.hidden) for (const cv of document.querySelectorAll("canvas[data-id]")) paint(cv, t);
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", fitCanvases);
  render();
  requestAnimationFrame(frame);
})();
