/* ============================================================================
 * Staff OS — Usage Logging & Live Analytics Dashboard (staff-analytics.js)
 * Version: 4.4.1-live (Zero-Bloat Firebase RTDB REST Telemetry)
 * Backend: Firebase Realtime Database (/analytics node)
 * Triggers: CAVALRY Popover "📊 สถิติการใช้งานจริง" | Shortcut Ctrl+Shift+A | URL ?stats=1
 * Admin Reset PIN: 2121 (matches War Room Commander PIN)
 * ============================================================================ */

(function (global) {
  "use strict";

  const DB_URL = "https://staff-os-mdmp-default-rtdb.asia-southeast1.firebasedatabase.app";
  const ANALYTICS_BASE = DB_URL + "/analytics";
  const VISITOR_KEY = "staff_os_analytics_vid_v1";
  const ADMIN_PIN = "2121";

  const PAGE_META = {
    "index":       { label: "หน้าหลัก มายแมพ MDMP", group: "W1" },
    "mdmp-flow":   { label: "สายพาน MDMP 7 ขั้นตอน (56 ภาพ)", group: "W1" },
    "glossary":    { label: "สมุดคำศัพท์ & เครื่องหมายทางทหาร", group: "W1" },
    "ns100-9":     { label: "ตำรา นส. 100-9", group: "W1" },
    "rs101-5":     { label: "ตำรา รส. 101-5", group: "W1" },
    "mdmp-7steps": { label: "ร่าง รส. 4 กลุ่มงาน 7 ขั้นตอน", group: "W1" },
    "ipb":         { label: "มายแมพเจาะลึก IPB", group: "W1" },
    "ops-hub":     { label: "WAR ROOM ศูนย์บัญชาการฝึก ฝอ.", group: "W2" },
    "ops-adm":     { label: "คู่มือห้อง ADM", group: "W2" },
    "ops-s1":      { label: "คู่มือห้อง ฝอ.1 กำลังพล", group: "W2" },
    "ops-s2":      { label: "คู่มือห้อง ฝอ.2 การข่าว", group: "W2" },
    "ops-s3":      { label: "คู่มือห้อง ฝอ.3 ยุทธการ", group: "W2" }
  };

  const ROOM_LABELS = {
    "hub":     "ศูนย์บัญชาการรวม (HQ Hub)",
    "cmd":     "ผบ. / เสธ. (+ Step 0 ADM)",
    "s1":      "สธ.1 กำลังพล",
    "s2":      "สธ.2 การข่าว & IPB",
    "s3":      "สธ.3 ยุทธการ",
    "s4":      "สธ.4 ส่งกำลังบำรุง",
    "s5":      "สธ.5 กิจการพลเรือน",
    "special": "ฝอ.พิเศษ (ป./ปภอ./ช./ส.)"
  };

  const EVENT_LABELS = {
    "export_opord":    "ดาวน์โหลด OPORD (.doc)",
    "export_binder":   "ดาวน์โหลดแฟ้มงานห้อง ฝอ. (.doc)",
    "room_join":       "เข้าร่วมห้องฝึก War Room",
    "ai_search":       "ค้นหา / ถาม AI วิเคราะห์สด",
    "glossary_drawer": "เปิดปุ่มลอยคำศัพท์ด่วน",
    "lightbox_zoom":   "ขยายดูภาพสไลด์ผลผลิตจริง"
  };

  /* ------------------------------------------------------------------------
   * 1. HELPERS
   * ------------------------------------------------------------------------ */
  function getPageKey() {
    try {
      const p = (window.location.pathname || "").split("/").pop() || "index.html";
      const clean = p.replace(/\.html?$/i, "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
      return clean || "index";
    } catch (e) {
      return "index";
    }
  }

  function getBangkokDateStr(ts) {
    const d = new Date((ts || Date.now()) + 7 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function formatBangkokTime(ts) {
    if (!ts) return "-";
    try {
      const d = new Date(ts + 7 * 3600 * 1000);
      const dd = d.toISOString().slice(5, 10).replace("-", "/");
      const hh = d.toISOString().slice(11, 19);
      return dd + " " + hh;
    } catch (e) {
      return "-";
    }
  }

  function detectDevice() {
    const ua = navigator.userAgent || "";
    const w = window.innerWidth || 1200;
    if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (w >= 700 && w <= 1024 && /Mobile|Android|Touch/i.test(ua))) {
      return "tablet";
    }
    if (/Mobi|Android|iPhone|iPod/i.test(ua) || w < 700) {
      return "mobile";
    }
    return "desktop";
  }

  function getVisitorId() {
    try {
      let vid = localStorage.getItem(VISITOR_KEY);
      if (!vid || !/^v_[a-z0-9_]+$/i.test(vid)) {
        vid = "v_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
        localStorage.setItem(VISITOR_KEY, vid);
      }
      return vid;
    } catch (e) {
      return "v_anon_" + Math.random().toString(36).slice(2, 8);
    }
  }

  function safeKey(k) {
    return String(k || "other").toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 40) || "other";
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\x22/g, "&quot;");
  }

  function fbRequest(path, method, bodyObj) {
    try {
      const opts = {
        method: method || "GET",
        headers: { "Content-Type": "application/json" }
      };
      if (bodyObj !== undefined) opts.body = JSON.stringify(bodyObj);
      return fetch(ANALYTICS_BASE + path, opts).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /* ------------------------------------------------------------------------
   * 2. TELEMETRY WRITERS (Fail-silent, Non-blocking)
   * ------------------------------------------------------------------------ */
  const INC = { ".sv": { increment: 1 } };
  const NOW = { ".sv": "timestamp" };

  let lastTrackedRoom = "";
  let lastTrackedRoomTs = 0;

  function trackPageView() {
    const pageKey = safeKey(getPageKey());
    const dateKey = getBangkokDateStr();
    const device = detectDevice();
    const vid = getVisitorId();
    const meta = PAGE_META[pageKey] || { label: document.title || pageKey, group: "OTHER" };
    const host = (window.location.hostname || "local").slice(0, 40);

    // Atomic multi-location style lightweight PATCH calls
    fbRequest("/summary.json", "PATCH", {
      totalViews: INC,
      lastActive: NOW
    }).catch(function () {});

    fbRequest("/pages/" + pageKey + ".json", "PATCH", {
      views: INC,
      label: meta.label,
      group: meta.group,
      lastActive: NOW
    }).catch(function () {});

    fbRequest("/daily/" + dateKey + ".json", "PATCH", {
      views: INC
    }).catch(function () {});

    fbRequest("/daily/" + dateKey + "/pages.json", "PATCH", (function () {
      const o = {};
      o[pageKey] = INC;
      return o;
    })()).catch(function () {});

    fbRequest("/devices.json", "PATCH", (function () {
      const o = {};
      o[device] = INC;
      return o;
    })()).catch(function () {});

    fbRequest("/visitors/" + vid + ".json", "PATCH", {
      visits: INC,
      lastPage: pageKey,
      device: device,
      lastSeen: NOW
    }).catch(function () {});

    fbRequest("/recent.json", "POST", {
      type: "view",
      page: pageKey,
      detail: meta.label,
      device: device,
      host: host,
      vid: vid.slice(0, 12),
      ts: NOW
    }).catch(function () {});
  }

  function trackWarRoom(roomKey, stepNum) {
    const cleanRoom = safeKey(roomKey || "hub");
    const nowMs = Date.now();
    if (cleanRoom === lastTrackedRoom && (nowMs - lastTrackedRoomTs) < 8000) return;
    lastTrackedRoom = cleanRoom;
    lastTrackedRoomTs = nowMs;

    fbRequest("/warroom/rooms/" + cleanRoom + ".json", "PATCH", {
      opens: INC,
      label: ROOM_LABELS[cleanRoom] || cleanRoom,
      lastActive: NOW
    }).catch(function () {});

    if (cleanRoom !== "hub") {
      fbRequest("/recent.json", "POST", {
        type: "warroom",
        page: "ops-hub",
        detail: (ROOM_LABELS[cleanRoom] || cleanRoom) + (stepNum !== undefined && stepNum !== null ? (" • Step " + stepNum) : ""),
        device: detectDevice(),
        host: (window.location.hostname || "local").slice(0, 40),
        vid: getVisitorId().slice(0, 12),
        ts: NOW
      }).catch(function () {});
    }
  }

  function trackEvent(eventKey, extraDetail) {
    const cleanEv = safeKey(eventKey);
    fbRequest("/events/" + cleanEv + ".json", "PATCH", {
      count: INC,
      label: EVENT_LABELS[cleanEv] || cleanEv,
      lastActive: NOW
    }).catch(function () {});

    fbRequest("/recent.json", "POST", {
      type: "event",
      page: safeKey(getPageKey()),
      detail: (EVENT_LABELS[cleanEv] || cleanEv) + (extraDetail ? (" — " + String(extraDetail).slice(0, 60)) : ""),
      device: detectDevice(),
      host: (window.location.hostname || "local").slice(0, 40),
      vid: getVisitorId().slice(0, 12),
      ts: NOW
    }).catch(function () {});
  }

  /* ------------------------------------------------------------------------
   * 3. PASSIVE INTERACTION LISTENERS (Zero-risk delegation)
   * ------------------------------------------------------------------------ */
  function bindPassiveTrackers() {
    let lastEvTs = {};
    function debouncedEvent(key, detail, waitMs) {
      const t = Date.now();
      if (lastEvTs[key] && (t - lastEvTs[key]) < (waitMs || 4000)) return;
      lastEvTs[key] = t;
      trackEvent(key, detail);
    }

    document.addEventListener("click", function (e) {
      const target = e.target && e.target.closest ? e.target.closest("button, a, [role='button'], img") : null;
      if (!target) return;
      const id = (target.id || "").toLowerCase();
      const cls = (typeof target.className === "string" ? target.className : "").toLowerCase();
      const txt = (target.textContent || "").trim();

      if (id.includes("glossary") || cls.includes("gd-fab") || cls.includes("glossary-fab")) {
        debouncedEvent("glossary_drawer", "", 6000);
      } else if (id.includes("search") || cls.includes("staff-search-btn") || cls.includes("ai-ask")) {
        debouncedEvent("ai_search", "", 6000);
      } else if (txt.includes("ส่งออกคำสั่งยุทธการ") || txt.includes("OPORD (.doc)") || txt.includes("Export OPORD")) {
        debouncedEvent("export_opord", "", 4000);
      } else if (txt.includes("ดาวน์โหลดแฟ้มงาน") || txt.includes("Word (.doc)")) {
        debouncedEvent("export_binder", "", 4000);
      } else if (target.tagName === "IMG" && (target.src || "").includes("images/w1/")) {
        debouncedEvent("lightbox_zoom", (target.alt || "").slice(0, 40), 5000);
      }
    }, true);
  }

  /* ------------------------------------------------------------------------
   * 4. LUXURY CAVALRY ADMIN ANALYTICS DASHBOARD MODAL
   * ------------------------------------------------------------------------ */
  function injectDashboardStyles() {
    if (document.getElementById("staff-analytics-style")) return;
    const st = document.createElement("style");
    st.id = "staff-analytics-style";
    st.textContent = `
      .cavalry-popover::after {
        content: '';
        position: absolute;
        top: -12px; left: 0; right: 0; height: 14px;
      }
      .sa-cav-divider {
        width: 72%; height: 1px; margin: 6px auto 6px;
        background: linear-gradient(90deg, transparent, rgba(212,175,55,0.55), transparent);
      }
      .sa-cav-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        width: 100%; padding: 4px 10px; border-radius: 7px;
        border: 1px solid rgba(212,175,55,0.50);
        background: rgba(212,175,55,0.13);
        color: #f6df96; font-size: 11px; font-weight: 700;
        cursor: pointer; transition: all .18s ease;
        font-family: inherit; line-height: 1.4; white-space: nowrap;
      }
      .sa-cav-btn:hover {
        background: rgba(212,175,55,0.28);
        border-color: #f0cf65; color: #ffffff;
        box-shadow: 0 2px 10px rgba(212,175,55,0.28);
      }
      .sa-backdrop {
        position: fixed; inset: 0; z-index: 99999;
        background: rgba(6, 12, 18, 0.80);
        backdrop-filter: blur(8px);
        display: none; align-items: center; justify-content: center;
        padding: 16px;
        font-family: 'Sarabun', 'Noto Sans Thai', system-ui, sans-serif;
      }
      .sa-backdrop.open { display: flex; }
      .sa-modal {
        width: min(1040px, 96vw); max-height: 90vh;
        background: linear-gradient(165deg, #0d1d17 0%, #0b131d 100%);
        border: 1px solid rgba(212,175,55,0.48);
        border-radius: 16px;
        box-shadow: 0 24px 70px rgba(0,0,0,0.65);
        color: #e2e8f0;
        display: flex; flex-direction: column; overflow: hidden;
      }
      .sa-hdr {
        display: flex; align-items: center; justify-content: space-between; gap: 12px;
        padding: 16px 22px;
        background: linear-gradient(90deg, #102a1f 0%, #132131 100%);
        border-bottom: 2px solid #d4af37;
      }
      .sa-hdr-title { font-size: 18px; font-weight: 700; color: #f5e2a6; margin: 0; }
      .sa-hdr-sub { font-size: 12.5px; color: #94a3b8; margin-top: 2px; }
      .sa-hdr-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      .sa-btn {
        padding: 6px 12px; border-radius: 8px; font-size: 12.5px; font-weight: 600;
        border: 1px solid rgba(212,175,55,0.4); background: rgba(255,255,255,0.06);
        color: #f8fafc; cursor: pointer; font-family: inherit; transition: .15s;
      }
      .sa-btn:hover { background: rgba(212,175,55,0.22); border-color: #d4af37; }
      .sa-btn.danger { border-color: rgba(248,113,113,0.45); color: #fca5a5; }
      .sa-btn.danger:hover { background: rgba(239,68,68,0.2); border-color: #f87171; }
      .sa-btn.close { font-size: 15px; padding: 5px 11px; }
      .sa-body { padding: 18px 22px 24px; overflow-y: auto; flex: 1; }
      .sa-kpis {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
        gap: 12px; margin-bottom: 18px;
      }
      .sa-kpi {
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(212,175,55,0.25);
        border-radius: 12px; padding: 14px 16px;
      }
      .sa-kpi-lbl { font-size: 12px; color: #94a3b8; }
      .sa-kpi-val { font-size: 28px; font-weight: 800; color: #f5e2a6; margin-top: 4px; line-height: 1.1; }
      .sa-kpi-sub { font-size: 11.5px; color: #64748b; margin-top: 5px; }
      .sa-grid { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 16px; margin-bottom: 16px; }
      @media (max-width: 820px) { .sa-grid { grid-template-columns: 1fr; } }
      .sa-card {
        background: rgba(255,255,255,0.035);
        border: 1px solid rgba(148,163,184,0.18);
        border-radius: 12px; padding: 14px 16px;
      }
      .sa-card h4 {
        margin: 0 0 12px; font-size: 14px; font-weight: 700; color: #fde68a;
        display: flex; align-items: center; justify-content: space-between;
      }
      .sa-bar-chart {
        display: flex; align-items: flex-end; gap: 6px; height: 130px;
        padding: 10px 4px 2px; border-bottom: 1px solid rgba(148,163,184,0.2);
      }
      .sa-bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
      .sa-bar-val { font-size: 10.5px; color: #cbd5e1; font-weight: 600; }
      .sa-bar {
        width: 100%; max-width: 34px; border-radius: 6px 6px 2px 2px;
        background: linear-gradient(180deg, #f5d061 0%, #b48a1e 100%);
        min-height: 3px; transition: height .3s ease;
      }
      .sa-bar-lbl { font-size: 10px; color: #94a3b8; white-space: nowrap; }
      .sa-row { margin-bottom: 9px; }
      .sa-row-top { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; margin-bottom: 3px; }
      .sa-row-name { color: #e2e8f0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .sa-row-num { color: #f5e2a6; font-weight: 700; flex-shrink: 0; }
      .sa-track { height: 7px; border-radius: 99px; background: rgba(255,255,255,0.08); overflow: hidden; }
      .sa-fill { height: 100%; border-radius: 99px; background: linear-gradient(90deg, #10b981, #d4af37); }
      .sa-fill.war { background: linear-gradient(90deg, #38bdf8, #818cf8); }
      .sa-pill-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
      .sa-pill {
        background: rgba(255,255,255,0.05); border: 1px solid rgba(212,175,55,0.25);
        border-radius: 999px; padding: 5px 12px; font-size: 12px; color: #e2e8f0;
      }
      .sa-pill strong { color: #f5e2a6; }
      .sa-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .sa-table th, .sa-table td {
        padding: 7px 8px; border-bottom: 1px solid rgba(148,163,184,0.14); text-align: left;
      }
      .sa-table th { color: #94a3b8; font-weight: 600; }
      .sa-badge {
        display: inline-block; padding: 2px 7px; border-radius: 99px; font-size: 10.5px; font-weight: 700;
      }
      .sa-badge.view { background: rgba(16,185,129,0.18); color: #6ee7b7; }
      .sa-badge.warroom { background: rgba(56,189,248,0.18); color: #7dd3fc; }
      .sa-badge.event { background: rgba(245,158,11,0.20); color: #fcd34d; }
      .sa-loading { text-align: center; padding: 48px 16px; color: #94a3b8; font-size: 14px; }
    `;
    document.head.appendChild(st);
  }

  let cachedAnalyticsData = null;

  function ensureModalDOM() {
    let bd = document.getElementById("staffAnalyticsBackdrop");
    if (bd) return bd;
    injectDashboardStyles();
    bd = document.createElement("div");
    bd.id = "staffAnalyticsBackdrop";
    bd.className = "sa-backdrop";
    bd.innerHTML = `
      <div class="sa-modal" role="dialog" aria-modal="true" aria-label="Staff OS Usage Analytics">
        <div class="sa-hdr">
          <div>
            <h3 class="sa-hdr-title">📊 Staff OS — ศูนย์สถิติการใช้งานจริง (Firebase Live Analytics)</h3>
            <div class="sa-hdr-sub" id="saStatusLine">กำลังเชื่อมต่อฐานข้อมูล Firebase...</div>
          </div>
          <div class="sa-hdr-actions">
            <button type="button" class="sa-btn" id="saBtnRefresh">🔄 รีเฟรช</button>
            <button type="button" class="sa-btn" id="saBtnCsv">📥 ส่งออก CSV</button>
            <button type="button" class="sa-btn danger" id="saBtnReset">🗑️ ล้างข้อมูลทดสอบ</button>
            <button type="button" class="sa-btn close" id="saBtnClose" aria-label="ปิด">✕</button>
          </div>
        </div>
        <div class="sa-body" id="saBody">
          <div class="sa-loading">⏳ กำลังโหลดสถิติการใช้งานจาก Firebase...</div>
        </div>
      </div>
    `;
    document.body.appendChild(bd);

    bd.addEventListener("click", function (e) {
      if (e.target === bd) closeDashboard();
    });
    document.getElementById("saBtnClose").addEventListener("click", closeDashboard);
    document.getElementById("saBtnRefresh").addEventListener("click", loadAndRenderDashboard);
    document.getElementById("saBtnCsv").addEventListener("click", exportAnalyticsCsv);
    document.getElementById("saBtnReset").addEventListener("click", resetAnalyticsWithPin);
    return bd;
  }

  function openDashboard() {
    const bd = ensureModalDOM();
    bd.classList.add("open");
    loadAndRenderDashboard();
  }

  function closeDashboard() {
    const bd = document.getElementById("staffAnalyticsBackdrop");
    if (bd) bd.classList.remove("open");
  }

  function loadAndRenderDashboard() {
    const body = document.getElementById("saBody");
    const statusLine = document.getElementById("saStatusLine");
    if (body) body.innerHTML = '<div class="sa-loading">⏳ กำลังดึงข้อมูลสถิติสดจาก Firebase Realtime Database...</div>';

    Promise.all([
      fbRequest("/summary.json", "GET").catch(function () { return null; }),
      fbRequest("/pages.json", "GET").catch(function () { return null; }),
      fbRequest("/daily.json", "GET").catch(function () { return null; }),
      fbRequest("/devices.json", "GET").catch(function () { return null; }),
      fbRequest("/visitors.json?shallow=true", "GET").catch(function () { return null; }),
      fbRequest("/warroom/rooms.json", "GET").catch(function () { return null; }),
      fbRequest("/events.json", "GET").catch(function () { return null; }),
      fbRequest('/recent.json?orderBy="$key"&limitToLast=25', "GET").catch(function () { return null; })
    ]).then(function (res) {
      const data = {
        summary: res[0] || {},
        pages: res[1] || {},
        daily: res[2] || {},
        devices: res[3] || {},
        visitorsShallow: res[4] || {},
        warroomRooms: res[5] || {},
        events: res[6] || {},
        recent: res[7] || {}
      };
      cachedAnalyticsData = data;
      if (statusLine) {
        statusLine.textContent = "🟢 เชื่อมต่อ Firebase สำเร็จ • อัปเดตล่าสุด: " + formatBangkokTime(Date.now()) + " น. (เวลาไทย)";
      }
      renderDashboard(data);
    }).catch(function (err) {
      if (statusLine) statusLine.textContent = "⚠️ ไม่สามารถเชื่อมต่อ Firebase ได้";
      if (body) {
        body.innerHTML = '<div class="sa-loading">ไม่สามารถดึงข้อมูลสถิติได้ในขณะนี้ (' + escHtml(err && err.message || "Offline") + ')</div>';
      }
    });
  }

  function renderDashboard(d) {
    const body = document.getElementById("saBody");
    if (!body) return;

    const todayKey = getBangkokDateStr();
    const totalViews = Number(d.summary.totalViews || 0);
    const uniqueVisitors = Object.keys(d.visitorsShallow || {}).length;
    const todayViews = Number((d.daily[todayKey] && d.daily[todayKey].views) || 0);

    const warOpens = Object.values(d.warroomRooms || {}).reduce(function (acc, r) {
      return acc + Number(r && r.opens || 0);
    }, 0);
    const opordExports = Number((d.events.export_opord && d.events.export_opord.count) || 0)
                       + Number((d.events.export_binder && d.events.export_binder.count) || 0);

    // Last 10 days trend
    const dayKeys = [];
    for (let i = 9; i >= 0; i--) {
      dayKeys.push(getBangkokDateStr(Date.now() - i * 86400 * 1000));
    }
    const dayVals = dayKeys.map(function (k) { return Number((d.daily[k] && d.daily[k].views) || 0); });
    const maxDay = Math.max.apply(null, dayVals.concat([1]));

    const barsHtml = dayKeys.map(function (k, idx) {
      const v = dayVals[idx];
      const hPct = Math.round((v / maxDay) * 100);
      return (
        '<div class="sa-bar-col" title="' + k + ': ' + v + ' ครั้ง">' +
          '<div class="sa-bar-val">' + v + '</div>' +
          '<div class="sa-bar" style="height:' + Math.max(4, Math.round(hPct * 0.9)) + 'px"></div>' +
          '<div class="sa-bar-lbl">' + k.slice(5) + '</div>' +
        '</div>'
      );
    }).join("");

    // Pages ranking
    const pageList = Object.keys(d.pages || {}).map(function (k) {
      const p = d.pages[k] || {};
      return { key: k, label: p.label || (PAGE_META[k] && PAGE_META[k].label) || k, views: Number(p.views || 0) };
    }).sort(function (a, b) { return b.views - a.views; });
    const maxPage = Math.max(pageList[0] ? pageList[0].views : 1, 1);

    const pagesHtml = pageList.length ? pageList.map(function (p) {
      const pct = Math.round((p.views / maxPage) * 100);
      return (
        '<div class="sa-row">' +
          '<div class="sa-row-top"><span class="sa-row-name">' + escHtml(p.label) + ' <span style="color:#64748b;font-size:11px">(' + escHtml(p.key) + ')</span></span><span class="sa-row-num">' + p.views.toLocaleString() + '</span></div>' +
          '<div class="sa-track"><div class="sa-fill" style="width:' + pct + '%"></div></div>' +
        '</div>'
      );
    }).join("") : '<div style="color:#64748b;font-size:12.5px">ยังไม่มีข้อมูลการเข้าชมหน้าเว็บ</div>';

    // War Room ranking
    const roomList = Object.keys(d.warroomRooms || {}).map(function (k) {
      const r = d.warroomRooms[k] || {};
      return { key: k, label: r.label || ROOM_LABELS[k] || k, opens: Number(r.opens || 0) };
    }).sort(function (a, b) { return b.opens - a.opens; });
    const maxRoom = Math.max(roomList[0] ? roomList[0].opens : 1, 1);

    const roomsHtml = roomList.length ? roomList.map(function (r) {
      const pct = Math.round((r.opens / maxRoom) * 100);
      return (
        '<div class="sa-row">' +
          '<div class="sa-row-top"><span class="sa-row-name">' + escHtml(r.label) + '</span><span class="sa-row-num">' + r.opens.toLocaleString() + '</span></div>' +
          '<div class="sa-track"><div class="sa-fill war" style="width:' + pct + '%"></div></div>' +
        '</div>'
      );
    }).join("") : '<div style="color:#64748b;font-size:12.5px">ยังไม่มีประวัติเข้าห้องฝึก WAR ROOM</div>';

    // Events & Devices
    const devDesk = Number(d.devices.desktop || 0);
    const devMob = Number(d.devices.mobile || 0);
    const devTab = Number(d.devices.tablet || 0);

    const eventPills = Object.keys(d.events || {}).map(function (k) {
      const ev = d.events[k] || {};
      return '<span class="sa-pill">' + escHtml(ev.label || EVENT_LABELS[k] || k) + ': <strong>' + Number(ev.count || 0).toLocaleString() + '</strong></span>';
    }).join("") || '<span class="sa-pill">ยังไม่มีบันทึกกิจกรรมพิเศษ</span>';

    // Recent hits
    const recentList = Object.keys(d.recent || {}).map(function (k) {
      return d.recent[k];
    }).filter(Boolean).sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); }).slice(0, 20);

    const recentRows = recentList.length ? recentList.map(function (item) {
      const tp = item.type === "warroom" ? "warroom" : (item.type === "event" ? "event" : "view");
      const tpTxt = tp === "warroom" ? "WAR ROOM" : (tp === "event" ? "ACTION" : "PAGE");
      return (
        '<tr>' +
          '<td style="white-space:nowrap;color:#94a3b8">' + escHtml(formatBangkokTime(item.ts)) + '</td>' +
          '<td><span class="sa-badge ' + tp + '">' + tpTxt + '</span></td>' +
          '<td>' + escHtml(item.detail || item.page || "-") + '</td>' +
          '<td style="color:#94a3b8">' + escHtml(item.device || "-") + '</td>' +
          '<td style="color:#64748b;font-size:11px">' + escHtml(item.host || "-") + '</td>' +
        '</tr>'
      );
    }).join("") : '<tr><td colspan="5" style="text-align:center;color:#64748b">ยังไม่มีรายการล่าสุด</td></tr>';

    body.innerHTML =
      '<div class="sa-kpis">' +
        '<div class="sa-kpi"><div class="sa-kpi-lbl">ยอดเข้าชมสะสมทั้งหมด</div><div class="sa-kpi-val">' + totalViews.toLocaleString() + '</div><div class="sa-kpi-sub">อัปเดตล่าสุด: ' + escHtml(formatBangkokTime(d.summary.lastActive)) + '</div></div>' +
        '<div class="sa-kpi"><div class="sa-kpi-lbl">ผู้ใช้งานไม่ซ้ำเครื่อง (Unique)</div><div class="sa-kpi-val">' + uniqueVisitors.toLocaleString() + '</div><div class="sa-kpi-sub">คอมฯ ' + devDesk + ' • มือถือ ' + devMob + ' • แท็บเล็ต ' + devTab + '</div></div>' +
        '<div class="sa-kpi"><div class="sa-kpi-lbl">ยอดเข้าชมวันนี้ (' + escHtml(todayKey) + ')</div><div class="sa-kpi-val">' + todayViews.toLocaleString() + '</div><div class="sa-kpi-sub">นับตามเวลาประเทศไทย (UTC+7)</div></div>' +
        '<div class="sa-kpi"><div class="sa-kpi-lbl">การใช้งาน WAR ROOM & ส่งออก</div><div class="sa-kpi-val">' + warOpens.toLocaleString() + '</div><div class="sa-kpi-sub">ส่งออกเอกสาร Word/OPORD: ' + opordExports + ' ครั้ง</div></div>' +
      '</div>' +

      '<div class="sa-card" style="margin-bottom:16px">' +
        '<h4><span>📈 แนวโน้มยอดเข้าชมรายวัน (10 วันล่าสุด)</span><span style="font-size:11.5px;color:#94a3b8;font-weight:500">คีย์ลัดเปิดแผงนี้: Ctrl + Shift + A</span></h4>' +
        '<div class="sa-bar-chart">' + barsHtml + '</div>' +
      '</div>' +

      '<div class="sa-grid">' +
        '<div class="sa-card"><h4>📄 สถิติแยกตามหน้าเว็บ (W1 + W2)</h4>' + pagesHtml + '</div>' +
        '<div style="display:flex;flex-direction:column;gap:16px">' +
          '<div class="sa-card"><h4>⚔️ ความนิยมห้องฝึก WAR ROOM</h4>' + roomsHtml + '</div>' +
          '<div class="sa-card"><h4>⚡ การใช้งานเครื่องมือเด่น</h4><div class="sa-pill-row">' + eventPills + '</div></div>' +
        '</div>' +
      '</div>' +

      '<div class="sa-card">' +
        '<h4>🕒 บันทึกการเข้าใช้งานล่าสุด (20 รายการ)</h4>' +
        '<div style="overflow-x:auto"><table class="sa-table">' +
          '<thead><tr><th>เวลา (ไทย)</th><th>ประเภท</th><th>หน้า / กิจกรรม</th><th>อุปกรณ์</th><th>โดเมน</th></tr></thead>' +
          '<tbody>' + recentRows + '</tbody>' +
        '</table></div>' +
      '</div>';
  }

  function exportAnalyticsCsv() {
    if (!cachedAnalyticsData) return;
    const d = cachedAnalyticsData;
    const rows = [["Category", "Key", "Label", "Count", "LastActive_TH"]];
    Object.keys(d.pages || {}).forEach(function (k) {
      const p = d.pages[k] || {};
      rows.push(["Page", k, p.label || k, p.views || 0, formatBangkokTime(p.lastActive)]);
    });
    Object.keys(d.warroomRooms || {}).forEach(function (k) {
      const r = d.warroomRooms[k] || {};
      rows.push(["WarRoom", k, r.label || k, r.opens || 0, formatBangkokTime(r.lastActive)]);
    });
    Object.keys(d.events || {}).forEach(function (k) {
      const e = d.events[k] || {};
      rows.push(["Event", k, e.label || k, e.count || 0, formatBangkokTime(e.lastActive)]);
    });
    Object.keys(d.daily || {}).sort().forEach(function (k) {
      rows.push(["Daily", k, k, (d.daily[k] && d.daily[k].views) || 0, ""]);
    });

    const csv = "\uFEFF" + rows.map(function (r) {
      return r.map(function (c) { return '"' + String(c).replace(/\x22/g, '""') + '"'; }).join(",");
    }).join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "staff-os-analytics-" + getBangkokDateStr() + ".csv";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function resetAnalyticsWithPin() {
    const pin = window.prompt("กรอกรหัส PIN ผู้ดูแลระบบ (ค่าเริ่มต้น 2121) เพื่อล้างข้อมูลสถิติทดสอบทั้งหมด:");
    if (pin === null) return;
    if (String(pin).trim() !== ADMIN_PIN) {
      window.alert("รหัส PIN ไม่ถูกต้องครับ");
      return;
    }
    if (!window.confirm("ยืนยันล้างสถิติการใช้งานทั้งหมดบน Firebase เพื่อเริ่มนับใหม่ตั้งแต่ 0?")) return;
    fbRequest(".json", "DELETE").then(function () {
      window.alert("ล้างสถิติทดสอบเรียบร้อยแล้ว ระบบจะเริ่มนับใหม่ทันที");
      loadAndRenderDashboard();
    }).catch(function (err) {
      window.alert("ล้างข้อมูลไม่สำเร็จ: " + (err && err.message || "Error"));
    });
  }

  function injectCavalryStatsButton() {
    const popover = document.getElementById("cavalryPopover") || document.querySelector(".cavalry-popover");
    if (!popover || document.getElementById("saCavalryStatsBtn")) return;
    injectDashboardStyles();

    const div = document.createElement("div");
    div.className = "sa-cav-divider";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "saCavalryStatsBtn";
    btn.className = "sa-cav-btn";
    btn.title = "เปิดดูสถิติการใช้งานจริง (คีย์ลัด Ctrl+Shift+A)";
    btn.textContent = "📊 สถิติการใช้งานจริง";
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      const anchor = document.getElementById("cavalryCreditAnchor");
      if (anchor) anchor.classList.remove("open");
      const trig = document.getElementById("cavalry-credit-trigger");
      if (trig) trig.setAttribute("aria-expanded", "false");
      openDashboard();
    });

    popover.appendChild(div);
    popover.appendChild(btn);
  }

  /* ------------------------------------------------------------------------
   * 5. BOOTSTRAP
   * ------------------------------------------------------------------------ */
  function init() {
    trackPageView();
    bindPassiveTrackers();
    injectCavalryStatsButton();

    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "A" || e.key === "a")) {
        e.preventDefault();
        openDashboard();
      } else if (e.key === "Escape") {
        closeDashboard();
      }
    });

    try {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get("stats") === "1") {
        setTimeout(openDashboard, 350);
      }
    } catch (e) {}
  }

  global.StaffAnalytics = {
    version: "4.4.1-live",
    trackPageView: trackPageView,
    trackWarRoom: trackWarRoom,
    trackEvent: trackEvent,
    openDashboard: openDashboard,
    closeDashboard: closeDashboard
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
