/**
 * Dito PWA 客户端（重制版）：扫码/粘贴配对 → WebSocket 聊天 → 多对话管理 → dito voice。
 * 设计语言与 dito.dito.asia 一致；协议见桌面端仓库 docs/protocol.md。GPL-3.0-only。
 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const logBox = $("chat-log");
  const connDot = $("conn-dot");
  const connText = $("conn-text");
  const voiceView = $("voice-view");
  const voiceLast = $("voice-last");
  const orb = $("orb");

  // ── 配对信息：URL 参数优先，其次 localStorage（按房间隔离） ────────
  const qs = new URLSearchParams(location.search);
  const pathRoom = location.pathname.match(/^\/p\/([a-z0-9-]+)$/)?.[1] ?? "";
  let room = qs.get("room") || pathRoom || "";
  let pairToken = qs.get("k") || "";
  const storeKey = () => `dito-device-${room}`;
  let deviceToken = room ? localStorage.getItem(storeKey()) || "" : "";
  const ROOMS_KEY = "dito-rooms";

  let ws = null;
  let backoff = 2;
  let closedByUser = false;
  let everConnected = false;

  // 会话状态
  let currentConv = null; // 当前对话 id
  let convs = []; // 对话列表缓存
  let voiceMode = false; // 语音回传（dito voice 打开时为真）
  /** turnId -> {el, text}：本轮回复的流式气泡 */
  const turns = new Map();
  /** turnId -> {url}：已收到的 TTS 音频（Blob URL，可重播） */
  const ttsAudio = new Map();
  /** turnId -> true：客户端主动请求过合成（到达后自动播放） */
  const ttsRequested = new Map();

  // ── 小工具 ──────────────────────────────────────────────────────
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmt = (text) => {
    let html = esc(text);
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    return html;
  };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch {} };

  let toastTimer = null;
  function toast(text, ms = 2400) {
    const t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  function relTime(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "";
    const d = Date.now() - t;
    if (d < 60_000) return "刚刚";
    if (d < 3600_000) return `${Math.floor(d / 60_000)} 分钟前`;
    if (d < 86400_000) return `${Math.floor(d / 3600_000)} 小时前`;
    if (d < 7 * 86400_000) return `${Math.floor(d / 86400_000)} 天前`;
    const dt = new Date(t);
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }

  // ── 视图切换 ────────────────────────────────────────────────────
  function showPair() {
    $("pair-view").hidden = false;
    $("chat-view").hidden = true;
    closeDrawer();
  }
  function showChat() {
    $("pair-view").hidden = true;
    $("chat-view").hidden = false;
    closeDrawer();
    renderSaved(); // 配对面元素隐藏后刷新保存列表（供解除配对后返回）
  }

  function pairLine(text, cls = "") {
    const box = $("pair-log");
    const div = document.createElement("div");
    div.className = `t-line ${cls}`;
    div.innerHTML = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
  }

  function setStatus(cls, text) {
    connDot.className = `dot ${cls}`;
    connText.textContent = text;
  }

  // ── WebSocket ───────────────────────────────────────────────────
  function connect() {
    if (!room || (!pairToken && !deviceToken)) {
      renderSaved();
      if (!room) pairLine("# 未指定房间：请扫码或从下方列表选择电脑", "err");
      return;
    }
    const token = deviceToken ? `device=${deviceToken}` : `pair=${pairToken}`;
    const url = `${location.protocol === "https:" ? "wss://" : "ws://"}${location.host}/ws/${room}?${token}`;
    setStatus("wait", "连接中…");
    if (!$("pair-view").hidden) pairLine(`> 正在连接电脑 <span class="me">${esc(room)}</span> …`);
    ws = new WebSocket(url);

    ws.onopen = () => {
      backoff = 2;
      if (deviceToken) {
        setStatus("on", "已连接");
        everConnected = true;
        showChat();
        send({ type: "session.list" });
        send({ type: "voice.mode", on: voiceMode }); // 重连后同步语音回传状态
      } else {
        pairLine("> 等待电脑端确认配对…");
        const name = /iPhone|iPad/.test(navigator.userAgent) ? "iPhone · PWA" : /Android/.test(navigator.userAgent) ? "Android · PWA" : "浏览器 · PWA";
        ws.send(JSON.stringify({ type: "pair.hello", name, platform: "pwa" }));
      }
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      handle(m);
    };
    ws.onclose = (ev) => {
      ttsRequested.clear();
      if (ev.code === 1008) {
        // 中继明确拒绝：房间离线 / 设备未登记 / 配对令牌失效 —— 不再自动重连
        const reason = String(ev.reason || "");
        deviceToken = "";
        try { localStorage.removeItem(storeKey()); } catch {}
        showPair();
        if (!$("pair-view").hidden) pairLine(`✗ ${reasonText(reason)}`, "err");
        toast(reasonText(reason));
        return;
      }
      setStatus("off", "连接断开");
      if (closedByUser) return;
      setTimeout(connect, (backoff = Math.min(backoff * 2, 30)) * 1000);
    };
    ws.onerror = () => {};
  }

  function reasonText(reason) {
    if (reason.includes("room offline")) return "电脑端不在线（先在电脑上运行 dito mobile）";
    if (reason.includes("unknown device")) return "这台设备已被解除配对，请重新扫码";
    if (reason.includes("invalid pair token")) return "配对链接已失效，请重新扫码";
    if (reason.includes("room full")) return "连接数已满";
    return reason ? `连接被拒绝：${reason}` : "连接被拒绝";
  }

  function send(payload) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  // ── 消息处理 ────────────────────────────────────────────────────
  function handle(m) {
    switch (m.type) {
      case "pair.ok":
        saveToken(m.deviceToken);
        setStatus("on", "已连接");
        pairLine("✓ 电脑端已确认，配对成功", "ok");
        showChat();
        send({ type: "session.list" });
        break;
      case "pair.rejected":
        closedByUser = true;
        showPair();
        pairLine("✗ 电脑端拒绝了配对", "err");
        break;
      case "device.ok":
        break;
      case "replaced":
        toast("本连接在其他页面被顶替");
        break;
      case "host.lost":
        setStatus("wait", "电脑端离线，等待上线…");
        break;
      case "chat.delta": {
        const turn = turns.get(m.id);
        if (!turn) break;
        turn.text += m.delta || "";
        turn.el.innerHTML = fmt(turn.text) + '<span class="cursor"></span>';
        scrollBottom();
        if (currentConv && voiceView.hidden === false) voiceLast.textContent = turn.text;
        break;
      }
      case "chat.tool": {
        const chip = document.createElement("div");
        chip.className = "msg tool";
        chip.textContent = `⚙ ${m.name}${m.argsShort ? " " + m.argsShort : ""}`;
        logBox.appendChild(chip);
        scrollBottom();
        break;
      }
      case "chat.error": {
        const turn = m.id ? turns.get(m.id) : null;
        if (turn) { turn.el.remove(); turns.delete(m.id); }
        bubble("error", `出错：${m.message || "未知"}`);
        if (m.id === voiceTurnId) setOrbState("idle");
        scrollBottom();
        break;
      }
      case "chat.end": {
        const turn = turns.get(m.id);
        if (turn) {
          const text = (m.text ?? turn.text).trim();
          turn.el.innerHTML = fmt(text || "（本轮没有文字回复）");
          turns.delete(m.id);
          addTtsButton(turn.el, m.id);
        }
        if (m.id === voiceTurnId) {
          voiceTurnId = null;
          voiceLast.textContent = m.text || "";
          voiceLast.classList.add("has");
          setOrbState("idle");
        }
        buzz(12);
        scrollBottom();
        send({ type: "session.list" }); // 回复完成后刷新抽屉里的标题/预览
        break;
      }
      case "chat.tts":
        onTtsAudio(m);
        break;
      case "session.list":
        applySessionList(m);
        break;
      case "session.history":
        if (m.id === currentConv) renderHistory(m.items || []);
        break;
      case "voice.mode":
        if (!m.on && !voiceView.hidden) closeVoice();
        break;
    }
  }

  function saveToken(token) {
    deviceToken = token;
    try { localStorage.setItem(storeKey(), token); } catch {}
    try {
      const rooms = JSON.parse(localStorage.getItem(ROOMS_KEY) || "[]");
      const hit = rooms.find((r) => r.room === room);
      if (hit) hit.ts = Date.now();
      else rooms.unshift({ room, ts: Date.now() });
      localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms.slice(0, 8)));
    } catch {}
  }

  // ── 气泡渲染 ────────────────────────────────────────────────────
  function bubble(kind, text) {
    const div = document.createElement("div");
    div.className = `msg ${kind}`;
    div.innerHTML = fmt(text);
    logBox.appendChild(div);
    scrollBottom();
    return div;
  }

  function scrollBottom() {
    logBox.scrollTop = logBox.scrollHeight;
  }

  function clearLog() {
    logBox.innerHTML = "";
    turns.clear();
  }

  function emptyState(title) {
    logBox.innerHTML = `<div class="empty-state"><b><span class="accent-mono">#</span> ${esc(title)}</b><br>说点什么吧，回复会在这里流式出现</div>`;
  }

  function renderHistory(items) {
    clearLog();
    if (!items.length) {
      emptyState("新对话");
      return;
    }
    for (const it of items) {
      if (it.role === "user") bubble("user", it.text);
      else if (it.role === "assistant") bubble("assistant", it.text);
    }
    scrollBottom();
  }

  function addTtsButton(assistantEl, turnId, requestable = true) {
    if (assistantEl.querySelector(".tts-btn")) return;
    const btn = document.createElement("button");
    btn.className = "tts-btn";
    btn.type = "button";
    btn.setAttribute("aria-label", "播放语音");
    btn.innerHTML = '<svg viewBox="0 0 24 24" class="ic"><path d="M4 9v6h3.5L12 19V5L7.5 9H4Z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    btn.onclick = () => {
      const cached = ttsAudio.get(turnId);
      if (cached) { playUrl(cached.url, btn); return; }
      if (!requestable) { toast("这条历史消息不在语音缓存里"); return; }
      ttsRequested.set(turnId, true);
      send({ type: "tts.request", id: turnId });
      toast("正在合成语音…");
    };
    assistantEl.appendChild(btn);
    if (ttsAudio.has(turnId)) btn.dataset.ready = "1";
  }

  function onTtsAudio(m) {
    try {
      const bin = atob(m.audioB64 || "");
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: m.mime || "audio/wav" });
      const entry = { url: URL.createObjectURL(blob) };
      ttsAudio.set(m.id, entry);
      const btn = logBox.querySelector(`.msg[data-turn="${CSS.escape(m.id)}"] .tts-btn`);
      if (btn) btn.dataset.ready = "1";
      if (ttsRequested.get(m.id)) {
        ttsRequested.delete(m.id);
        playUrl(entry.url, btn);
      } else if (!voiceView.hidden) {
        // 语音模式：全屏界面里自动播放
        playUrl(entry.url);
      }
    } catch {
      /* 音频解码失败忽略 */
    }
  }

  let currentAudio = null;
  function playUrl(url, btn) {
    try {
      currentAudio?.pause();
      const a = new Audio(url);
      currentAudio = a;
      window.__ditoAudio = a; // 调试钩子
      if (btn) {
        btn.classList.add("playing");
        a.onended = a.onerror = () => btn.classList.remove("playing");
      }
      a.play().catch((err) => toast(`浏览器拦截了播放（${err?.name || "unknown"}），再点一次试试`));
    } catch {}
  }

  /** iOS/Safari 解锁音频：首次触摸后允许程序化播放 */
  function unlockAudio() {
    try {
      const a = new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=");
      a.volume = 0;
      void a.play().catch(() => {});
    } catch {}
  }
  document.addEventListener("pointerdown", unlockAudio, { once: true, capture: true });

  // ── 会话（抽屉） ────────────────────────────────────────────────
  function applySessionList(m) {
    convs = m.items || [];
    const nextActive = m.active || convs[0]?.id || null;
    $("device-info").textContent = `房间 ${room} · ${convs.length} 个对话`;
    const changed = nextActive !== currentConv;
    currentConv = nextActive;
    renderConvList();
    if (changed) {
      clearLog();
      const meta = convs.find((c) => c.id === currentConv);
      if (meta && meta.messageCount > 0) send({ type: "session.history", id: currentConv });
      else emptyState(meta?.title || "新对话");
    }
  }

  function renderConvList() {
    const list = $("conv-list");
    list.innerHTML = "";
    if (!convs.length) {
      list.innerHTML = '<div class="empty-state" style="margin:20px auto">还没有对话</div>';
      return;
    }
    for (const c of convs) {
      const item = document.createElement("div");
      item.className = `conv-item${c.id === currentConv ? " active" : ""}`;
      const main = document.createElement("div");
      main.className = "c-main";
      main.innerHTML = `<div class="c-title">${esc(c.title || "新对话")}</div><div class="c-sub">${esc(c.preview || "还没有消息")}</div>`;
      const when = document.createElement("span");
      when.className = "c-when";
      when.textContent = relTime(c.updatedAt);
      const del = document.createElement("button");
      del.className = "c-del";
      del.type = "button";
      del.setAttribute("aria-label", "删除对话");
      del.innerHTML = '<svg viewBox="0 0 24 24" class="ic"><path d="M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13M10 11v6m4-6v6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      del.onclick = (e) => {
        e.stopPropagation();
        if (!confirm(`删除对话「${c.title || "新对话"}」？\n删除后不可恢复。`)) return;
        send({ type: "session.delete", id: c.id });
      };
      item.append(main, when, del);
      item.onclick = () => {
        if (c.id !== currentConv) send({ type: "session.switch", id: c.id });
        closeDrawer();
      };
      list.appendChild(item);
    }
  }

  function openDrawer() {
    $("drawer").hidden = false;
    $("drawer-mask").hidden = false;
    send({ type: "session.list" }); // 打开时刷新标题/预览/排序
  }
  function closeDrawer() {
    $("drawer").hidden = true;
    $("drawer-mask").hidden = true;
  }
  $("menu-btn").onclick = openDrawer;
  $("drawer-mask").onclick = closeDrawer;
  $("new-chat").onclick = () => {
    send({ type: "session.new" });
    closeDrawer();
  };
  $("unpair").onclick = () => {
    if (!confirm("解除与这台电脑的配对？\n重新连接需要再次扫码。")) return;
    closedByUser = true;
    try { localStorage.removeItem(storeKey()); } catch {}
    try {
      const rooms = JSON.parse(localStorage.getItem(ROOMS_KEY) || "[]").filter((r) => r.room !== room);
      localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
    } catch {}
    location.reload();
  };

  // ── 发送 ────────────────────────────────────────────────────────
  $("chat-form").onsubmit = (e) => {
    e.preventDefault();
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text) return;
    if (!ws || ws.readyState !== 1) { toast("还没连上电脑"); return; }
    if (!logBox.querySelector(".msg")) clearLog();
    bubble("user", text);
    const id = uuid();
    const el = bubble("assistant", "");
    el.dataset.turn = id;
    turns.set(id, { el, text: "" });
    send({ type: "chat.user", id, text });
    input.value = "";
    scrollBottom();
  };

  // ── 录音（按住说话，聊天区与语音球共用） ────────────────────────
  let recorder = null;
  let recStream = null;
  let chunks = [];
  let recStart = 0;
  let recording = false;
  let cancelled = false;
  let voiceTurnId = null; // 语音球发起的一轮

  const supported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

  async function startRec() {
    if (!supported() || recording) return false;
    if (!ws || ws.readyState !== 1) { toast("还没连上电脑"); return false; }
    cancelled = false;
    try {
      recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
      recorder = new MediaRecorder(recStream, { mimeType: mime });
      chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = onRecStop;
      recorder.start();
      recStart = Date.now();
      recording = true;
      return true;
    } catch (err) {
      recorder = null;
      toast(`无法录音：${err.message || err}`);
      return false;
    }
  }

  async function onRecStop() {
    recStream?.getTracks().forEach((t) => t.stop());
    recStream = null;
    recording = false;
    const blob = new Blob(chunks, { type: "audio/webm" });
    recorder = null;
    if (cancelled || Date.now() - recStart < 500) {
      // 取消或误触：语音球回到待机
      if (!voiceView.hidden && voiceTurnId === null) setOrbState("idle");
      return;
    }
    const b64 = await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(",")[1] || "");
      fr.readAsDataURL(blob);
    });
    if (!b64 || !ws || ws.readyState !== 1) return;
    const id = uuid();
    if (voiceView.hidden) {
      if (!logBox.querySelector(".msg")) clearLog();
      bubble("user", "🎙 语音消息");
      const el = bubble("assistant", "");
      el.dataset.turn = id;
      turns.set(id, { el, text: "" });
    } else {
      voiceTurnId = id;
      setOrbState("think", "思考中");
      voiceLast.classList.remove("has");
      voiceLast.textContent = "";
    }
    send({ type: "chat.voice", id, mime: "audio/webm", audioB64: b64 });
    scrollBottom();
  }

  function stopRec(cancel = false) {
    if (!recording) return;
    cancelled = cancel;
    try {
      if (recorder?.state === "recording") recorder.stop();
    } catch {}
  }

  // 聊天区麦克风：按住说话，滑出取消
  const mic = $("mic");
  mic.addEventListener("pointerdown", async (e) => {
    e.preventDefault();
    if (!(await startRec())) return;
    mic.classList.add("rec");
    $("rec-bar").hidden = false;
  });
  mic.addEventListener("pointerup", () => {
    mic.classList.remove("rec");
    $("rec-bar").hidden = true;
    stopRec(false);
  });
  mic.addEventListener("pointerleave", () => {
    if (!recording) return;
    mic.classList.remove("rec");
    $("rec-bar").hidden = true;
    stopRec(true);
  });
  $("rec-cancel").onclick = () => {
    mic.classList.remove("rec");
    $("rec-bar").hidden = true;
    stopRec(true);
  };
  if (!supported()) mic.style.display = "none";

  // ── dito voice 全屏模式 ─────────────────────────────────────────
  function setOrbState(state, label) {
    voiceView.classList.toggle("recording", state === "rec");
    orb.classList.toggle("hold", state === "rec");
    orb.classList.toggle("think", state === "think");
    orb.classList.toggle("speak", state === "speak");
    $("voice-state").textContent = label ?? { rec: "聆听中", think: "思考中", speak: "说话中", idle: "待机" }[state];
    $("voice-sub").textContent = state === "idle" ? "按住圆球说话，松开发送" : state === "rec" ? "松开发送 · 滑出取消" : "";
  }

  $("voice-btn").onclick = () => {
    if (!ws || ws.readyState !== 1) { toast("还没连上电脑"); return; }
    voiceView.hidden = false;
    voiceMode = true;
    send({ type: "voice.mode", on: true });
    setOrbState("idle");
  };
  function closeVoice() {
    voiceView.hidden = true;
    stopRec(true);
    voiceMode = false;
    send({ type: "voice.mode", on: false });
  }
  $("voice-close").onclick = closeVoice;

  orb.addEventListener("pointerdown", async (e) => {
    e.preventDefault();
    if (!(await startRec())) return;
    setOrbState("rec");
  });
  orb.addEventListener("pointerup", () => {
    if (!recording) return;
    setOrbState("think", "思考中");
    stopRec(false);
  });
  orb.addEventListener("pointerleave", () => {
    if (!recording) return;
    stopRec(true);
    setOrbState("idle");
  });
  if (!supported()) orb.disabled = true;

  // ── 扫码（BarcodeDetector 可用时；iOS 走系统相机扫码） ──────────
  async function scanQr() {
    if (!("BarcodeDetector" in window)) {
      toast("此浏览器不支持应用内扫码，请用系统相机扫终端里的二维码");
      return;
    }
    const video = $("scan-video");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      video.srcObject = stream;
      video.hidden = false;
      const frame = document.createElement("div");
      frame.id = "scan-frame";
      const cancel = document.createElement("button");
      cancel.id = "scan-cancel";
      cancel.className = "btn ghost";
      cancel.textContent = "取消";
      document.body.append(frame, cancel);
      const stop = () => {
        stream.getTracks().forEach((t) => t.stop());
        video.hidden = true;
        frame.remove();
        cancel.remove();
        clearInterval(timer);
      };
      cancel.onclick = stop;
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      const timer = setInterval(async () => {
        try {
          const codes = await detector.detect(video);
          if (!codes.length) return;
          const raw = codes[0].rawValue;
          const u = new URL(raw);
          const r = u.pathname.match(/^\/p\/([a-z0-9-]+)$/)?.[1];
          const k = u.searchParams.get("k");
          stop();
          if (!r || !k) { toast("二维码不是 dito 配对码"); return; }
          if (u.origin !== location.origin) location.href = `${u.origin}/p/${r}?k=${encodeURIComponent(k)}`;
          else location.href = `/p/${r}?k=${encodeURIComponent(k)}`;
        } catch {}
      }, 350);
    } catch (err) {
      toast(`无法打开相机：${err.message || err}`);
    }
  }
  if ("BarcodeDetector" in window) {
    $("scan-btn").hidden = false;
    $("scan-btn").onclick = scanQr;
  }

  // ── 配对表单 / 已保存的电脑 ─────────────────────────────────────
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
      pairLine("✗ 无法识别配对链接（形如 https://…/p/r-xxxx?k=…）", "err");
    }
  };

  function renderSaved() {
    const box = $("saved-box");
    const list = $("saved-list");
    list.innerHTML = "";
    let rooms = [];
    try { rooms = JSON.parse(localStorage.getItem(ROOMS_KEY) || "[]"); } catch {}
    rooms = rooms.filter((r) => localStorage.getItem(`dito-device-${r.room}`));
    box.hidden = rooms.length === 0;
    for (const r of rooms) {
      const item = document.createElement("div");
      item.className = "saved-item";
      item.innerHTML = `<span class="mono">r-${esc(r.room.replace(/^r-/, ""))}</span><span class="when">${relTime(new Date(r.ts).toISOString())}</span>`;
      item.onclick = () => {
        room = r.room;
        pairToken = "";
        deviceToken = localStorage.getItem(storeKey()) || "";
        closedByUser = false;
        everConnected = false;
        currentConv = null;
        connect();
      };
      list.appendChild(item);
    }
  }

  // ── 启动 ────────────────────────────────────────────────────────
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  showPair();
  if (!room) {
    // 已安装 PWA 从主屏启动（/p/ 无房间）：自动连最近一台电脑
    let rooms = [];
    try { rooms = JSON.parse(localStorage.getItem(ROOMS_KEY) || "[]"); } catch {}
    const last = rooms.find((r) => localStorage.getItem(`dito-device-${r.room}`));
    if (last) {
      room = last.room;
      deviceToken = localStorage.getItem(storeKey()) || "";
      pairLine(`> 连接上次使用的电脑 <span class="me">${esc(room)}</span> …`);
      connect();
    }
  } else {
    connect();
  }
})();
