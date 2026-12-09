/* ============================================================================
 * Staff OS — Silent Usage Telemetry Tracker (staff-analytics.js)
 * Version: 4.5.0-tracker (Zero-UI, Write-Only Firebase RTDB REST Telemetry)
 * Backend: Firebase Realtime Database (/analytics node — Public Write / Admin Read Only)
 * Admin Console: Dedicated standalone admin.html (Protected by Firebase Auth)
 * ============================================================================ */

(function (global) {
  "use strict";

  const DB_URL = "https://staff-os-mdmp-default-rtdb.asia-southeast1.firebasedatabase.app";
  const ANALYTICS_BASE = DB_URL + "/analytics";
  const VISITOR_KEY = "staff_os_analytics_vid_v1";
  const EXCLUDE_KEY = "staff_os_exclude_analytics";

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
    "export_opord": "ดาวน์โหลด OPORD (.doc)",
    "export_binder": "ดาวน์โหลดแฟ้มงานห้อง ฝอ. (.doc)",
    "room_join": "เข้าร่วมห้องฝึก War Room",
    "ai_search": "ค้นหา / ถาม AI วิเคราะห์สด",
    "glossary_drawer": "เปิดปุ่มลอยคำศัพท์ด่วน",
    "lightbox_zoom": "ขยายดูภาพสไลด์ผลผลิตจริง"
  };

  /* ------------------------------------------------------------------------
   * 1. HELPERS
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
   * 2. TELEMETRY WRITERS (Fail-silent, Non-blocking, Write-only)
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

    fbWrite("/visitors/" + vid + ".json", "PATCH", {
      visits: INC,
      lastPage: pageKey,
      device: device,
      lastSeen: NOW
    }).catch(function () {});

    fbWrite("/recent.json", "POST", {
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
    if (isExcludedDevice()) return;
    const cleanRoom = safeKey(roomKey || "hub");
    const nowMs = Date.now();
    if (cleanRoom === lastTrackedRoom && (nowMs - lastTrackedRoomTs) < 8000) return;
    lastTrackedRoom = cleanRoom;
    lastTrackedRoomTs = nowMs;

    fbWrite("/warroom/rooms/" + cleanRoom + ".json", "PATCH", {
      opens: INC,
      label: ROOM_LABELS[cleanRoom] || cleanRoom,
      lastActive: NOW
    }).catch(function () {});

    if (cleanRoom !== "hub") {
      fbWrite("/recent.json", "POST", {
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
    if (isExcludedDevice()) return;
    const cleanEv = safeKey(eventKey);
    fbWrite("/events/" + cleanEv + ".json", "PATCH", {
      count: INC,
      label: EVENT_LABELS[cleanEv] || cleanEv,
      lastActive: NOW
    }).catch(function () {});

    fbWrite("/recent.json", "POST", {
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
   * 4. BOOTSTRAP (Silent Tracker — No Public UI / No Shortcuts / No Buttons)
   * ------------------------------------------------------------------------ */
  function init() {
    trackPageView();
    bindPassiveTrackers();
  }

  global.StaffAnalytics = {
    version: "4.5.0-tracker",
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
