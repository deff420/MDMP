/* ============================================================================
 * Staff OS — WAR ROOM Phase 2A Core Engine (warroom-engine.js)
 * Features: StorageAdapter (Local Ready / Phase 2B Cloud Slot), Live Data Bus,
 *           Two-Way W1<->W2 Deep-Link Routing, 3 Tactical Calculators,
 *           Step 7 Auto-Compile OPORD + Word (.doc TH SarabunPSK) Export,
 *           Theme Sync (staffOsThemeV4 -> Command Dusk), Dynamic Footer Lift
 * ============================================================================ */

(function () {
  "use strict";

  const STORAGE_KEY = "staffOsWarRoomStateV2A";
  const ARCHIVE_KEY = "staffOsWarRoomArchiveV2A";
  const THEME_KEY   = "staffOsThemeV4";

  // --------------------------------------------------------------------------
  // 1. STORAGE ADAPTER (Phase 2A: LocalStorage | Phase 2B: Swap to Firebase/Supabase)
  // --------------------------------------------------------------------------
  const StorageAdapter = {
    mode: "local", // "local" | "cloud" (Phase 2B)
    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch (e) {
        console.warn("[WarRoom] LocalStorage read error:", e);
      }
      return null;
    },
    save(state) {
      try {
        state.updatedAt = new Date().toISOString();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (e) {
        console.warn("[WarRoom] LocalStorage save error:", e);
      }
    },
    loadArchives() {
      try {
        const raw = localStorage.getItem(ARCHIVE_KEY);
        return raw ? JSON.parse(raw) : [];
      } catch (e) {
        return [];
      }
    },
    saveArchives(list) {
      try {
        localStorage.setItem(ARCHIVE_KEY, JSON.stringify(list));
      } catch (e) {
        console.warn("[WarRoom] Archive save error:", e);
      }
    }
  };

  // --------------------------------------------------------------------------
  // 2. STATE INITIALIZATION
  // --------------------------------------------------------------------------
  function createEmptyState(customExercise) {
    const def = window.WARROOM_DATA.defaultExercise;
    const values = {};
    const submitted = {};
    const checks = {};
    window.WARROOM_DATA.ROOMS.forEach((r) => {
      values[r.id] = {};
      submitted[r.id] = {};
      checks[r.id] = {};
      r.steps.forEach((st) => {
        values[r.id][st] = {};
        submitted[r.id][st] = false;
        checks[r.id][st] = {};
      });
    });
    return {
      version: window.WARROOM_DATA.version,
      exercise: Object.assign({}, def, customExercise || {}),
      values,
      submitted,
      checks,
      opordCheck: { cos: false, s2: false, s3: false },
      updatedAt: new Date().toISOString()
    };
  }

  function hydrateState(raw) {
    const base = createEmptyState();
    if (!raw || typeof raw !== "object") return base;
    base.exercise = Object.assign(base.exercise, raw.exercise || {});
    base.opordCheck = Object.assign(base.opordCheck, raw.opordCheck || {});
    base.updatedAt = raw.updatedAt || base.updatedAt;
    window.WARROOM_DATA.ROOMS.forEach((r) => {
      r.steps.forEach((st) => {
        if (raw.values && raw.values[r.id] && raw.values[r.id][st]) {
          base.values[r.id][st] = Object.assign({}, raw.values[r.id][st]);
        }
        if (raw.submitted && raw.submitted[r.id] && typeof raw.submitted[r.id][st] === "boolean") {
          base.submitted[r.id][st] = raw.submitted[r.id][st];
        }
        if (raw.checks && raw.checks[r.id] && raw.checks[r.id][st]) {
          base.checks[r.id][st] = Object.assign({}, raw.checks[r.id][st]);
        }
      });
    });
    return base;
  }

  let state = hydrateState(StorageAdapter.load());
  let activeRoom = "hub";
  let activeStep = 1;
  let activeBranch = "arty";

  // --------------------------------------------------------------------------
  // 3. HELPERS
  // --------------------------------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function escHtml(str) {
    if (str == null) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg, type = "info") {
    const box = $("#wrToast");
    if (!box) return;
    box.textContent = msg;
    box.className = "wr-toast show " + type;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => box.classList.remove("show"), 3200);
  }

  function getRoomMeta(roomId) {
    return window.WARROOM_DATA.ROOMS.find((r) => r.id === roomId) || null;
  }

  function getStepMeta(stepId) {
    return window.WARROOM_DATA.STEPS.find((s) => s.id === Number(stepId)) || window.WARROOM_DATA.STEPS[1];
  }

  function getRoomCompletion(roomId) {
    const r = getRoomMeta(roomId);
    if (!r) return { done: 0, total: 7, pct: 0, hasData: false };
    let done = 0;
    let hasData = false;
    r.steps.forEach((st) => {
      if (state.submitted[roomId] && state.submitted[roomId][st]) done++;
      const vals = (state.values[roomId] && state.values[roomId][st]) || {};
      if (Object.values(vals).some((v) => String(v || "").trim().length > 0)) hasData = true;
    });
    const total = r.steps.length;
    return { done, total, pct: Math.round((done / total) * 100), hasData };
  }

  function getSubmittedRoomCount() {
    let count = 0;
    window.WARROOM_DATA.ROOMS.forEach((r) => {
      const comp = getRoomCompletion(r.id);
      if (comp.done > 0) count++;
    });
    return count;
  }

  function hasStepContent(roomId, stepId) {
    const vals = (state.values[roomId] && state.values[roomId][stepId]) || {};
    return Object.values(vals).some((v) => String(v || "").trim().length > 0);
  }

  function formatRoomStepOutputText(roomId, stepId) {
    const vals = (state.values[roomId] && state.values[roomId][stepId]) || {};
    const schema = window.WARROOM_DATA.FORMS[roomId] && window.WARROOM_DATA.FORMS[roomId][stepId];
    if (!schema) return "";
    const lines = [];
    if (schema.fields) {
      schema.fields.forEach((f) => {
        const v = String(vals[f.key] || "").trim();
        if (v) lines.push(`▸ ${f.label}:\n${v}`);
      });
    } else if (schema.fieldsByBranch) {
      Object.keys(schema.fieldsByBranch).forEach((br) => {
        schema.fieldsByBranch[br].forEach((f) => {
          const v = String(vals[f.key] || "").trim();
          if (v) lines.push(`▸ ${f.label}:\n${v}`);
        });
      });
    }
    return lines.join("\n\n");
  }

  // --------------------------------------------------------------------------
  // 4. THEME SYNC (staffOsThemeV4 -> Command Dusk Palettes)
  // --------------------------------------------------------------------------
  const VALID_THEMES = ["theme-sand", "theme-sage", "theme-slate"];
  const THEME_LABELS = {
    "theme-sand":  "เขียวมรกตบัญชาการหม่น (Olive Command Dusk)",
    "theme-sage":  "กรมท่าห้องยุทธการ (Tactical Navy Dusk)",
    "theme-slate": "หินชนวนกองบัญชาการ (Command Graphite)"
  };

  function applyTheme(themeName, persist = true) {
    const t = VALID_THEMES.includes(themeName) ? themeName : "theme-sand";
    VALID_THEMES.forEach((cls) => document.body.classList.remove(cls));
    document.body.classList.add(t);
    $$(".theme-dot-btn").forEach((btn) => {
      const active = btn.dataset.theme === t;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    if (persist) {
      try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    }
  }

  function initTheme() {
    let saved = "theme-sand";
    try {
      const val = localStorage.getItem(THEME_KEY);
      if (VALID_THEMES.includes(val)) saved = val;
    } catch (e) {}
    applyTheme(saved, false);

    $$(".theme-dot-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.theme;
        applyTheme(t, true);
        showToast("ปรับบรรยากาศ WAR ROOM: " + (THEME_LABELS[t] || t), "info");
      });
    });

    window.addEventListener("storage", (e) => {
      if (e.key === THEME_KEY && VALID_THEMES.includes(e.newValue)) {
        applyTheme(e.newValue, false);
      }
    });
  }

  // --------------------------------------------------------------------------
  // 5. URL DEEP-LINK ROUTING (W1 <-> W2)
  // --------------------------------------------------------------------------
  function parseInitialRoute() {
    const params = new URLSearchParams(window.location.search);
    const qRoom = (params.get("room") || "").toLowerCase();
    const qStep = params.get("step");
    const qBranch = (params.get("branch") || "").toLowerCase();
    const hash = (window.location.hash || "").replace(/^#/, "").toLowerCase();

    const validRoomIds = ["hub", ...window.WARROOM_DATA.ROOMS.map((r) => r.id)];

    if (qRoom && validRoomIds.includes(qRoom)) {
      activeRoom = qRoom;
    } else if (hash) {
      if (hash === "adm" || hash === "step-0") {
        activeRoom = "cmd";
        activeStep = 0;
      } else if (/^step-([1-7])$/.test(hash)) {
        activeRoom = "s3";
        activeStep = Number(hash.split("-")[1]);
      } else if (validRoomIds.includes(hash)) {
        activeRoom = hash;
      }
    }

    if (qStep !== null && qStep !== "") {
      const n = Number(qStep);
      if (!isNaN(n) && n >= 0 && n <= 7) activeStep = n;
    }

    if (activeRoom !== "cmd" && activeRoom !== "hub" && activeStep === 0) {
      activeStep = 1;
    }
    if (["arty", "eng", "sig", "ada"].includes(qBranch)) {
      activeBranch = qBranch;
    }
  }

  function syncUrlRoute() {
    try {
      const url = new URL(window.location.href);
      if (activeRoom === "hub") {
        url.searchParams.delete("room");
        url.searchParams.delete("step");
        url.searchParams.delete("branch");
      } else {
        url.searchParams.set("room", activeRoom);
        url.searchParams.set("step", String(activeStep));
        if (activeRoom === "spec") url.searchParams.set("branch", activeBranch);
        else url.searchParams.delete("branch");
      }
      url.hash = "";
      window.history.replaceState({}, "", url.toString());
    } catch (e) {}
  }

  // --------------------------------------------------------------------------
  // 6. HEADER & COMMAND STRIP RENDERING
  // --------------------------------------------------------------------------
  function updateHeaderBadges() {
    const doneRooms = getSubmittedRoomCount();
    const pill = $("#hdrRoomProgress");
    if (pill) {
      pill.textContent = `✅ ส่งงานแล้ว ${doneRooms} / 7 ห้อง`;
    }
    const codeEl = $("#wrRoomCodeDisplay");
    if (codeEl) {
      codeEl.textContent = state.exercise.code || "RTA-21-01";
    }
    const titleEl = $("#wrExerciseTitleMini");
    if (titleEl) {
      titleEl.textContent = state.exercise.title || "ห้องฝึกปฏิบัติการ ฝอ.";
    }
    // Update Sub-Nav badges
    $$(".wr-subtab").forEach((btn) => {
      const rid = btn.dataset.room;
      btn.classList.toggle("active", rid === activeRoom);
      if (rid && rid !== "hub") {
        const comp = getRoomCompletion(rid);
        const dot = btn.querySelector(".subtab-dot");
        if (dot) {
          dot.className = "subtab-dot " + (comp.done === comp.total ? "done" : comp.done > 0 || comp.hasData ? "wip" : "");
        }
      }
    });
  }

  // --------------------------------------------------------------------------
  // 7. RENDER: HUB OVERVIEW (COMMAND BOARD)
  // --------------------------------------------------------------------------
  function renderHubView() {
    const container = $("#wrMainWorkspace");
    const ex = state.exercise;
    const doneRooms = getSubmittedRoomCount();

    const stepPipelineHtml = window.WARROOM_DATA.STEPS.map((st) => {
      let submittedCount = 0;
      let eligible = 0;
      window.WARROOM_DATA.ROOMS.forEach((r) => {
        if (r.steps.includes(st.id)) {
          eligible++;
          if (state.submitted[r.id] && state.submitted[r.id][st.id]) submittedCount++;
        }
      });
      const cls = submittedCount === eligible && eligible > 0 ? "is-done" : submittedCount > 0 ? "is-wip" : "";
      const jumpRoom = st.id === 0 ? "cmd" : "s3";
      return `
        <button type="button" class="pipe-node ${cls}" data-jump-room="${jumpRoom}" data-jump-step="${st.id}">
          <span class="pipe-code">${escHtml(st.code)}</span>
          <span class="pipe-name">${escHtml(st.shortName)}</span>
          <span class="pipe-stat">${submittedCount}/${eligible} ห้อง</span>
          ${st.warnord ? `<span class="pipe-badge">${escHtml(st.warnord)}</span>` : ""}
        </button>
      `;
    }).join("");

    const roomCardsHtml = window.WARROOM_DATA.ROOMS.map((r) => {
      const comp = getRoomCompletion(r.id);
      const statusBadge = comp.done === comp.total
        ? `<span class="rm-status done">✅ ครบทุกขั้น (${comp.done}/${comp.total})</span>`
        : comp.done > 0
          ? `<span class="rm-status wip">🔄 ส่งแล้ว ${comp.done}/${comp.total} ขั้น</span>`
          : comp.hasData
            ? `<span class="rm-status draft">📝 กำลังร่าง</span>`
            : `<span class="rm-status idle">⏳ รอเริ่มงาน</span>`;

      const defaultStep = r.id === "cmd" ? 0 : 1;
      return `
        <article class="hub-room-card" style="--rm-accent:${r.accent};">
          <div class="hub-rm-top">
            <span class="hub-rm-tag">${escHtml(r.roleTag)}</span>
            ${statusBadge}
          </div>
          <h3 class="hub-rm-title">${escHtml(r.tabLabel)}</h3>
          <p class="hub-rm-sub">${escHtml(r.fullName)}</p>
          <p class="hub-rm-desc">${escHtml(r.desc)}</p>
          <div class="hub-rm-bar"><div class="hub-rm-fill" style="width:${comp.pct}%; background:${r.accent};"></div></div>
          <div class="hub-rm-actions">
            <button type="button" class="btn-enter-room" data-open-room="${r.id}" data-open-step="${defaultStep}">
              🚀 เข้าห้อง ${escHtml(r.code)}
            </button>
            ${r.legacyUrl ? `<a href="${r.legacyUrl}" class="btn-legacy-ref" title="${escHtml(r.legacyLabel)}">📖 คู่มือเต็ม</a>` : ""}
          </div>
        </article>
      `;
    }).join("");

    container.innerHTML = `
      <section class="hub-hero-card">
        <div class="hub-hero-left">
          <div class="hub-kicker">⚔️ STAFF OS • UNIFIED COMMAND WAR ROOM (PHASE 2A)</div>
          <h2 class="hub-title">${escHtml(ex.title)}</h2>
          <p class="hub-meta">
            <span>🏷️ รหัสห้องฝึก: <strong>${escHtml(ex.code)}</strong></span>
            <span>🏛️ หน่วยเหนือ: <strong>${escHtml(ex.higherUnit)}</strong></span>
            <span>⏱️ ห้วงเวลา: <strong>${escHtml(ex.startDtg)} ➜ ${escHtml(ex.readyDtg)}</strong></span>
          </p>
        </div>
        <div class="hub-hero-actions">
          <button type="button" class="wr-btn wr-btn-gold" id="hubLoadDemoBtn">🎮 โหลดเคส Demo: พล.ร.21</button>
          <button type="button" class="wr-btn wr-btn-emerald" id="hubCompileOpordBtn">📜 รวมร่าง OPORD (Step 7)</button>
          <a href="mdmp-flow.html" class="wr-btn wr-btn-ghost">🧭 ดูสายพาน W1 ↗</a>
        </div>
      </section>

      <section class="wr-panel">
        <div class="wr-panel-head">
          <div>
            <h3>🧭 สายพานความคืบหน้าสด (Step 0 ADM ➜ Step 7 OPORD)</h3>
            <p>คลิกที่แต่ละขั้นเพื่อกระโดดเข้าห้องปฏิบัติการหลักของขั้นนั้นทันที — ข้อมูลจาก Step 0 ADM ไหลเข้า Step 1 ของทุกห้องอัตโนมัติ</p>
          </div>
          <span class="panel-chip">ส่งงานแล้ว ${doneRooms} / 7 ห้อง</span>
        </div>
        <div class="pipe-grid">${stepPipelineHtml}</div>
      </section>

      <section class="wr-panel">
        <div class="wr-panel-head">
          <div>
            <h3>🏛️ กระดานสถานะ 7 ห้องฝ่ายอำนวยการ (Command Board)</h3>
            <p>โครงสร้างอนุมัติ War Room 2B v2.2 — ยุบ ADM ผนวกเป็น Step 0 ในห้อง ผบ./เสธ. และรวมเหล่าสนับสนุนไว้ในห้อง ฝอ.พิเศษ</p>
          </div>
          <button type="button" class="wr-btn wr-btn-sm wr-btn-outline" id="hubManageBtn">🗂️ จัดการรอบฝึก / Archive / JSON</button>
        </div>
        <div class="hub-rooms-grid">${roomCardsHtml}</div>
      </section>

      <section class="wr-panel">
        <div class="wr-panel-head">
          <div>
            <h3>🔀 ผังการไหลข้อมูลอัตโนมัติระหว่างห้อง (Live Data Bus)</h3>
            <p>เมื่อห้องต้นทางกด <strong>"📤 ส่งงานเข้าสายพาน"</strong> ข้อมูลจะไปปรากฏในกล่อง <strong>📥 รับเข้าอัตโนมัติ (Inbox)</strong> ของห้องปลายทางทันที</p>
          </div>
        </div>
        <div class="dataflow-grid">
          <div class="df-card">
            <div class="df-step">Step 0 ➜ Step 1</div>
            <h4>⭐ ผบ./เสธ. (+ADM) ➜ ทุกห้อง ฝอ.</h4>
            <p>ส่งกรอบสภาพแวดล้อม OE, ส่วนข้อความปัญหา ADM, คำสั่งหน่วยเหนือ และเจตนารมณ์ขั้นต้น เข้ากล่อง Inbox ของ ฝอ.1–5 และ ฝอ.พิเศษ</p>
          </div>
          <div class="df-card">
            <div class="df-step">Step 2 ➜ Step 3</div>
            <h4>🔍 ฝอ.2 (IPB) ➜ ⚔️ ฝอ.3 &amp; 🎯 ฝอ.พิเศษ</h4>
            <p>ส่งผลวิเคราะห์ OAKOC/MCOO, หป.ข้าศึก (MLCOA/MDCOA), SITEMP และ PIR เพื่อใช้ร่าง หป.1–2 แผนการยิง และแผนเครื่องกีดขวาง</p>
          </div>
          <div class="df-card">
            <div class="df-step">Step 3 ➜ Step 4–5</div>
            <h4>⚔️ ฝอ.3 (หป.1–2) ➜ ทุกห้องจำลองยุทธ์</h4>
            <p>ส่งการจัดเฉพาะกิจและแนวความคิด หป.1–2 ให้ทุก ฝอ. ร่วมทดสอบใน War-Game แล้วส่งยอดสูญเสีย/มติกลับมารวมใน Decision Matrix</p>
          </div>
          <div class="df-card">
            <div class="df-step">Step 6 ➜ Step 7</div>
            <h4>ทุกห้อง (7 ห้อง) ➜ 📜 Auto-Compile OPORD</h4>
            <p>รวมข้อ 1ก (ฝอ.2), ข้อ 2–3–5 (ฝอ.3), ข้อ 4 (ฝอ.4), ผนวก ช/ข/ค/ง/กจ./ช./ส./ปภอ. และ DST ส่งออก Word (.doc TH SarabunPSK)</p>
          </div>
        </div>
      </section>
    `;

    // Bind Hub events
    $$("[data-jump-room]", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        openRoom(btn.dataset.jumpRoom, Number(btn.dataset.jumpStep));
      });
    });
    $$("[data-open-room]", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        openRoom(btn.dataset.openRoom, Number(btn.dataset.openStep));
      });
    });
    const demoBtn = $("#hubLoadDemoBtn", container);
    if (demoBtn) demoBtn.addEventListener("click", loadDemoData);
    const opordBtn = $("#hubCompileOpordBtn", container);
    if (opordBtn) opordBtn.addEventListener("click", openOpordModal);
    const manageBtn = $("#hubManageBtn", container);
    if (manageBtn) manageBtn.addEventListener("click", openRoomManagerModal);
  }

  // --------------------------------------------------------------------------
  // 8. RENDER: INDIVIDUAL STAFF ROOM WORKSPACE (3-ZONE LAYOUT)
  // --------------------------------------------------------------------------
  function renderRoomView() {
    const container = $("#wrMainWorkspace");
    const room = getRoomMeta(activeRoom);
    if (!room) {
      activeRoom = "hub";
      renderHubView();
      return;
    }

    if (!room.steps.includes(activeStep)) {
      activeStep = room.steps[0];
    }

    const stepMeta = getStepMeta(activeStep);
    const schema = (window.WARROOM_DATA.FORMS[room.id] && window.WARROOM_DATA.FORMS[room.id][activeStep]) || null;
    const stepVals = (state.values[room.id] && state.values[room.id][activeStep]) || {};
    const stepChecks = (state.checks[room.id] && state.checks[room.id][activeStep]) || {};
    const isSubmitted = Boolean(state.submitted[room.id] && state.submitted[room.id][activeStep]);

    // Step strip for this room
    const stepTabsHtml = room.steps.map((stId) => {
      const sm = getStepMeta(stId);
      const done = Boolean(state.submitted[room.id] && state.submitted[room.id][stId]);
      const hasVal = hasStepContent(room.id, stId);
      const active = stId === activeStep;
      return `
        <button type="button" class="rm-step-pill ${active ? "active" : ""} ${done ? "done" : hasVal ? "draft" : ""}" data-step="${stId}">
          <span class="st-dot">${done ? "✓" : stId}</span>
          <span class="st-label">${escHtml(sm.shortName)}</span>
        </button>
      `;
    }).join("");

    // Teammate status strip for this same step
    const teammateHtml = window.WARROOM_DATA.ROOMS.filter((r) => r.steps.includes(activeStep)).map((r) => {
      const done = Boolean(state.submitted[r.id] && state.submitted[r.id][activeStep]);
      const isMe = r.id === room.id;
      return `
        <button type="button" class="mate-chip ${done ? "done" : ""} ${isMe ? "me" : ""}" data-switch-room="${r.id}" title="สลับไปห้อง ${escHtml(r.code)} ขั้น ${activeStep}">
          <span>${done ? "✅" : "⏳"} ${escHtml(r.code)}</span>
        </button>
      `;
    }).join("");

    // Special Staff branch selector
    let branchTabsHtml = "";
    if (room.id === "spec" && room.branches) {
      branchTabsHtml = `
        <div class="branch-bar" role="tablist" aria-label="เลือกเหล่า ฝอ.พิเศษ">
          ${room.branches.map((b) => `
            <button type="button" class="branch-pill ${activeBranch === b.id ? "active" : ""}" data-branch="${b.id}">
              ${escHtml(b.label)}
            </button>
          `).join("")}
        </div>
      `;
    }

    // ZONE 1: Live Inbox Input from upstream rooms
    const inboxRules = (window.WARROOM_DATA.INBOX_MAP[room.id] && window.WARROOM_DATA.INBOX_MAP[room.id][activeStep]) || [];
    let inboxCardsHtml = "";
    if (inboxRules.length === 0) {
      inboxCardsHtml = `
        <div class="inbox-empty">
          🎯 นี่คือจุดเริ่มต้นสายพาน (Step 0 ADM) — กรอกข้อมูลแล้วกด <strong>"📤 ส่งงานเข้าสายพาน"</strong> เพื่อส่งต่อกรอบแนวทางปฏิบัติการให้ทุกห้อง ฝอ. ใน Step 1 ทันที
        </div>
      `;
    } else {
      inboxCardsHtml = inboxRules.map((rule, idx) => {
        const txt = formatRoomStepOutputText(rule.room, rule.step);
        const srcSubmitted = Boolean(state.submitted[rule.room] && state.submitted[rule.room][rule.step]);
        const srcMeta = getRoomMeta(rule.room);
        return `
          <div class="inbox-item ${txt ? "has-data" : "pending"}">
            <div class="inbox-item-head">
              <span class="inbox-src-label">
                ${srcSubmitted ? "🟢" : txt ? "🟡" : "⚪"} ${escHtml(rule.label)}
              </span>
              <div class="inbox-item-actions">
                ${txt ? `<button type="button" class="mini-btn" data-copy-inbox="${idx}">📋 คัดลอก</button>` : ""}
                <button type="button" class="mini-btn" data-goto-src="${rule.room}:${rule.step}">ไปห้อง ${escHtml(srcMeta ? srcMeta.code : rule.room)} ↗</button>
              </div>
            </div>
            <div class="inbox-body" id="inboxText_${idx}">${txt ? escHtml(txt).replace(/\n/g, "<br>") : "<em>ยังไม่มีข้อมูลส่งมาจากห้องต้นทาง (สามารถกด '🎮 โหลด Demo: พล.ร.21' เพื่อดูการไหลข้อมูลจริง)</em>"}</div>
          </div>
        `;
      }).join("");
    }

    // ZONE 2: Coach Tips + Checklist + Briefing Script + W1 Sample Images
    const coachListHtml = (schema && schema.coach ? schema.coach : []).map((t) => `<li>${escHtml(t)}</li>`).join("");
    const checklistHtml = (schema && schema.checklist ? schema.checklist : []).map((c, idx) => {
      const checked = Boolean(stepChecks[idx]);
      return `
        <label class="chk-row ${checked ? "checked" : ""}">
          <input type="checkbox" class="wr-chk-input" data-chk-idx="${idx}" ${checked ? "checked" : ""}>
          <span>${escHtml(c)}</span>
        </label>
      `;
    }).join("");

    const roomImgKey = activeRoom === "spec" ? ("spec_" + activeBranch) : activeRoom;
    const roleSpecificImgs = (DATA.ROOM_IMAGES && DATA.ROOM_IMAGES[roomImgKey] && DATA.ROOM_IMAGES[roomImgKey][activeStep]) || [];
    const mergedImgs = [];
    const seenImgSrc = new Set();
    [...roleSpecificImgs, ...(stepMeta.images || [])].forEach((img) => {
      if (img && img.src && !seenImgSrc.has(img.src)) {
        seenImgSrc.add(img.src);
        mergedImgs.push(img);
      }
    });
    const sampleImgsHtml = mergedImgs.map((img) => `
      <figure class="sample-thumb" data-lightbox-src="${escHtml(img.src)}" data-lightbox-cap="${escHtml(img.caption)}">
        <div class="thumb-img-wrap">
          <img src="${escHtml(img.src)}" alt="${escHtml(img.caption)}" loading="lazy"
               onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
          <div class="thumb-fallback" style="display:none;">
            <span>🖼️ ภาพตัวอย่างสายพาน W1</span>
            <small>${escHtml(img.src.split("/").pop())}</small>
          </div>
        </div>
        <figcaption>${escHtml(img.caption)}</figcaption>
      </figure>
    `).join("");

    // ZONE 3: Form Fields
    let activeFields = [];
    if (schema) {
      if (schema.fields) activeFields = schema.fields;
      else if (schema.fieldsByBranch) activeFields = schema.fieldsByBranch[activeBranch] || [];
    }

    const fieldsHtml = activeFields.map((f) => {
      const val = stepVals[f.key] || "";
      if (f.type === "text") {
        return `
          <div class="wr-field">
            <label for="fld_${f.key}">${escHtml(f.label)}</label>
            <input type="text" id="fld_${f.key}" class="wr-input" data-field-key="${f.key}"
                   value="${escHtml(val)}" placeholder="${escHtml(f.placeholder || "")}">
          </div>
        `;
      }
      return `
        <div class="wr-field">
          <label for="fld_${f.key}">${escHtml(f.label)}</label>
          <textarea id="fld_${f.key}" class="wr-textarea" rows="${f.rows || 4}" data-field-key="${f.key}"
                    placeholder="${escHtml(f.placeholder || "")}">${escHtml(val)}</textarea>
        </div>
      `;
    }).join("");

    // Contextual Tactical Tool shortcut inside Work Zone
    let toolShortcutHtml = "";
    if (room.id === "s3" && activeStep === 1) {
      toolShortcutHtml = `<button type="button" class="wr-btn wr-btn-sm wr-btn-gold" id="inlineCalcTime">⏱️ เปิดเครื่องคำนวณกฎ 1/3–2/3</button>`;
    } else if (room.id === "s3" && activeStep === 3) {
      toolShortcutHtml = `<button type="button" class="wr-btn wr-btn-sm wr-btn-gold" id="inlineCalcRatio">⚖️ เปิดเครื่องคำนวณอำนาจกำลังรบ</button>`;
    } else if (room.id === "s3" && activeStep === 5) {
      toolShortcutHtml = `<button type="button" class="wr-btn wr-btn-sm wr-btn-gold" id="inlineCalcMatrix">📊 เปิด Decision Matrix</button>`;
    } else if (activeStep === 7) {
      toolShortcutHtml = `<button type="button" class="wr-btn wr-btn-sm wr-btn-emerald" id="inlineOpenOpord">📜 เปิดหน้ารวมร่าง OPORD (7 ห้อง)</button>`;
    }

    const nextStepIdx = room.steps.indexOf(activeStep) + 1;
    const nextStepId = nextStepIdx < room.steps.length ? room.steps[nextStepIdx] : null;
    const prevStepIdx = room.steps.indexOf(activeStep) - 1;
    const prevStepId = prevStepIdx >= 0 ? room.steps[prevStepIdx] : null;

    container.innerHTML = `
      <section class="room-banner" style="background:${room.bannerGrad}; --rm-accent:${room.accent};">
        <div class="room-banner-main">
          <div class="rm-kicker">
            <span class="rm-pill-tag">${escHtml(room.roleTag)}</span>
            <span>${escHtml(stepMeta.group)} • ${escHtml(stepMeta.code)}</span>
            ${isSubmitted ? `<span class="rm-submitted-badge">✅ ส่งงานขั้นนี้เข้าสายพานแล้ว</span>` : `<span class="rm-draft-badge">📝 กำลังปฏิบัติงาน</span>`}
          </div>
          <h2>${escHtml(room.fullName)}</h2>
          <p>${escHtml(room.desc)}</p>
        </div>
        <div class="room-banner-links">
          <a href="mdmp-flow.html#${escHtml(stepMeta.mdmpHash)}" target="_blank" rel="noopener" class="banner-link-btn gold">
            🧭 ทบทวนสายพาน ${escHtml(stepMeta.code)} (W1) ↗
          </a>
          ${room.manualLinks.map((m) => `<a href="${escHtml(m.href)}" target="_blank" rel="noopener" class="banner-link-btn">${escHtml(m.label)} ↗</a>`).join("")}
          ${room.legacyUrl ? `<a href="${escHtml(room.legacyUrl)}" target="_blank" rel="noopener" class="banner-link-btn">📄 ${escHtml(room.legacyLabel)} ↗</a>` : ""}
        </div>
      </section>

      <div class="rm-step-bar" role="tablist" aria-label="ขั้นตอน MDMP ในห้องนี้">
        ${stepTabsHtml}
      </div>

      <div class="teammate-strip">
        <span class="mate-label">📡 สถานะเพื่อนร่วม บก. ใน ${escHtml(stepMeta.code)}:</span>
        <div class="mate-list">${teammateHtml}</div>
      </div>

      ${branchTabsHtml}

      <div class="workspace-grid">
        <!-- LEFT/MAIN COLUMN: ZONE 1 (INBOX) + ZONE 3 (WORK & OUTPUT) -->
        <div class="ws-primary">
          <!-- ZONE 1: LIVE INBOX -->
          <section class="wr-card zone-inbox">
            <div class="wr-card-head">
              <h3>📥 โซน 1 : รับเข้าอัตโนมัติ (Live Inbox Input)</h3>
              <span class="zone-badge">Data Bus • ซิงก์สดข้ามห้อง</span>
            </div>
            <div class="inbox-list">${inboxCardsHtml}</div>
          </section>

          <!-- ZONE 3: WORKSPACE & OUTPUT -->
          <section class="wr-card zone-work">
            <div class="wr-card-head">
              <div>
                <h3>✍️ โซน 3 : ปฏิบัติงาน &amp; ส่งผลผลิต (${escHtml(stepMeta.code)})</h3>
                <p class="card-sub">${escHtml(schema ? schema.title : stepMeta.fullName)}</p>
              </div>
              <div class="zone-head-tools">${toolShortcutHtml}</div>
            </div>

            <div class="wr-form-body">
              ${fieldsHtml}
            </div>

            <div class="wr-work-footer">
              <div class="wf-left">
                ${prevStepId !== null ? `<button type="button" class="wr-btn wr-btn-outline" id="btnPrevStep">← ${escHtml(getStepMeta(prevStepId).code)}</button>` : ""}
                <button type="button" class="wr-btn wr-btn-outline" id="btnExportRoomDoc">📄 ส่งออกรายงานห้องนี้ (.doc)</button>
              </div>
              <div class="wf-right">
                <button type="button" class="wr-btn ${isSubmitted ? "wr-btn-emerald" : "wr-btn-gold"}" id="btnSubmitStep">
                  ${isSubmitted ? "✅ อัปเดตผลผลิตในสายพาน" : "📤 ส่งงานเข้าสายพาน (Submit Output)"}
                </button>
                ${nextStepId !== null
                  ? `<button type="button" class="wr-btn wr-btn-navy" id="btnNextStep">ไป ${escHtml(getStepMeta(nextStepId).code)} ➜</button>`
                  : `<button type="button" class="wr-btn wr-btn-emerald" id="btnFinishOpord">📜 รวมร่าง OPORD ฉบับสมบูรณ์</button>`
                }
              </div>
            </div>
          </section>
        </div>

        <!-- RIGHT SIDEBAR: ZONE 2 (COACH, CHECKLIST, BRIEFING SCRIPT, SAMPLE IMAGES) -->
        <aside class="ws-sidebar">
          <section class="wr-card zone-coach">
            <div class="wr-card-head">
              <h3>🎓 โซน 2 : โค้ชสอนทำ &amp; เช็กลิสต์</h3>
              <span class="zone-badge dark">${escHtml(room.code)}</span>
            </div>
            <ul class="coach-list">${coachListHtml}</ul>

            <div class="sub-block">
              <h4>✅ เช็กลิสต์ตรวจงานก่อนส่ง</h4>
              <div class="chk-list">${checklistHtml}</div>
            </div>

            ${schema && schema.briefing ? `
              <div class="sub-block briefing-box">
                <div class="briefing-head">
                  <h4>🎤 โพยแถลงหน้าห้อง (Briefing Script)</h4>
                  <button type="button" class="mini-btn" id="btnCopyBriefing">📋 คัดลอก</button>
                </div>
                <p id="briefingScriptText">“${escHtml(schema.briefing)}”</p>
              </div>
            ` : ""}

            ${sampleImgsHtml ? `
              <div class="sub-block">
                <h4>🖼️ ภาพตัวอย่างผลผลิตจริง (W1 • คลิกซูม)</h4>
                <div class="sample-gallery">${sampleImgsHtml}</div>
              </div>
            ` : ""}
          </section>
        </aside>
      </div>
    `;

    // Bind Step Tabs
    $$(".rm-step-pill", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        activeStep = Number(btn.dataset.step);
        syncUrlRoute();
        renderRoomView();
      });
    });

    // Bind Teammate Switch
    $$("[data-switch-room]", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        openRoom(btn.dataset.switchRoom, activeStep);
      });
    });

    // Bind Special Staff Branch Tabs
    $$(".branch-pill", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        activeBranch = btn.dataset.branch;
        syncUrlRoute();
        renderRoomView();
      });
    });

    // Bind Inbox Actions
    $$("[data-copy-inbox]", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        const el = $("#inboxText_" + btn.dataset.copyInbox, container);
        if (el && navigator.clipboard) {
          navigator.clipboard.writeText(el.innerText).then(() => showToast("คัดลอกข้อมูลจาก Inbox แล้ว", "success"));
        }
      });
    });
    $$("[data-goto-src]", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        const [rId, sId] = btn.dataset.gotoSrc.split(":");
        openRoom(rId, Number(sId));
      });
    });

    // Bind Auto-Save on Form Inputs
    $$("[data-field-key]", container).forEach((el) => {
      el.addEventListener("input", () => {
        const k = el.dataset.fieldKey;
        if (!state.values[room.id][activeStep]) state.values[room.id][activeStep] = {};
        state.values[room.id][activeStep][k] = el.value;
        StorageAdapter.save(state);
        updateHeaderBadges();
      });
    });

    // Bind Checklists
    $$(".wr-chk-input", container).forEach((cb) => {
      cb.addEventListener("change", () => {
        const idx = cb.dataset.chkIdx;
        if (!state.checks[room.id][activeStep]) state.checks[room.id][activeStep] = {};
        state.checks[room.id][activeStep][idx] = cb.checked;
        cb.closest(".chk-row").classList.toggle("checked", cb.checked);
        StorageAdapter.save(state);
      });
    });

    // Bind Briefing Copy
    const copyBrief = $("#btnCopyBriefing", container);
    if (copyBrief) {
      copyBrief.addEventListener("click", () => {
        const txt = $("#briefingScriptText", container).innerText;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(txt).then(() => showToast("คัดลอกโพยแถลงแล้ว พร้อมขึ้นบรรยาย!", "success"));
        }
      });
    }

    // Bind Sample Image Lightbox
    $$(".sample-thumb", container).forEach((fig) => {
      fig.addEventListener("click", () => {
        openLightbox(fig.dataset.lightboxSrc, fig.dataset.lightboxCap);
      });
    });

    // Bind Inline Tactical Tools
    const cTime = $("#inlineCalcTime", container);
    if (cTime) cTime.addEventListener("click", () => openCalcModal("time"));
    const cRatio = $("#inlineCalcRatio", container);
    if (cRatio) cRatio.addEventListener("click", () => openCalcModal("ratio"));
    const cMatrix = $("#inlineCalcMatrix", container);
    if (cMatrix) cMatrix.addEventListener("click", () => openCalcModal("matrix"));
    const cOpord = $("#inlineOpenOpord", container);
    if (cOpord) cOpord.addEventListener("click", openOpordModal);

    // Bind Submit & Navigation
    const submitBtn = $("#btnSubmitStep", container);
    if (submitBtn) {
      submitBtn.addEventListener("click", () => {
        if (!hasStepContent(room.id, activeStep)) {
          showToast("กรุณากรอกข้อมูลอย่างน้อย 1 ช่องก่อนส่งเข้าสายพานครับ", "warn");
          return;
        }
        state.submitted[room.id][activeStep] = true;
        StorageAdapter.save(state);
        updateHeaderBadges();
        renderRoomView();
        showToast(`✅ ส่งงาน ${room.code} (${stepMeta.code}) เข้า Data Bus เรียบร้อย! ห้องปลายทางรับข้อมูลได้ทันที`, "success");
      });
    }

    const prevBtn = $("#btnPrevStep", container);
    if (prevBtn) prevBtn.addEventListener("click", () => openRoom(room.id, prevStepId));
    const nextBtn = $("#btnNextStep", container);
    if (nextBtn) nextBtn.addEventListener("click", () => openRoom(room.id, nextStepId));
    const finBtn = $("#btnFinishOpord", container);
    if (finBtn) finBtn.addEventListener("click", openOpordModal);
    const expRoomBtn = $("#btnExportRoomDoc", container);
    if (expRoomBtn) expRoomBtn.addEventListener("click", () => exportSingleRoomDoc(room.id));
  }

  function openRoom(roomId, stepId) {
    activeRoom = roomId;
    if (typeof stepId === "number") activeStep = stepId;
    else if (roomId === "cmd") activeStep = 0;
    else if (activeStep === 0) activeStep = 1;
    syncUrlRoute();
    updateHeaderBadges();
    if (activeRoom === "hub") renderHubView();
    else renderRoomView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // --------------------------------------------------------------------------
  // 9. DEMO LOADER & ROOM MANAGER (ARCHIVE / JSON / RESET)
  // --------------------------------------------------------------------------
  function loadDemoData() {
    const demo = JSON.parse(JSON.stringify(window.WARROOM_DATA.DEMO_DATA));
    state = hydrateState(demo);
    StorageAdapter.save(state);
    updateHeaderBadges();
    if (activeRoom === "hub") renderHubView();
    else renderRoomView();
    showToast("🎮 โหลดเคส Demo: พล.ร.21 (แผนพิทักษ์บูรพา) ครบทั้ง 7 ห้อง + Step 0 ADM เรียบร้อย!", "success");
  }

  function openRoomManagerModal() {
    const modal = $("#wrModal");
    const title = $("#wrModalTitle");
    const body = $("#wrModalBody");
    const archives = StorageAdapter.loadArchives();

    title.textContent = "🗂️ จัดการรอบฝึก • รหัสห้อง • Archive & สำรองไฟล์ JSON";
    body.innerHTML = `
      <div class="mgr-grid">
        <div class="mgr-box">
          <h4>🏷️ ตั้งค่าข้อมูลรอบฝึกปัจจุบัน</h4>
          <div class="wr-field">
            <label>รหัสห้องฝึก (Room Code)</label>
            <input type="text" id="mgrCode" class="wr-input" value="${escHtml(state.exercise.code)}">
          </div>
          <div class="wr-field">
            <label>ชื่อแผน / หัวข้อการฝึก</label>
            <input type="text" id="mgrTitle" class="wr-input" value="${escHtml(state.exercise.title)}">
          </div>
          <div class="mgr-row-2">
            <div class="wr-field">
              <label>หน่วยของเรา</label>
              <input type="text" id="mgrUnit" class="wr-input" value="${escHtml(state.exercise.unit)}">
            </div>
            <div class="wr-field">
              <label>หน่วยเหนือ</label>
              <input type="text" id="mgrHigher" class="wr-input" value="${escHtml(state.exercise.higherUnit)}">
            </div>
          </div>
          <div class="mgr-actions">
            <button type="button" class="wr-btn wr-btn-emerald" id="mgrSaveMeta">💾 บันทึกข้อมูลรอบฝึก</button>
            <button type="button" class="wr-btn wr-btn-gold" id="mgrArchiveBtn">📦 เก็บเข้าประวัติ (Archive)</button>
            <button type="button" class="wr-btn wr-btn-danger" id="mgrResetBtn">♻️ ล้างเริ่มรอบใหม่ (Reset)</button>
          </div>
        </div>

        <div class="mgr-box">
          <h4>🔄 แชร์ข้อมูลข้ามเครื่อง (JSON) &amp; ช่องเสียบ Phase 2B</h4>
          <p class="mgr-note">ในเฟส 2A สามารถส่งออกไฟล์ <code>.json</code> ส่งให้เพื่อนร่วมกลุ่มใน LINE เพื่อนำเข้ารวมข้อมูลได้ทันที (พร้อมโครงสร้าง <code>StorageAdapter</code> สำหรับต่อ Firebase/Supabase ในเฟส 2B)</p>
          <div class="mgr-actions">
            <button type="button" class="wr-btn wr-btn-navy" id="mgrExportJson">⬇️ ส่งออกไฟล์รอบฝึก (.json)</button>
            <label class="wr-btn wr-btn-outline" style="cursor:pointer;">
              ⬆️ นำเข้าไฟล์รอบฝึก (.json)
              <input type="file" id="mgrImportJson" accept=".json,application/json" style="display:none;">
            </label>
          </div>

          <h4 style="margin-top:18px;">📚 ประวัติรอบฝึกที่เก็บไว้ (Archive: ${archives.length} รายการ)</h4>
          <div class="archive-list">
            ${archives.length === 0
              ? `<div class="archive-empty">ยังไม่มีประวัติรอบฝึกที่บันทึกไว้</div>`
              : archives.map((a, i) => `
                <div class="archive-item">
                  <div>
                    <strong>${escHtml(a.exercise.code)}</strong> — ${escHtml(a.exercise.title)}<br>
                    <small>บันทึกเมื่อ: ${new Date(a.archivedAt).toLocaleString("th-TH")}</small>
                  </div>
                  <div class="archive-btns">
                    <button type="button" class="mini-btn" data-restore-arch="${i}">เรียกคืน</button>
                    <button type="button" class="mini-btn danger" data-del-arch="${i}">ลบ</button>
                  </div>
                </div>
              `).join("")}
          </div>
        </div>
      </div>
    `;

    openModal();

    $("#mgrSaveMeta", body).addEventListener("click", () => {
      state.exercise.code = $("#mgrCode", body).value.trim() || "RTA-21-01";
      state.exercise.title = $("#mgrTitle", body).value.trim() || "รอบฝึกปฏิบัติการ ฝอ.";
      state.exercise.unit = $("#mgrUnit", body).value.trim() || "พล.ร.21";
      state.exercise.higherUnit = $("#mgrHigher", body).value.trim() || "ทภ.1";
      StorageAdapter.save(state);
      updateHeaderBadges();
      if (activeRoom === "hub") renderHubView();
      showToast("บันทึกข้อมูลรอบฝึกเรียบร้อย", "success");
    });

    $("#mgrArchiveBtn", body).addEventListener("click", () => {
      const list = StorageAdapter.loadArchives();
      const snap = JSON.parse(JSON.stringify(state));
      snap.archivedAt = new Date().toISOString();
      list.unshift(snap);
      StorageAdapter.saveArchives(list.slice(0, 15));
      showToast("📦 เก็บรอบฝึกเข้า Archive เรียบร้อย!", "success");
      openRoomManagerModal();
    });

    $("#mgrResetBtn", body).addEventListener("click", () => {
      if (!confirm("ยืนยันล้างข้อมูลทุกห้องเพื่อเริ่มรอบฝึกใหม่? (แนะนำให้กด Archive หรือ Export JSON เก็บไว้ก่อน)")) return;
      const newCode = "RTA-" + Math.floor(100 + Math.random() * 900);
      state = createEmptyState({ code: newCode, title: "รอบฝึก MDMP ใหม่ (" + newCode + ")" });
      StorageAdapter.save(state);
      closeModal();
      updateHeaderBadges();
      openRoom("hub");
      showToast("♻️ สร้างรอบฝึกใหม่เรียบร้อย รหัสห้อง: " + newCode, "info");
    });

    $("#mgrExportJson", body).addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json;charset=utf-8" });
      triggerDownload(blob, `StaffOS-WarRoom-${state.exercise.code || "backup"}.json`);
      showToast("⬇️ ดาวน์โหลดไฟล์สำรอง .json เรียบร้อย", "success");
    });

    $("#mgrImportJson", body).addEventListener("change", (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          state = hydrateState(parsed);
          StorageAdapter.save(state);
          closeModal();
          updateHeaderBadges();
          if (activeRoom === "hub") renderHubView();
          else renderRoomView();
          showToast("⬆️ นำเข้าข้อมูลรอบฝึกสำเร็จ!", "success");
        } catch (err) {
          showToast("❌ ไฟล์ JSON ไม่ถูกต้อง", "warn");
        }
      };
      reader.readAsText(file, "utf-8");
    });

    $$("[data-restore-arch]", body).forEach((btn) => {
      btn.addEventListener("click", () => {
        const list = StorageAdapter.loadArchives();
        const item = list[Number(btn.dataset.restoreArch)];
        if (!item) return;
        state = hydrateState(item);
        StorageAdapter.save(state);
        closeModal();
        updateHeaderBadges();
        if (activeRoom === "hub") renderHubView();
        else renderRoomView();
        showToast("เรียกคืนรอบฝึกจาก Archive แล้ว!", "success");
      });
    });

    $$("[data-del-arch]", body).forEach((btn) => {
      btn.addEventListener("click", () => {
        const list = StorageAdapter.loadArchives();
        list.splice(Number(btn.dataset.delArch), 1);
        StorageAdapter.saveArchives(list);
        openRoomManagerModal();
      });
    });
  }

  // --------------------------------------------------------------------------
  // 10. 3 INTERACTIVE TACTICAL CALCULATORS
  // --------------------------------------------------------------------------
  function openCalcModal(kind) {
    const title = $("#wrModalTitle");
    const body = $("#wrModalBody");

    if (kind === "time") {
      title.textContent = "⏱️ เครื่องคำนวณกฎ 1/3 – 2/3 & ใบแบ่งเวลา MDMP (5%–30%–20%–25%–20%)";
      body.innerHTML = `
        <div class="calc-wrap">
          <div class="calc-inputs-row">
            <div class="wr-field">
              <label>เวลาที่มีทั้งหมด (จำนวนตัวเลข)</label>
              <input type="number" id="calcTotalTime" class="wr-input" value="44" min="1" step="0.5">
            </div>
            <div class="wr-field">
              <label>หน่วยเวลา</label>
              <select id="calcTimeUnit" class="wr-input">
                <option value="วัน" selected>วัน (Days)</option>
                <option value="ชม.">ชั่วโมง (Hours)</option>
              </select>
            </div>
          </div>
          <div id="calcTimeResult" class="calc-result-box"></div>
          <div class="mgr-actions" style="margin-top:14px;">
            <button type="button" class="wr-btn wr-btn-gold" id="injectTimeBtn">📤 ส่งตารางนี้เข้าฟอร์ม ฝอ.3 (Step 1)</button>
          </div>
        </div>
      `;
      const computeTime = () => {
        const total = Math.max(1, parseFloat($("#calcTotalTime", body).value) || 1);
        const unit = $("#calcTimeUnit", body).value;
        const hq = +(total / 3).toFixed(1);
        const sub = +(total - hq).toFixed(1);
        const s1 = +(hq * 0.05).toFixed(2);
        const s2 = +(hq * 0.30).toFixed(2);
        const s3 = +(hq * 0.20).toFixed(2);
        const s46 = +(hq * 0.25).toFixed(2);
        const s7 = +(hq * 0.20).toFixed(2);
        $("#calcTimeResult", body).innerHTML = `
          <div class="kpi-row">
            <div class="kpi-box"><span>เวลาทั้งหมด</span><strong>${total} ${unit}</strong></div>
            <div class="kpi-box gold"><span>1/3 บก.วางแผน</span><strong>${hq} ${unit}</strong></div>
            <div class="kpi-box emerald"><span>2/3 หน่วยรองเตรียมการ</span><strong>${sub} ${unit}</strong></div>
          </div>
          <table class="calc-table">
            <thead><tr><th>ขั้นตอน MDMP</th><th>สัดส่วน</th><th>เวลาจัดสรร (${unit})</th></tr></thead>
            <tbody>
              <tr><td>ขั้นที่ 1 : รับมอบภารกิจ (+ WARNORD #1)</td><td>5%</td><td><strong>${s1}</strong></td></tr>
              <tr><td>ขั้นที่ 2 : วิเคราะห์ภารกิจ (+ IPB &amp; WARNORD #2)</td><td>30%</td><td><strong>${s2}</strong></td></tr>
              <tr><td>ขั้นที่ 3 : พัฒนาหนทางปฏิบัติ (COA Dev)</td><td>20%</td><td><strong>${s3}</strong></td></tr>
              <tr><td>ขั้นที่ 4–6 : วาดภาพการรบ / เปรียบเทียบ / ตกลงใจ (+ WARNORD #3)</td><td>25%</td><td><strong>${s46}</strong></td></tr>
              <tr><td>ขั้นที่ 7 : จัดทำคำสั่ง OPORD &amp; ซักซ้อมเปลี่ยนผ่าน</td><td>20%</td><td><strong>${s7}</strong></td></tr>
            </tbody>
          </table>
        `;
        return `เวลาทั้งหมด ${total} ${unit} • กฎ 1/3 บก.วางแผน ${hq} ${unit} / 2/3 หน่วยรองเตรียมการ ${sub} ${unit}\nแบ่งเวลา บก.: ขั้น 1 (5% = ${s1} ${unit}) • ขั้น 2 (30% = ${s2} ${unit}) • ขั้น 3 (20% = ${s3} ${unit}) • ขั้น 4–6 (25% = ${s46} ${unit}) • ขั้น 7 (20% = ${s7} ${unit})`;
      };
      let summaryText = computeTime();
      $("#calcTotalTime", body).addEventListener("input", () => { summaryText = computeTime(); });
      $("#calcTimeUnit", body).addEventListener("change", () => { summaryText = computeTime(); });
      $("#injectTimeBtn", body).addEventListener("click", () => {
        state.values.s3[1].s3TimePlan = summaryText;
        StorageAdapter.save(state);
        closeModal();
        openRoom("s3", 1);
        showToast("ส่งตารางแบ่งเวลา 1/3–2/3 เข้าฟอร์ม ฝอ.3 Step 1 แล้ว!", "success");
      });
    } else if (kind === "ratio") {
      title.textContent = "⚖️ เครื่องคำนวณเปรียบเทียบอำนาจกำลังรบ (Combat Power Ratio)";
      const units = [
        { id: "inf", name: "กองพันทหารราบ (ร.)", w: 1.0, f: 9, e: 6 },
        { id: "arm", name: "กองพันรถถัง / ยานเกราะ (ถ./ม.)", w: 1.5, f: 3, e: 3 },
        { id: "art", name: "กองพันทหารปืนใหญ่ (ป.)", w: 1.2, f: 3, e: 2 },
        { id: "eng", name: "กองพันทหารช่าง (ช.)", w: 0.6, f: 1, e: 1 },
        { id: "ada", name: "กองพัน ปตอ. (ปภอ.)", w: 0.6, f: 1, e: 1 }
      ];
      body.innerHTML = `
        <div class="calc-wrap">
          <table class="calc-table">
            <thead><tr><th>ประเภทหน่วย</th><th>น้ำหนัก</th><th>ฝ่ายเรา (กองพัน)</th><th>ข้าศึก (กองพัน)</th></tr></thead>
            <tbody>
              ${units.map((u) => `
                <tr>
                  <td>${u.name}</td>
                  <td>×${u.w}</td>
                  <td><input type="number" class="wr-input sm ratio-in" data-side="f" data-w="${u.w}" value="${u.f}" min="0"></td>
                  <td><input type="number" class="wr-input sm ratio-in" data-side="e" data-w="${u.w}" value="${u.e}" min="0"></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
          <div id="calcRatioResult" class="calc-result-box" style="margin-top:12px;"></div>
          <div class="mgr-actions" style="margin-top:14px;">
            <button type="button" class="wr-btn wr-btn-gold" id="injectRatioBtn">📤 ส่งผลเข้าฟอร์ม ฝอ.3 (Step 3)</button>
          </div>
        </div>
      `;
      const computeRatio = () => {
        let fSum = 0, eSum = 0;
        $$(".ratio-in", body).forEach((inp) => {
          const v = Math.max(0, parseFloat(inp.value) || 0) * parseFloat(inp.dataset.w);
          if (inp.dataset.side === "f") fSum += v;
          else eSum += v;
        });
        const ratio = eSum > 0 ? +(fSum / eSum).toFixed(2) : fSum;
        let advice = "";
        if (ratio >= 3) advice = "✅ เพียงพอต่อการเข้าตีเจาะ/เข้าตีตรงหน้า (เกณฑ์หลักนิยม ≥ 3:1)";
        else if (ratio >= 1.5) advice = "✅ ได้เปรียบสูง เหมาะกับการตั้งรับ–ตีโต้ตอบ หรือเข้าตีโอบ (เกณฑ์ตั้งรับเตรียมการ 1:3)";
        else if (ratio >= 0.35) advice = "🟡 เหมาะกับการตั้งรับในภูมิประเทศเตรียมการ / รบหน่วง (ต้องอาศัยเครื่องกีดขวางและ ป. เสริม)";
        else advice = "🔴 เสียเปรียบสูง ควรเน้นรบหน่วง ถอนตัว และขอรับกำลังสนับสนุนเพิ่มเติม";
        $("#calcRatioResult", body).innerHTML = `
          <div class="kpi-row">
            <div class="kpi-box emerald"><span>พลังรบฝ่ายเรา</span><strong>${fSum.toFixed(1)}</strong></div>
            <div class="kpi-box danger"><span>พลังรบข้าศึก</span><strong>${eSum.toFixed(1)}</strong></div>
            <div class="kpi-box gold"><span>อัตราส่วน (เรา : ขศ.)</span><strong>${ratio} : 1</strong></div>
          </div>
          <p class="calc-advice">${advice}</p>
        `;
        return `เปรียบเทียบอำนาจกำลังรบ ฝ่ายเรา (${fSum.toFixed(1)}) : ข้าศึก (${eSum.toFixed(1)}) = ${ratio} : 1 — ${advice}`;
      };
      let summaryText = computeRatio();
      $$(".ratio-in", body).forEach((inp) => inp.addEventListener("input", () => { summaryText = computeRatio(); }));
      $("#injectRatioBtn", body).addEventListener("click", () => {
        state.values.s3[3].s3CombatRatio = summaryText;
        StorageAdapter.save(state);
        closeModal();
        openRoom("s3", 3);
        showToast("ส่งผลเปรียบเทียบกำลังรบเข้าฟอร์ม ฝอ.3 Step 3 แล้ว!", "success");
      });
    } else if (kind === "matrix") {
      title.textContent = "📊 ตารางเปรียบเทียบหนทางปฏิบัติ (Weighted Decision Matrix)";
      const criteria = [
        { name: "1. ความอ่อนตัว (Flexibility)", w: 3, c1: 2, c2: 1 },
        { name: "2. ความปลอดภัย / ลดสูญเสีย", w: 3, c1: 2, c2: 1 },
        { name: "3. การออมกำลัง (Economy of Force)", w: 2, c1: 2, c2: 1 },
        { name: "4. การประสานสอดคล้อง (Synchronization)", w: 2, c1: 2, c2: 1 },
        { name: "5. การส่งกำลังบำรุง (Sustainment)", w: 2, c1: 1, c2: 2 }
      ];
      body.innerHTML = `
        <div class="calc-wrap">
          <p class="mgr-note">เกณฑ์ให้คะแนน: <strong>ตัวเลขยิ่งสูงยิ่งดี</strong> (เช่น 2 = ดีกว่า, 1 = รองลงมา) คูณกับค่าน้ำหนักแต่ละปัจจัย</p>
          <table class="calc-table">
            <thead><tr><th>ปัจจัยประเมินค่า</th><th>น้ำหนัก</th><th>หป.1 (คะแนนดิบ)</th><th>หป.2 (คะแนนดิบ)</th></tr></thead>
            <tbody>
              ${criteria.map((c, i) => `
                <tr>
                  <td><input type="text" class="wr-input sm dm-name" data-idx="${i}" value="${escHtml(c.name)}"></td>
                  <td><input type="number" class="wr-input sm dm-w" data-idx="${i}" value="${c.w}" min="1" max="5"></td>
                  <td><input type="number" class="wr-input sm dm-c1" data-idx="${i}" value="${c.c1}" min="1" max="5"></td>
                  <td><input type="number" class="wr-input sm dm-c2" data-idx="${i}" value="${c.c2}" min="1" max="5"></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
          <div id="calcMatrixResult" class="calc-result-box" style="margin-top:12px;"></div>
          <div class="mgr-actions" style="margin-top:14px;">
            <button type="button" class="wr-btn wr-btn-gold" id="injectMatrixBtn">📤 ส่งผลเข้าฟอร์ม ฝอ.3 (Step 5)</button>
          </div>
        </div>
      `;
      const computeMatrix = () => {
        let raw1 = 0, raw2 = 0, wt1 = 0, wt2 = 0;
        const lines = [];
        for (let i = 0; i < criteria.length; i++) {
          const nm = $(`.dm-name[data-idx="${i}"]`, body).value;
          const w = parseFloat($(`.dm-w[data-idx="${i}"]`, body).value) || 1;
          const v1 = parseFloat($(`.dm-c1[data-idx="${i}"]`, body).value) || 0;
          const v2 = parseFloat($(`.dm-c2[data-idx="${i}"]`, body).value) || 0;
          raw1 += v1; raw2 += v2;
          wt1 += v1 * w; wt2 += v2 * w;
          lines.push(`• ${nm} (×${w}): หป.1 = ${v1*w} | หป.2 = ${v2*w}`);
        }
        const winner = wt1 > wt2 ? "หป.1 ชนะ" : wt2 > wt1 ? "หป.2 ชนะ" : "คะแนนเท่ากัน";
        $("#calcMatrixResult", body).innerHTML = `
          <div class="kpi-row">
            <div class="kpi-box emerald"><span>คะแนนรวม หป.1</span><strong>${raw1} / ${wt1}</strong><small>ดิบ / ถ่วงน้ำหนัก</small></div>
            <div class="kpi-box"><span>คะแนนรวม หป.2</span><strong>${raw2} / ${wt2}</strong><small>ดิบ / ถ่วงน้ำหนัก</small></div>
            <div class="kpi-box gold"><span>ผลการตัดสิน</span><strong>🏆 ${winner}</strong></div>
          </div>
        `;
        return `ผล Decision Matrix: หป.1 = ${raw1} คะแนนดิบ (${wt1} ถ่วงน้ำหนัก) vs หป.2 = ${raw2} คะแนนดิบ (${wt2} ถ่วงน้ำหนัก) ➜ ${winner}\n` + lines.join("\n");
      };
      let summaryText = computeMatrix();
      $$("input", body).forEach((inp) => inp.addEventListener("input", () => { summaryText = computeMatrix(); }));
      $("#injectMatrixBtn", body).addEventListener("click", () => {
        state.values.s3[5].s3Matrix = summaryText;
        StorageAdapter.save(state);
        closeModal();
        openRoom("s3", 5);
        showToast("ส่งผล Decision Matrix เข้าฟอร์ม ฝอ.3 Step 5 แล้ว!", "success");
      });
    }

    openModal();
  }

  // --------------------------------------------------------------------------
  // 11. STEP 7 AUTO-COMPILE OPORD & WORD (.DOC TH SARABUNPSK) EXPORT
  // --------------------------------------------------------------------------
  function buildOpordDocumentData() {
    const v = state.values;
    const ex = state.exercise;
    return {
      headerUnit: ex.unit || "พล.ร.21",
      title: ex.title || "คำสั่งยุทธการ",
      code: ex.code || "RTA-21-01",
      dtg: ex.startDtg || "",
      taskOrg: (v.s3[7] && v.s3[7].s3TaskOrg) || "(ยังไม่ได้กรอกในห้อง ฝอ.3 Step 7)",
      p1Enemy: (v.s2[7] && v.s2[7].s2Opord1a) || (v.s2[2] && v.s2[2].s2Threat) || "(ยังไม่ได้กรอกในห้อง ฝอ.2)",
      p1Friendly: (v.cmd[1] && v.cmd[1].higherOrder) || "(ยังไม่ได้กรอกในห้อง ผบ./เสธ. Step 1)",
      p2Mission: (v.s3[2] && v.s3[2].s3Mission5w) || "(ยังไม่ได้กรอกภารกิจแถลงใหม่ในห้อง ฝอ.3 Step 2)",
      p3Intent: (v.cmd[2] && v.cmd[2].cdrIntent) || "(ยังไม่ได้กรอกเจตนารมณ์ ผบ. ในห้อง ผบ./เสธ. Step 2)",
      p3Concept: (v.s3[7] && v.s3[7].s3Opord3Concept) || (v.s3[3] && v.s3[3].s3Coa1) || "(ยังไม่ได้กรอกแนวความคิดในห้อง ฝอ.3 Step 7)",
      p3Tasks: (v.s3[7] && v.s3[7].s3Opord3Tasks) || "(ยังไม่ได้กรอกกิจหน่วยรองในห้อง ฝอ.3 Step 7)",
      p3Dst: (v.s3[4] && v.s3[4].s3Dst) || "(ยังไม่ได้กรอกจุดตกลงใจ DP ในห้อง ฝอ.3 Step 4)",
      p4Sustainment: (v.s4[7] && v.s4[7].s4Opord4) || "(ยังไม่ได้กรอกในห้อง ฝอ.4 Step 7)",
      p4Personnel: (v.s1[7] && v.s1[7].s1Annex) || "(ยังไม่ได้กรอกในห้อง ฝอ.1 Step 7)",
      p5Cmd: (v.s3[7] && v.s3[7].s3Opord5Cmd) || "(ยังไม่ได้กรอกข้อ 5 การบังคับบัญชาในห้อง ฝอ.3 Step 7)",
      p5Sig: (v.spec[7] && v.spec[7].specSig7) || "(ยังไม่ได้กรอกข้อ 5ข การสื่อสารในห้อง ฝอ.พิเศษ - ส.)",
      annexB: (v.s2[7] && v.s2[7].s2AnnexB) || "(ยังไม่ได้กรอกผนวก ข ในห้อง ฝอ.2 Step 7)",
      annexC: (v.spec[7] && v.spec[7].specArty7) || "(ยังไม่ได้กรอกผนวก ค ในห้อง ฝอ.พิเศษ - ป.)",
      annexEng: (v.spec[7] && v.spec[7].specEng7) || "(ยังไม่ได้กรอกแผน ช. ในห้อง ฝอ.พิเศษ - ช.)",
      annexAda: (v.spec[7] && v.spec[7].specAda7) || "(ยังไม่ได้กรอกแผน ปภอ. ในห้อง ฝอ.พิเศษ - ปภอ.)",
      annexCa: (v.s5[7] && v.s5[7].s5Annex) || "(ยังไม่ได้กรอกผนวก กจ. ในห้อง ฝอ.5 Step 7)",
      admRef: (v.cmd[0] && v.cmd[0].admApproach) || ""
    };
  }

  function openOpordModal() {
    const title = $("#wrModalTitle");
    const body = $("#wrModalBody");
    const d = buildOpordDocumentData();

    title.textContent = "📜 Step 7 : Auto-Compile OPORD (รวมร่างคำสั่งยุทธการจากทั้ง 7 ห้อง)";
    body.innerHTML = `
      <div class="opord-verify-bar">
        <span class="ov-label">✅ ตรวจความสอดคล้องร่วมก่อนลงนาม:</span>
        <label class="ov-chk"><input type="checkbox" id="ovCos" ${state.opordCheck.cos ? "checked" : ""}> ⭐ เสธ. (ตรวจภาพรวม &amp; เจตนารมณ์)</label>
        <label class="ov-chk"><input type="checkbox" id="ovS2" ${state.opordCheck.s2 ? "checked" : ""}> 🔍 ฝอ.2 (ตรวจข้อ 1ก / ผนวก ข / NAI–DST)</label>
        <label class="ov-chk"><input type="checkbox" id="ovS3" ${state.opordCheck.s3 ? "checked" : ""}> ⚔️ ฝอ.3 (ตรวจข้อ 2–3–5 / กิจหน่วยรอง)</label>
      </div>

      <div class="opord-paper">
        <div class="opord-class">ลับ (สำหรับฝึกศึกษาหลักสูตรชั้นนายพัน)</div>
        <div class="opord-top-meta">
          <div>รหัสห้องฝึก: ${escHtml(d.code)}</div>
          <div>${escHtml(d.headerUnit)}<br>${escHtml(d.dtg)}</div>
        </div>
        <h3 class="opord-doc-title">คำสั่งยุทธการที่ 1 (${escHtml(d.title)})</h3>

        <div class="opord-sec"><strong>การจัดเฉพาะกิจ (Task Organization):</strong><br>${escHtml(d.taskOrg).replace(/\n/g, "<br>")}</div>
        <div class="opord-sec"><strong>1. สถานการณ์</strong><br>
          <u>ก. กำลังฝ่ายข้าศึก (ฝอ.2):</u><br>${escHtml(d.p1Enemy).replace(/\n/g, "<br>")}<br><br>
          <u>ข. กำลังฝ่ายเรา / หน่วยเหนือ (ผบ./เสธ.):</u><br>${escHtml(d.p1Friendly).replace(/\n/g, "<br>")}
        </div>
        <div class="opord-sec"><strong>2. ภารกิจ (ฝอ.3 — 5W)</strong><br>${escHtml(d.p2Mission).replace(/\n/g, "<br>")}</div>
        <div class="opord-sec"><strong>3. การปฏิบัติ</strong><br>
          <u>เจตนารมณ์ ผบ. (ผบ./เสธ.):</u><br>${escHtml(d.p3Intent).replace(/\n/g, "<br>")}<br><br>
          <u>ก. แนวความคิดการปฏิบัติ (ฝอ.3):</u><br>${escHtml(d.p3Concept).replace(/\n/g, "<br>")}<br><br>
          <u>ข. กิจหน่วยรอง &amp; คำแนะนำประสาน (ฝอ.3):</u><br>${escHtml(d.p3Tasks).replace(/\n/g, "<br>")}<br><br>
          <u>ตารางจุดตกลงใจ (DST — DP#1–4):</u><br>${escHtml(d.p3Dst).replace(/\n/g, "<br>")}
        </div>
        <div class="opord-sec"><strong>4. การช่วยรบ (ฝอ.4 &amp; ฝอ.1)</strong><br>
          <u>ก. การส่งกำลังบำรุง (ฝอ.4):</u><br>${escHtml(d.p4Sustainment).replace(/\n/g, "<br>")}<br><br>
          <u>ข. การกำลังพล (ฝอ.1):</u><br>${escHtml(d.p4Personnel).replace(/\n/g, "<br>")}
        </div>
        <div class="opord-sec"><strong>5. การบังคับบัญชาและการสื่อสาร (ฝอ.3 &amp; ส.)</strong><br>
          <u>ก. การบังคับบัญชา:</u><br>${escHtml(d.p5Cmd).replace(/\n/g, "<br>")}<br><br>
          <u>ข. การสื่อสาร (ส.):</u><br>${escHtml(d.p5Sig).replace(/\n/g, "<br>")}
        </div>
        <div class="opord-sec"><strong>ผนวกประกอบคำสั่งยุทธการ (รวบรวมจาก ฝอ.2 / ฝอ.5 / ฝอ.พิเศษ)</strong><br>
          • <u>ผนวก ข (การข่าวกรอง):</u> ${escHtml(d.annexB).replace(/\n/g, "<br>")}<br>
          • <u>ผนวก ค (การยิงสนับสนุน — ป.):</u> ${escHtml(d.annexC).replace(/\n/g, "<br>")}<br>
          • <u>ผนวก ช. (ทหารช่าง):</u> ${escHtml(d.annexEng).replace(/\n/g, "<br>")}<br>
          • <u>ผนวก ปภอ. (ป้องกันภัยทางอากาศ):</u> ${escHtml(d.annexAda).replace(/\n/g, "<br>")}<br>
          • <u>ผนวก กจ. (กิจการพลเรือน — ฝอ.5):</u> ${escHtml(d.annexCa).replace(/\n/g, "<br>")}
        </div>
        <div class="opord-class">ลับ (สำหรับฝึกศึกษาหลักสูตรชั้นนายพัน)</div>
      </div>

      <div class="mgr-actions" style="margin-top:16px; justify-content:space-between;">
        <button type="button" class="wr-btn wr-btn-outline" id="btnPrintOpord">🖨️ พิมพ์หน้านี้</button>
        <button type="button" class="wr-btn wr-btn-gold" id="btnDownloadOpordDoc">📥 ส่งออก Word (.doc ฟอนต์ TH SarabunPSK)</button>
      </div>
    `;

    openModal();

    const saveChk = () => {
      state.opordCheck.cos = $("#ovCos", body).checked;
      state.opordCheck.s2 = $("#ovS2", body).checked;
      state.opordCheck.s3 = $("#ovS3", body).checked;
      StorageAdapter.save(state);
    };
    $("#ovCos", body).addEventListener("change", saveChk);
    $("#ovS2", body).addEventListener("change", saveChk);
    $("#ovS3", body).addEventListener("change", saveChk);
    $("#btnPrintOpord", body).addEventListener("click", () => window.print());
    $("#btnDownloadOpordDoc", body).addEventListener("click", () => exportOpordWordDoc(d));
  }

  function exportOpordWordDoc(d) {
    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
      <head><meta charset="utf-8"><title>OPORD-${escHtml(d.code)}</title>
      <style>
        @page { size: A4; margin: 2.2cm 2.2cm 2.2cm 2.5cm; }
        body { font-family: "TH SarabunPSK", "Sarabun", sans-serif; font-size: 16pt; line-height: 1.35; color: #000; }
        .cls { text-align: center; font-weight: bold; font-size: 16pt; letter-spacing: 1px; margin: 6pt 0; }
        .right { text-align: right; }
        h1 { text-align: center; font-size: 18pt; margin: 10pt 0; }
        h2 { font-size: 16pt; margin: 12pt 0 4pt; text-decoration: underline; }
        p { margin: 4pt 0 8pt; }
      </style></head><body>
      <div class="cls">ลับ (เอกสารฝึกศึกษา — Staff OS WAR ROOM)</div>
      <div class="right"><strong>${escHtml(d.headerUnit)}</strong><br>รหัสห้องฝึก: ${escHtml(d.code)}<br>${escHtml(d.dtg)}</div>
      <h1>คำสั่งยุทธการที่ 1 (${escHtml(d.title)})</h1>
      <p><strong>การจัดเฉพาะกิจ:</strong><br>${escHtml(d.taskOrg).replace(/\n/g, "<br>")}</p>
      <h2>1. สถานการณ์</h2>
      <p><strong>ก. กำลังฝ่ายข้าศึก:</strong><br>${escHtml(d.p1Enemy).replace(/\n/g, "<br>")}</p>
      <p><strong>ข. กำลังฝ่ายเรา:</strong><br>${escHtml(d.p1Friendly).replace(/\n/g, "<br>")}</p>
      <h2>2. ภารกิจ</h2>
      <p>${escHtml(d.p2Mission).replace(/\n/g, "<br>")}</p>
      <h2>3. การปฏิบัติ</h2>
      <p><strong>เจตนารมณ์ ผบ.:</strong><br>${escHtml(d.p3Intent).replace(/\n/g, "<br>")}</p>
      <p><strong>ก. แนวความคิดการปฏิบัติ:</strong><br>${escHtml(d.p3Concept).replace(/\n/g, "<br>")}</p>
      <p><strong>ข. กิจหน่วยรองและคำแนะนำในการประสาน:</strong><br>${escHtml(d.p3Tasks).replace(/\n/g, "<br>")}</p>
      <p><strong>ตารางสนับสนุนการตกลงใจ (DST):</strong><br>${escHtml(d.p3Dst).replace(/\n/g, "<br>")}</p>
      <h2>4. การช่วยรบ</h2>
      <p><strong>ก. การส่งกำลังบำรุง (ฝอ.4):</strong><br>${escHtml(d.p4Sustainment).replace(/\n/g, "<br>")}</p>
      <p><strong>ข. การกำลังพล (ฝอ.1):</strong><br>${escHtml(d.p4Personnel).replace(/\n/g, "<br>")}</p>
      <h2>5. การบังคับบัญชาและการสื่อสาร</h2>
      <p><strong>ก. การบังคับบัญชา:</strong><br>${escHtml(d.p5Cmd).replace(/\n/g, "<br>")}</p>
      <p><strong>ข. การสื่อสาร:</strong><br>${escHtml(d.p5Sig).replace(/\n/g, "<br>")}</p>
      <h2>ผนวกประกอบคำสั่งยุทธการ</h2>
      <p><strong>ผนวก ข (การข่าวกรอง):</strong> ${escHtml(d.annexB).replace(/\n/g, "<br>")}</p>
      <p><strong>ผนวก ค (การยิงสนับสนุน):</strong> ${escHtml(d.annexC).replace(/\n/g, "<br>")}</p>
      <p><strong>ผนวก ช. (ทหารช่าง):</strong> ${escHtml(d.annexEng).replace(/\n/g, "<br>")}</p>
      <p><strong>ผนวก ปภอ.:</strong> ${escHtml(d.annexAda).replace(/\n/g, "<br>")}</p>
      <p><strong>ผนวก กจ. (กิจการพลเรือน):</strong> ${escHtml(d.annexCa).replace(/\n/g, "<br>")}</p>
      <div class="cls" style="margin-top:20pt;">ลับ (เอกสารฝึกศึกษา — Staff OS by DEFF THANAWAT)</div>
      </body></html>
    `;
    const blob = new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" });
    triggerDownload(blob, `OPORD-${d.code || "StaffOS"}.doc`);
    showToast("📥 ส่งออกไฟล์ Word (.doc ฟอนต์ TH SarabunPSK) เรียบร้อย!", "success");
  }

  function exportSingleRoomDoc(roomId) {
    const room = getRoomMeta(roomId);
    if (!room) return;
    const sections = room.steps.map((st) => {
      const sm = getStepMeta(st);
      const txt = formatRoomStepOutputText(roomId, st) || "(ยังไม่มีข้อมูลในขั้นนี้)";
      return `<h2>${escHtml(sm.code)} : ${escHtml(sm.shortName)}</h2><p>${escHtml(txt).replace(/\n/g, "<br>")}</p>`;
    }).join("");
    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
      <head><meta charset="utf-8"><style>
        @page { size: A4; margin: 2.2cm; }
        body { font-family: "TH SarabunPSK", "Sarabun", sans-serif; font-size: 16pt; line-height: 1.35; }
        h1 { text-align:center; font-size:18pt; }
        h2 { font-size:16pt; border-bottom:1px solid #999; padding-bottom:2pt; margin-top:14pt; }
      </style></head><body>
      <h1>รายงานผลผลิตฝ่ายอำนวยการ — ${escHtml(room.fullName)}</h1>
      <p style="text-align:center;">${escHtml(state.exercise.title)} | รหัสห้อง: ${escHtml(state.exercise.code)}</p>
      ${sections}
      </body></html>
    `;
    const blob = new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" });
    triggerDownload(blob, `StaffOS-${room.id.toUpperCase()}-${state.exercise.code}.doc`);
    showToast(`📄 ส่งออกรายงานห้อง ${room.code} (.doc) เรียบร้อย!`, "success");
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 300);
  }

  // --------------------------------------------------------------------------
  // 12. MODALS, LIGHTBOX, DROPDOWN, CAVALRY POPOVER & DYNAMIC FOOTER LIFT
  // --------------------------------------------------------------------------
  function openModal() {
    const m = $("#wrModal");
    if (m) {
      m.classList.add("open");
      m.setAttribute("aria-hidden", "false");
    }
  }
  function closeModal() {
    const m = $("#wrModal");
    if (m) {
      m.classList.remove("open");
      m.setAttribute("aria-hidden", "true");
    }
  }

  function openLightbox(src, caption) {
    const lb = $("#wrLightbox");
    if (!lb) return;
    const img = $("#wrLbImg");
    const cap = $("#wrLbCap");
    const fb = $("#wrLbFallback");
    img.style.display = "block";
    fb.style.display = "none";
    img.src = src;
    img.onerror = () => {
      img.style.display = "none";
      fb.style.display = "block";
      fb.innerHTML = `<strong>🖼️ ยังไม่พบไฟล์ภาพนี้บนเซิร์ฟเวอร์:</strong><br><code>${escHtml(src)}</code><br><small>ภาพชุดที่ 2 (11 ภาพ) อยู่ในคิวซิงก์เฟส 2C</small>`;
    };
    cap.textContent = caption || "";
    lb.classList.add("open");
  }

  function initHeaderInteractions() {
    // Manuals Dropdown
    const ddWrap = $("#manualsDropdown");
    const ddBtn = $("#manualsBtn");
    if (ddWrap && ddBtn) {
      ddBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        ddWrap.classList.toggle("open");
      });
      document.addEventListener("click", () => ddWrap.classList.remove("open"));
    }

    // Cavalry Popover tap support for touch devices
    const cav = $("#cavalryCreditAnchor");
    if (cav) {
      cav.addEventListener("click", (e) => {
        e.stopPropagation();
        cav.classList.toggle("open");
      });
      document.addEventListener("click", () => cav.classList.remove("open"));
    }

    // Header Demo Button
    const hdrDemo = $("#hdrLoadDemoBtn");
    if (hdrDemo) hdrDemo.addEventListener("click", loadDemoData);

    // Sub-Nav 8 Tabs
    $$(".wr-subtab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rid = btn.dataset.room;
        if (rid === "hub") openRoom("hub");
        else openRoom(rid, rid === "cmd" ? 0 : (activeStep === 0 ? 1 : activeStep));
      });
    });

    // Command Bar Tool Buttons
    const bTime = $("#toolBtnTime");
    if (bTime) bTime.addEventListener("click", () => openCalcModal("time"));
    const bRatio = $("#toolBtnRatio");
    if (bRatio) bRatio.addEventListener("click", () => openCalcModal("ratio"));
    const bMatrix = $("#toolBtnMatrix");
    if (bMatrix) bMatrix.addEventListener("click", () => openCalcModal("matrix"));
    const bOpord = $("#toolBtnOpord");
    if (bOpord) bOpord.addEventListener("click", openOpordModal);
    const bMgr = $("#toolBtnMgr");
    if (bMgr) bMgr.addEventListener("click", openRoomManagerModal);

    // Modal & Lightbox Close
    const mClose = $("#wrModalClose");
    if (mClose) mClose.addEventListener("click", closeModal);
    const mBack = $("#wrModal");
    if (mBack) mBack.addEventListener("click", (e) => { if (e.target === mBack) closeModal(); });
    const lbClose = $("#wrLbClose");
    if (lbClose) lbClose.addEventListener("click", () => $("#wrLightbox").classList.remove("open"));
    const lbBack = $("#wrLightbox");
    if (lbBack) lbBack.addEventListener("click", (e) => { if (e.target === lbBack) lbBack.classList.remove("open"); });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal();
        if (lbBack) lbBack.classList.remove("open");
      }
    });
  }

  // Dynamic Lift for floating glossary-drawer.js button so it never covers .staff-footer
  function initDynamicGlossaryLift() {
    const updateLift = () => {
      const footer = $(".staff-footer");
      if (!footer) return;
      const fab = document.querySelector(".glossary-fab, #glossaryFab, [data-glossary-fab], button[id*='glossary' i][style*='fixed']");
      if (!fab) return;
      const rect = footer.getBoundingClientRect();
      const overlap = window.innerHeight - rect.top;
      if (overlap > 0) {
        fab.style.bottom = (overlap + 16) + "px";
      } else {
        fab.style.bottom = "22px";
      }
    };
    window.addEventListener("scroll", updateLift, { passive: true });
    window.addEventListener("resize", updateLift);
    const obs = new MutationObserver(updateLift);
    obs.observe(document.body, { childList: true, subtree: false });
    setTimeout(updateLift, 500);
  }

  // --------------------------------------------------------------------------
  // 13. BOOTSTRAP
  // --------------------------------------------------------------------------
  function boot() {
    initTheme();
    parseInitialRoute();
    initHeaderInteractions();
    initDynamicGlossaryLift();
    updateHeaderBadges();
    if (activeRoom === "hub") renderHubView();
    else renderRoomView();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.WarRoomEngine = {
    openRoom,
    loadDemoData,
    openOpordModal,
    openCalcModal,
    openRoomManagerModal,
    getState: () => state,
    StorageAdapter
  };
})();
