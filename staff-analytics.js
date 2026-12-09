/* ============================================================================
 * Staff OS — Usage Telemetry & One-Time Identity Sync (staff-analytics.js)
 * Version: 4.5.1-identity (Option A: Mandatory One-Time Check-in + War Room Sync)
 * Backend: Firebase Realtime Database (/analytics node — Public Write / Admin Read Only)
 * Admin Console: Dedicated standalone admin.html (Protected by Firebase Auth)
 * ============================================================================ */

(function (global) {
  "use strict";

  const DB_URL = "https://staff-os-mdmp-default-rtdb.asia-southeast1.firebasedatabase.app";
  const ANALYTICS_BASE = DB_URL + "/analytics";
  const VISITOR_KEY = "staff_os_analytics_vid_v1";
  const IDENTITY_KEY = "staff_os_user_identity_v1";
  const WARROOM_PROFILE_KEY = "staff_os_warroom_profile_v2b";
  const EXCLUDE_KEY = "staff_os_exclude_analytics";
  const DEFAULT_WARROOM_NAME = "นายทหารฝึก ฝอ.";

  const PAGE_META = {
    "index": { label: "หน้าหลัก มายแมพ MDMP", group: "W1" },
    "mdmp-flow": { label: "สายพาน MDMP 7 ขั้นตอน (56 ภาพ)", group: "W1" },
    "glossary": { label: "สมุดคำศัพท์ & เครื่องหมายทางทหาร", group: "W1" },
    "ns100-9": { label: "ตำรา นส. 100-9", group: "W1" },
    "rs101-5": { label: "ตำรา รส. 101-5", group: "W1" },
    "mdmp-7steps": { label: "ร่าง รส. 4 กลุ่มงาน 7 ขั้นตอน", group: "W1" },
    "ipb": { label: "มายแมพเจาะลึก IPB", group: "W1" },
    "ops-hub": { label: "WAR ROOM ศูนย์บัญชาการฝึก ฝอ.", group: "W2" },
    "ops-adm": { label: "คู่มือห้อง ADM", group: "W2" },
    "ops-s1": { label: "คู่มือห้อง ฝอ.1 กำลังพล", group: "W2" },
    "ops-s2": { label: "คู่มือห้อง ฝอ.2 การข่าว", group: "W2" },
    "ops-s3": { label: "คู่มือห้อง ฝอ.3 ยุทธการ", group: "W2" }
  };

  const ROOM_LABELS = {
    "hub": "ศูนย์บัญชาการรวม (HQ Hub)",
    "cmd": "ผบ. / เสธ. (+ Step 0 ADM)",
    "s1": "สธ.1 กำลังพล",
    "s2": "สธ.2 การข่าว & IPB",
    "s3": "สธ.3 ยุทธการ",
    "s4": "สธ.4 ส่งกำลังบำรุง",
    "s5": "สธ.5 กิจการพลเรือน",
    "special": "ฝอ.พิเศษ (ป./ปภอ./ช./ส.)"
  };

  const EVENT_LABELS = {
    "user_checkin": "ลงทะเบียนชื่อเข้าใช้งานครั้งแรก",
    "export_opord": "ดาวน์โหลด OPORD (.doc)",
    "export_binder": "ดาวน์โหลดแฟ้มงานห้อง ฝอ. (.doc)",
    "room_join": "เข้าร่วมห้องฝึก War Room",
    "ai_search": "ค้นหา / ถาม AI วิเคราะห์สด",
    "glossary_drawer": "เปิดปุ่มลอยคำศัพท์ด่วน",
    "lightbox_zoom": "ขยายดูภาพสไลด์ผลผลิตจริง"
  };

  let memoryIdentity = null;
  let initialPageTracked = false;

  /* ------------------------------------------------------------------------
   * 1. STORAGE & IDENTITY HELPERS
   * ------------------------------------------------------------------------ */
  function isExcludedDevice() {
    try {
      return localStorage.getItem(EXCLUDE_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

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

  function cleanName(raw) {
    return String(raw || "").replace(/\s+/g, " ").trim().slice(0, 48);
  }

  function readWarRoomProfile() {
    try {
      const raw = localStorage.getItem(WARROOM_PROFILE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      return obj && typeof obj === "object" ? obj : null;
    } catch (e) {
      return null;
    }
  }

  function syncToWarRoomProfile(name, role) {
    try {
      const existing = readWarRoomProfile() || {
        clientId: "usr_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
        name: name,
        role: role || "s3",
        roomCode: "21ID-SYN9",
        joined: false
      };
      existing.name = name;
      if (role) existing.role = role;
      localStorage.setItem(WARROOM_PROFILE_KEY, JSON.stringify(existing));
    } catch (e) {}
  }

  function getUserIdentity() {
    if (memoryIdentity && memoryIdentity.name) return memoryIdentity;

    // 1. Check dedicated identity store
    try {
      const raw = localStorage.getItem(IDENTITY_KEY) || sessionStorage.getItem(IDENTITY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const nm = cleanName(parsed && parsed.name);
        if (nm && nm !== DEFAULT_WARROOM_NAME) {
          memoryIdentity = { name: nm, role: String(parsed.role || ""), updatedAt: parsed.updatedAt || Date.now() };
          // Keep War Room profile in sync if still default
          const wr = readWarRoomProfile();
          if (!wr || !cleanName(wr.name) || cleanName(wr.name) === DEFAULT_WARROOM_NAME) {
            syncToWarRoomProfile(nm, memoryIdentity.role);
          }
          return memoryIdentity;
        }
      }
    } catch (e) {}

    // 2. Fallback: migrate existing War Room profile name if already customized
    const wr = readWarRoomProfile();
    if (wr) {
      const wrName = cleanName(wr.name);
      if (wrName && wrName !== DEFAULT_WARROOM_NAME) {
        const migrated = { name: wrName, role: String(wr.role || ""), updatedAt: Date.now() };
        try {
          localStorage.setItem(IDENTITY_KEY, JSON.stringify(migrated));
        } catch (e) {}
        memoryIdentity = migrated;
        return migrated;
      }
    }

    return null;
  }

  function setUserIdentity(name, role) {
    const nm = cleanName(name);
    if (!nm) return null;
    const rl = String(role || "").trim().slice(0, 20);
    const idObj = { name: nm, role: rl, updatedAt: Date.now() };
    memoryIdentity = idObj;
    try {
      localStorage.setItem(IDENTITY_KEY, JSON.stringify(idObj));
    } catch (e) {
      try { sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(idObj)); } catch (e2) {}
    }
    syncToWarRoomProfile(nm, rl);
    return idObj;
  }

  // Write-only REST helper using ?print=silent (compatible with .read: admin-only rules)
  function fbWrite(path, method, bodyObj) {
    if (isExcludedDevice()) return Promise.resolve(null);
    try {
      const sep = path.indexOf("?") === -1 ? "?" : "&";
      const url = ANALYTICS_BASE + path + sep + "print=silent";
      const opts = {
        method: method || "PATCH",
        headers: { "Content-Type": "application/json" },
        keepalive: true
      };
      if (bodyObj !== undefined) opts.body = JSON.stringify(bodyObj);
      return fetch(url, opts).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.status === 204 ? null : r.json().catch(function () { return null; });
      });
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /* ------------------------------------------------------------------------
   * 2. TELEMETRY WRITERS (Includes userName + userRole)
   * ------------------------------------------------------------------------ */
  const INC = { ".sv": { increment: 1 } };
  const NOW = { ".sv": "timestamp" };

  let lastTrackedRoom = "";
  let lastTrackedRoomTs = 0;

  function trackPageView() {
    if (isExcludedDevice()) return;
    const pageKey = safeKey(getPageKey());
    if (pageKey === "admin") return;

    const dateKey = getBangkokDateStr();
    const device = detectDevice();
    const vid = getVisitorId();
    const ident = getUserIdentity();
    const userName = ident ? ident.name : "";
    const userRole = ident ? ident.role : "";
    const meta = PAGE_META[pageKey] || { label: document.title || pageKey, group: "OTHER" };
    const host = (window.location.hostname || "local").slice(0, 40);

    fbWrite("/summary.json", "PATCH", {
      totalViews: INC,
      lastActive: NOW
    }).catch(function () {});

    fbWrite("/pages/" + pageKey + ".json", "PATCH", {
      views: INC,
      label: meta.label,
      group: meta.group,
      lastActive: NOW
    }).catch(function () {});

    fbWrite("/daily/" + dateKey + ".json", "PATCH", {
      views: INC
    }).catch(function () {});

    fbWrite("/daily/" + dateKey + "/pages.json", "PATCH", (function () {
      const o = {};
      o[pageKey] = INC;
      return o;
    })()).catch(function () {});

    fbWrite("/devices.json", "PATCH", (function () {
      const o = {};
      o[device] = INC;
      return o;
    })()).catch(function () {});

    const visitorPatch = {
      visits: INC,
      lastPage: pageKey,
      device: device,
      lastSeen: NOW
    };
    if (userName) visitorPatch.userName = userName;
    if (userRole) visitorPatch.userRole = userRole;
    fbWrite("/visitors/" + vid + ".json", "PATCH", visitorPatch).catch(function () {});

    const recentPayload = {
      type: "view",
      page: pageKey,
      detail: meta.label,
      device: device,
      host: host,
      vid: vid.slice(0, 28),
      ts: NOW
    };
    if (userName) recentPayload.userName = userName;
    if (userRole) recentPayload.userRole = userRole;
    fbWrite("/recent.json", "POST", recentPayload).catch(function () {});
  }

  function trackWarRoom(roomKey, stepNum) {
    if (isExcludedDevice()) return;
    const cleanRoom = safeKey(roomKey || "hub");
    const nowMs = Date.now();
    if (cleanRoom === lastTrackedRoom && (nowMs - lastTrackedRoomTs) < 8000) return;
    lastTrackedRoom = cleanRoom;
    lastTrackedRoomTs = nowMs;

    const ident = getUserIdentity();
    const userName = ident ? ident.name : "";

    fbWrite("/warroom/rooms/" + cleanRoom + ".json", "PATCH", {
      opens: INC,
      label: ROOM_LABELS[cleanRoom] || cleanRoom,
      lastActive: NOW
    }).catch(function () {});

    if (cleanRoom !== "hub") {
      const recentPayload = {
        type: "warroom",
        page: "ops-hub",
        detail: (ROOM_LABELS[cleanRoom] || cleanRoom) + (stepNum !== undefined && stepNum !== null ? (" • Step " + stepNum) : ""),
        device: detectDevice(),
        host: (window.location.hostname || "local").slice(0, 40),
        vid: getVisitorId().slice(0, 28),
        ts: NOW
      };
      if (userName) recentPayload.userName = userName;
      fbWrite("/recent.json", "POST", recentPayload).catch(function () {});
    }
  }

  function trackEvent(eventKey, extraDetail) {
    if (isExcludedDevice()) return;
    const cleanEv = safeKey(eventKey);
    const ident = getUserIdentity();
    const userName = ident ? ident.name : "";

    fbWrite("/events/" + cleanEv + ".json", "PATCH", {
      count: INC,
      label: EVENT_LABELS[cleanEv] || cleanEv,
      lastActive: NOW
    }).catch(function () {});

    const recentPayload = {
      type: "event",
      page: safeKey(getPageKey()),
      detail: (EVENT_LABELS[cleanEv] || cleanEv) + (extraDetail ? (" — " + String(extraDetail).slice(0, 60)) : ""),
      device: detectDevice(),
      host: (window.location.hostname || "local").slice(0, 40),
      vid: getVisitorId().slice(0, 28),
      ts: NOW
    };
    if (userName) recentPayload.userName = userName;
    fbWrite("/recent.json", "POST", recentPayload).catch(function () {});
  }

  /* ------------------------------------------------------------------------
   * 3. MANDATORY ONE-TIME CHECK-IN MODAL (Luxury Cavalry Military Edition)
   * ------------------------------------------------------------------------ */
  function showOneTimeCheckinModal(onComplete) {
    if (document.getElementById("staffOsCheckinOverlay")) return;

    const style = document.createElement("style");
    style.id = "staffOsCheckinStyle";
    style.textContent = [
      "#staffOsCheckinOverlay{position:fixed;inset:0;z-index:999999;background:rgba(4,12,9,0.84);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);display:flex;align-items:center;justify-content:center;padding:18px;font-family:'Sarabun',system-ui,-apple-system,sans-serif;animation:soFadeIn .22s ease;}",
      "@keyframes soFadeIn{from{opacity:0}to{opacity:1}}",
      "#staffOsCheckinCard{width:min(450px,100%);background:linear-gradient(165deg,#102820 0%,#0b1914 55%,#0a141d 100%);border:1px solid rgba(212,175,55,0.62);border-top:3.5px solid #d4af37;border-radius:18px;padding:26px 24px 22px;color:#f1f5f9;box-shadow:0 28px 80px rgba(0,0,0,0.75);}",
      ".so-ci-head{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:8px;}",
      ".so-ci-brand{font-family:'Montserrat','Prompt',sans-serif;font-weight:800;font-size:20px;letter-spacing:.08em;color:#fff;}",
      ".so-ci-brand span{color:#f3d98b;}",
      ".so-ci-title{margin:0 0 6px;text-align:center;font-family:'Prompt',sans-serif;font-size:18px;font-weight:700;color:#f3d98b;}",
      ".so-ci-desc{margin:0 0 18px;text-align:center;font-size:13.5px;color:#cbd5e1;line-height:1.5;}",
      ".so-ci-field{margin-bottom:13px;}",
      ".so-ci-field label{display:block;font-size:13px;font-weight:600;color:#e2e8f0;margin-bottom:5px;}",
      ".so-ci-field label .req{color:#fbbf24;}",
      ".so-ci-input,.so-ci-select{width:100%;box-sizing:border-box;padding:11px 13px;border-radius:10px;border:1px solid rgba(212,175,55,0.38);background:rgba(5,13,10,0.78);color:#ffffff;font-size:15px;font-family:inherit;outline:none;transition:border-color .16s,box-shadow .16s;}",
      ".so-ci-input:focus,.so-ci-select:focus{border-color:#f3d98b;box-shadow:0 0 0 3px rgba(212,175,55,0.2);}",
      ".so-ci-err{display:none;margin:0 0 10px;padding:8px 11px;border-radius:8px;background:rgba(239,68,68,0.16);border:1px solid rgba(248,113,113,0.45);color:#fecaca;font-size:12.5px;}",
      ".so-ci-btn{width:100%;padding:12px 16px;margin-top:4px;border-radius:10px;border:1px solid rgba(243,217,139,0.8);background:linear-gradient(135deg,#d4af37 0%,#9e7614 100%);color:#091410;font-family:'Prompt',sans-serif;font-size:15.5px;font-weight:700;cursor:pointer;transition:filter .15s,transform .12s;}",
      ".so-ci-btn:hover{filter:brightness(1.07);transform:translateY(-1px);}",
      ".so-ci-note{margin-top:12px;text-align:center;font-size:12px;color:#94a3b8;}"
    ].join("\n");
    document.head.appendChild(style);

    const overlay = document.createElement("div");
    overlay.id = "staffOsCheckinOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "soCiTitle");

    overlay.innerHTML =
      '<div id="staffOsCheckinCard">' +
        '<div class="so-ci-head">' +
          '<svg width="34" height="22" viewBox="0 0 160 104" aria-hidden="true">' +
            '<g fill="none" stroke="#f3d98b" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M22 86 C54 64, 96 42, 142 18"/>' +
              '<path d="M138 86 C106 64, 64 42, 18 18"/>' +
              '<path d="M16 74 L34 92"/><path d="M144 74 L126 92"/>' +
              '<circle cx="80" cy="52" r="7" fill="#d4af37" stroke="#0d1f19" stroke-width="2.5"/>' +
            '</g>' +
          '</svg>' +
          '<div class="so-ci-brand">STAFF <span>OS</span></div>' +
        '</div>' +
        '<h2 id="soCiTitle" class="so-ci-title">🎖️ ลงทะเบียนเข้าใช้งานระบบ</h2>' +
        '<p class="so-ci-desc">กรุณาระบุ <strong>ยศ–ชื่อ หรือ ชื่อเล่น</strong> ครั้งเดียว เพื่อเข้าศึกษาคลังตำราและเชื่อมชื่อเข้าห้องฝึก <strong>WAR ROOM</strong> อัตโนมัติ</p>' +
        '<form id="soCiForm" novalidate>' +
          '<div class="so-ci-field">' +
            '<label for="soCiName">ยศ – ชื่อ / ชื่อเล่น <span class="req">*</span></label>' +
            '<input id="soCiName" class="so-ci-input" type="text" maxlength="48" placeholder="เช่น พ.ต.สมชาย / ต้น" required autocomplete="name" />' +
          '</div>' +
          '<div class="so-ci-field">' +
            '<label for="soCiRole">ตำแหน่งหลักใน บก. (ถ้ามี)</label>' +
            '<select id="soCiRole" class="so-ci-select">' +
              '<option value="">— ไม่ระบุ / อ่านทบทวนทั่วไป —</option>' +
              '<option value="cmd">ผบ. / เสธ. (+ Step 0 ADM)</option>' +
              '<option value="s1">สธ.1 กำลังพล</option>' +
              '<option value="s2">สธ.2 การข่าว &amp; IPB</option>' +
              '<option value="s3">สธ.3 ยุทธการ</option>' +
              '<option value="s4">สธ.4 ส่งกำลังบำรุง</option>' +
              '<option value="s5">สธ.5 กิจการพลเรือน</option>' +
              '<option value="special">ฝอ.พิเศษ (ป. / ปภอ. / ช. / ส.)</option>' +
            '</select>' +
          '</div>' +
          '<div id="soCiErr" class="so-ci-err"></div>' +
          '<button type="submit" class="so-ci-btn">เข้าสู่ระบบ STAFF OS →</button>' +
        '</form>' +
        '<div class="so-ci-note">บันทึกเฉพาะในเครื่องนี้ครั้งเดียว • ไม่ต้องกรอกซ้ำในครั้งถัดไป</div>' +
      '</div>';

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.appendChild(overlay);

    const nameInput = document.getElementById("soCiName");
    const roleSelect = document.getElementById("soCiRole");
    const errBox = document.getElementById("soCiErr");
    const form = document.getElementById("soCiForm");

    setTimeout(function () {
      try { nameInput.focus(); } catch (e) {}
    }, 60);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      const val = cleanName(nameInput.value);
      if (val.length < 2) {
        errBox.textContent = "กรุณากรอก ยศ–ชื่อ หรือ ชื่อเล่น อย่างน้อย 2 ตัวอักษรครับ";
        errBox.style.display = "block";
        nameInput.focus();
        return;
      }
      const roleVal = roleSelect.value || "";
      const saved = setUserIdentity(val, roleVal);
      document.body.style.overflow = prevOverflow;
      overlay.remove();
      style.remove();
      if (typeof onComplete === "function") onComplete(saved);
    });
  }

  /* ------------------------------------------------------------------------
   * 4. PASSIVE INTERACTION LISTENERS & WAR ROOM PROFILE SYNC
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

    // Watch if user updates their name inside War Room (ops-hub.html)
    window.addEventListener("storage", function (ev) {
      if (ev.key === WARROOM_PROFILE_KEY && ev.newValue) {
        try {
          const p = JSON.parse(ev.newValue);
          const nm = cleanName(p && p.name);
          if (nm && nm !== DEFAULT_WARROOM_NAME) {
            const cur = getUserIdentity();
            if (!cur || cur.name !== nm || cur.role !== (p.role || "")) {
              setUserIdentity(nm, p.role || "");
              fbWrite("/visitors/" + getVisitorId() + ".json", "PATCH", {
                userName: nm,
                userRole: String(p.role || ""),
                lastSeen: NOW
              }).catch(function () {});
            }
          }
        } catch (e) {}
      }
    });
  }

  /* ------------------------------------------------------------------------
   * 5. BOOTSTRAP
   * ------------------------------------------------------------------------ */
  function startTrackingOnce() {
    if (initialPageTracked) return;
    initialPageTracked = true;
    trackPageView();
    bindPassiveTrackers();
  }

  function init() {
    const pageKey = safeKey(getPageKey());
    if (pageKey === "admin") return;

    const existing = getUserIdentity();
    if (existing || isExcludedDevice()) {
      startTrackingOnce();
    } else {
      showOneTimeCheckinModal(function (saved) {
        startTrackingOnce();
        if (saved && saved.name) {
          trackEvent("user_checkin", saved.name + (saved.role ? (" (" + saved.role.toUpperCase() + ")") : ""));
        }
      });
    }
  }

  global.StaffAnalytics = {
    version: "4.5.1-identity",
    getUserIdentity: getUserIdentity,
    setUserIdentity: setUserIdentity,
    trackPageView: trackPageView,
    trackWarRoom: trackWarRoom,
    trackEvent: trackEvent
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
