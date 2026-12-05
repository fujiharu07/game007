// ぷちはじき — オンライン対戦の通信（PeerJS による 1 対 1 の P2P）
//
// 部屋を作る側（ホスト）は「接頭辞 + パス」を自分の Peer ID として PeerJS の公開サーバーに登録する。
// 入る側（ゲスト）はそのパスから同じ ID を組み立てて接続する。データは WebRTC で端末どうしが直接やりとりし、
// PeerJS のサーバーは最初の取り次ぎ（シグナリング）にしか使わない。
//
// ここは「つなぐ・送る・切れたことに気づく」だけを受け持つ。届いたメッセージの意味は online.js が決める。
// メッセージはすべて { t: 種類, ... } の形のオブジェクト（JSON で送る）。
"use strict";

(() => {
  const P = window.PUCHI;

  const ID_PREFIX = "puchihajiki-g007-"; // 公開サーバー上で、ほかのアプリの ID とぶつからないための接頭辞
  // 読み違えやすい文字（0 O 1 I L 2 Z 5 S 8 B 6 G）を除いた 22 文字
  const CODE_CHARS = "ACDEFHJKMNPQRTUVWXY347";
  const CODE_LEN = 5;
  const PROTOCOL = 4; // 互いの作りが違うと同期できないので、つないだ直後に確かめる（4: 35 体のキャラと属性の相性）
  const CONNECT_TIMEOUT = 12000; // パスを入れてから、つながるまで待つ時間（ms）
  const HEARTBEAT = 1000; // 生きていることを知らせる間隔（ms）
  const PEER_TIMEOUT = 8000; // この時間なにも届かなければ、相手が切れたとみなす（ms）

  // パスを作る。crypto が使えればそれを使う（使えない環境は Math.random）
  function makeCode() {
    const buf = new Uint32Array(CODE_LEN);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (let i = 0; i < CODE_LEN; i++) buf[i] = Math.floor(Math.random() * 0xffffffff);
    let s = "";
    for (let i = 0; i < CODE_LEN; i++) s += CODE_CHARS[buf[i] % CODE_CHARS.length];
    return s;
  }

  // 入力されたパスを整える。小文字・空白・ハイフンは許す。使わない文字が入っていたら null
  function normalizeCode(raw) {
    const s = String(raw || "")
      .toUpperCase()
      .replace(/[\s-]/g, "");
    if (s.length !== CODE_LEN) return null;
    for (const c of s) if (!CODE_CHARS.includes(c)) return null;
    return s;
  }

  // ホスト・ゲストで共通の「つながった後」の部分。
  // handlers: { onMessage(msg), onClose(reason) }。reason は "left"（相手が退出）・"lost"（応答なし・切断）
  function wrapConnection(conn, peer, handlers) {
    let closed = false;
    let lastHeard = performance.now();
    const timer = setInterval(() => {
      if (closed) return;
      if (performance.now() - lastHeard > PEER_TIMEOUT) finish("lost");
      else safeSend({ t: "ping" });
    }, HEARTBEAT);

    function safeSend(msg) {
      if (closed || !conn.open) return;
      try {
        conn.send(msg);
      } catch {
        // 送れないのは切れかけのとき。切断は close / 心拍の途絶で別に気づく
      }
    }

    function finish(reason) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      window.removeEventListener("pagehide", onPageHide);
      try {
        conn.close();
      } catch {}
      try {
        peer.destroy();
      } catch {}
      handlers.onClose(reason);
    }

    // タブを閉じるときは、ひとこと知らせてから閉じる（相手は心拍の途絶を待たずに気づける）
    function onPageHide() {
      safeSend({ t: "bye" });
    }
    window.addEventListener("pagehide", onPageHide);

    conn.on("data", (msg) => {
      if (closed) return;
      lastHeard = performance.now();
      if (!msg || typeof msg !== "object") return;
      if (msg.t === "ping") return;
      if (msg.t === "bye") return finish("left");
      handlers.onMessage(msg);
    });
    conn.on("close", () => finish("lost"));
    conn.on("error", () => finish("lost"));

    return {
      send: safeSend,
      // 自分から抜ける。相手に知らせてから、少しだけ待って閉じる（すぐ閉じると bye が届かないことがある）
      leave() {
        if (closed) return;
        safeSend({ t: "bye" });
        closed = true;
        clearInterval(timer);
        window.removeEventListener("pagehide", onPageHide);
        setTimeout(() => {
          try {
            conn.close();
          } catch {}
          try {
            peer.destroy();
          } catch {}
        }, 300);
      },
      get closed() {
        return closed;
      },
    };
  }

  function newPeer(id) {
    if (!window.Peer) throw new Error("no-peerjs");
    // debug: 0 … PeerJS 自身のログは出さない
    return id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 });
  }

  // ---- ホスト：部屋を作る ----------------------------------------------
  // handlers: {
  //   onCode(code)      … パスが決まった（公開サーバーへの登録が済んだ）
  //   onGuest(session)  … ゲストがつながった。以降は session で送受信する
  //   onMessage(msg) / onClose(reason) … つながった後
  //   onError(kind)     … つながる前の失敗。kind: "server"（公開サーバーへつながらない）・"no-peerjs"
  // }
  // 戻り値の cancel() で、部屋を閉じる（待っている間にメニューへ戻るとき）
  function createRoom(handlers) {
    let peer = null;
    let session = null;
    let cancelled = false;
    let tries = 0;

    function open() {
      tries++;
      const code = makeCode();
      try {
        peer = newPeer(ID_PREFIX + code);
      } catch {
        handlers.onError("no-peerjs");
        return;
      }
      peer.on("open", () => {
        if (!cancelled) handlers.onCode(code);
      });
      peer.on("connection", (conn) => {
        if (cancelled) return conn.close();
        if (session) {
          // 3 人目：満室であることだけ伝えて閉じる（今の対戦には触らない）
          conn.on("open", () => {
            try {
              conn.send({ t: "full" });
            } catch {}
            setTimeout(() => conn.close(), 500);
          });
          return;
        }
        let greeted = false;
        conn.on("open", () => {
          // 最初のメッセージで作りの版を確かめてから、対戦相手として受け入れる
          conn.on("data", function first(msg) {
            if (greeted || !msg || msg.t !== "hello") return;
            greeted = true;
            if (msg.v !== PROTOCOL) {
              try {
                conn.send({ t: "version", v: PROTOCOL });
              } catch {}
              setTimeout(() => conn.close(), 500);
              return;
            }
            if (session) {
              try {
                conn.send({ t: "full" });
              } catch {}
              setTimeout(() => conn.close(), 500);
              return;
            }
            session = wrapConnection(conn, peer, handlers);
            session.send({ t: "welcome", v: PROTOCOL });
            handlers.onGuest(session);
          });
        });
      });
      peer.on("disconnected", () => {
        // 公開サーバーとの接続だけが切れた。対戦中の P2P はそのまま続くので、待っている間だけ再接続する
        if (!cancelled && !session && !peer.destroyed) {
          try {
            peer.reconnect();
          } catch {}
        }
      });
      peer.on("error", (err) => {
        if (cancelled) return;
        if (err.type === "unavailable-id" && tries < 4) {
          // まれにパスが他の部屋とぶつかる。作り直す
          peer.destroy();
          open();
          return;
        }
        if (session) return; // 対戦中の公開サーバー側のエラーは無視する（P2P の切断は session が気づく）
        peer.destroy();
        handlers.onError("server");
      });
    }

    open();
    return {
      cancel() {
        cancelled = true;
        if (session) session.leave();
        else if (peer) peer.destroy();
      },
    };
  }

  // ---- ゲスト：パスで部屋に入る ------------------------------------------
  // handlers: {
  //   onJoined(session) … 部屋に入れた
  //   onMessage(msg) / onClose(reason) … 入った後
  //   onError(kind)     … 入れなかった。kind: "not-found"・"full"・"timeout"・"version"・"server"・"no-peerjs"
  // }
  function joinRoom(code, handlers) {
    let peer;
    let done = false; // 入れた、または失敗を伝えた
    let cancelled = false;
    try {
      peer = newPeer(null);
    } catch {
      handlers.onError("no-peerjs");
      return { cancel() {} };
    }

    const timer = setTimeout(() => fail("timeout"), CONNECT_TIMEOUT);

    function fail(kind) {
      if (done || cancelled) return;
      done = true;
      clearTimeout(timer);
      peer.destroy();
      handlers.onError(kind);
    }

    let session = null;
    peer.on("open", () => {
      if (done || cancelled) return;
      const conn = peer.connect(ID_PREFIX + code, { reliable: true, serialization: "json" });
      conn.on("open", () => conn.send({ t: "hello", v: PROTOCOL }));
      conn.on("data", (msg) => {
        if (done || !msg) return;
        if (msg.t === "full") fail("full");
        else if (msg.t === "version") fail("version");
        else if (msg.t === "welcome") {
          done = true;
          clearTimeout(timer);
          session = wrapConnection(conn, peer, handlers);
          handlers.onJoined(session);
        }
      });
      conn.on("close", () => fail("not-found"));
    });
    peer.on("error", (err) => {
      if (err.type === "peer-unavailable") fail("not-found");
      else fail("server");
    });

    return {
      cancel() {
        cancelled = true;
        clearTimeout(timer);
        if (session) session.leave();
        else peer.destroy();
      },
    };
  }

  P.Net = { CODE_LEN, CODE_CHARS, normalizeCode, createRoom, joinRoom };
})();
