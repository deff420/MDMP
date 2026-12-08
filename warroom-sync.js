/* ============================================================================
 * Staff OS — WAR ROOM Phase 2B Real-Time Sync Engine (warroom-sync.js)
 * Architecture: Option A (Unified 7-Room ops-hub.html + Legacy Manuals)
 * Backend: Firebase Realtime Database (Spark Plan Free — No Auto-Pause)
 * Fallback: Hybrid Offline-First (LocalStorage + BroadcastChannel Multi-Tab + JSON)
 * Features: Zero-Friction Room Join, Online Presence, 4-Digit Commander PIN,
 *           Live Activity Feed, Cloud/Local Archive, Shareable Invite Links
 * Standard: Staff OS Luxury Cavalry Military Edition v4.2.1 Final
 * ============================================================================ */

(function (global) {
  "use strict";

  /* --------------------------------------------------------------------------
   * 1. FIREBASE CONFIG SLOT (แปะคีย์ตรงนี้ 1 ครั้ง เพื่อให้เพื่อนทุกคนใช้ฟรีอัตโนมัติบน GitHub Pages)
   *    หรือตั้งค่าผ่านปุ่ม "☁️ ตั้งค่า Firebase" บนหน้าเว็บ ops-hub.html ก็ได้เช่นกัน
   * -------------------------------------------------------------------------- */
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyAujBPdDCUqSU5ZF_2cvYjYXtPkTRp_TZE",
    authDomain: "staff-os-mdmp.firebaseapp.com",
    databaseURL: "https://staff-os-mdmp-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "staff-os-mdmp",
    storageBucket: "staff-os-mdmp.firebasestorage.app",
    messagingSenderId: "580759585341",
    appId: "1:580759585341:web:e5dc46b542a460d2ad6054"
  };

  const CFG_STORAGE_KEY = "staff_os_firebase_cfg_v2b";
  const PROFILE_STORAGE_KEY = "staff_os_warroom_profile_v2b";
  const ARCHIVE_STORAGE_KEY = "staff_os_warroom_archives_v2b";
  const STATE_PREFIX = "staff_os_warroom_2b_room::";
  const LEGACY_STATE_KEY = "staff_os_warroom_2b_live_v2";
  const CHANNEL_NAME = "staff_os_warroom_sync_v2b";
  const DEFAULT_CMD_PIN = "2121";

  const FIREBASE_SDK_APP = "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js";
  const FIREBASE_SDK_DB = "https://www.gstatic.com/firebasejs/10.14.1/firebase-database-compat.js";

  /* --------------------------------------------------------------------------
   * 2. INTERNAL RUNTIME STATE
   * -------------------------------------------------------------------------- */
  let fbApp = null;
  let fbDb = null;
  let stateRef = null;
  let presenceRef = null;
  let myPresenceRef = null;
  let activityRef = null;
  let archivesRef = null;
  let metaRef = null;
  let connectedRef = null;

  let bc = null;
  let mode = "local"; // "local" | "connecting" | "cloud" | "error"
  let statusDetail = "โหมดออฟไลน์ / ซิงก์หลายแท็บอัตโนมัติ";
  let lastError = "";
  let pushTimer = null;
  let localRev = 0;
  let roomPin = DEFAULT_CMD_PIN;
  let pinUnlocked = false;

  let onlineMembers = {};
  let activityLog = [];
  let cloudArchives = [];

  const listeners = {
    remoteState: [],
    status: [],
    presence: [],
    activity: [],
    archives: [],
    pin: []
  };

  /* --------------------------------------------------------------------------
   * 3. HELPERS & UTILITIES
   * -------------------------------------------------------------------------- */
  function genId(prefix) {
    return (prefix || "id") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function sanitizeRoomCode(code) {
    const clean = String(code || "21ID-SYN9")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 24);
    return clean || "21ID-SYN9";
  }

  function hashPin(pin) {
    const s = "STAFFOS_PIN::" + String(pin || "").trim();
    let h = 5381;
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h) ^ s.charCodeAt(i);
    }
    return "h" + (h >>> 0).toString(16);
  }

  function emit(eventName, payload) {
    (listeners[eventName] || []).forEach(fn => {
      try { fn(payload); } catch (err) { console.warn("[WarRoomSync] listener error:", err); }
    });
  }

  function setStatus(newMode, detail, errText) {
    mode = newMode;
    statusDetail = detail || statusDetail;
    lastError = errText || "";
    emit("status", getStatus());
  }

  function getStatus() {
    return {
      mode,
      detail: statusDetail,
      error: lastError,
      roomCode: profile.roomCode,
      onlineCount: Object.keys(onlineMembers).length || 1,
      hasFirebaseConfig: isConfigValid(getActiveFirebaseConfig()),
      pinUnlocked
    };
  }

  /* --------------------------------------------------------------------------
   * 4. USER PROFILE & FIREBASE CONFIG STORAGE
   * -------------------------------------------------------------------------- */
  function loadProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === "object") {
          return {
            clientId: p.clientId || genId("usr"),
            name: String(p.name || "นายทหารฝึก ฝอ.").trim(),
            role: p.role || "s3",
            roomCode: sanitizeRoomCode(p.roomCode || "21ID-SYN9"),
            joined: Boolean(p.joined)
          };
        }
      }
    } catch (e) {}
    return {
      clientId: genId("usr"),
      name: "นายทหารฝึก ฝอ.",
      role: "s3",
      roomCode: "21ID-SYN9",
      joined: false
    };
  }

  let profile = loadProfile();

  function saveProfile(patch) {
    profile = Object.assign({}, profile, patch || {});
    profile.roomCode = sanitizeRoomCode(profile.roomCode);
    if (!profile.name || !profile.name.trim()) profile.name = "นายทหารฝึก ฝอ.";
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } catch (e) {}
    updatePresence();
    emit("status", getStatus());
    return profile;
  }

  function getSavedFirebaseConfig() {
    try {
      const raw = localStorage.getItem(CFG_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  }

  function isConfigValid(cfg) {
    if (!cfg || typeof cfg !== "object") return false;
    const url = String(cfg.databaseURL || "").trim();
    return /^https:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)\/?$/i.test(url);
  }

  function getActiveFirebaseConfig() {
    const saved = getSavedFirebaseConfig();
    if (isConfigValid(saved)) return saved;
    if (isConfigValid(DEFAULT_FIREBASE_CONFIG)) return DEFAULT_FIREBASE_CONFIG;
    return saved || DEFAULT_FIREBASE_CONFIG;
  }

  function parseFirebaseConfigInput(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    // Allow pasting direct databaseURL only
    if (/^https:\/\/.+\.(firebaseio\.com|firebasedatabase\.app)\/?$/i.test(raw)) {
      return { databaseURL: raw.replace(/\/+$/, "") };
    }
    // Try strict JSON first
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") return obj;
    } catch (e) {}
    // Allow pasting JS object snippet from Firebase Console (const firebaseConfig = { ... };)
    const keys = ["apiKey", "authDomain", "databaseURL", "projectId", "storageBucket", "messagingSenderId", "appId"];
    const extracted = {};
    let found = 0;
    keys.forEach(k => {
      const re = new RegExp(k + "\\s*:\\s*['\"]([^'\"]+)['\"]");
      const m = raw.match(re);
      if (m && m[1]) {
        extracted[k] = m[1].trim();
        found++;
      }
    });
    return found > 0 ? extracted : null;
  }

  function saveFirebaseConfig(cfgObj) {
    if (!cfgObj || !isConfigValid(cfgObj)) {
      throw new Error("กรุณาระบุ databaseURL ของ Firebase Realtime Database ให้ถูกต้อง (ลงท้ายด้วย .firebasedatabase.app หรือ .firebaseio.com)");
    }
    const clean = {
      apiKey: String(cfgObj.apiKey || "").trim(),
      authDomain: String(cfgObj.authDomain || "").trim(),
      databaseURL: String(cfgObj.databaseURL || "").trim().replace(/\/+$/, ""),
      projectId: String(cfgObj.projectId || "").trim(),
      storageBucket: String(cfgObj.storageBucket || "").trim(),
      messagingSenderId: String(cfgObj.messagingSenderId || "").trim(),
      appId: String(cfgObj.appId || "").trim()
    };
    try {
      localStorage.setItem(CFG_STORAGE_KEY, JSON.stringify(clean));
    } catch (e) {}
    return connectRoom(profile.roomCode);
  }

  function clearFirebaseConfig() {
    try { localStorage.removeItem(CFG_STORAGE_KEY); } catch (e) {}
    detachFirebaseListeners();
    setStatus("local", "สลับกลับโหมดออฟไลน์ (Local + Multi-Tab Sync)");
    refreshLocalPresence();
  }

  /* --------------------------------------------------------------------------
   * 5. LOCAL STORAGE & MULTI-TAB BROADCAST CHANNEL (OFFLINE-FIRST)
   * -------------------------------------------------------------------------- */
  function getLocalStateKey(roomCode) {
    return STATE_PREFIX + sanitizeRoomCode(roomCode || profile.roomCode);
  }

  function loadLocalState(roomCode) {
    const code = sanitizeRoomCode(roomCode || profile.roomCode);
    try {
      const raw = localStorage.getItem(getLocalStateKey(code));
      if (raw) return JSON.parse(raw);
      // Migrate legacy state on default room if present
      if (code === "21ID-SYN9") {
        const leg = localStorage.getItem(LEGACY_STATE_KEY);
        if (leg) return JSON.parse(leg);
      }
    } catch (e) {}
    return null;
  }

  function saveLocalState(snapshot, roomCode) {
    const code = sanitizeRoomCode(roomCode || profile.roomCode);
    try {
      localStorage.setItem(getLocalStateKey(code), JSON.stringify(snapshot));
      if (code === "21ID-SYN9") {
        localStorage.setItem(LEGACY_STATE_KEY, JSON.stringify(snapshot));
      }
    } catch (e) {
      console.warn("[WarRoomSync] localStorage save error:", e);
    }
  }

  function initLocalMultiTabSync() {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(CHANNEL_NAME);
        bc.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || msg.clientId === profile.clientId) return;
          if (msg.roomCode !== profile.roomCode) return;
          if (msg.type === "state" && msg.payload) {
            emit("remoteState", { state: msg.payload, actor: msg.actor, via: "local-tab" });
          } else if (msg.type === "presence_ping") {
            onlineMembers[msg.clientId] = msg.member;
            emit("presence", getOnlineList());
          } else if (msg.type === "activity" && msg.entry) {
            pushLocalActivityEntry(msg.entry, false);
          }
        };
      } catch (e) { bc = null; }
    }

    window.addEventListener("storage", (ev) => {
      if (ev.key === getLocalStateKey(profile.roomCode) && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (parsed && parsed._lastClientId !== profile.clientId) {
            emit("remoteState", { state: parsed, actor: parsed._lastActor || "เพื่อนร่วม บก.", via: "storage" });
          }
        } catch (e) {}
      } else if (ev.key === ARCHIVE_STORAGE_KEY) {
        emit("archives", getArchives());
      }
    });
  }

  function refreshLocalPresence() {
    onlineMembers = {};
    onlineMembers[profile.clientId] = {
      clientId: profile.clientId,
      name: profile.name,
      role: profile.role,
      view: currentPresenceView,
      step: currentPresenceStep,
      ts: Date.now()
    };
    emit("presence", getOnlineList());
  }

  /* --------------------------------------------------------------------------
   * 6. DYNAMIC FIREBASE SDK LOADER & REAL-TIME LISTENERS
   * -------------------------------------------------------------------------- */
  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === "1") return resolve();
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", () => reject(new Error("โหลดสคริปต์ไม่สำเร็จ: " + src)));
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => { s.dataset.loaded = "1"; resolve(); };
      s.onerror = () => reject(new Error("ไม่สามารถโหลด Firebase SDK ได้ (ตรวจสอบอินเทอร์เน็ต)"));
      document.head.appendChild(s);
    });
  }

  async function ensureFirebaseReady(cfg) {
    if (!global.firebase || !global.firebase.apps) {
      await loadScriptOnce(FIREBASE_SDK_APP);
    }
    if (!global.firebase || typeof global.firebase.database !== "function") {
      await loadScriptOnce(FIREBASE_SDK_DB);
    }
    const appName = "staffOsWarRoom2B";
    const existing = global.firebase.apps.find(a => a.name === appName);
    if (existing) {
      if (existing.options && existing.options.databaseURL === cfg.databaseURL) {
        fbApp = existing;
      } else {
        await existing.delete();
        fbApp = global.firebase.initializeApp(cfg, appName);
      }
    } else {
      fbApp = global.firebase.initializeApp(cfg, appName);
    }
    fbDb = fbApp.database();
    return fbDb;
  }

  function detachFirebaseListeners() {
    try {
      if (myPresenceRef) myPresenceRef.remove().catch(() => {});
      if (stateRef) stateRef.off();
      if (presenceRef) presenceRef.off();
      if (activityRef) activityRef.off();
      if (archivesRef) archivesRef.off();
      if (metaRef) metaRef.off();
      if (connectedRef) connectedRef.off();
    } catch (e) {}
    stateRef = presenceRef = myPresenceRef = activityRef = archivesRef = metaRef = connectedRef = null;
  }

  let currentPresenceView = "hub";
  let currentPresenceStep = 2;

  function updatePresence(view, step) {
    if (view !== undefined) currentPresenceView = view;
    if (step !== undefined) currentPresenceStep = step;
    const memberObj = {
      clientId: profile.clientId,
      name: profile.name,
      role: profile.role,
      view: currentPresenceView,
      step: currentPresenceStep,
      ts: Date.now()
    };
    onlineMembers[profile.clientId] = memberObj;
    emit("presence", getOnlineList());

    if (mode === "cloud" && myPresenceRef) {
      myPresenceRef.set(memberObj).catch(() => {});
    } else if (bc) {
      try {
        bc.postMessage({
          type: "presence_ping",
          clientId: profile.clientId,
          roomCode: profile.roomCode,
          member: memberObj
        });
      } catch (e) {}
    }
  }

  function getOnlineList() {
    const now = Date.now();
    return Object.values(onlineMembers)
      .filter(m => m && (m.clientId === profile.clientId || (now - (m.ts || 0)) < 1000 * 60 * 60 * 6))
      .sort((a, b) => (a.clientId === profile.clientId ? -1 : b.clientId === profile.clientId ? 1 : (b.ts || 0) - (a.ts || 0)));
  }

  async function connectRoom(roomCode, options) {
    const cleanCode = sanitizeRoomCode(roomCode || profile.roomCode);
    const roomChanged = cleanCode !== profile.roomCode;
    profile.roomCode = cleanCode;
    try { localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile)); } catch (e) {}

    detachFirebaseListeners();
    onlineMembers = {};
    activityLog = [];
    cloudArchives = [];
    roomPin = DEFAULT_CMD_PIN;
    if (roomChanged) pinUnlocked = false;

    const cfg = getActiveFirebaseConfig();
    if (!isConfigValid(cfg)) {
      setStatus("local", "โหมดออฟไลน์ / ซิงก์หลายแท็บ (ยังไม่ใส่คีย์ Firebase)");
      refreshLocalPresence();
      emit("archives", getArchives());
      emit("activity", activityLog);
      return { mode: "local", roomCode: cleanCode };
    }

    setStatus("connecting", "กำลังเชื่อมต่อ Firebase Realtime Database...");
    try {
      await ensureFirebaseReady(cfg);
      const basePath = "warroom/" + cleanCode;
      stateRef = fbDb.ref(basePath + "/state");
      presenceRef = fbDb.ref(basePath + "/presence");
      myPresenceRef = presenceRef.child(profile.clientId);
      activityRef = fbDb.ref(basePath + "/activity");
      archivesRef = fbDb.ref(basePath + "/archives");
      metaRef = fbDb.ref(basePath + "/meta");
      connectedRef = fbDb.ref(".info/connected");

      connectedRef.on("value", (snap) => {
        const isConn = Boolean(snap.val());
        if (isConn) {
          setStatus("cloud", "ออนไลน์เรียลไทม์ (Firebase Live)");
          const myObj = {
            clientId: profile.clientId,
            name: profile.name,
            role: profile.role,
            view: currentPresenceView,
            step: currentPresenceStep,
            ts: Date.now()
          };
          myPresenceRef.onDisconnect().remove().catch(() => {});
          myPresenceRef.set(myObj).catch(() => {});
        } else {
          setStatus("local", "ขาดการเชื่อมต่อชั่วคราว — บันทึกในเครื่องอัตโนมัติ");
        }
      });

      // Room meta (Commander PIN hash)
      metaRef.on("value", (snap) => {
        const meta = snap.val();
        if (meta && meta.pinHash) {
          roomPin = meta.pinHash;
          emit("pin", { hasCustomPin: true, pinUnlocked });
        }
      });

      // Live Room State
      stateRef.on("value", (snap) => {
        const remote = snap.val();
        if (!remote) return;
        if (remote._lastClientId === profile.clientId && (remote._rev || 0) <= localRev) return;
        localRev = Math.max(localRev, Number(remote._rev || 0));
        saveLocalState(remote, cleanCode);
        emit("remoteState", {
          state: remote,
          actor: remote._lastActor || "เพื่อนร่วม บก.",
          via: "firebase"
        });
      }, (err) => {
        setStatus("error", "Firebase Rules ไม่อนุญาตให้อ่าน/เขียน — สลับใช้โหมด Local", err.message || String(err));
      });

      // Presence
      presenceRef.on("value", (snap) => {
        const raw = snap.val() || {};
        onlineMembers = raw;
        if (!onlineMembers[profile.clientId]) {
          onlineMembers[profile.clientId] = {
            clientId: profile.clientId,
            name: profile.name,
            role: profile.role,
            view: currentPresenceView,
            step: currentPresenceStep,
            ts: Date.now()
          };
        }
        emit("presence", getOnlineList());
        emit("status", getStatus());
      });

      // Activity Feed (Last 25 events)
      activityRef.limitToLast(25).on("value", (snap) => {
        const raw = snap.val() || {};
        activityLog = Object.values(raw).sort((a, b) => (b.ts || 0) - (a.ts || 0));
        emit("activity", activityLog);
      });

      // Cloud Archives
      archivesRef.on("value", (snap) => {
        const raw = snap.val() || {};
        cloudArchives = Object.keys(raw).map(id => Object.assign({ id, source: "cloud" }, raw[id]))
          .sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
        emit("archives", getArchives());
      });

      return { mode: "cloud", roomCode: cleanCode };
    } catch (err) {
      console.warn("[WarRoomSync] Firebase connect failed:", err);
      setStatus("local", "เชื่อมต่อ Cloud ไม่สำเร็จ — ใช้โหมดออฟไลน์อัตโนมัติ", err.message || String(err));
      refreshLocalPresence();
      return { mode: "local", roomCode: cleanCode, error: err.message };
    }
  }

  /* --------------------------------------------------------------------------
   * 7. PUSH STATE & ACTIVITY FEED
   * -------------------------------------------------------------------------- */
  function pushState(snapshot, activityText, immediate) {
    const cleanSnap = Object.assign({}, snapshot, {
      roomCode: profile.roomCode,
      _lastClientId: profile.clientId,
      _lastActor: profile.name,
      _lastRole: profile.role,
      _rev: ++localRev,
      _updatedAt: Date.now()
    });

    // Always persist locally immediately (Offline-First guarantee)
    saveLocalState(cleanSnap, profile.roomCode);

    // Broadcast to sibling browser tabs immediately
    if (bc) {
      try {
        bc.postMessage({
          type: "state",
          clientId: profile.clientId,
          roomCode: profile.roomCode,
          actor: profile.name,
          payload: cleanSnap
        });
      } catch (e) {}
    }

    if (activityText) {
      logActivity(activityText);
    }

    if (mode !== "cloud" || !stateRef) return;

    const doPush = () => {
      stateRef.set(cleanSnap).catch((err) => {
        console.warn("[WarRoomSync] Firebase write failed:", err);
        setStatus("error", "บันทึก Cloud ไม่สำเร็จ (ข้อมูลยังเซฟในเครื่องครบถ้วน)", err.message || "");
      });
    };

    clearTimeout(pushTimer);
    if (immediate) doPush();
    else pushTimer = setTimeout(doPush, 320);
  }

  function pushLocalActivityEntry(entry, broadcast) {
    activityLog.unshift(entry);
    if (activityLog.length > 25) activityLog = activityLog.slice(0, 25);
    emit("activity", activityLog);
    if (broadcast && bc) {
      try {
        bc.postMessage({ type: "activity", clientId: profile.clientId, roomCode: profile.roomCode, entry });
      } catch (e) {}
    }
  }

  function logActivity(text) {
    const entry = {
      id: genId("act"),
      ts: Date.now(),
      actor: profile.name,
      role: profile.role,
      text: String(text || "")
    };
    if (mode === "cloud" && activityRef) {
      activityRef.push(entry).catch(() => {});
    } else {
      pushLocalActivityEntry(entry, true);
    }
  }

  /* --------------------------------------------------------------------------
   * 8. COMMANDER / COS 4-DIGIT PIN GUARD
   * -------------------------------------------------------------------------- */
  function getExpectedPinHash() {
    if (typeof roomPin === "string" && roomPin.startsWith("h")) return roomPin;
    try {
      const localPin = localStorage.getItem("staff_os_room_pin::" + profile.roomCode);
      if (localPin) return localPin;
    } catch (e) {}
    return hashPin(DEFAULT_CMD_PIN);
  }

  function verifyPin(inputPin) {
    const clean = String(inputPin || "").trim();
    if (!clean) return false;
    if (hashPin(clean) === getExpectedPinHash()) {
      pinUnlocked = true;
      emit("pin", { pinUnlocked: true });
      emit("status", getStatus());
      return true;
    }
    return false;
  }

  function lockPin() {
    pinUnlocked = false;
    emit("pin", { pinUnlocked: false });
    emit("status", getStatus());
  }

  function setRoomPin(newPin) {
    const clean = String(newPin || "").trim();
    if (!/^\d{4,6}$/.test(clean)) {
      throw new Error("กรุณากำหนดรหัส PIN เป็นตัวเลข 4–6 หลัก");
    }
    const hashed = hashPin(clean);
    roomPin = hashed;
    pinUnlocked = true;
    try {
      localStorage.setItem("staff_os_room_pin::" + profile.roomCode, hashed);
    } catch (e) {}
    if (mode === "cloud" && metaRef) {
      metaRef.update({ pinHash: hashed, updatedBy: profile.name, updatedAt: Date.now() }).catch(() => {});
    }
    emit("pin", { pinUnlocked: true, hasCustomPin: true });
    emit("status", getStatus());
    return true;
  }

  function isCommandUnlocked() {
    return Boolean(pinUnlocked);
  }

  /* --------------------------------------------------------------------------
   * 9. ARCHIVE MANAGER (CLOUD + LOCAL MIRROR)
   * -------------------------------------------------------------------------- */
  function loadLocalArchives() {
    try {
      const raw = localStorage.getItem(ARCHIVE_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalArchives(list) {
    try {
      localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify(list.slice(0, 20)));
    } catch (e) {}
  }

  function getArchives() {
    const localList = loadLocalArchives().map(a => Object.assign({ source: "local" }, a));
    const map = new Map();
    localList.forEach(a => map.set(a.id, a));
    cloudArchives.forEach(a => map.set(a.id, a));
    return Array.from(map.values()).sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
  }

  function saveArchive(label, stateSnapshot) {
    const entry = {
      id: genId("arch"),
      label: String(label || ("รอบฝึก " + profile.roomCode)).trim(),
      roomCode: profile.roomCode,
      mission: stateSnapshot.mission || "",
      archivedBy: profile.name,
      archivedAt: Date.now(),
      snapshot: stateSnapshot
    };
    const localList = loadLocalArchives();
    localList.unshift(entry);
    saveLocalArchives(localList);

    if (mode === "cloud" && archivesRef) {
      archivesRef.child(entry.id).set(entry).catch(() => {});
    }
    logActivity("จัดเก็บรอบฝึกเข้า Archive: " + entry.label);
    emit("archives", getArchives());
    return entry;
  }

  function deleteArchive(archiveId) {
    const localList = loadLocalArchives().filter(a => a.id !== archiveId);
    saveLocalArchives(localList);
    if (mode === "cloud" && archivesRef) {
      archivesRef.child(archiveId).remove().catch(() => {});
    }
    emit("archives", getArchives());
  }

  /* --------------------------------------------------------------------------
   * 10. URL INVITE LINK & CONFIG EXPORT HELPER
   * -------------------------------------------------------------------------- */
  function getInviteUrl() {
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("room", profile.roomCode);
      u.hash = "";
      return u.toString();
    } catch (e) {
      return window.location.href;
    }
  }

  function checkUrlRoomOverride() {
    try {
      const params = new URLSearchParams(window.location.search);
      const r = params.get("room");
      if (r && r.trim()) {
        const clean = sanitizeRoomCode(r);
        if (clean !== profile.roomCode) {
          profile.roomCode = clean;
          localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
        }
        return clean;
      }
    } catch (e) {}
    return null;
  }

  /* --------------------------------------------------------------------------
   * 11. PUBLIC API
   * -------------------------------------------------------------------------- */
  initLocalMultiTabSync();
  checkUrlRoomOverride();

  global.WarRoomSync = {
    version: "4.4-live",
    DEFAULT_CMD_PIN,
    on(eventName, fn) {
      if (!listeners[eventName]) listeners[eventName] = [];
      listeners[eventName].push(fn);
    },
    getProfile: () => Object.assign({}, profile),
    saveProfile,
    getStatus,
    getActiveFirebaseConfig,
    parseFirebaseConfigInput,
    saveFirebaseConfig,
    clearFirebaseConfig,
    isConfigValid,
    connectRoom,
    loadLocalState,
    pushState,
    updatePresence,
    getOnlineList,
    getActivityLog: () => activityLog.slice(),
    logActivity,
    verifyPin,
    lockPin,
    setRoomPin,
    isCommandUnlocked,
    getArchives,
    saveArchive,
    deleteArchive,
    getInviteUrl,
    sanitizeRoomCode
  };
})(window);
