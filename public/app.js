/* JJ-PA front-end. Status comes from SSE; the orb state is event-driven (no idle polling). */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);

  const JV = window.JJVoice;
  const cleanT = (t) => (JV ? JV.cleanTranscript(t) : String(t || "").trim());
  // v2.2: never address the user as "sir".
  function stripSir(t) {
    return String(t || "")
      .replace(/^\s*sir\s*[,.!]+\s*/i, "")
      .replace(/,\s*sir\b(?=\s*[,.!?;:]|\s*$)/gi, "")
      .replace(/\bsir\s*,\s*/gi, "")
      .replace(/\s+sir\b(?=\s*[.!?]|$)/gi, "");
  }

  const state = {
    conversationId: null,
    busy: false,
    speak: localStorage.getItem("jj.speak") !== "off",
    ai: null,
    savePrompt: null,
    micOn: false,
    session: false,
    inCall: false,
    paused: false,
    recognition: null,
    recWanted: false,
    recorder: null,
    recChunks: [],
    recStream: null,
    sessionTranscript: [],
    sessionStart: 0,
    otherTalk: false,
    speaking: false,
    speakResolve: null,
    weeklySpoken: false,
    events: null,
    status: null,
    workingUntil: { jj: 0, finder: 0, fixie: 0 },
    statusHoldTimer: null,
    micBlocked: false,
    audioCtx: null,
    analyser: null,
    analyserFrame: 0,
    ttsAudio: null,
    ttsUrl: "",
    ttsQueue: [],
    ttsPumping: false,
    speakGen: 0,
    chatAbort: null,
    ttsAbort: null,
    pendingUtter: "",
    silenceTimer: null,
    lastCommitted: "",
    lastCommittedAt: 0,
    sendSeq: 0,
    explicitSpeech: false,
    bargeHits: 0,
    gestureArmed: false,
    hearing: false,
    recognitionMuted: false,
    userMicMuted: (() => { try { return localStorage.getItem("jj.micMuted") === "1"; } catch (e) { return false; } })(),
    echoCooldownTimer: null,
    firstPhraseSent: false,
    outputAnalyser: null,
    playCtx: null,
    // v2.2
    voicePreset: (window.JJVoices && window.JJVoices.normalizePreset(localStorage.getItem("jj.voicePreset"))) || "jarvis",
    jarvisPolish: localStorage.getItem("jj.jarvisPolish") !== "off",
    typedQueue: [],
    interim: "",
    earlySent: "",
    earlySentAt: 0,
    fromWake: false,
    hasRealUtterance: false,
    falseWakeTimer: 0,
    sessionConvAtStart: null,
    playbackStartedAt: 0,
    bargeSince: 0,
    currentSpokenText: "",
    spokenTail: "",
    spokenTailUntil: 0,
    ttsPrefetch: new Map(),
    camStream: null,
    interrupted: false,
  };

  function appendSources(bubble, sources) {
    if (!bubble || !sources || !sources.length) return;
    const box = document.createElement("div");
    box.className = "sources";
    const label = document.createElement("div");
    label.className = "sources-label";
    label.textContent = "Sources";
    box.appendChild(label);
    for (const s of sources) {
      if (!s || !/^https?:\/\//i.test(s.url || "")) continue;
      const a = document.createElement("a");
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = s.title || s.url;
      box.appendChild(a);
    }
    if (box.querySelector("a")) bubble.appendChild(box);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function renderText(s) {
    let h = escapeHtml(s);
    h = h.replace(/```([\s\S]*?)```/g, (_, c) => "<pre><code>" + c.replace(/^\w*\n/, "") + "</code></pre>");
    h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    h = h.replace(/\[([^\]\n]+)\]\((\/api\/[^)\s]+|https:\/\/[^)\s]+)\)/g, (_, label, href) => {
      const dl = href.indexOf("/api/tinkercad/stl/") === 0 ? ' class="stl-download" download' : ' target="_blank" rel="noopener"';
      return '<a href="' + href + '"' + dl + ">" + label + "</a>";
    });
    h = h.replace(/(^|\n)((?:[ \t]*[-*•] .+(?:\n|$))+)/g, (_, lead, block) => {
      const items = block.trim().split(/\n/).map((line) => "<li>" + line.replace(/^[ \t]*[-*•]\s+/, "") + "</li>").join("");
      return lead + "<ul>" + items + "</ul>";
    });
    return h;
  }
  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }
  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ credentials: "same-origin" }, opts || {}));
    if (!r.ok) {
      let d = {};
      try { d = await r.json(); } catch (e) {}
      throw new Error(d.error || d.detail || r.status + " " + r.statusText);
    }
    return r;
  }
  const jsonPost = (url, body) => api(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });

  function scrollBottom() {
    const c = $("chat");
    c.scrollTop = c.scrollHeight;
  }

  function hideWelcome() { $("welcome").hidden = true; }

  function orbMarkup() {
    const wrap = document.createElement("span");
    wrap.className = "jj-orb avatar-orb";
    if (window.JJOrb) window.JJOrb.mountOrb(wrap);
    return wrap.outerHTML;
  }

  function addMessage(role, text, opts = {}) {
    hideWelcome();
    const el = document.createElement("div");
    el.className = "msg " + role + (opts.notice ? " notice" : "");
    if (role === "assistant") {
      el.innerHTML = '<div class="avatar avatar-orb">' + orbMarkup() + '</div><div class="bubble' + (opts.offline ? " offline" : "") + '"></div>';
    } else {
      el.innerHTML = '<div class="bubble"></div>';
    }
    const bub = el.querySelector(".bubble");
    bub.innerHTML = opts.typing ? '<span class="typing"><i></i><i></i><i></i></span>' : renderText(text || "");
    if (opts.sources) appendSources(bub, opts.sources);
    $("messages").appendChild(el);
    updateOrbState();
    scrollBottom();
    return el.querySelector(".bubble");
  }

  function clearChat() {
    $("messages").innerHTML = "";
    $("welcome").hidden = false;
    $("chatTitle").textContent = "New chat";
    hideSavePrompt();
    state.conversationId = null;
    updateOrbState();
  }

  async function newChat() {
    if (state.session) await endSession(false);
    clearChat();
    try {
      const r = await (await jsonPost("/api/conversations")).json();
      state.conversationId = r.conversation.id;
    } catch (e) { /* created lazily on first message */ }
    markActiveRecent();
    $("input").focus();
  }

  async function openConversation(id) {
    try {
      const r = await (await api("/api/conversations/" + encodeURIComponent(id))).json();
      const conv = r.conversation;
      $("messages").innerHTML = "";
      state.conversationId = conv.id;
      for (const m of conv.messages || []) {
        if (m.role === "user" || m.role === "assistant") {
          addMessage(m.role, m.content, { offline: m.offline, notice: m.kind === "notice", sources: m.sources });
        }
      }
      if (!(conv.messages || []).length) $("welcome").hidden = false;
      $("chatTitle").textContent = (r.index && r.index.title) || conv.title || "Conversation";
      hideSavePrompt();
      if (conv.save_prompt && conv.save_prompt.status === "pending") showSavePrompt(conv.id, conv.save_prompt);
      markActiveRecent();
      if (window.innerWidth < 960) closeSidebar();
    } catch (e) { toast("Could not open that conversation."); }
  }

  function canSpeakCallReply() {
    return !!(state.speak && state.inCall);
  }

  async function send(text, source = "text", opts = {}) {
    text = (text || "").trim();
    if (!text) return null;
    if (source === "voice") text = cleanT(text);
    // v2.1/v2.2: typed messages sent while JJ is still replying are shown immediately and queued.
    if (source === "text" && state.busy && !opts.fromQueue) {
      const b = addMessage("user", text);
      if (b && b.parentElement) b.parentElement.classList.add("queued");
      state.typedQueue.push({ text, el: b && b.parentElement });
      scrollBottom();
      return null;
    }
    if (state.busy) {
      setTimeout(() => send(text, source, opts), 200);
      return null;
    }
    // v2.2 camera vision voice/text trigger ("Hey JJ, look at this", "what am I holding", etc.)
    if (!opts.skipVision && JV && JV.isVisionTrigger(text) && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      warmCamera();
      const snap = await captureCameraSnapshot(false);
      if (snap) return await sendVision(text, snap, source);
      if (source === "voice") toast("Camera unavailable. Check camera permissions for this site.");
    }
    const sendId = ++state.sendSeq;
    const speakThis = source === "voice" && canSpeakCallReply();
    const startedConversationId = state.conversationId;
    state.firstPhraseSent = false;
    state.interrupted = false;
    state.busy = true;
    updateOrbState();
    // v2.2: composer stays enabled so more typed messages can be queued.
    if (!(state.session && source === "voice")) stopSpeaking();
    if (!opts.alreadyShown) addMessage("user", text);
    const bubble = addMessage("assistant", "", { typing: true });
    let reply = "";
    let sources = [];
    let aborted = false;
    let textEl = null;
    let spoken = 0;
    let spokeAnything = false;
    const queueSentences = (final) => {
      if (!speakThis || state.interrupted || !state.inCall || sendId !== state.sendSeq) return;
      while (true) {
        const restRaw = reply.slice(spoken);
        const cut = JV ? JV.nextChunkEnd(restRaw, !spokeAnything, false) : -1;
        if (cut < 0) break;
        enqueueSpokenSentence(restRaw.slice(0, cut));
        spokeAnything = true;
        spoken += cut;
      }
      if (final && reply.slice(spoken).trim()) {
        enqueueSpokenSentence(reply.slice(spoken));
        spokeAnything = true;
        spoken = reply.length;
      }
    };
    const setText = (t) => {
      if (!textEl) {
        bubble.innerHTML = "";
        textEl = document.createElement("div");
        textEl.className = "bubble-text";
        bubble.appendChild(textEl);
      }
      textEl.textContent = t;
    };
    try {
      state.chatAbort = new AbortController();
      const r = await api("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, conversation_id: state.conversationId, source, device: document.body.dataset.device || "desktop" }),
        signal: state.chatAbort.signal,
      });
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        if (sendId !== state.sendSeq || (source === "voice" && !state.inCall)) {
          aborted = true;
          try { reader.cancel(); } catch (e) {}
          break;
        }
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "start" && ev.conversation_id) state.conversationId = ev.conversation_id;
          if (ev.type === "token") {
            reply += ev.text;
            setText(stripSir(reply));
            scrollBottom();
            queueSentences(false);
          }
          if (ev.type === "replace") {
            reply = ev.text;
            setText(stripSir(reply));
          }
          if (ev.type === "done") {
            if (ev.helper_prompt && window.__JJHelper) window.__JJHelper.show(true);
            if (ev.conversation_id) state.conversationId = ev.conversation_id;
            if (ev.sources) sources = ev.sources;
            if (ev.offline) bubble.classList.add("offline");
            if (ev.save_resolved) {
              hideSavePrompt();
              if (ev.save_resolved.accepted) $("chatTitle").textContent = ev.save_resolved.title || $("chatTitle").textContent;
            }
          }
          if (ev.type === "error") reply = "Sorry, something went wrong: " + ev.error;
        }
      }
      reply = stripSir(reply);
      bubble.innerHTML = '<div class="bubble-text">' + renderText(reply || "…") + "</div>";
      appendSources(bubble, sources);
    } catch (e) {
      if (e && e.name === "AbortError") {
        aborted = true;
        bubble.innerHTML = '<div class="bubble-text">' + renderText(stripSir(reply) || "…") + "</div>";
      } else {
        bubble.textContent = "Sorry, I couldn't reach JJ. " + e.message;
      }
    }
    if (sendId === state.sendSeq) {
      state.busy = false;
      state.chatAbort = null;
    }
    updateOrbState();
    scrollBottom();
    loadRecent();
    if (state.conversationId && startedConversationId && state.conversationId !== startedConversationId && !state.typedQueue.length) {
      await openConversation(state.conversationId);
    }
    if (source === "voice" && state.inCall) state.sessionTranscript.push("JJ: " + reply);
    if (speakThis && state.inCall && sendId === state.sendSeq && !aborted && reply) {
      queueSentences(true);
      prefetchNext();
      await waitForSpeechQueue();
    }
    drainTypedQueue();
    return reply;
  }

  function drainTypedQueue() {
    if (state.busy || !state.typedQueue.length) return;
    const queued = state.typedQueue.splice(0);
    queued.forEach((q) => q.el && q.el.classList.remove("queued"));
    setTimeout(() => send(queued.map((q) => q.text).join("\n"), "text", { fromQueue: true, alreadyShown: true }), 0);
  }

  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const t = $("input").value;
    $("input").value = "";
    if (!t.trim()) return;
    autosize();
    send(t, "text");
  });
  $("input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("composer").requestSubmit();
    }
  });
  function autosize() {
    const i = $("input");
    i.style.height = "auto";
    i.style.height = Math.min(i.scrollHeight, 180) + "px";
  }
  $("input").addEventListener("input", autosize);

  function showSavePrompt(cid, sp) {
    if (cid !== state.conversationId) return;
    state.savePrompt = Object.assign({ cid }, sp);
    $("saveQuestion").textContent = sp.question;
    const opts = $("saveOptions");
    opts.innerHTML = "";
    opts.hidden = (sp.matches || []).length < 2;
    (sp.matches || []).forEach((m, i) => {
      const l = document.createElement("label");
      const when = m.updated_at ? new Date(m.updated_at).toLocaleString() : "";
      l.innerHTML = '<input type="radio" name="saveTarget" value="' + escapeHtml(m.id) + '" ' + (i === 0 ? "checked" : "") + "/> " +
        escapeHtml(m.title) + (when ? " <span class='muted'>· " + escapeHtml(when) + "</span>" : "") +
        (m.confidence === "uncertain" ? " <span class='muted'>(possible match)</span>" : "");
      opts.appendChild(l);
    });
    $("saveYes").textContent = (sp.matches || []).length > 1 ? "Yes, save to selected" : "Yes, save it there";
    $("savePrompt").hidden = false;
    scrollBottom();
    requestAnimationFrame(scrollBottom);
  }
  function hideSavePrompt() { state.savePrompt = null; $("savePrompt").hidden = true; }

  async function decideSave(accept) {
    if (!state.savePrompt) return;
    const sel = document.querySelector('input[name="saveTarget"]:checked');
    const cid = state.savePrompt.cid;
    try {
      const res = await (await jsonPost("/api/save-decision", {
        conversation_id: cid,
        accept,
        target_id: sel ? sel.value : null,
      })).json();
      hideSavePrompt();
      addMessage("assistant", res.reply);
      if (res.accepted) {
        state.conversationId = res.conversation_id;
        $("chatTitle").textContent = res.title || $("chatTitle").textContent;
      }
      loadRecent();
      if (canSpeakCallReply()) await speakText(res.reply);
    } catch (e) { toast(e.message); hideSavePrompt(); }
  }
  $("saveYes").onclick = () => decideSave(true);
  $("saveNo").onclick = () => decideSave(false);

  function openSidebar() {
    document.body.classList.add("sidebar-open");
    $("overlay").hidden = window.innerWidth >= 960;
  }
  function closeSidebar() {
    document.body.classList.remove("sidebar-open");
    $("overlay").hidden = true;
  }
  $("menuBtn").onclick = () => (document.body.classList.contains("sidebar-open") ? closeSidebar() : openSidebar());
  $("closeSidebar").onclick = closeSidebar;
  $("overlay").onclick = closeSidebar;
  $("newChatBtn").onclick = () => { newChat(); if (window.innerWidth < 960) closeSidebar(); };

  function setStatus(systems) {
    const now = Date.now();
    let holdMs = 0;
    for (const s of ["jj", "finder", "fixie"]) {
      if (systems && systems[s] === "working") state.workingUntil[s] = now + 700;
      const working = (systems && systems[s] === "working") || now < state.workingUntil[s];
      const d = $("dot-" + s);
      d.classList.toggle("working", !!working);
      d.title = working ? "Working" : "Idle";
      holdMs = Math.max(holdMs, state.workingUntil[s] - now);
    }
    if (holdMs > 0) {
      clearTimeout(state.statusHoldTimer);
      state.statusHoldTimer = setTimeout(() => setStatus(systems), holdMs + 20);
    }
  }

  async function loadRecent() {
    try {
      const r = await (await api("/api/conversations")).json();
      const list = $("recentList");
      list.innerHTML = "";
      const convs = r.conversations.filter((c) => c.message_count > 0);
      if (!convs.length) {
        list.innerHTML = '<li class="muted small">No conversations yet.</li>';
        return;
      }
      for (const c of convs) {
        const li = document.createElement("li");
        li.textContent = c.title || "Untitled";
        li.title = c.summary || c.title;
        li.dataset.id = c.id;
        li.onclick = () => openConversation(c.id);
        list.appendChild(li);
        if (c.id === state.conversationId && c.title && $("messages").children.length) {
          $("chatTitle").textContent = c.title;
        }
      }
      markActiveRecent();
    } catch (e) {}
  }
  function markActiveRecent() {
    document.querySelectorAll("#recentList li").forEach((li) => {
      li.classList.toggle("active", li.dataset.id === state.conversationId);
    });
  }

  function applyMemoryStatus(s) {
    const mem = s.memory || {};
    const auth = s.auth || {};
    const label = $("memoryLabel");
    const connect = $("connectDriveBtn");
    const disconnect = $("disconnectDriveBtn");
    if (mem.mode === "drive") {
      label.textContent = "Memory synced to Google Drive (JJ Memory/)";
      label.classList.add("drive");
      connect.hidden = true;
      disconnect.hidden = false;
    } else {
      const mode = mem.mode === "postgres" ? "Postgres mode" : "Temporary mode";
      label.textContent = "Memory is in " + mode + (auth.signed_in ? "" : " until Google Drive is connected");
      label.classList.remove("drive");
      connect.hidden = !s.google_configured;
      disconnect.hidden = !auth.signed_in;
    }
    const setup = $("setupBanner");
    if (s.setup && s.setup.google) {
      setup.textContent = s.setup.google;
      setup.hidden = false;
    } else setup.hidden = true;
    const aiBanner = $("aiBanner");
    if (!s.ai || !s.ai.online) {
      aiBanner.textContent = (s.ai && s.ai.message) || "No AI backend is configured yet.";
      aiBanner.hidden = false;
    } else aiBanner.hidden = true;
  }

  function connectEvents() {
    if (state.events) {
      try { state.events.close(); } catch (e) {}
    }
    const es = new EventSource("/api/events");
    state.events = es;
    es.addEventListener("status", (e) => {
      const d = JSON.parse(e.data);
      setStatus(d.systems);
    });
    es.addEventListener("finder_result", (e) => {
      const d = JSON.parse(e.data);
      if (d.save_prompt) showSavePrompt(d.conversation_id, d.save_prompt);
    });
    es.addEventListener("conversations_changed", () => loadRecent());
    es.addEventListener("weekly", (e) => {
      const w = JSON.parse(e.data);
      if (w && w.due) showWeekly(w);
    });
    es.onerror = () => {
      es.close();
      setTimeout(connectEvents, 3000);
    };
  }

  async function loadStatus() {
    try {
      const s = await (await api("/api/status")).json();
      state.status = s;
      state.ai = s.ai;
      setStatus(s.systems);
      applyMemoryStatus(s);
      if (s.weekly && s.weekly.due) showWeekly(s.weekly);
    } catch (e) {}
  }

  $("connectDriveBtn").onclick = () => { window.location.href = "/auth/google"; };
  $("disconnectDriveBtn").onclick = async () => {
    try {
      await jsonPost("/auth/logout");
      toast("Signed out. Memory is no longer syncing to Google Drive.");
      loadStatus();
    } catch (e) { toast(e.message); }
  };

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const END_CALL = /\b(?:jj[,.!\s]+)?(?:end|hang up|finish|stop)\s+(?:the\s+|this\s+)?(?:call|session)\b|\bgoodbye[,]?\s+jj\b|\bjj[,.!\s]+goodbye\b/i;
  const OTHER_TALK = /\b(?:hold on|one sec(?:ond)?|hang on|talking to (?:someone|my|him|her|them)|not you,? jj|i'?m on the phone|be right back|brb)\b/i;
  const BACK_TO_JJ = /\bjj\b/i;

  function setBadge(kind, text) {
    $("voiceBadge").className = "voice-badge " + kind;
    $("voiceBadgeText").textContent = text;
  }
  function showMicBlocked(detail) {
    state.micBlocked = true;
    const banner = $("micBanner");
    banner.textContent = detail || "Microphone permission is blocked. Allow the microphone for this site in your browser settings, then reload JJ-PA.";
    banner.hidden = false;
  }
  function updateVoiceUI() {
    const mic = $("micBtn");
    mic.classList.toggle("on", state.micOn && !state.session && !state.userMicMuted);
    mic.classList.toggle("user-muted", !!state.userMicMuted);
    mic.classList.toggle("live", state.session && !state.paused);
    mic.title = state.micOn ? "Mute microphone" : "Unmute microphone";
    mic.setAttribute("aria-label", state.micOn ? "Mute microphone" : "Unmute microphone");
    $("callBar").hidden = !state.session;
    $("recDot").classList.toggle("paused", state.paused);
    $("pauseBtn").textContent = state.paused ? "Resume listening" : "Pause listening";
    if (state.micBlocked && !state.micOn) setBadge("", "Microphone blocked");
    else if (state.userMicMuted) setBadge("", "Microphone muted");
    else if (!state.micOn) setBadge("", "Voice off");
    else if (state.session && state.paused) setBadge("paused", "Session paused");
    else if (state.session) setBadge("active", "Recording · session active");
    else setBadge("standby", "Listening for “Hey JJ”");
    if (state.session) {
      $("callStatus").textContent = state.paused
        ? (state.otherTalk
          ? "Paused — it sounded like you were talking to someone else. Say “JJ” or press Resume when you're ready."
          : "Session paused — still on the call, not sending what you say")
        : "Voice session active · recording this conversation with JJ";
    }
    updateOrbState();
  }

  async function toggleMic() {
    if (state.userMicMuted) { toast("Microphone is muted. Click the red mic button at the top left to unmute."); return; }
    if (state.micOn) { await disableMic(); return; }
    await enableMic({ fromGesture: true });
  }

  function micErrorMessage(err) {
    const name = err && err.name;
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
      return "Microphone permission is blocked. Allow the microphone for this site in your browser settings, then reload JJ-PA.";
    }
    if (name === "NotFoundError") return "No microphone was found on this device.";
    return "JJ could not open the microphone. " + (err && err.message ? err.message : "");
  }

  function armGestureFallback() {
    if (state.gestureArmed || state.micOn) return;
    state.gestureArmed = true;
    const once = () => {
      document.removeEventListener("pointerdown", once, true);
      document.removeEventListener("keydown", once, true);
      state.gestureArmed = false;
      if (!state.micOn && !state.micBlocked) enableMic({ fromGesture: true, silent: true });
    };
    document.addEventListener("pointerdown", once, true);
    document.addEventListener("keydown", once, true);
  }

  async function enableMic(opts = {}) {
    if (state.userMicMuted) { updateVoiceUI(); return false; } // top-left mute: never open the mic while muted
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showMicBlocked("This browser cannot open the microphone. Please use Google Chrome.");
      return false;
    }
    if (!SR) {
      showMicBlocked("This browser doesn't support speech recognition. Please use Google Chrome, or type instead.");
      return false;
    }
    try {
      if (!state.recStream || !state.recStream.getTracks().some((t) => t.readyState === "live")) {
        state.recStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      }
    } catch (e) {
      if (e && e.name === "NotFoundError") showMicBlocked(micErrorMessage(e));
      else if (opts.fromGesture) showMicBlocked(micErrorMessage(e));
      else armGestureFallback();
      updateVoiceUI();
      return false;
    }
    state.micBlocked = false;
    $("micBanner").hidden = true;
    state.micOn = true;
    const started = startRecognition();
    if (!started && !opts.fromGesture) armGestureFallback();
    updateVoiceUI();
    return started || state.micOn;
  }

  async function disableMic() {
    if (state.session) await endSession(false);
    state.micOn = false;
    state.recWanted = false;
    try { state.recognition && state.recognition.stop(); } catch (e) {}
    if (state.recStream) {
      state.recStream.getTracks().forEach((t) => t.stop());
      state.recStream = null;
    }
    stopMicAnalyser();
    updateVoiceUI();
  }
  $("micBtn").onclick = toggleMic;

  function scheduleRecognitionRestart(rec) {
    if (state.userMicMuted) return;
    if (!state.micOn || !state.recWanted || state.micBlocked || state.recognitionMuted) return;
    if (state.session && (state.speaking || state.ttsPumping || state.ttsQueue.length)) return;
    setTimeout(() => {
      if (!state.micOn || !state.recWanted || state.micBlocked || state.recognitionMuted) return;
      if (state.session && (state.speaking || state.ttsPumping || state.ttsQueue.length)) return;
      try { rec.start(); } catch (e) {
        if (!/already started|invalidstate/i.test(String(e && e.message))) scheduleRecognitionRestart(rec);
      }
    }, 120);
  }

  function startRecognition() {
    if (!SR || state.recognitionMuted || state.userMicMuted) return false;
    if (state.session && (state.speaking || state.ttsPumping || state.ttsQueue.length)) return false;
    if (state.recognition) {
      state.recWanted = true;
      try {
        state.recognition.start();
        return true;
      } catch (e) {
        if (/already started|invalidstate/i.test(String(e && e.message))) return true;
        return false;
      }
    }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    rec.lang = "en-US";
    rec.onresult = (ev) => {
      if (state.recognitionMuted || state.userMicMuted) return;
      // Echo fix: ignore anything heard while JJ is speaking/queued or during the post-speech cooldown.
      if (state.session && (state.speaking || state.ttsPumping || state.ttsQueue.length)) return;
      setHearing(true);
      const talking = jjTalking();
      // Outside a call, JJ only speaks from an explicit click; ignore anything heard then (old behaviour).
      if (!state.session && (state.speaking || state.ttsPumping)) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const alts = [];
        const altObjs = [];
        for (let k = 0; k < res.length; k++) {
          const t = String(res[k].transcript || "").trim();
          alts.push(t);
          altObjs.push({ transcript: t, confidence: typeof res[k].confidence === "number" ? res[k].confidence : 0 });
        }
        let text = (JV && JV.pickBestAlternative) ? JV.pickBestAlternative(altObjs) : cleanT(alts[0] || "");
        if (!text || alnumCount(text) < 2) continue;
        if (!state.session) {
          // v2.2: wake word fires on interim results too, checking every alternative.
          const idx = alts.findIndex((a) => JV && JV.matchWake(a).matched);
          if (idx >= 0) handleWake(alts[idx], !res.isFinal);
          else if (res.isFinal) onFinal(text);
          continue;
        }
        // v2.2 echo-safe barge-in: while JJ talks, only a real user interruption gets through.
        if (talking) {
          const verdict = JV ? JV.classifyEcho(text, spokenContext()) : "barge";
          if (verdict !== "barge") continue;
          if (performance.now() - (state.playbackStartedAt || 0) < 250 && !res.isFinal) continue;
          text = (JV && JV.stripEcho(text, spokenContext())) || text;
          bargeIn();
        }
        if (!res.isFinal) { onInterim(text); continue; }
        commitUtterance(text, { isFinal: true });
      }
    };
    rec.onspeechstart = () => setHearing(true);
    rec.onspeechend = () => setHearing(false);
    rec.onerror = (e) => {
      const code = e && e.error;
      if (code === "not-allowed" || code === "service-not-allowed") {
        showMicBlocked("Speech recognition is blocked. Allow the microphone and speech recognition for this site, then reload JJ-PA.");
        state.recWanted = false;
        return;
      }
      if (code === "no-speech" || code === "aborted" || code === "network" || code === "audio-capture") {
        scheduleRecognitionRestart(rec);
      }
    };
    rec.onend = () => scheduleRecognitionRestart(rec);
    state.recognition = rec;
    state.recWanted = true;
    try {
      rec.start();
      return true;
    } catch (e) {
      return false;
    }
  }

  function alnumCount(text) {
    return (String(text || "").match(/[A-Za-z0-9]/g) || []).length;
  }

  function muteRecognition() {
    state.recognitionMuted = true;
    clearTimeout(state.echoCooldownTimer);
    state.pendingUtter = "";
    clearTimeout(state.silenceTimer);
    if (state.recognition) {
      try { state.recognition.abort(); } catch (e) {}
    }
  }

  function scheduleRecognitionUnmute() {
    clearTimeout(state.echoCooldownTimer);
    state.echoCooldownTimer = setTimeout(() => {
      state.recognitionMuted = false;
      if (state.micOn && state.recWanted && !state.micBlocked) startRecognition();
    }, ECHO_COOLDOWN_MS);
  }

  function unmuteRecognitionNow() {
    clearTimeout(state.echoCooldownTimer);
    state.recognitionMuted = false;
    if (state.micOn && state.recWanted && !state.micBlocked) startRecognition();
  }

  const ECHO_COOLDOWN_MS = 650;
  function inEchoWindow() {
    return !!(state.recognitionMuted || state.speaking || state.ttsPumping || state.ttsQueue.length ||
      (state.echoGuardUntil && performance.now() < state.echoGuardUntil));
  }
  function jjTalking() { return !!(state.speaking || state.ttsPumping); }
  function spokenContext() {
    return (state.currentSpokenText || "") + " " + (performance.now() < state.spokenTailUntil ? state.spokenTail || "" : "");
  }
  function noteSpoken(text) {
    if (state.currentSpokenText) state.spokenTail = state.currentSpokenText;
    state.currentSpokenText = text || "";
    state.spokenHistory = ((state.spokenHistory || "") + " " + (text || "")).trim().split(/\s+/).slice(-80).join(" ");
  }
  function endSpoken() {
    state.spokenTail = ((state.spokenTail || "") + " " + (state.currentSpokenText || "")).trim();
    state.spokenTailUntil = performance.now() + 600;
    state.currentSpokenText = "";
    state.echoGuardUntil = performance.now() + ECHO_COOLDOWN_MS + 1500;
  }

  // ---- v2.2 smart false-wake auto-end
  function clearFalseWakeTimer() {
    if (state.falseWakeTimer) { clearTimeout(state.falseWakeTimer); state.falseWakeTimer = 0; }
  }
  function armFalseWakeTimer() {
    clearFalseWakeTimer();
    const ms = Number(window.__JJ_FALSE_WAKE_MS) || 5000;
    state.falseWakeTimer = setTimeout(() => {
      if (state.session && state.fromWake && !state.hasRealUtterance && !state.busy && !state.interim && !jjTalking()) {
        endSession(false, { falseWake: true });
      }
    }, ms);
  }

  function handleWake(altText, isInterim) {
    const cleaned = cleanT(altText);
    const w = JV ? JV.matchWake(cleaned) : { matched: false, rest: "" };
    if (!w.matched || state.session) return;
    startSession("", { fromWake: true });
    if (!w.rest) {
      armFalseWakeTimer();
      return;
    }
    state.interim = w.rest;
    const el = $("callInterim");
    if (el) el.textContent = w.rest;
    if (!isInterim) { state.interim = ""; onFinal(w.rest); }
    else armSilenceCommit(w.rest);
  }

  function onInterim(text) {
    if (state.recognitionMuted || state.userMicMuted) return;
    if (!state.session && (state.speaking || state.ttsPumping)) return;
    if (alnumCount(text) < 2) return;
    if (state.session) {
      text = cleanT(text);
      state.interim = text;
      const el = $("callInterim");
      if (el) el.textContent = text;
      armSilenceCommit(text);
    }
    setHearing(true);
  }

  const TURN_SILENCE_MS = 500;   // v2.2: aggressive interim commit (~500 ms unchanged speech)
  function armSilenceCommit(text) {
    if (!state.session) return;
    state.pendingUtter = text;
    clearTimeout(state.silenceTimer);
    state.silenceTimer = setTimeout(() => {
      const pending = state.pendingUtter;
      state.pendingUtter = "";
      if (pending && state.session) {
        state.earlySent = JV ? JV.norm(cleanT(pending)) : pending.toLowerCase();
        state.earlySentAt = performance.now();
        commitUtterance(pending, { fromInterimCommit: true });
      }
    }, TURN_SILENCE_MS);
  }

  // Drop transcripts that repeat what JJ just said (late recognition results arriving after playback).
  function isRecentEcho(text) {
    if (!JV || !JV.isEchoOfSpoken) return false;
    const recent = performance.now() < (state.echoGuardUntil || 0) + 2500;
    if (!recent && !inEchoWindow()) return false;
    return JV.isEchoOfSpoken(text, (state.spokenHistory || "") + " " + spokenContext());
  }

  function commitUtterance(text, opts = {}) {
    clearTimeout(state.silenceTimer);
    state.pendingUtter = "";
    let clean = String(text || "").trim();
    if (!clean || alnumCount(clean) < 2) return;
    if (state.recognitionMuted || state.userMicMuted) return;
    if (!state.session && (state.speaking || state.ttsPumping)) return;
    if (state.session && isRecentEcho(clean)) { state.interim = ""; return; }
    if (opts.isFinal && state.earlySent && performance.now() - (state.earlySentAt || 0) < 4000) {
      // Already sent early by the 500 ms interim commit: skip the duplicate final (or keep only new words).
      const prev = state.earlySent;
      state.earlySent = "";
      const n = JV ? JV.norm(cleanT(clean)) : clean.toLowerCase();
      if (n === prev || prev.startsWith(n)) { state.interim = ""; return; }
      if (n.startsWith(prev)) {
        const extra = cleanT(clean).slice(prev.length).trim();
        if (!extra) { state.interim = ""; return; }
        clean = extra;
      }
    }
    if (clean === state.lastCommitted && Date.now() - state.lastCommittedAt < 1600) return;
    state.lastCommitted = clean;
    state.lastCommittedAt = Date.now();
    onFinal(clean);
  }

  function bargeIn() {
    if (!state.inCall || state.paused) return false;
    if (!state.speaking && !state.busy && !state.ttsPumping) return false;
    state.interrupted = true;
    state.sendSeq += 1;
    if (state.chatAbort) {
      try { state.chatAbort.abort(); } catch (e) {}
      state.chatAbort = null;
    }
    stopSpeaking();
    state.busy = false;
    state.bargeSince = 0;
    updateOrbState();
    drainTypedQueue();
    return true;
  }

  function onFinal(text) {
    text = cleanT(text);
    state.interim = "";
    if (!state.session) {
      const w = JV ? JV.matchWake(text) : { matched: false, rest: "" };
      if (w.matched) {
        startSession(w.rest, { fromWake: true });
      }
      return; // standby: nothing is stored or sent anywhere
    }
    if ($("callInterim")) $("callInterim").textContent = "";
    if (jjTalking()) bargeIn();
    if (END_CALL.test(text)) { endSession(true); return; }
    if (state.paused) {
      if (BACK_TO_JJ.test(text) && !OTHER_TALK.test(text)) {
        state.paused = false;
        state.otherTalk = false;
        updateVoiceUI();
      } else return;
    }
    if (OTHER_TALK.test(text)) {
      if (!state.hasRealUtterance && state.fromWake) { endSession(false, { falseWake: true }); return; }
      state.paused = true;
      state.otherTalk = true;
      updateVoiceUI();
      state.sessionTranscript.push("(paused: " + text + ")");
      return;
    }
    const wk = JV ? JV.matchWake(text) : { matched: false, rest: text };
    const utter = cleanT((wk.matched ? wk.rest : text).trim());
    if (!utter) return;

    // v2.2 smart false-wake auto-end: filler or side-talk right after the wake word ends quietly, saving nothing.
    if (!state.hasRealUtterance && state.fromWake && JV && JV.isFalseWakeUtterance(utter)) {
      endSession(false, { falseWake: true });
      return;
    }
    clearFalseWakeTimer();
    state.hasRealUtterance = true;
    state.sessionTranscript.push("User: " + utter);

    if (state.savePrompt && /^(?:yes|yeah|sure|ok|okay|please|please do|go ahead|no|nope|nah)\b/i.test(utter)) {
      decideSave(/^(?:yes|yeah|sure|ok|okay|please|please do|go ahead)\b/i.test(utter));
      return;
    }
    send(utter, "voice");
  }

  function setHearing(on) {
    state.hearing = !!on;
    document.body.classList.toggle("hearing", state.hearing);
    if (on) {
      clearTimeout(state.hearingTimer);
      state.hearingTimer = setTimeout(() => setHearing(false), 700);
    }
  }

  function readOutputRms() {
    if (!state.outputAnalyser) return 0;
    const data = new Uint8Array(state.outputAnalyser.fftSize);
    state.outputAnalyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  }

  // v2.1+ Studio J.A.R.V.I.S. Acoustic Polish (single-path Web Audio, zero DelayNode / zero echo). Kepler plays clean and natural.
  function connectWithPolish(ctx, node) {
    if (!state.jarvisPolish || currentPreset() === "kepler") { node.connect(ctx.destination); return; }
    try {
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 85;
      const shelf = ctx.createBiquadFilter(); shelf.type = "lowshelf"; shelf.frequency.value = 190; shelf.gain.value = 2.6;
      const pres = ctx.createBiquadFilter(); pres.type = "peaking"; pres.frequency.value = 3100; pres.Q.value = 1.2; pres.gain.value = 3.2;
      const air = ctx.createBiquadFilter(); air.type = "highshelf"; air.frequency.value = 8000; air.gain.value = 1.8;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.14;
      node.connect(hp); hp.connect(shelf); shelf.connect(pres); pres.connect(air); air.connect(comp); comp.connect(ctx.destination);
    } catch (e) { try { node.connect(ctx.destination); } catch (e2) {} }
  }

  const routedAudio = new WeakMap();
  function attachOutputAnalyser(audio) {
    try {
      if (routedAudio.has(audio)) {
        // Pre-fetched element already routed: reuse its graph (a media element can only have one source node).
        const prev = routedAudio.get(audio);
        state.outputAnalyser = prev.analyser;
        try { prev.tail.disconnect(); } catch (e) {}
        connectWithPolish(state.playCtx, prev.tail);
        return;
      }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!state.playCtx) state.playCtx = new Ctx();
      if (state.playCtx.state === "suspended") state.playCtx.resume().catch(() => {});
      const source = state.playCtx.createMediaElementSource(audio);
      const analyser = state.playCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      connectWithPolish(state.playCtx, analyser);
      routedAudio.set(audio, { analyser, tail: analyser });
      state.outputAnalyser = analyser;
    } catch (e) {
      state.outputAnalyser = null;
    }
  }

  function startMicAnalyser() {
    stopMicAnalyser();
    if (!state.recStream || !window.AudioContext) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new Ctx();
      const source = state.audioCtx.createMediaStreamSource(state.recStream);
      const analyser = state.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      state.analyser = analyser;
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        if (!state.session || !state.analyser) return;
        state.analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const stage = document.querySelector(".call-orb-stage");
        if (stage) stage.style.setProperty("--mic-level", rms.toFixed(3));
        if (rms > 0.045) setHearing(true);
        if ((state.speaking || state.ttsPumping) && state.session && !state.paused) {
          const outRms = readOutputRms();
          // v2.2 echo-safe barge-in: 250 ms grace after playback starts, adaptive threshold above JJ's own output,
          // and the user's voice must stay above it for 250 ms.
          const now = performance.now();
          const graceOver = now - (state.playbackStartedAt || 0) >= 250;
          const echoFloor = Math.max(0.06, outRms * 1.6 + 0.025);
          if (graceOver && rms > echoFloor && rms > outRms + 0.03) {
            state.bargeSince = state.bargeSince || now;
            if (now - state.bargeSince >= 250) {
              state.bargeSince = 0;
              bargeIn();
            }
          } else {
            state.bargeSince = 0;
          }
        } else {
          state.bargeHits = 0;
        }
        state.analyserFrame = requestAnimationFrame(tick);
      };
      state.analyserFrame = requestAnimationFrame(tick);
    } catch (e) { /* speech events still drive the ripples */ }
  }

  function stopMicAnalyser() {
    if (state.analyserFrame) cancelAnimationFrame(state.analyserFrame);
    state.analyserFrame = 0;
    state.analyser = null;
    if (state.audioCtx) {
      try { state.audioCtx.close(); } catch (e) {}
      state.audioCtx = null;
    }
    setHearing(false);
  }

  function dockCallOrb() {
    const dock = $("callOrbDock");
    if (!dock) return;
    dock.hidden = false;
    dock.classList.add("docking");
    document.body.classList.add("in-call");
    scrollBottom();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        dock.classList.remove("docking");
        scrollBottom();
      });
    });
  }

  function undockCallOrb() {
    const dock = $("callOrbDock");
    document.body.classList.remove("in-call");
    if (dock) dock.hidden = true;
    const interim = $("callInterim");
    if (interim) interim.textContent = "";
  }

  async function startSession(firstUtterance, opts = {}) {
    if (!state.micOn) {
      const ok = await enableMic({ fromGesture: true, silent: true });
      if (!ok && !state.micOn) return;
    }
    if (state.session) return;
    state.session = true;
    state.inCall = true;
    state.paused = false;
    state.otherTalk = false;
    state.fromWake = !!opts.fromWake;
    state.hasRealUtterance = false;
    state.interim = "";
    state.earlySent = "";
    state.interrupted = false;
    state.sessionConvAtStart = state.conversationId;
    state.sessionTranscript = [];
    state.sessionStart = Date.now();
    clearFalseWakeTimer();
    hideWelcome();
    startRecorder();
    startMicAnalyser();
    dockCallOrb();
    updateVoiceUI();
    const cleaned = cleanT(firstUtterance || "");
    if (cleaned && cleaned.length > 1) {
      if (state.fromWake && JV && JV.isFalseWakeUtterance(cleaned)) {
        endSession(false, { falseWake: true });
        return;
      }
      state.hasRealUtterance = true;
      state.sessionTranscript.push("User: " + cleaned);
      if (END_CALL.test(cleaned)) { endSession(true); return; }
      await send(cleaned, "voice");
    } else if (state.fromWake) {
      // Quietly listen; auto-end if ~5 s of silence passes (false wake).
      armFalseWakeTimer();
    } else if (canSpeakCallReply()) {
      await speakText("Yes?");
    }
  }

  function startRecorder() {
    state.recChunks = [];
    if (state.userMicMuted) return;
    if (!state.recStream || !window.MediaRecorder) return;
    try {
      const mr = new MediaRecorder(state.recStream);
      mr.ondataavailable = (e) => { if (e.data && e.data.size) state.recChunks.push(e.data); };
      mr.start(1000);
      state.recorder = mr;
    } catch (e) { state.recorder = null; }
  }

  async function endSession(spoken, opts = {}) {
    const isFalseWake = !!opts.falseWake;
    clearFalseWakeTimer();
    if (!state.session && !state.inCall) return;
    state.inCall = false;
    state.session = false;
    state.paused = false;
    state.explicitSpeech = false;
    clearTimeout(state.silenceTimer);
    state.pendingUtter = "";
    state.sendSeq += 1;
    if (state.chatAbort) {
      try { state.chatAbort.abort(); } catch (e) {}
      state.chatAbort = null;
    }
    state.busy = false;
    state.interim = "";
    state.earlySent = "";
    stopSpeaking();
    stopMicAnalyser();
    undockCallOrb();
    updateVoiceUI();
    const mr = state.recorder;
    state.recorder = null;
    let blob = null;
    if (mr && mr.state !== "inactive") {
      blob = await new Promise((resolve) => {
        mr.onstop = () => resolve(new Blob(state.recChunks, { type: mr.mimeType || "audio/webm" }));
        try { mr.stop(); } catch (e) { resolve(null); }
      });
    }
    const transcript = state.sessionTranscript.join("\n");
    const duration = (Date.now() - state.sessionStart) / 1000;
    if (isFalseWake) {
      // False wake: discard the recording and save no junk conversation, turn, or toast.
      const cid = state.conversationId;
      if (cid && cid !== state.sessionConvAtStart) {
        try {
          const d = await (await jsonPost("/api/conversations/" + encodeURIComponent(cid) + "/discard")).json();
          if (d.discarded) {
            state.conversationId = state.sessionConvAtStart;
            if (!$("messages").children.length) $("welcome").hidden = false;
            loadRecent();
          }
        } catch (e) {}
      }
    } else if (blob && blob.size > 0) {
      const fd = new FormData();
      const type = blob.type || "";
      const ext = type.includes("mp4") ? "mp4" : "webm";
      fd.append("file", blob, "jj-session." + ext);
      if (state.conversationId) fd.append("conversation_id", state.conversationId);
      fd.append("transcript", transcript);
      fd.append("duration", String(duration));
      try {
        await api("/api/audio", { method: "POST", body: fd });
        toast("Voice session saved to JJ Memory.");
      } catch (e) { toast("Could not save the recording."); }
    }
    state.recChunks = [];
    state.sessionTranscript = [];
    state.fromWake = false;
    state.hasRealUtterance = false;
    if (!$("messages").children.length) $("welcome").hidden = false;
    updateVoiceUI();
  }
  $("endCallBtn").onclick = () => endSession(false);
  $("voiceCallBtn").onclick = () => startSession("");
  $("pauseBtn").onclick = () => {
    state.paused = !state.paused;
    state.otherTalk = false;
    updateVoiceUI();
  };

  // ---- v2.2: exactly two voices, switched silently from the top-right picker.
  function currentVoices() {
    return window.speechSynthesis ? speechSynthesis.getVoices() : [];
  }

  function currentPreset() {
    return state.voicePreset === "kepler" ? "kepler" : "jarvis";
  }

  function selectedNeuralId() {
    return currentPreset() === "kepler" ? "en-US-AndrewMultilingualNeural" : "en-GB-RyanNeural";
  }

  function pickBrowserVoice() {
    const all = currentVoices().filter((v) => !window.JJVoices || !window.JJVoices.isRoboticVoice(v));
    if (currentPreset() === "kepler") {
      return all.find((v) => /andrew|guy|christopher|eric|roger|steffan/i.test(v.name || "") && /en[-_]US/i.test(v.lang || ""))
        || all.find((v) => /google us english/i.test(v.name || ""))
        || all.find((v) => /en[-_]US/i.test(v.lang || ""))
        || (window.JJVoices ? window.JJVoices.pickDefaultVoice(all) : null);
    }
    const gb = all.filter((v) => /en[-_]GB/i.test(v.lang || ""));
    return all.find((v) => /ryan/i.test(v.name || ""))
      || (window.JJVoices ? window.JJVoices.pickDefaultVoice(gb.length ? gb : all) : null);
  }

  function refreshVoiceSelect() {
    const sel = $("voicePicker");
    if (sel) sel.value = currentPreset();
  }

  // Silent switch: only stores the choice. No preview clip, no /api/tts request, no toast speech.
  function setVoicePreset(preset) {
    state.voicePreset = window.JJVoices ? window.JJVoices.normalizePreset(preset) : (preset === "kepler" ? "kepler" : "jarvis");
    localStorage.setItem("jj.voicePreset", state.voicePreset);
    state.ttsPrefetch.clear();
    refreshVoiceSelect();
  }

  function cleanForSpeech(t) {
    return String(t)
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "")
      .replace(/\s*[—–―]\s*|\s+-{1,}|^-{1,}(?=\s)|\s-{1,}$/g, ", ")
    .replace(/\s+,/g, ",")
      .replace(/[*#_>`~|\\]/g, "")
      .replace(/\[AI unavailable\]\s*/gi, "")
      .replace(/[^\w\s.,!?'’-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function splitCompleteSentences(text) {
    const sentences = [];
    let rest = String(text || "");
    while (true) {
      const m = rest.match(/^([\s\S]*?[.!?]+)(?:\s+|$)/);
      if (!m) break;
      sentences.push(m[1].trim());
      rest = rest.slice(m[0].length);
    }
    return { sentences, rest };
  }

  function splitFirstPhrase(text) {
    const clean = String(text || "").trim();
    if (!clean) return { first: "", rest: "" };
    const punct = clean.match(/^(.{2,80}?[,.!?;:])(?:\s+|$)/);
    if (punct) {
      const words = punct[1].trim().split(/\s+/).filter(Boolean);
      if (words.length >= 1 && words.length <= 6) {
        return { first: punct[1].trim(), rest: clean.slice(punct[0].length).trim() };
      }
    }
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length < 4) return { first: "", rest: clean };
    const take = Math.min(6, Math.max(4, words.length >= 5 ? 5 : 4));
    return { first: words.slice(0, take).join(" "), rest: words.slice(take).join(" ") };
  }

  function enqueueSpokenChunk(chunk) {
    state.speakBuf = (state.speakBuf || "") + chunk;
    if (!state.firstPhraseSent) {
      const words = state.speakBuf.trim().split(/\s+/).filter(Boolean);
      const hasPunct = /[,.!?;:]/.test(state.speakBuf);
      if (!hasPunct && words.length < 4) return;
      const phrase = splitFirstPhrase(state.speakBuf);
      if (!phrase.first) return;
      state.firstPhraseSent = true;
      enqueueSpokenSentence(phrase.first);
      state.speakBuf = phrase.rest;
    }
    const split = splitCompleteSentences(state.speakBuf);
    state.speakBuf = split.rest;
    for (const sentence of split.sentences) enqueueSpokenSentence(sentence);
  }

  function flushSpokenRemainder() {
    const rest = (state.speakBuf || "").trim();
    state.speakBuf = "";
    if (rest) enqueueSpokenSentence(rest);
  }

  function enqueueSpokenSentence(sentence, explicit) {
    const clean = cleanForSpeech(stripSir(sentence));
    if (!clean || !state.speak) return;
    if (!state.inCall && !explicit) return;
    const gen = state.speakGen;
    const key = clean.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const lastJob = state.ttsQueue[state.ttsQueue.length - 1];
    if (key && ((lastJob && lastJob.gen === gen && lastJob.key === key) ||
        (!lastJob && state.ttsPumping && state.currentSpokenKey === key && state.currentSpokenGen === gen))) return;
    const preset = currentPreset();
    const streamUrl = ttsStreamUrl(clean, preset);
    const job = { text: clean, key, streamUrl, gen, preset, explicit: !!explicit, audio: null };
    // v2.2 parallel pre-fetch: start buffering this clip now so it is ready when its turn comes.
    job.audio = prefetchTts(streamUrl);
    state.ttsQueue.push(job);
    pumpSpeechQueue();
  }

  function ttsStreamUrl(text, preset) {
    return "/api/tts?stream=true&preset=" + encodeURIComponent(preset || currentPreset()) + "&text=" + encodeURIComponent(text);
  }

  function prefetchTts(url) {
    try {
      if (state.ttsPrefetch.has(url)) return state.ttsPrefetch.get(url);
      const warm = new Audio();
      warm.preload = "auto";
      warm.src = url;
      try { warm.load(); } catch (e) {}
      state.ttsPrefetch.set(url, warm);
      if (state.ttsPrefetch.size > 12) state.ttsPrefetch.delete(state.ttsPrefetch.keys().next().value);
      return warm;
    } catch (e) { return null; }
  }

  function prefetchNext() {
    const next = state.ttsQueue[0];
    if (next && next.streamUrl && !next.audio) next.audio = prefetchTts(next.streamUrl);
  }

  async function pumpSpeechQueue() {
    if (state.ttsPumping) return;
    state.ttsPumping = true;
    const gen = state.speakGen;
    setSpeaking(true);
    try {
      while (state.ttsQueue.length && gen === state.speakGen) {
        const job = state.ttsQueue.shift();
        if (!job || job.gen !== gen) continue;
        if (!state.inCall && !job.explicit) continue;
        noteSpoken(job.text);
        state.currentSpokenKey = job.key;
        state.currentSpokenGen = gen;
        prefetchNext();   // sentence N+1 buffers while N plays
        const played = await playTtsStream(job, gen, job.explicit);
        if (!played && gen === state.speakGen) await browserSpeak(job.text, job.explicit);
        endSpoken();
      }
    } finally {
      if (gen === state.speakGen) {
        state.ttsPumping = false;
        if (state.ttsQueue.length) pumpSpeechQueue();
        else setSpeaking(false);
      }
    }
  }

  function waitForSpeechQueue() {
    return new Promise((resolve) => {
      const tick = () => {
        if (!state.ttsPumping && !state.ttsQueue.length) return resolve();
        setTimeout(tick, 30);
      };
      tick();
    });
  }

  async function speakText(text, explicit) {
    text = cleanForSpeech(stripSir(text));
    if (!text) return;
    if (!state.inCall && !explicit) return;
    stopSpeaking();
    state.explicitSpeech = !!explicit;
    enqueueSpokenSentence(text, explicit);
    await waitForSpeechQueue();
    if (!state.inCall) state.explicitSpeech = false;
  }

  function playTtsStream(job, gen, explicit) {
    const url = typeof job === "string" ? job : job.streamUrl;
    return new Promise((resolve) => {
      if (gen !== state.speakGen) return resolve(false);
      if (!state.inCall && !explicit) return resolve(false);
      let audio = (job && job.audio) || state.ttsPrefetch.get(url) || null;
      state.ttsPrefetch.delete(url);
      if (!audio) {
        audio = new Audio(url);
        audio.preload = "auto";
      }
      state.ttsAudio = audio;
      state.ttsUrl = "";
      attachOutputAnalyser(audio);
      let finished = false;
      let started = false;
      const done = (ok) => {
        if (finished) return;
        finished = true;
        resolve(ok !== false && started);
      };
      audio.onplay = () => {
        started = true;
        state.playbackStartedAt = performance.now();
        setSpeaking(true);
      };
      audio.onended = () => done(true);
      audio.onerror = () => done(started ? true : false);
      state.speakResolve = () => done(true);
      if (!state.inCall && !explicit) {
        done(false);
        return;
      }
      try { audio.currentTime = 0; } catch (e) {}
      audio.play().catch(() => done(started ? true : false));
    });
  }

  function browserSpeak(text, explicit) {
    return new Promise((resolve) => {
      if (!window.speechSynthesis) return resolve();
      if (!state.inCall && !explicit) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      const v = pickBrowserVoice();
      if (v) u.voice = v;
      const kepler = currentPreset() === "kepler";
      u.lang = (v && v.lang) || (kepler ? "en-US" : "en-GB");
      u.rate = kepler ? 1.0 : 1.06;
      u.pitch = kepler ? 0.98 : 0.9;
      let finished = false;
      const done = () => { if (!finished) { finished = true; resolve(); } };
      u.onstart = () => { state.playbackStartedAt = performance.now(); setSpeaking(true); };
      u.onend = done;
      u.onerror = done;
      state.speakResolve = done;
      if (!state.inCall && !explicit) {
        done();
        return;
      }
      speechSynthesis.speak(u);
      setTimeout(() => {
        if (finished) return;
        try { speechSynthesis.cancel(); } catch (e) {}
        done();
      }, 4000 + text.length * 110);
    });
  }

  function stopSpeaking() {
    state.speakGen += 1;
    state.ttsQueue = [];
    state.ttsPumping = false;
    state.speakBuf = "";
    if (state.ttsAbort) {
      try { state.ttsAbort.abort(); } catch (e) {}
      state.ttsAbort = null;
    }
    if (state.ttsAudio) {
      try { state.ttsAudio.pause(); } catch (e) {}
      try { state.ttsAudio.removeAttribute("src"); state.ttsAudio.load(); } catch (e) {}
      state.ttsAudio = null;
    }
    state.outputAnalyser = null;
    if (state.ttsUrl) {
      URL.revokeObjectURL(state.ttsUrl);
      state.ttsUrl = "";
    }
    if (window.speechSynthesis) {
      try { speechSynthesis.cancel(); } catch (e) {}
    }
    if (state.speakResolve) {
      const r = state.speakResolve;
      state.speakResolve = null;
      r();
    }
    state.speaking = false;
    state.echoGuardUntil = performance.now() + ECHO_COOLDOWN_MS + 1500;
    if (state.recognitionMuted) scheduleRecognitionUnmute();
    if (document.body.dataset.jjState === "speaking") updateOrbState();
  }

  function updateSpeakToggle() { $("speakToggle").classList.toggle("off", !state.speak); }
  $("speakToggle").onclick = () => {
    state.speak = !state.speak;
    localStorage.setItem("jj.speak", state.speak ? "on" : "off");
    if (!state.speak) stopSpeaking();
    updateSpeakToggle();
    toast(state.speak ? "JJ will speak during voice calls." : "Spoken replies off.");
  };

  // v2.2 silent voice switching: changing the picker never plays a preview and never calls /api/tts.
  if ($("voicePicker")) {
    $("voicePicker").value = currentPreset();
    $("voicePicker").onchange = () => setVoicePreset($("voicePicker").value);
  }
  if ($("jarvisPolishToggle")) {
    $("jarvisPolishToggle").checked = state.jarvisPolish;
    $("jarvisPolishToggle").onchange = () => {
      state.jarvisPolish = $("jarvisPolishToggle").checked;
      localStorage.setItem("jj.jarvisPolish", state.jarvisPolish ? "on" : "off");
    };
  }

  function fmtBytes(n) {
    return n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB";
  }
  async function openAudio() {
    $("audioModal").hidden = false;
    await refreshAudio();
  }
  async function refreshAudio() {
    const r = await (await api("/api/audio")).json();
    const list = $("audioList");
    list.innerHTML = "";
    const kept = r.recordings.filter((x) => x.file_exists);
    $("audioSummary").textContent = kept.length + " original recording(s) · " +
      fmtBytes(kept.reduce((a, x) => a + (x.size_bytes || 0), 0));
    if (!r.recordings.length) list.innerHTML = '<div class="muted small">No voice recordings yet.</div>';
    for (const x of r.recordings) {
      const el = document.createElement("div");
      el.className = "audio-item";
      const when = new Date(x.created_at).toLocaleString();
      el.innerHTML = '<div class="row"><span>' + escapeHtml(when) +
        (x.conversation_title ? " · " + escapeHtml(x.conversation_title) : "") + "</span>" +
        (x.file_exists
          ? '<button class="btn small danger" data-del="' + escapeHtml(x.id) + '">Delete original</button>'
          : '<span class="muted small">Original deleted · transcript kept</span>') +
        "</div>" +
        (x.file_exists ? '<audio controls preload="none" src="/api/audio/' + encodeURIComponent(x.id) + '/file"></audio>' : "") +
        '<div class="transcript">' +
        (x.transcript ? escapeHtml(x.transcript).replace(/\n/g, "<br>") : "<i>No transcript available.</i>") +
        "</div>";
      list.appendChild(el);
    }
    list.querySelectorAll("[data-del]").forEach((b) => {
      b.onclick = async () => {
        if (!confirm("Delete this original recording? Its transcript and summary will be kept.")) return;
        await api("/api/audio/" + encodeURIComponent(b.dataset.del), { method: "DELETE" });
        refreshAudio();
      };
    });
    $("transcriptNote").textContent = r.transcription.note;
  }
  $("audioBtn").onclick = openAudio;
  $("closeAudio").onclick = () => { $("audioModal").hidden = true; };
  $("audioModal").onclick = (e) => { if (e.target === $("audioModal")) $("audioModal").hidden = true; };

  function showWeekly(w) {
    $("weeklyText").textContent = w.prompt + " (" + w.recordings_this_week.length + " recording(s))";
    $("weeklyBanner").hidden = false;
    if (canSpeakCallReply() && !state.weeklySpoken) {
      state.weeklySpoken = true;
      speakText(w.prompt);
    }
  }
  async function weeklyDecide(approve) {
    try {
      const r = await (await jsonPost("/api/weekly-cleanup", { approve })).json();
      $("weeklyBanner").hidden = true;
      addMessage("assistant", r.message);
      if (!$("audioModal").hidden) refreshAudio();
    } catch (e) { toast(e.message); }
  }
  document.querySelectorAll("[data-weekly]").forEach((b) => {
    b.onclick = () => weeklyDecide(b.dataset.weekly === "yes");
  });
  $("weeklyCheckBtn").onclick = async () => {
    const w = await (await api("/api/weekly-cleanup")).json();
    if (!w.recordings_this_week.length) {
      toast("There are no original recordings to review.");
      return;
    }
    const yes = confirm(
      w.prompt + "\n\n" + w.recordings_this_week.length +
      " recording(s). Summaries and transcripts are always kept." +
      (w.due ? "" : "\n\n(The weekly review is next due in about " + w.days_until_next + " day(s); you can still review now.)"),
    );
    await weeklyDecide(yes);
  };

  function setSpeaking(on) {
    state.speaking = !!on;
    // Echo fix: while JJ speaks, speech recognition is aborted in every mode (including calls),
    // so the mic can never hear JJ's own voice. Mic-level barge-in still works via the analyser.
    if (on) muteRecognition();
    else if (state.recognitionMuted) scheduleRecognitionUnmute();
    updateOrbState();
  }
  function updateOrbState() {
    let st = "idle";
    if (state.speaking) st = "speaking";
    else if (state.busy) st = "thinking";
    else if (state.micOn && !state.paused) st = "listening";
    if (document.body.dataset.jjState !== st) {
      document.body.dataset.jjState = st;
      document.documentElement.dataset.jjState = st;
    }
    const avatars = document.querySelectorAll(".msg.assistant .jj-orb.avatar-orb");
    avatars.forEach((a, i) => a.classList.toggle("latest", i === avatars.length - 1));
    const f = $("jjFloat");
    f.hidden = true;
    const dock = $("callOrbDock");
    if (dock) dock.hidden = !state.session;
    const label = $("callOrbStatus");
    if (label) {
      label.textContent = st === "speaking" ? "JJ is speaking"
        : st === "thinking" ? "JJ is thinking"
        : state.paused ? "Paused" : "Listening";
    }
  }

  $("callOrbDock").addEventListener("click", () => {
    if (state.speaking || state.busy || state.ttsPumping) bargeIn();
  });
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" && e.key !== " ") return;
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (!state.inCall) return;
    if (state.speaking || state.busy || state.ttsPumping) {
      e.preventDefault();
      bargeIn();
    }
  });

  $("heroOrbBtn").addEventListener("click", async () => {
    // v2.2: JJ only speaks during an active voice call.
    if (!canSpeakCallReply()) return;
    const greeting = "Good day. JJ at your service. All systems are online and ready.";
    await speakText(greeting);
  });

  window.addEventListener("resize", () => {
    if (!document.body.classList.contains("sidebar-open")) return;
    if (window.innerWidth < 960) $("overlay").hidden = false;
    else $("overlay").hidden = true;
  });

  function showAuthQuery() {
    const params = new URLSearchParams(location.search);
    const auth = params.get("auth");
    const banner = $("authBanner");
    if (!auth) return;
    const messages = {
      ok: "Google Drive is connected. Memory will sync to JJ Memory/.",
      denied: "That Google account is not allowed to sign in to this JJ.",
      unconfigured: "Google OAuth is not configured yet.",
      state: "Sign-in could not be verified. Please try Connect Google Drive again.",
      error: "Google sign-in failed. " + (params.get("reason") || ""),
    };
    banner.textContent = messages[auth] || "";
    banner.hidden = !banner.textContent;
    history.replaceState({}, "", "/");
  }

  if (window.JJOrb) window.JJOrb.mountAll(document);
  if (window.speechSynthesis) {
    speechSynthesis.getVoices();
    speechSynthesis.addEventListener("voiceschanged", refreshVoiceSelect);
  }
  refreshVoiceSelect();
  updateSpeakToggle();
  updateVoiceUI();
  connectEvents();
  loadStatus();
  loadRecent();
  showAuthQuery();
  newChat();
  bootWakeWord();

  // ---- Top-left microphone mute toggle (next to the hamburger)
  function setTrackMuted(muted) {
    if (!state.recStream) return;
    try { state.recStream.getAudioTracks().forEach((t) => { t.enabled = !muted; }); } catch (e) {}
  }
  function renderMicMuteBtn() {
    const btn = $("micMuteBtn");
    if (!btn) return;
    const m = !!state.userMicMuted;
    btn.classList.toggle("muted", m);
    btn.setAttribute("aria-pressed", m ? "true" : "false");
    btn.title = m ? "Unmute microphone" : "Mute microphone";
    btn.setAttribute("aria-label", m ? "Unmute microphone" : "Mute microphone");
  }
  async function setUserMicMuted(muted) {
    state.userMicMuted = !!muted;
    try { localStorage.setItem("jj.micMuted", state.userMicMuted ? "1" : "0"); } catch (e) {}
    if (state.userMicMuted) {
      state.recWanted = false;
      clearTimeout(state.silenceTimer);
      state.pendingUtter = "";
      if (state.recognition) { try { state.recognition.abort(); } catch (e) {} }
      setTrackMuted(true);
      if (state.session) { try { await endSession(false); } catch (e) {} }
      try { stopMicAnalyser(); } catch (e) {}
    } else {
      setTrackMuted(false);
      state.recWanted = true;
      if (!state.micOn) await enableMic({ fromGesture: true, silent: true });
      else if (!state.recognitionMuted) startRecognition();
    }
    renderMicMuteBtn();
    updateVoiceUI();
  }
  if ($("micMuteBtn")) {
    $("micMuteBtn").onclick = (e) => { e.preventDefault(); setUserMicMuted(!state.userMicMuted); };
    renderMicMuteBtn();
    if (state.userMicMuted) updateVoiceUI();
  }
  window.__JJMicMute = { set: setUserMicMuted, muted: () => !!state.userMicMuted };

  function bootWakeWord() {
    enableMic({ silent: true }).then((ok) => {
      if (!ok && !state.micOn && !state.micBlocked) armGestureFallback();
    });
    warmCamera();
  }
  // ---------------- v2.2 camera vision ("Hey JJ, look at this")
  const CAM_CONSTRAINTS = { video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }, audio: false };
  async function openCameraStream() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;
    try {
      // Rear camera on phones; the FaceTime camera on a MacBook.
      return await navigator.mediaDevices.getUserMedia(CAM_CONSTRAINTS);
    } catch (e) {
      try { return await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); } catch (e2) { return null; }
    }
  }

  async function warmCamera() {
    if (state.camStream || state.camWarm) return state.camStream || state.camWarm;
    try {
      const perm = navigator.permissions && navigator.permissions.query ? await navigator.permissions.query({ name: "camera" }).catch(() => null) : null;
      if (perm && perm.state !== "granted") return null;
    } catch (e) { /* Safari may not expose camera permission state */ }
    const stream = await openCameraStream();
    if (stream) state.camWarm = stream;
    return stream;
  }

  function stopCameraStream() {
    if (state.camStream) {
      try { state.camStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
      state.camStream = null;
    }
    if ($("cameraVideo")) $("cameraVideo").srcObject = null;
  }

  async function captureCameraSnapshot(keepOpen) {
    let stream = keepOpen ? state.camStream : (state.camWarm || state.camStream);
    let tempStream = null;
    if (!stream) {
      tempStream = await openCameraStream();
      stream = tempStream;
      if (stream) state.camWarm = stream;
    }
    if (!stream) return null;
    try {
      const vid = keepOpen && $("cameraVideo") ? $("cameraVideo") : document.createElement("video");
      vid.playsInline = true;
      vid.muted = true;
      if (vid.srcObject !== stream) vid.srcObject = stream;
      await vid.play().catch(() => {});
      const t0 = Date.now();
      while ((vid.readyState < 2 || !vid.videoWidth) && Date.now() - t0 < 1200) {
        await new Promise((res) => requestAnimationFrame(res));
      }
      if (!vid.videoWidth) await new Promise((res) => setTimeout(res, 40));
      const w = Math.min(768, vid.videoWidth || 640);
      const h = Math.round(w * ((vid.videoHeight || 480) / (vid.videoWidth || 640)));
      const canvas = $("cameraCanvas") || document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx2d = canvas.getContext("2d", { alpha: false });
      ctx2d.drawImage(vid, 0, 0, w, h);
      return canvas.toDataURL("image/jpeg", 0.7);
    } catch (e) {
      return null;
    } finally {
      if (tempStream && !keepOpen) {
        // Keep a warm stream so the next "look at this" skips camera startup.
        state.camWarm = tempStream;
      }
    }
  }

  async function sendVision(prompt, dataUrl, source) {
    source = source || (state.session ? "voice" : "text");
    if (state.busy) { setTimeout(() => sendVision(prompt, dataUrl, source), 250); return null; }
    state.busy = true;
    updateOrbState();
    const userBub = addMessage("user", prompt || "What do you see?");
    if (dataUrl && userBub) {
      const img = document.createElement("img");
      img.src = dataUrl;
      img.className = "vision-thumb";
      img.alt = "Camera snapshot";
      userBub.prepend(img);
    }
    const bubble = addMessage("assistant", "", { typing: true });
    let reply = "";
    try {
      const r = await api("/api/vision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: prompt || "What do you see?", image_base64: dataUrl, conversation_id: state.conversationId, source }),
      });
      const data = await r.json();
      if (data.conversation_id) state.conversationId = data.conversation_id;
      reply = stripSir(data.reply || "I couldn't analyse that image.");
      bubble.innerHTML = '<div class="bubble-text">' + renderText(reply) + "</div>";
    } catch (e) {
      reply = "Sorry, I couldn't analyse the camera snapshot: " + e.message;
      bubble.textContent = reply;
    }
    state.busy = false;
    updateOrbState();
    scrollBottom();
    loadRecent();
    if (source === "voice" && state.session) state.sessionTranscript.push("JJ: " + reply);
    if (source === "voice" && canSpeakCallReply() && reply && !state.interrupted) await speakText(reply);
    drainTypedQueue();
    return reply;
  }

  if ($("cameraBtn")) {
    $("cameraBtn").onclick = async () => {
      const modal = $("cameraModal");
      if (!modal) return;
      modal.hidden = false;
      state.camStream = await openCameraStream();
      if (state.camStream && $("cameraVideo")) {
        $("cameraVideo").srcObject = state.camStream;
        $("cameraVideo").play().catch(() => {});
      } else {
        toast("Camera unavailable. Check camera permissions for this site.");
      }
    };
  }
  if ($("closeCamera")) {
    $("closeCamera").onclick = () => {
      stopCameraStream();
      if ($("cameraModal")) $("cameraModal").hidden = true;
    };
  }
  if ($("cameraModal")) {
    $("cameraModal").onclick = (e) => {
      if (e.target === $("cameraModal")) { stopCameraStream(); $("cameraModal").hidden = true; }
    };
  }
  if ($("cameraSnapBtn")) {
    $("cameraSnapBtn").onclick = async () => {
      const prompt = ($("cameraPrompt") && $("cameraPrompt").value.trim()) || "What do you see?";
      const snap = await captureCameraSnapshot(true);
      stopCameraStream();
      if ($("cameraModal")) $("cameraModal").hidden = true;
      if ($("cameraPrompt")) $("cameraPrompt").value = "";
      if (snap) await sendVision(prompt, snap, state.session ? "voice" : "text");
      else toast("Couldn't capture a camera snapshot.");
    };
  }
  if ($("cameraPrompt")) {
    $("cameraPrompt").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); $("cameraSnapBtn").click(); }
    });
  }

  // Lightweight test/diagnostics handle
  window.__JJ = {
    state, send, sendVision, onFinal, onInterim, handleWake, bargeIn, startSession, endSession,
    setVoicePreset, cleanTranscript: cleanT, stripSir, captureCameraSnapshot,
  };

  // ===== JJ-PA Computer Control Helper (desktop only) =====
  (function helperUI() {
    const popup = $("helperPopup"), pill = $("helperPill"), pillText = $("helperPillText");
    if (!popup || !pill) return;
    const dl = $("helperDownloadBtn"), sw = $("helperOsSwitch"), hint = $("helperHint");
    const macApp = $("helperMacAppBtn"), popupCopy = $("helperPopupCopy");
    const connRow = $("helperConnectedRow"), connText = $("helperConnectedText");
    const ua = navigator.userAgent || "";
    const isPhone = () => document.body.dataset.device === "phone" || document.documentElement.dataset.device === "phone" || /iPhone|iPod|Android.+Mobile|Windows Phone/i.test(ua);
    const isDesktopOS = () => !isPhone() && (/Macintosh|Mac OS X|Windows/i.test(ua)) && !(/Android|iPad/i.test(ua));
    let os = /Windows/i.test(ua) ? "win" : "mac";
    let token = null, connected = false, connOs = null, dismissed = false, pollTimer = null;
    try { dismissed = sessionStorage.getItem("jjHelperDismissed") === "1"; } catch (e) {}

    function renderOs() {
      dl.textContent = os === "win" ? "Download for Windows" : "Download for Mac";
      dl.href = "/api/helper/download?os=" + os + (token ? "&token=" + encodeURIComponent(token) : "");
      sw.textContent = os === "win" ? "Download for Mac instead" : "Download for Windows instead";
      if (macApp) {
        macApp.hidden = os !== "mac";
        macApp.href = "/api/helper/mac-app" + (token ? "?token=" + encodeURIComponent(token) : "");
      }
      if (popupCopy) {
        popupCopy.textContent = os === "win"
          ? "Download the tiny JJ-PA Helper, open it once, and approve permission."
          : "Download the Mac App for a Dock icon, or the tiny Helper. Open it once and approve permission.";
      }
      dl.classList.toggle("primary", os === "win");
      if (macApp) macApp.classList.toggle("primary", os === "mac");
    }
    function render() {
      if (!isDesktopOS()) { popup.hidden = true; pill.hidden = true; return; }
      pill.hidden = false;
      pill.classList.toggle("connected", connected);
      pillText.textContent = connected ? (connOs === "win" ? "Windows Connected" : "Mac Connected") : "Computer Control";
      connRow.hidden = !connected;
      connText.textContent = connected ? (connOs === "win" ? "Windows Connected" : "Mac Connected") : "";
      if (connected) popup.hidden = true;
      renderOs();
    }
    function show(force) {
      if (!isDesktopOS() || connected) return;
      if (dismissed && !force) return;
      if (force) { dismissed = false; try { sessionStorage.removeItem("jjHelperDismissed"); } catch (e) {} }
      popup.hidden = false;
      refresh();
    }
    function hide(remember) {
      popup.hidden = true;
      if (remember) { dismissed = true; try { sessionStorage.setItem("jjHelperDismissed", "1"); } catch (e) {} }
    }
    async function refresh() {
      let d = null;
      try {
        d = await (await api("/api/helper/session", { method: "POST" })).json();
      } catch (e) {}
      // Fallback: GET /api/helper/status also reports any active helper (e.g. the MacBook helper).
      if (!d || !d.connected) {
        try {
          const st = await (await api("/api/helper/status")).json();
          if (st && st.connected) d = st;
        } catch (e) {}
      }
      if (d) { if (d.token) token = d.token; connected = Boolean(d.connected); connOs = d.os || connOs; }
      if (connected) { clearInterval(pollTimer); pollTimer = null; }
      render();
      return connected;
    }
    // While disconnected, keep checking every 2.5 s so the pill switches to "Mac Connected"
    // and the "Download for Mac" popup hides the moment the helper connects.
    function startWaitPoll() {
      if (pollTimer || connected) return;
      pollTimer = setInterval(async () => {
        if (connected) { clearInterval(pollTimer); pollTimer = null; return; }
        if (document.hidden && popup.hidden) return; // pause while the tab is in the background and the popup is closed
        await refresh();
      }, 2500);
    }
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !connected && isDesktopOS()) refresh(); });
    window.addEventListener("focus", () => { if (!connected && isDesktopOS()) refresh(); });
    dl.addEventListener("click", () => {
      hint.hidden = false;
      hint.textContent = os === "win"
        ? "Open JJ-PA-Helper.bat from your Downloads (choose Run if Windows asks)."
        : "Open JJ-PA-Helper.command from your Downloads. If macOS blocks it, right-click it and choose Open.";
      startWaitPoll();
    });
    if (macApp) {
      macApp.addEventListener("click", () => {
        hint.hidden = false;
        hint.textContent = "Unzip JJ-PA-Mac.zip, then open JJ-PA.app. It installs in Applications, adds one Dock icon, and connects Mac control. If macOS blocks it, right-click and choose Open.";
        startWaitPoll();
      });
    }
    sw.addEventListener("click", (e) => { e.preventDefault(); os = os === "win" ? "mac" : "win"; if (hint) hint.hidden = true; renderOs(); });
    $("helperDismissBtn").addEventListener("click", () => hide(true));
    $("helperCloseBtn").addEventListener("click", () => hide(true));
    pill.addEventListener("click", () => {
      if (!isDesktopOS()) return;
      if (popup.hidden) { popup.hidden = false; refresh(); } else hide(!connected);
    });
    $("helperDisconnectBtn").addEventListener("click", async () => {
      try { await api("/api/helper/disconnect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }); } catch (e) {}
      connected = false; render(); popup.hidden = false; startWaitPoll();
    });
    window.addEventListener("resize", render);

    window.__JJHelper = { show, hide, refresh, state: () => ({ token, connected, os: connOs }) };

    const attach = () => {
      const es = state.events;
      if (!es || es.__helperHooked) return;
      es.__helperHooked = true;
      es.addEventListener("helper_status", (e) => {
        let d = {};
        try { d = JSON.parse(e.data); } catch (err) {}
        // A "connected" event from any active helper (even paired under another token) counts.
        if (!d.connected && token && d.helper_token && d.helper_token !== token) return;
        if (d.connected && d.helper_token) token = d.helper_token;
        connected = Boolean(d.connected); connOs = d.os || connOs;
        if (connected) { clearInterval(pollTimer); pollTimer = null; }
        else startWaitPoll();
        render();
      });
    };
    setInterval(attach, 1000);
    attach();

    if (isDesktopOS()) {
      refresh().then(() => {
        if (!connected && !dismissed) setTimeout(() => show(false), 900);
        if (!connected) startWaitPoll();
      });
      setInterval(() => { if (connected) refresh(); else startWaitPoll(); }, 20000);
    }
  })();
})();
