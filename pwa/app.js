/**
 * Dito PWA 客户端：配对（/p/<room>?k=）→ WebSocket 聊天 → 语音按住说话。
 * 协议见桌面端仓库 docs/protocol.md。GPL-3.0-only。
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const logBox = $("chat-log");
  const connDot = $("conn-dot");
  const connText = $("conn-text");

  // ── 配对信息：URL 参数优先，其次 localStorage（按房间隔离） ────────
  const qs = new URLSearchParams(location.search);
  const pathRoom = location.pathname.match(/^\/p\/([a-z0-9-]+)$/)?.[1] ?? "";
  const room = qs.get("room") || pathRoom;
  const pairToken = qs.get("k") || "";
  const relayBase = `${location.protocol}//${location.host}`;
  const storeKey = `dito-device-${room || "default"}`;
  let deviceToken = localStorage.getItem(storeKey) || "";

  let ws = null;
  let backoff = 2;
  let closedByUser = false;
  let currentTurn = null; // {id, el}

  function saveToken(token) {
    deviceToken = token;
    try { localStorage.setItem(storeKey, token); } catch {}
  }

  // ── 视图切换 ────────────────────────────────────────────────────
  function showPair(error) {
    $("pair-view").hidden = false;
    $("chat-view").hidden = true;
    $("pair-error").textContent = error || "";
  }
  function showChat() {
    $("pair-view").hidden = true;
    $("chat-view").hidden = false;
  }

  // ── 消息渲染 ────────────────────────────────────────────────────
  function esc(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  function fmt(text) {
    let html = esc(text);
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    return html;
  }
  function bubble(kind, text) {
    const div = document.createElement("div");
    div.className = `msg ${kind}`;
    div.innerHTML = fmt(text);
    logBox.appendChild(div);
    logBox.scrollTop = logBox.scrollHeight;
    return div;
  }
  function ensureTurn(turnId) {
    if (currentTurn && currentTurn.id === turnId) return currentTurn.el;
    currentTurn = { id: turnId, el: bubble("assistant", "") };
    return currentTurn.el;
  }

  // ── WebSocket ───────────────────────────────────────────────────
  function connect() {
    if (!room || (!pairToken && !deviceToken)) {
      showPair("缺少配对信息：请从电脑端二维码打开本页。");
      return;
    }
    const token = deviceToken ? `device=${deviceToken}` : `pair=${pairToken}`;
    const url = `${location.protocol === "https:" ? "wss://" : "ws://"}${location.host}/ws/${room}?${token}`;
    setStatus("connecting", "连接中…");
    ws = new WebSocket(url);

    ws.onopen = () => {
      if (deviceToken) {
        setStatus("on", "已连接");
        showChat();
      } else {
        ws.send(JSON.stringify({ type: "pair.hello", name: "iPhone / PWA", platform: "ios-pwa" }));
      }
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      handle(m);
    };
    ws.onclose = () => {
      setStatus("off", "连接断开");
      currentTurn = null;
      if (closedByUser) return;
      setTimeout(connect, (backoff = Math.min(backoff * 2, 30)) * 1000);
    };
    ws.onerror = () => {};
  }

  function handle(m) {
    switch (m.type) {
      case "pair.ok":
        saveToken(m.deviceToken);
        backoff = 2;
        setStatus("on", "已连接");
        showChat();
        bubble("status", "配对成功，电脑端确认完成");
        break;
      case "pair.rejected":
        showPair("电脑端拒绝了配对。");
        closedByUser = true;
        break;
      case "device.ok":
        break;
      case "replaced":
        bubble("status", "本连接在其他设备上被顶替");
        break;
      case "host.lost":
        setStatus("off", "电脑端已断开，等待重新上线…");
        currentTurn = null;
        break;
      case "chat.delta": {
        const el = ensureTurn(m.id);
        el._text = (el._text || "") + (m.delta || "");
        el.innerHTML = fmt(el._text);
        logBox.scrollTop = logBox.scrollHeight;
        break;
      }
      case "chat.tool":
        bubble("tool", `⚙ ${m.name} ${m.argsShort || ""}`);
        break;
      case "chat.error":
        bubble("error", `出错：${m.message || "未知"}`);
        currentTurn = null;
        break;
      case "chat.end":
        if (currentTurn && currentTurn.id === m.id && m.text && !currentTurn.el._text) {
          currentTurn.el.innerHTML = fmt(m.text);
        }
        currentTurn = null;
        break;
    }
  }

  function setStatus(cls, text) {
    connDot.className = `dot ${cls}`;
    connText.textContent = text;
  }

  // ── 交互 ────────────────────────────────────────────────────────
  $("pair-form").onsubmit = (e) => {
    e.preventDefault();
    const raw = $("pair-url").value.trim();
    try {
      const u = new URL(raw);
      const r = u.pathname.match(/^\/p\/([a-z0-9-]+)$/)?.[1];
      const k = u.searchParams.get("k");
      if (!r || !k) throw new Error();
      location.href = `${u.origin}/p/${r}?k=${encodeURIComponent(k)}`;
    } catch {
      showPair("无法识别配对链接，请核对内容（形如 https://…/p/r-xxxx?k=…）");
    }
  };

  $("chat-form").onsubmit = (e) => {
    e.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text || !ws || ws.readyState !== 1) return;
    bubble("user", text);
    ws.send(JSON.stringify({ type: "chat.user", id: crypto.randomUUID(), text }));
    input.value = "";
    currentTurn = null;
  };

  $("unpair").onclick = () => {
    closedByUser = true;
    try { localStorage.removeItem(storeKey); } catch {}
    location.reload();
  };

  // ── 语音：按住说话 → chat.voice ─────────────────────────────────
  const mic = $("mic");
  let recorder = null;
  let chunks = [];
  let recStart = 0;

  function supported() {
    return !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  }

  async function startRec() {
    if (!supported() || recorder) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
      recorder = new MediaRecorder(stream, { mimeType: mime });
      chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        recorder = null;
        mic.classList.remove("rec");
        $("rec-hint").hidden = true;
        if (Date.now() - recStart < 600) return; // 误触
        const b64 = await new Promise((res) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result).split(",")[1] || "");
          fr.readAsDataURL(blob);
        });
        if (ws && ws.readyState === 1 && b64) {
          bubble("user", "🎙（语音）");
          ws.send(JSON.stringify({ type: "chat.voice", id: crypto.randomUUID(), mime: "audio/webm", audioB64: b64 }));
          currentTurn = null;
        }
      };
      recorder.start();
      recStart = Date.now();
      mic.classList.add("rec");
      $("rec-hint").hidden = false;
    } catch (err) {
      recorder = null;
      bubble("error", `无法录音：${err.message || err}`);
    }
  }

  function stopRec() {
    if (recorder && recorder.state === "recording") recorder.stop();
  }

  mic.addEventListener("pointerdown", (e) => { e.preventDefault(); void startRec(); });
  mic.addEventListener("pointerup", stopRec);
  mic.addEventListener("pointerleave", () => { if (recorder) stopRec(); });
  if (!supported()) mic.style.display = "none";

  // Service Worker（可选缓存，失败不影响使用）
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  connect();
})();
