// ぷちはじき — メニューとオンライン対戦の流れ
//
// メニュー → 「CPU と対戦」：これまでどおり選択画面 → CPU 戦
//          → 「部屋を作る」：パスを出して相手を待つ（ホスト）
//          → 「部屋に入る」：パスを入れて接続する（ゲスト）
// つながったら両者が選択画面でチームを決める。2 人とも決めたら、ホストが両チームを配ってバトルを始める。
// バトル中はホストだけが sim を回し、ゲストは入力を送ってスナップショットを描く（battle.js）。
//
// やりとりするメッセージ（net.js が運ぶ）
//   team     { ids }   … チームを決めた（ids は出撃順の 3 体）
//   undecide           … 決めたチームを選び直す
//   start    { teams } … ホスト → ゲスト：バトル開始。teams は [ホストの 3 体, ゲストの 3 体]
//   in       { n, i }  … ゲスト → ホスト：ティック番号 n の入力 i
//   snap     { tick, s, ev } … ホスト → ゲスト：状態と、その間に起きた出来事
//   rematch            … 勝敗画面で「再戦する」を押した
"use strict";

(() => {
  const P = window.PUCHI;
  const Net = P.Net;
  const TEAM_SIZE = 3;

  const $ = (id) => document.getElementById(id);
  const menuScreen = $("menu-screen");
  const lobbyScreen = $("lobby-screen");
  const selectScreen = $("select-screen");
  const lobbyTitle = $("lobby-title");
  const lobbyCode = $("lobby-code");
  const lobbyStatus = $("lobby-status");
  const lobbyBack = $("lobby-back");
  const onlineBar = $("online-bar");
  const waitEl = $("online-wait");
  const joinForm = $("join-form");
  const joinCode = $("join-code");
  const joinError = $("join-error");

  // 今のオンライン対戦。CPU 戦・メニューでは null
  let o = null;

  function newOnline(role) {
    return {
      role, // "host" | "guest"
      handle: null, // net.js の部屋（待っている間に取り消すため）
      session: null, // つながった後の送受信
      code: "",
      myTeam: null, // 決めたチーム（select.js の形）
      peerIds: null, // 相手が決めたチーム（ホストが使う）
      inBattle: false,
      rematchMe: false,
      rematchPeer: false,
    };
  }

  // ---- 画面の切り替え -----------------------------------------------------
  function show(el) {
    for (const s of [menuScreen, lobbyScreen, selectScreen]) s.hidden = s !== el;
  }

  function showMenu(error) {
    P.stopBattle();
    waitEl.hidden = true;
    onlineBar.hidden = true;
    show(menuScreen);
    joinError.textContent = error || "";
    window.scrollTo(0, 0);
  }

  // 待機・接続中・エラーの画面（lobby）。code を渡すとパスを大きく出す
  function showLobby(title, status, code) {
    P.stopBattle();
    show(lobbyScreen);
    lobbyTitle.textContent = title;
    lobbyStatus.textContent = status;
    lobbyCode.hidden = !code;
    lobbyCode.textContent = code || "";
  }

  // オンライン対戦を終えてメニューへ（自分から抜ける）
  function leave() {
    if (o) {
      if (o.session) o.session.leave();
      else if (o.handle) o.handle.cancel();
    }
    o = null;
    showMenu();
  }

  // 相手が抜けた・切れた・つながらなかった：理由を出し、「メニューへ」で戻れるようにする
  function fail(title, message) {
    if (o && o.handle && !o.session) o.handle.cancel();
    o = null;
    showLobby(title, message, "");
  }

  // ---- メニュー -----------------------------------------------------------
  $("menu-cpu").addEventListener("click", () => {
    o = null;
    show(selectScreen);
    P.showSelect();
  });

  $("menu-host").addEventListener("click", () => {
    o = newOnline("host");
    const me = o;
    showLobby("部屋を作っています…", "通信の準備をしています", "");
    me.handle = Net.createRoom({
      onCode(code) {
        if (o !== me) return;
        me.code = code;
        showLobby("部屋のパス", "待機中：このパスを相手に伝えてください。相手が入ると、チーム選びへ進みます", code);
      },
      onGuest(session) {
        if (o !== me) return session.leave();
        me.session = session;
        toSelect();
      },
      onMessage: (msg) => o === me && onMessage(msg),
      onClose: (reason) => o === me && onClosed(reason),
      onError: (kind) => o === me && fail("部屋を作れませんでした", errorText(kind)),
    });
  });

  joinForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = Net.normalizeCode(joinCode.value);
    if (!code) {
      joinError.textContent = `パスは ${Net.CODE_LEN} 文字です（使う文字: ${Net.CODE_CHARS}）`;
      joinCode.focus();
      return;
    }
    joinError.textContent = "";
    o = newOnline("guest");
    const me = o;
    me.code = code;
    showLobby("接続中…", `部屋「${code}」につないでいます`, "");
    me.handle = Net.joinRoom(code, {
      onJoined(session) {
        if (o !== me) return session.leave();
        me.session = session;
        toSelect();
      },
      onMessage: (msg) => o === me && onMessage(msg),
      onClose: (reason) => o === me && onClosed(reason),
      onError: (kind) => o === me && fail("部屋に入れませんでした", errorText(kind)),
    });
  });

  // パスの入力欄：打った文字をその場で大文字にする
  joinCode.addEventListener("input", () => {
    const pos = joinCode.selectionStart;
    joinCode.value = joinCode.value.toUpperCase();
    joinCode.setSelectionRange(pos, pos);
  });

  lobbyBack.addEventListener("click", leave);
  $("select-back").addEventListener("click", leave);

  function errorText(kind) {
    switch (kind) {
      case "not-found":
        return "そのパスの部屋は見つかりませんでした。パスが合っているか、相手が部屋を開いたままか確かめてください";
      case "full":
        return "その部屋は満室です（すでに 2 人で遊んでいます）";
      case "timeout":
        return "接続がタイムアウトしました。通信環境によっては、端末どうしで直接つながれないことがあります";
      case "version":
        return "相手とゲームの版が違います。両方ともページを読み込み直してください";
      case "no-peerjs":
        return "通信ライブラリを読み込めませんでした。ネットへの接続を確かめて、ページを読み込み直してください";
      default:
        return "通信サーバーにつながりませんでした。少し待ってからやり直してください";
    }
  }

  function onClosed(reason) {
    const wasBattle = o && o.inBattle;
    o = null;
    const title = reason === "left" ? "相手が退出しました" : "相手が切断しました";
    const msg = reason === "left" ? "対戦を終えました。" : "相手からの応答が途絶えました。";
    showLobby(title, msg + (wasBattle ? "このバトルは無効です。" : ""), "");
  }

  // ---- チーム選び -----------------------------------------------------------
  function toSelect() {
    o.myTeam = null;
    o.peerIds = null;
    o.inBattle = false;
    waitEl.hidden = true;
    show(selectScreen);
    P.showSelect();
    updateBar();
  }

  function updateBar() {
    if (!o || !o.session) return;
    onlineBar.hidden = false;
    const peer = o.peerIds ? "相手：決定しました" : "相手：チームを選んでいます";
    onlineBar.textContent = `接続済み（部屋 ${o.code}・${o.role === "host" ? "あなたが部屋主" : "参加"}）　${peer}`;
  }

  // 選択画面の「決定」（select.js から呼ばれる）。オンライン対戦中でなければ false を返し、CPU 戦に進ませる
  function decide(team) {
    if (!o || !o.session) return false;
    o.myTeam = team;
    o.session.send({ t: "team", ids: idsOf(team) });
    waitEl.hidden = false;
    maybeBegin();
    return true;
  }

  $("wait-cancel").addEventListener("click", () => {
    if (!o || !o.session || o.inBattle) return;
    o.myTeam = null;
    o.session.send({ t: "undecide" });
    waitEl.hidden = true;
  });

  function idsOf(team) {
    return team.members
      .slice()
      .sort((a, c) => a.order - c.order)
      .map((m) => m.id);
  }

  // 相手から届いたチームを確かめる（知らないキャラ・重複・人数違いは受け付けない）
  function validIds(ids) {
    if (!Array.isArray(ids) || ids.length !== TEAM_SIZE) return null;
    if (new Set(ids).size !== TEAM_SIZE) return null;
    if (!ids.every((id) => typeof id === "string" && P.findCharacter(id))) return null;
    return ids.slice();
  }

  // ホスト：2 人とも決めたら始める
  function maybeBegin() {
    if (!o || o.role !== "host" || !o.myTeam || !o.peerIds || o.inBattle) return;
    const teams = [idsOf(o.myTeam), o.peerIds];
    o.session.send({ t: "start", teams });
    beginBattle(teams);
  }

  function beginBattle(teams) {
    o.inBattle = true;
    o.rematchMe = false;
    o.rematchPeer = false;
    waitEl.hidden = true;
    onlineBar.hidden = true;
    selectScreen.hidden = true;
    const session = o.session;
    if (!o.myTeam) o.myTeam = P.loadTeam();
    P.startBattle(o.myTeam, {
      mode: o.role,
      teams,
      send: (msg) => session.send(msg),
      onAgain: requestRematch,
      onExit: leave,
    });
  }

  function requestRematch() {
    if (!o || !o.session) return;
    o.rematchMe = true;
    o.session.send({ t: "rematch" });
    P.battleResultNote("相手の返事を待っています…", true);
    if (o.role === "host" && o.rematchPeer) maybeRematch();
  }

  function maybeRematch() {
    if (!o || o.role !== "host" || !o.rematchMe || !o.rematchPeer) return;
    const teams = [idsOf(o.myTeam), o.peerIds];
    o.session.send({ t: "start", teams });
    beginBattle(teams);
  }

  // ---- 届いたメッセージ -------------------------------------------------------
  function onMessage(msg) {
    switch (msg.t) {
      case "team": {
        const ids = validIds(msg.ids);
        if (!ids || o.inBattle) return;
        o.peerIds = ids;
        updateBar();
        maybeBegin();
        break;
      }
      case "undecide":
        if (o.inBattle) return;
        o.peerIds = null;
        updateBar();
        break;
      case "start": {
        // ゲストだけが受け取る。チームはホストが配ったものを使う
        // （「選び直す」とホストの開始が行き違っても、ホストに合わせて始める）
        if (o.role !== "guest") return;
        const teams = Array.isArray(msg.teams) ? msg.teams.map(validIds) : [];
        if (teams.length !== 2 || !teams[0] || !teams[1]) return;
        beginBattle(teams);
        break;
      }
      case "in":
        if (o.role === "host" && o.inBattle) P.battleReceiveInput(msg);
        break;
      case "snap":
        if (o.role === "guest" && o.inBattle) P.battleReceiveSnapshot(msg);
        break;
      case "rematch":
        if (!o.inBattle) return;
        o.rematchPeer = true;
        if (!o.rematchMe) P.battleResultNote("相手が再戦を希望しています");
        maybeRematch();
        break;
    }
  }

  P.Online = { decide };

  // 起動時はメニューから
  showMenu();
})();
