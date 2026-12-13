(function () {
  const cfg = window.AI_OFFICE_CONFIG || {};
  const RELAY_URL = (cfg.RELAY_URL || "").replace(/\/+$/, "");
  const TOKEN_KEY = "ai_office_session_token";
  const EMAIL_KEY = "ai_office_user_email";
  const MODE_KEY = "ai_office_mode";
  const TURNS_KEY = "ai_office_turns";

  let directTarget = "agent-room";
  let roomMode = sessionStorage.getItem(MODE_KEY) || "single";
  let meetingTurns = Number(sessionStorage.getItem(TURNS_KEY) || 4);
  let hiddenBeforeTs = null;
  let lastFeedItems = [];

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function logout(msg) {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    document.getElementById("appShell").style.display = "none";
    document.getElementById("loginGate").style.display = "flex";
    if (msg) document.getElementById("loginError").textContent = msg;
  }

  async function api(path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    const token = getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(`${RELAY_URL}${path}`, Object.assign({}, opts, { headers }));
    if (res.status === 401) {
      logout("세션이 만료되었거나 권한이 없습니다. 다시 로그인해 주세요.");
      throw new Error("401");
    }
    return res;
  }

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function stripFirstTurnPrefix(msg) {
    return String(msg || "").replace(/^\[자동 회의 \d+\/\d+\]\s*/, "");
  }

  function updateModeUI() {
    document.querySelectorAll(".mode-btn").forEach(b => {
      b.classList.toggle("active", b.getAttribute("data-mode") === roomMode);
    });
    document.querySelectorAll(".pill-btn").forEach(b => {
      b.classList.toggle("active", Number(b.getAttribute("data-turns")) === meetingTurns);
    });
    const pills = document.getElementById("turnPills");
    const hint = document.getElementById("modeHint");
    const input = document.getElementById("roomInput");
    if (roomMode === "meeting") {
      pills.style.display = "flex";
      hint.textContent = `자동 회의 모드 (${meetingTurns}턴): 뮤즈와 피클이 번갈아 ${meetingTurns}턴까지 토론합니다.`;
      input.placeholder = `자동 회의 주제 입력 (${meetingTurns}턴)...`;
    } else {
      pills.style.display = "none";
      hint.textContent = "메타 뮤즈에게 1회 질문을 보냅니다.";
      input.placeholder = "메타 뮤즈에게 1회 질문 입력...";
    }
  }

  async function syncDirect() {
    if (!getToken()) return;
    try {
      const r = await api("/api/muse-chat/replies");
      const data = await r.json();
      const items = (data.items || []).filter(x => (x.max_turns || 1) === 1);
      const listEl = document.getElementById("directList");
      listEl.innerHTML = items.map(x => {
        const who = x.source === "pickle" ? "피클 AI" : "메타 뮤즈";
        const cls = x.source === "pickle" ? "pickle" : "muse";
        return `
          <div class="msg-row mine"><div class="msg-body"><div class="bubble mine">${esc(x.message)}</div></div></div>
          <div class="msg-row theirs">
            <div class="avatar ${cls}">${who[0]}</div>
            <div class="msg-body">
              <div class="msg-meta"><span>${who}</span></div>
              <div class="bubble ${cls}">${esc(x.reply)}</div>
            </div>
          </div>`;
      }).join("") || `<div class="status-text" style="text-align:center;padding:24px;">아직 완료된 1회 질문이 없어요.</div>`;

      const unacked = items.filter(x => !x.acked).map(x => x.id);
      if (unacked.length) {
        await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids: unacked }) });
      }
    } catch (e) {}
  }

  async function syncRoom() {
    if (!getToken()) return;
    try {
      const r = await api("/api/agent-chat/feed");
      const data = await r.json();
      lastFeedItems = data.items || [];
      renderRoom();
    } catch (e) {}
  }

  function renderRoom() {
    const feedEl = document.getElementById("roomFeed");
    const visible = hiddenBeforeTs
      ? lastFeedItems.filter(x => (x.created_at || "") > hiddenBeforeTs)
      : lastFeedItems;

    let hasPending = false;
    const html = [];
    for (const item of visible) {
      if (item.status === "pending") hasPending = true;
      const isMeeting = (item.max_turns || 1) >= 2;
      const turn = item.turn_index || 1;
      const maxT = item.max_turns || 1;

      if (turn === 1) {
        const cleanPrompt = isMeeting ? stripFirstTurnPrefix(item.message) : item.message;
        html.push(`
          <div class="msg-row mine">
            <div class="msg-body">
              <div class="msg-meta">
                ${isMeeting ? `<span class="turn-badge">회의 1/${maxT}</span>` : ""}
                <span>나</span>
              </div>
              <div class="bubble mine">${esc(cleanPrompt)}</div>
            </div>
          </div>`);
      } else {
        const targetLabel = item.source === "pickle" ? "피클AI" : "메타 뮤즈";
        html.push(`<div class="relay-pill">🤝 회의 ${turn}/${maxT} · ${targetLabel}에게 전달 중</div>`);
      }

      if (item.status === "done" && item.reply) {
        const isPickle = item.source === "pickle";
        const cls = isPickle ? "pickle" : "muse";
        const who = isPickle ? "피클 AI" : "메타 뮤즈";
        html.push(`
          <div class="msg-row theirs">
            <div class="avatar ${cls}">${who[0]}</div>
            <div class="msg-body">
              <div class="msg-meta">
                <span>${who}</span>
                ${isMeeting ? `<span class="turn-badge">회의 ${turn}/${maxT}</span>` : ""}
              </div>
              <div class="bubble ${cls}">${esc(item.reply)}</div>
            </div>
          </div>`);
      }
    }

    feedEl.innerHTML = html.join("") || `<div class="status-text" style="text-align:center;padding:24px;">대화를 시작해 보세요.</div>`;
    feedEl.scrollTop = feedEl.scrollHeight;
    document.getElementById("roomStatus").textContent = hasPending ? "다음 답변을 기다려요..." : "대기 중";
  }

  function enterApp(email) {
    document.getElementById("loginGate").style.display = "none";
    document.getElementById("appShell").style.display = "flex";
    document.getElementById("userEmail").textContent = email || "";
    updateModeUI();
    syncDirect();
    syncRoom();
  }

  window.handleGoogleCredential = async function (resp) {
    try {
      const r = await fetch(`${RELAY_URL}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: resp.credential }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        document.getElementById("loginError").textContent = err.detail || "로그인 권한이 없습니다.";
        return;
      }
      const data = await r.json();
      sessionStorage.setItem(TOKEN_KEY, data.token);
      sessionStorage.setItem(EMAIL_KEY, data.email || "");
      enterApp(data.email);
    } catch (e) {
      document.getElementById("loginError").textContent = "서버 연결에 실패했습니다.";
    }
  };

  window.onload = function () {
    const existing = getToken();
    if (existing) {
      enterApp(sessionStorage.getItem(EMAIL_KEY) || "");
    } else if (window.google && cfg.GOOGLE_CLIENT_ID) {
      window.google.accounts.id.initialize({
        client_id: cfg.GOOGLE_CLIENT_ID,
        callback: window.handleGoogleCredential,
      });
      window.google.accounts.id.renderButton(document.getElementById("googleBtnWrap"), {
        theme: "outline",
        size: "large",
      });
    }
  };

  document.getElementById("logoutBtn").addEventListener("click", () => logout(""));

  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-tab");
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b === btn));
      document.getElementById("tabDirect").style.display = tab === "direct" ? "flex" : "none";
      document.getElementById("tabRoom").style.display = tab === "room" ? "flex" : "none";
    });
  });

  document.querySelectorAll("#directTargetGroup .seg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      directTarget = btn.getAttribute("data-target");
      document.querySelectorAll("#directTargetGroup .seg-btn").forEach(b => b.classList.toggle("active", b === btn));
      document.getElementById("directInput").placeholder =
        directTarget === "pickle" ? "피클 AI에게 1회 질문 보내기..." : "메타 뮤즈에게 1회 질문 보내기...";
    });
  });

  document.querySelectorAll(".mode-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      roomMode = btn.getAttribute("data-mode");
      sessionStorage.setItem(MODE_KEY, roomMode);
      updateModeUI();
    });
  });

  document.querySelectorAll(".pill-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      meetingTurns = Number(btn.getAttribute("data-turns"));
      sessionStorage.setItem(TURNS_KEY, String(meetingTurns));
      updateModeUI();
    });
  });

  document.getElementById("directForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("directInput");
    const msg = input.value.trim();
    if (!msg) return;
    input.value = "";
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({ message: msg, source: directTarget, meeting_turns: 1 }),
    });
    syncDirect();
  });

  document.getElementById("roomForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("roomInput");
    const msg = input.value.trim();
    if (!msg) return;
    input.value = "";
    const turns = roomMode === "meeting" ? meetingTurns : 1;
    await api("/api/muse-chat/send", {
      method: "POST",
      body: JSON.stringify({ message: msg, source: "agent-room", meeting_turns: turns }),
    });
    syncRoom();
  });

  document.getElementById("clearViewBtn").addEventListener("click", () => {
    if (lastFeedItems.length) {
      hiddenBeforeTs = lastFeedItems[lastFeedItems.length - 1].created_at;
      document.getElementById("restoreViewBtn").style.display = "inline-block";
      renderRoom();
    }
  });

  document.getElementById("restoreViewBtn").addEventListener("click", () => {
    hiddenBeforeTs = null;
    document.getElementById("restoreViewBtn").style.display = "none";
    renderRoom();
  });

  setInterval(syncDirect, 25000);
  setInterval(syncRoom, 28000);
})();
