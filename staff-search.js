/**
 * Staff OS — Cross-System Search & Live AI Analyst v2.4 (Set 2A WAR ROOM + IPB)
 * รองรับทั้งคลังตำรา/มายแมพ (index, mdmp-flow, นส. 100-9, รส. 101-5, ร่าง รส. 7 ขั้นตอน, บทที่ 6 IPB, glossary)
 * และ WAR ROOM ห้องฝึก ฝอ. (ops-hub, ops-adm, ops-s1, ops-s2, ops-s3)
 * ปุ่มมุมขวาบนแบบที่ 4 (Split Dual-Action Pill): 🔍 ค้นหา | ✨ ใช้ AI ช่วยวิเคราะห์
 * ล็อกชิดมุมขวาบน 100% ทุกหน้าจอ (Desktop / Laptop / Mobile) ไม่ดันปุ่มไปฝั่งซ้าย
 * โมเดลเริ่มต้น: gemini-3.5-flash-lite
 */
(function () {
  "use strict";
  if (window.__STAFF_OS_SEARCH_V2_LOADED__) return;
  window.__STAFF_OS_SEARCH_V2_LOADED__ = true;

  const DEFAULT_WORKER_URL = "https://staff-ai.defferroom.workers.dev";
  const STORAGE_KEY_CFG = "staff_os_ai_cfg_v2";

  // ==================== CONFIG MANAGEMENT ====================
  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CFG);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          workerUrl: (parsed.workerUrl || DEFAULT_WORKER_URL).trim().replace(/\/+$/, ""),
          directApiKey: (parsed.directApiKey || "").trim(),
          mode: parsed.mode === "direct" ? "direct" : "worker"
        };
      }
    } catch (_) {}
    return {
      workerUrl: DEFAULT_WORKER_URL,
      directApiKey: "",
      mode: "worker"
    };
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(STORAGE_KEY_CFG, JSON.stringify({
        workerUrl: (cfg.workerUrl || DEFAULT_WORKER_URL).trim().replace(/\/+$/, ""),
        directApiKey: (cfg.directApiKey || "").trim(),
        mode: cfg.mode === "direct" ? "direct" : "worker"
      }));
    } catch (_) {}
  }

  let aiConfig = loadConfig();
  let currentTab = "search"; // "search" | "ai"
  let currentFilter = "ALL";
  let chatMessages = []; // { role: 'user'|'model', text: string, contexts?: [], error?: boolean, model?: string }
  let isAiBusy = false;
  let settingsOpen = false;

  // ==================== UTILITIES ====================
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getDB() {
    return Array.isArray(window.STAFF_OS_DB) ? window.STAFF_OS_DB : [];
  }

  function getSynonyms() {
    return (window.STAFF_OS_SYNONYMS && typeof window.STAFF_OS_SYNONYMS === "object")
      ? window.STAFF_OS_SYNONYMS
      : {};
  }

  function getCurrentFilename() {
    const p = (window.location.pathname || "").split("/").pop();
    return p || "index.html";
  }

  // ==================== SMART SEARCH & RAG SCORING ====================
  function tokenizeQuery(q) {
    const raw = (q || "").trim().toLowerCase();
    if (!raw) return { baseTokens: [], expandedTokens: [] };

    const cleaned = raw.replace(/[?？!！,，;；()（）\[\]{}"'“”]/g, " ");
    const baseTokens = cleaned.split(/\s+/).filter(t => t.length >= 2);
    if (!baseTokens.length && raw.length >= 1) baseTokens.push(raw);

    const syns = getSynonyms();
    const expanded = new Set(baseTokens);

    for (const [key, list] of Object.entries(syns)) {
      const kl = key.toLowerCase();
      const allGroup = [kl, ...(list || []).map(x => String(x).toLowerCase())];
      const matched = allGroup.some(term =>
        raw.includes(term) || baseTokens.some(bt => bt.includes(term) || term.includes(bt))
      );
      if (matched) {
        allGroup.forEach(term => expanded.add(term));
      }
    }

    return {
      raw,
      baseTokens: Array.from(new Set(baseTokens)),
      expandedTokens: Array.from(expanded)
    };
  }

  function searchDB(query, filter = "ALL", limit = 30) {
    const db = getDB();
    const filtered = db.filter(item => {
      if (filter === "ALL") return true;
      if (filter === "W1" || filter === "W2") return item.system === filter;
      return item.book === filter;
    });

    const q = (query || "").trim();
    if (!q) return filtered.slice(0, limit).map(item => ({ item, score: 1 }));

    const { raw, baseTokens, expandedTokens } = tokenizeQuery(q);
    const scored = [];

    for (const item of filtered) {
      const titleL = (item.title || "").toLowerCase();
      const sectionL = (item.section || "").toLowerCase();
      const bookL = (item.book || "").toLowerCase();
      const kwL = (item.keywords || []).join(" ").toLowerCase();
      const bodyL = ((item.summary || "") + " " + (item.snippet || "")).toLowerCase();

      let score = 0;

      // Exact phrase boosts
      if (titleL.includes(raw)) score += 35;
      if (kwL.includes(raw)) score += 28;
      if (sectionL.includes(raw)) score += 18;
      if (bodyL.includes(raw)) score += 16;

      // Direct query tokens
      for (const tok of baseTokens) {
        if (titleL.includes(tok)) score += 14;
        if (kwL.includes(tok)) score += 12;
        if (sectionL.includes(tok)) score += 8;
        if (bookL.includes(tok)) score += 8;
        if (bodyL.includes(tok)) score += 6;
      }

      // Synonym-expanded tokens (gentle boost)
      for (const tok of expandedTokens) {
        if (baseTokens.includes(tok)) continue;
        if (titleL.includes(tok)) score += 5;
        if (kwL.includes(tok)) score += 5;
        if (bodyL.includes(tok)) score += 2.5;
      }

      if (score > 0) {
        scored.push({ item, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  function highlightText(text, query) {
    const safe = escapeHtml(text || "");
    const q = (query || "").trim();
    if (!q) return safe;
    const tokens = q
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .split(/\s+/)
      .filter(t => t.length >= 2)
      .slice(0, 6);
    if (!tokens.length) return safe;
    try {
      const re = new RegExp("(" + tokens.join("|") + ")", "gi");
      return safe.replace(re, "<mark class='sos-mark'>$1</mark>");
    } catch (_) {
      return safe;
    }
  }

  // ==================== DEEP-LINK NAVIGATION & HIGHLIGHT ====================
  function buildItemUrl(item) {
    if (!item || !item.url) return "#";
    if (item.system === "W1" && typeof item.chIndex === "number") {
      const stepPart = typeof item.stepIndex === "number" ? `-s${item.stepIndex}` : "";
      return `${item.url}#staff-jump=c${item.chIndex}${stepPart}`;
    }
    if (item.system === "W2" && item.targetTab) {
      return `${item.url}#staff-tab=${encodeURIComponent(item.targetTab)}`;
    }
    return item.url;
  }

  function jumpToItem(item) {
    if (!item) return;
    const currentFile = getCurrentFilename().toLowerCase();
    const targetFile = (item.url || "").toLowerCase();

    if (currentFile === targetFile) {
      closeModal();
      if (item.system === "W1" && typeof item.chIndex === "number") {
        executeW1Jump(item.chIndex, item.stepIndex);
      } else if (item.system === "W2" && item.targetTab) {
        executeW2TabJump(item.targetTab);
      }
    } else {
      window.location.href = buildItemUrl(item);
    }
  }

  function executeW1Jump(chIndex, stepIndex) {
    // 1. Switch to chapters tab
    const chTabBtn = document.querySelector('.tab-btn[data-tab="chapters"]');
    if (chTabBtn && !chTabBtn.classList.contains("active")) {
      chTabBtn.click();
    }

    setTimeout(() => {
      const cards = document.querySelectorAll("#tab-chapters .ch-card");
      const targetCard = cards[chIndex];
      if (!targetCard) return;

      // 2. Open chapter card
      targetCard.classList.add("open");

      // 3. Find specific step item
      let targetEl = targetCard;
      if (typeof stepIndex === "number") {
        const steps = targetCard.querySelectorAll(".step-item");
        if (steps[stepIndex]) targetEl = steps[stepIndex];
      }

      targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
      targetEl.classList.remove("sos-jump-flash");
      void targetEl.offsetWidth;
      targetEl.classList.add("sos-jump-flash");
      setTimeout(() => targetEl.classList.remove("sos-jump-flash"), 3400);
    }, 90);
  }

  function executeW2TabJump(tabKey) {
    if (!tabKey) return;
    const candidates = document.querySelectorAll(`[data-tab="${tabKey}"], [onclick*="'${tabKey}'"], [onclick*='"${tabKey}"']`);
    if (candidates.length) {
      candidates[0].click();
      setTimeout(() => {
        candidates[0].scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
    }
  }

  function checkInitialHashJump() {
    const hash = window.location.hash || "";
    const mW1 = hash.match(/staff-jump=c(\d+)(?:-s(\d+))?/);
    if (mW1) {
      const ch = parseInt(mW1[1], 10);
      const st = mW1[2] !== undefined ? parseInt(mW1[2], 10) : undefined;
      setTimeout(() => executeW1Jump(ch, st), 180);
      return;
    }
    const mW2 = hash.match(/staff-tab=([a-zA-Z0-9_-]+)/);
    if (mW2) {
      setTimeout(() => executeW2TabJump(mW2[1]), 180);
    }
  }

  // ==================== MARKDOWN RENDERER FOR AI ANSWERS ====================
  function renderMarkdown(mdText, contexts) {
    const lines = String(mdText || "").replace(/\r\n/g, "\n").split("\n");
    let html = "";
    let inUl = false;
    let inOl = false;
    let inTable = false;
    let tableRows = [];

    function flushLists() {
      if (inUl) { html += "</ul>"; inUl = false; }
      if (inOl) { html += "</ol>"; inOl = false; }
    }

    function flushTable() {
      if (!inTable || !tableRows.length) return;
      let t = '<div class="sos-md-table-wrap"><table class="sos-md-table">';
      tableRows.forEach((row, rIdx) => {
        const cells = row.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
        // skip separator row like |---|---|
        if (rIdx === 1 && cells.every(c => /^:?-{2,}:?$/.test(c))) return;
        const tag = rIdx === 0 ? "th" : "td";
        t += "<tr>" + cells.map(c => `<${tag}>${formatInline(c, contexts)}</${tag}>`).join("") + "</tr>";
      });
      t += "</table></div>";
      html += t;
      inTable = false;
      tableRows = [];
    }

    function formatInline(str, ctxs) {
      let s = escapeHtml(str);
      // Inline code
      s = s.replace(/`([^`]+)`/g, '<code class="sos-md-code">$1</code>');
      // Bold
      s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      // Italic
      s = s.replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
      // Citation badges [แหล่งที่ X] -> interactive jump button
      s = s.replace(/\[แหล่งที่\s*(\d+)\]/g, (m, numStr) => {
        const idx = parseInt(numStr, 10) - 1;
        const ctx = Array.isArray(ctxs) ? ctxs[idx] : null;
        if (ctx) {
          return `<button type="button" class="sos-cite-chip" data-cite-id="${escapeHtml(ctx.id)}" title="${escapeHtml(ctx.book + ' — ' + ctx.title)}">📌 แหล่งที่ ${numStr}</button>`;
        }
        return `<span class="sos-cite-chip sos-cite-static">แหล่งที่ ${numStr}</span>`;
      });
      return s;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      // Table row detection
      if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|")) {
        flushLists();
        inTable = true;
        tableRows.push(trimmed);
        continue;
      } else if (inTable) {
        flushTable();
      }

      if (!trimmed) {
        flushLists();
        continue;
      }

      if (/^---+$/.test(trimmed)) {
        flushLists();
        html += '<hr class="sos-md-hr">';
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        flushLists();
        const lvl = hMatch[1].length;
        html += `<div class="sos-md-h sos-md-h${lvl}">${formatInline(hMatch[2], contexts)}</div>`;
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        if (inOl) { html += "</ol>"; inOl = false; }
        if (!inUl) { html += '<ul class="sos-md-list">'; inUl = true; }
        html += `<li>${formatInline(ulMatch[1], contexts)}</li>`;
        continue;
      }

      const olMatch = trimmed.match(/^(\d+)[.)]\s+(.+)$/);
      if (olMatch) {
        if (inUl) { html += "</ul>"; inUl = false; }
        if (!inOl) { html += '<ol class="sos-md-list">'; inOl = true; }
        html += `<li>${formatInline(olMatch[2], contexts)}</li>`;
        continue;
      }

      flushLists();
      html += `<p class="sos-md-p">${formatInline(trimmed, contexts)}</p>`;
    }

    flushLists();
    flushTable();
    return html;
  }

  // ==================== LIVE AI CALLER (WORKER V2 + OPTIONAL DIRECT KEY) ====================
  async function callLiveAI(question, contexts, history) {
    const payloadContexts = (contexts || []).slice(0, 8).map(c => ({
      book: c.book,
      section: c.section,
      title: c.title,
      snippet: c.snippet || c.summary
    }));

    const payloadHistory = (history || [])
      .filter(m => !m.error && (m.role === "user" || m.role === "model"))
      .slice(-6)
      .map(m => ({ role: m.role, text: m.text }));

    // Mode 1: Cloudflare Worker (Default — Secure, works for everyone!)
    if (aiConfig.mode !== "direct" || !aiConfig.directApiKey) {
      const endpoint = (aiConfig.workerUrl || DEFAULT_WORKER_URL).replace(/\/+$/, "");
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          contexts: payloadContexts,
          history: payloadHistory
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Worker ตอบกลับรหัสผิดพลาด (${res.status})`);
      }
      if (!data.answer) {
        throw new Error("ไม่ได้รับคำตอบจาก AI Worker");
      }
      return { answer: data.answer, model: data.model || "gemini-3.5-flash-lite" };
    }

    // Mode 2: Optional personal Gemini API key direct from browser
    const model = "gemini-3.5-flash-lite";
    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(aiConfig.directApiKey)}`;
    const contextText = payloadContexts.length
      ? payloadContexts.map((c, i) =>
          `[แหล่งที่ ${i + 1}] (${c.book} — ${c.section})\nหัวข้อ: ${c.title}\nเนื้อหา: ${c.snippet}`
        ).join("\n\n")
      : "(ไม่พบหัวข้อตรงตัวในฐานข้อมูล — วิเคราะห์ตามหลักนิยม ทบ.ไทย)";

    const systemInstruction = `คุณคือ "อาจารย์เสนาธิการ ทบ.ไทย" ผู้เชี่ยวชาญ นส. 100-9, รส. 101-5, (ร่าง) รส. MDMP 4 กลุ่มงาน 7 ขั้นตอน และระบบปฏิบัติการ WAR ROOM (ADM, ฝอ.1, ฝอ.2, ฝอ.3) และบทที่ 6 IPB วิเคราะห์โจทย์จริงอย่างเป็นระบบ ไม่ใช่แค่คัดลอกข้อความมาแปะ อ้างอิงด้วย [แหล่งที่ X] เมื่อใช้ข้อมูลที่แนบ และตอบเป็นภาษาไทยทางทหารที่ชัดเจน อ่านง่าย`;

    const contents = payloadHistory.map(h => ({ role: h.role, parts: [{ text: h.text }] }));
    contents.push({
      role: "user",
      parts: [{ text: `=== ฐานข้อมูลหลักนิยม ===\n${contextText}\n\n=== คำถาม/โจทย์ ===\n${question}` }]
    });

    const res = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: { temperature: 0.35, maxOutputTokens: 1600 }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Gemini API Error (${res.status})`);
    }
    const answer = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    if (!answer) throw new Error("ไม่ได้รับคำตอบจาก Gemini API");
    return { answer, model };
  }

  async function testAiConnection() {
    const endpoint = (aiConfig.workerUrl || DEFAULT_WORKER_URL).replace(/\/+$/, "");
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ping: true })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `เชื่อมต่อไม่สำเร็จ (HTTP ${res.status})`);
    }
    return data;
  }

  // ==================== INJECT STYLES ====================
  function injectStyles() {
    if (document.getElementById("sos-v2-styles")) return;
    const style = document.createElement("style");
    style.id = "sos-v2-styles";
    style.textContent = `
      /* Style 4: Split Dual-Action Pill Trigger — Strictly Pinned Top-Right */
      @keyframes sosLivePulse {
        0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.65); }
        50% { transform: scale(1.08); box-shadow: 0 0 0 4px rgba(52, 211, 153, 0); }
      }

      /* Keep W1 header (.header-inner) left-brand + right-controls pinned top-right */
      header .header-inner {
        display: flex !important;
        flex-wrap: nowrap !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 12px !important;
      }
      header .header-inner > .brand,
      header .header-inner > .hero-brand {
        flex: 1 1 auto !important;
        min-width: 0 !important;
      }
      header .header-inner > .header-right {
        margin-left: auto !important;
        flex: 0 0 auto !important;
        width: auto !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: flex-end !important;
        justify-content: center !important;
        gap: 6px !important;
      }
      header .header-right .header-actions,
      header .header-right .header-badges {
        display: flex !important;
        flex-wrap: wrap !important;
        align-items: center !important;
        justify-content: flex-end !important;
        gap: 6px !important;
      }
      .sos-header-top-row {
        display: flex !important;
        align-items: center !important;
        justify-content: flex-end !important;
        gap: 8px !important;
        flex-wrap: nowrap !important;
      }
      .sos-header-top-row .creator-credit {
        align-self: center !important;
        flex-shrink: 0 !important;
      }

      /* W2 Top Mode Bar right-slot support */
      .top-mode-bar {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 10px !important;
      }
      .sos-trigger-group.sos-in-topmode {
        margin-left: auto !important;
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(251, 191, 36, 0.52);
      }

      .sos-trigger-group {
        display: inline-flex;
        align-items: stretch;
        border-radius: 999px;
        border: 1px solid rgba(253, 230, 138, 0.5);
        background: rgba(15, 23, 42, 0.38);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.14);
        overflow: hidden;
        flex-shrink: 0;
        transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
        font-family: "Sarabun", "Noto Sans Thai", system-ui, -apple-system, sans-serif;
      }
      .sos-trigger-group:hover {
        border-color: rgba(253, 230, 138, 0.88);
        box-shadow: 0 5px 16px rgba(0, 0, 0, 0.3), 0 0 0 1px rgba(251, 191, 36, 0.22);
        transform: translateY(-1px);
      }
      .sos-trigger-part {
        appearance: none;
        -webkit-appearance: none;
        border: none;
        margin: 0;
        background: transparent;
        color: #ffffff;
        font-family: inherit;
        font-size: 0.78rem;
        font-weight: 700;
        line-height: 1.2;
        padding: 4.5px 10px 4.5px 11px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.16s ease, color 0.16s ease;
      }
      .sos-trigger-part:active { transform: scale(0.97); }
      .sos-trigger-part:focus-visible {
        outline: 2px solid #fde68a;
        outline-offset: -2px;
      }
      .sos-trigger-part svg {
        width: 13.5px;
        height: 13.5px;
        flex-shrink: 0;
        stroke: currentColor;
        fill: none;
        stroke-width: 2.3;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .sos-part-search {
        color: #f8fafc;
      }
      .sos-part-search:hover {
        background: rgba(255, 255, 255, 0.16);
        color: #ffffff;
      }
      .sos-trigger-divider {
        width: 1px;
        background: rgba(255, 255, 255, 0.24);
        align-self: stretch;
        margin: 4px 0;
        flex-shrink: 0;
      }
      .sos-part-ai {
        background: linear-gradient(135deg, rgba(245, 158, 11, 0.38), rgba(217, 119, 6, 0.25));
        color: #fef3c7;
        padding: 4.5px 11px 4.5px 10px;
      }
      .sos-part-ai:hover {
        background: linear-gradient(135deg, #f59e0b, #d97706);
        color: #0f172a;
      }
      .sos-part-ai svg {
        fill: currentColor;
        stroke: none;
        width: 12.5px;
        height: 12.5px;
      }
      .sos-ai-live-dot {
        width: 6.5px;
        height: 6.5px;
        border-radius: 999px;
        background: #34d399;
        box-shadow: 0 0 0 1.5px rgba(15, 23, 42, 0.45);
        flex-shrink: 0;
        animation: sosLivePulse 2.4s ease-in-out infinite;
      }
      .sos-part-ai:hover .sos-ai-live-dot {
        background: #065f46;
        box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.6);
      }
      .sos-ai-label-short { display: none; }

      /* Floating fallback for pages without standard header container */
      .sos-trigger-group.sos-trigger-floating {
        position: fixed;
        top: 12px;
        right: 14px;
        z-index: 9990;
        background: rgba(15, 23, 42, 0.92);
        border: 1.5px solid rgba(251, 191, 36, 0.55);
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.42);
      }
      .sos-trigger-group.sos-trigger-floating:hover {
        background: #0f172a;
        border-color: #fbbf24;
      }

      /* Responsive: keep everything right-aligned even on tablet & phone */
      @media (max-width: 860px) {
        header .header-inner {
          flex-wrap: wrap !important;
        }
        header .header-inner > .brand,
        header .header-inner > .hero-brand {
          flex: 1 1 100% !important;
        }
        header .header-inner > .header-right {
          width: 100% !important;
          margin-left: auto !important;
          align-items: flex-end !important;
        }
        .sos-header-top-row {
          width: 100% !important;
          justify-content: flex-end !important;
        }
      }
      @media (max-width: 520px) {
        .sos-trigger-part { font-size: 0.75rem; padding: 4px 8.5px; gap: 4px; }
        .sos-ai-label-full { display: none; }
        .sos-ai-label-short { display: inline; }
        .sos-trigger-group.sos-trigger-floating { top: 10px; right: 10px; }
      }

      /* Jump highlight animation on W1 chapter steps */
      @keyframes sosJumpPulse {
        0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.75); background-color: rgba(254, 243, 199, 0.95); }
        50% { box-shadow: 0 0 0 8px rgba(245, 158, 11, 0.15); background-color: rgba(254, 243, 199, 0.85); }
        100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
      }
      .sos-jump-flash {
        animation: sosJumpPulse 1.6s ease-out 2;
        border-radius: 10px;
      }

      /* Modal Overlay */
      .sos-overlay {
        position: fixed;
        inset: 0;
        z-index: 10050;
        background: rgba(15, 23, 42, 0.62);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        display: none;
        align-items: flex-start;
        justify-content: center;
        padding: 36px 14px 20px;
        font-family: "Sarabun", "Noto Sans Thai", system-ui, -apple-system, sans-serif;
        color: #0f172a;
      }
      .sos-overlay.open { display: flex; }

      .sos-modal {
        width: 100%;
        max-width: 820px;
        max-height: calc(100vh - 60px);
        background: #ffffff;
        border-radius: 18px;
        box-shadow: 0 24px 64px rgba(15, 23, 42, 0.38);
        border: 1px solid #e2e8f0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      /* Modal Header */
      .sos-head {
        background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
        color: #f8fafc;
        padding: 12px 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .sos-tabs {
        display: flex;
        gap: 6px;
        background: rgba(255,255,255,0.08);
        padding: 4px;
        border-radius: 12px;
      }
      .sos-tab {
        border: none;
        background: transparent;
        color: #cbd5e1;
        font-family: inherit;
        font-size: 0.88rem;
        font-weight: 600;
        padding: 6px 14px;
        border-radius: 9px;
        cursor: pointer;
        transition: all 0.16s;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .sos-tab:hover { color: #ffffff; background: rgba(255,255,255,0.08); }
      .sos-tab.active {
        background: #ffffff;
        color: #0f172a;
        box-shadow: 0 2px 8px rgba(0,0,0,0.2);
      }
      .sos-head-right {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .sos-status-pill {
        font-size: 0.74rem;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 999px;
        background: rgba(16, 185, 129, 0.18);
        color: #6ee7b7;
        border: 1px solid rgba(52, 211, 153, 0.35);
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .sos-icon-btn {
        width: 32px;
        height: 32px;
        border-radius: 8px;
        border: 1px solid rgba(255,255,255,0.2);
        background: rgba(255,255,255,0.08);
        color: #e2e8f0;
        cursor: pointer;
        font-size: 0.95rem;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.15s;
      }
      .sos-icon-btn:hover { background: rgba(255,255,255,0.2); color: #fff; }

      /* Body Panes */
      .sos-pane {
        display: none;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
      }
      .sos-pane.active { display: flex; }

      /* Search Pane */
      .sos-search-bar-wrap {
        padding: 14px 16px 10px;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fafc;
      }
      .sos-search-row {
        display: flex;
        gap: 8px;
        align-items: center;
      }
      .sos-input {
        flex: 1;
        border: 1.5px solid #cbd5e1;
        border-radius: 11px;
        padding: 10px 14px;
        font-size: 0.96rem;
        font-family: inherit;
        color: #0f172a;
        background: #ffffff;
        outline: none;
        transition: border-color 0.15s, box-shadow 0.15s;
      }
      .sos-input:focus {
        border-color: #2563eb;
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14);
      }
      .sos-ask-ai-mini {
        border: none;
        background: linear-gradient(135deg, #2563eb, #7c3aed);
        color: #ffffff;
        font-family: inherit;
        font-size: 0.84rem;
        font-weight: 700;
        padding: 10px 14px;
        border-radius: 11px;
        cursor: pointer;
        white-space: nowrap;
        transition: opacity 0.15s, transform 0.15s;
      }
      .sos-ask-ai-mini:hover { opacity: 0.92; transform: translateY(-1px); }

      .sos-filters {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        margin-top: 10px;
      }
      .sos-filter-chip {
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #475569;
        font-family: inherit;
        font-size: 0.78rem;
        font-weight: 600;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
        transition: all 0.15s;
      }
      .sos-filter-chip:hover { border-color: #64748b; color: #0f172a; }
      .sos-filter-chip.active {
        background: #0f172a;
        border-color: #0f172a;
        color: #ffffff;
      }

      .sos-results {
        flex: 1;
        overflow-y: auto;
        padding: 12px 16px 16px;
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .sos-result-meta {
        font-size: 0.8rem;
        color: #64748b;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .sos-card {
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 11px 14px;
        background: #ffffff;
        cursor: pointer;
        transition: border-color 0.15s, box-shadow 0.15s, transform 0.12s;
      }
      .sos-card:hover {
        border-color: #3b82f6;
        box-shadow: 0 4px 14px rgba(37, 99, 235, 0.1);
        transform: translateY(-1px);
      }
      .sos-card-top {
        display: flex;
        align-items: center;
        gap: 7px;
        flex-wrap: wrap;
        margin-bottom: 4px;
      }
      .sos-badge {
        font-size: 0.72rem;
        font-weight: 700;
        color: #ffffff;
        padding: 2px 8px;
        border-radius: 999px;
      }
      .sos-sys-tag {
        font-size: 0.7rem;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 6px;
        background: #f1f5f9;
        color: #334155;
      }
      .sos-card-sec {
        font-size: 0.76rem;
        color: #64748b;
        flex: 1;
        min-width: 140px;
      }
      .sos-card-title {
        font-size: 0.95rem;
        font-weight: 700;
        color: #0f172a;
        margin-bottom: 3px;
      }
      .sos-card-sum {
        font-size: 0.84rem;
        color: #475569;
        line-height: 1.5;
      }
      .sos-mark {
        background: #fef08a;
        color: #0f172a;
        padding: 0 2px;
        border-radius: 3px;
      }

      /* AI Chat Pane */
      .sos-settings-panel {
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
        padding: 12px 16px;
        display: none;
        flex-direction: column;
        gap: 9px;
        font-size: 0.83rem;
      }
      .sos-settings-panel.open { display: flex; }
      .sos-cfg-row {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
      }
      .sos-cfg-label {
        font-weight: 700;
        color: #334155;
        min-width: 145px;
      }
      .sos-cfg-input {
        flex: 1;
        min-width: 210px;
        padding: 7px 10px;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        font-family: inherit;
        font-size: 0.83rem;
      }
      .sos-btn-sm {
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #0f172a;
        font-family: inherit;
        font-size: 0.78rem;
        font-weight: 600;
        padding: 6px 11px;
        border-radius: 8px;
        cursor: pointer;
      }
      .sos-btn-sm:hover { background: #f1f5f9; }
      .sos-btn-sm.primary { background: #0f172a; color: #fff; border-color: #0f172a; }
      .sos-btn-sm.primary:hover { background: #1e293b; }

      .sos-chat-scroll {
        flex: 1;
        overflow-y: auto;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        background: #f8fafc;
      }

      .sos-welcome-box {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 14px;
        padding: 14px 16px;
      }
      .sos-welcome-title {
        font-size: 0.96rem;
        font-weight: 700;
        color: #0f172a;
        margin-bottom: 4px;
      }
      .sos-welcome-sub {
        font-size: 0.83rem;
        color: #475569;
        line-height: 1.5;
        margin-bottom: 12px;
      }
      .sos-starters {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
        gap: 8px;
      }
      .sos-starter-btn {
        text-align: left;
        border: 1px solid #dbeafe;
        background: #f0f9ff;
        color: #0c4a6e;
        border-radius: 11px;
        padding: 9px 12px;
        font-family: inherit;
        font-size: 0.81rem;
        line-height: 1.4;
        cursor: pointer;
        transition: all 0.15s;
      }
      .sos-starter-btn:hover {
        background: #e0f2fe;
        border-color: #38bdf8;
        transform: translateY(-1px);
      }
      .sos-starter-btn strong { display: block; margin-bottom: 2px; font-size: 0.84rem; }

      .sos-msg {
        display: flex;
        flex-direction: column;
        max-width: 92%;
      }
      .sos-msg.user { align-self: flex-end; }
      .sos-msg.model { align-self: flex-start; width: 100%; max-width: 100%; }

      .sos-bubble {
        border-radius: 14px;
        padding: 11px 14px;
        font-size: 0.9rem;
        line-height: 1.6;
      }
      .sos-msg.user .sos-bubble {
        background: #1e3a8a;
        color: #ffffff;
        border-bottom-right-radius: 4px;
      }
      .sos-msg.model .sos-bubble {
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #e2e8f0;
        border-bottom-left-radius: 4px;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
      }
      .sos-msg.model.is-error .sos-bubble {
        background: #fef2f2;
        border-color: #fecaca;
        color: #991b1b;
      }

      .sos-msg-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px dashed #e2e8f0;
      }
      .sos-sources-row {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .sos-cite-chip {
        border: 1px solid #bfdbfe;
        background: #eff6ff;
        color: #1d4ed8;
        font-family: inherit;
        font-size: 0.74rem;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 999px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        vertical-align: middle;
        margin: 0 2px;
      }
      .sos-cite-chip:hover { background: #dbeafe; border-color: #3b82f6; }
      .sos-cite-static { cursor: default; }

      /* Markdown Elements inside AI bubble */
      .sos-md-h { font-weight: 800; color: #0f172a; margin: 10px 0 5px; }
      .sos-md-h1 { font-size: 1.05rem; }
      .sos-md-h2 { font-size: 0.98rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
      .sos-md-h3, .sos-md-h4 { font-size: 0.92rem; color: #1e40af; }
      .sos-md-p { margin: 5px 0; }
      .sos-md-list { margin: 5px 0 8px 20px; padding: 0; }
      .sos-md-list li { margin: 3px 0; }
      .sos-md-code { background: #f1f5f9; color: #0f172a; padding: 1px 5px; border-radius: 5px; font-size: 0.84em; }
      .sos-md-hr { border: none; border-top: 1px solid #e2e8f0; margin: 10px 0; }
      .sos-md-table-wrap { overflow-x: auto; margin: 8px 0; }
      .sos-md-table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
      .sos-md-table th, .sos-md-table td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
      .sos-md-table th { background: #f1f5f9; font-weight: 700; }

      .sos-thinking {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        color: #1d4ed8;
        font-weight: 600;
        font-size: 0.86rem;
      }
      .sos-spinner {
        width: 15px;
        height: 15px;
        border: 2.2px solid #bfdbfe;
        border-top-color: #2563eb;
        border-radius: 50%;
        animation: sosSpin 0.7s linear infinite;
      }
      @keyframes sosSpin { to { transform: rotate(360deg); } }

      /* Chat Input Bar */
      .sos-chat-compose {
        padding: 10px 14px;
        border-top: 1px solid #e2e8f0;
        background: #ffffff;
        display: flex;
        gap: 8px;
        align-items: flex-end;
      }
      .sos-chat-textarea {
        flex: 1;
        border: 1.5px solid #cbd5e1;
        border-radius: 12px;
        padding: 9px 12px;
        font-family: inherit;
        font-size: 0.92rem;
        line-height: 1.45;
        resize: none;
        min-height: 42px;
        max-height: 120px;
        outline: none;
      }
      .sos-chat-textarea:focus {
        border-color: #2563eb;
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14);
      }
      .sos-send-btn {
        border: none;
        background: linear-gradient(135deg, #059669, #0284c7);
        color: #ffffff;
        font-family: inherit;
        font-size: 0.88rem;
        font-weight: 700;
        padding: 10px 16px;
        border-radius: 12px;
        cursor: pointer;
        height: 42px;
        white-space: nowrap;
      }
      .sos-send-btn:disabled { opacity: 0.55; cursor: not-allowed; }

      .sos-foot-hint {
        padding: 7px 16px;
        background: #f8fafc;
        border-top: 1px solid #e2e8f0;
        font-size: 0.74rem;
        color: #64748b;
        display: flex;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
      }

      @media (max-width: 640px) {
        .sos-overlay { padding: 10px 6px; }
        .sos-modal { max-height: calc(100vh - 20px); border-radius: 14px; }
        .sos-status-pill { display: none; }
        .sos-search-row { flex-direction: column; align-items: stretch; }
      }

      @media print {
        .sos-trigger-group, .sos-trigger, .sos-overlay { display: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  // ==================== BUILD TRIGGER BUTTON (STYLE 4: SPLIT DUAL-ACTION PILL — TOP-RIGHT LOCKED) ====================
  function mountTriggerButton() {
    if (document.getElementById("sos-trigger-btn")) return;

    const group = document.createElement("div");
    group.id = "sos-trigger-btn";
    group.className = "sos-trigger-group";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "ค้นหาข้ามระบบ คลังตำรา + WAR ROOM และใช้ AI ช่วยวิเคราะห์");
    group.innerHTML = `
      <button type="button" class="sos-trigger-part sos-part-search" id="sosTriggerSearch" title="ค้นหาด่วนข้ามตำรา + WAR ROOM (Ctrl+K)" aria-label="ค้นหาด่วนข้ามตำรา W1 และ W2">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7"></circle>
          <line x1="20" y1="20" x2="16.2" y2="16.2"></line>
        </svg>
        <span>ค้นหา</span>
      </button>
      <span class="sos-trigger-divider" aria-hidden="true"></span>
      <button type="button" class="sos-trigger-part sos-part-ai" id="sosTriggerAi" title="เปิดห้องแชต AI อาจารย์เสนาธิการช่วยวิเคราะห์สด" aria-label="ใช้ AI ช่วยวิเคราะห์">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2l2.1 5.9L20 10l-5.9 2.1L12 18l-2.1-5.9L4 10l5.9-2.1L12 2zm7 12l1.05 2.95L23 18l-2.95 1.05L19 22l-1.05-2.95L15 18l2.95-1.05L19 14z"/>
        </svg>
        <span class="sos-ai-label-full">ใช้ AI ช่วยวิเคราะห์</span>
        <span class="sos-ai-label-short">AI วิเคราะห์</span>
        <span class="sos-ai-live-dot" title="AI วิเคราะห์สดพร้อมใช้งาน"></span>
      </button>
    `;

    group.querySelector("#sosTriggerSearch").addEventListener("click", () => openModal("search"));
    group.querySelector("#sosTriggerAi").addEventListener("click", () => openModal("ai"));

    // 1. Custom mount point if page defines one
    const customMount = document.getElementById("staff-search-mount");
    if (customMount) {
      customMount.appendChild(group);
      return;
    }

    // 2. W1 pages (index.html + 3 textbooks): place top-right beside .creator-credit
    const headerRight = document.querySelector(".header-right");
    if (headerRight) {
      const creatorCredit = headerRight.querySelector(".creator-credit");
      if (creatorCredit) {
        const topRow = document.createElement("div");
        topRow.className = "sos-header-top-row";
        headerRight.insertBefore(topRow, creatorCredit);
        topRow.appendChild(creatorCredit);
        topRow.appendChild(group);
      } else {
        headerRight.insertBefore(group, headerRight.firstChild);
      }
      return;
    }

    // 3. W2 pages (.top-mode-bar): place at the top-right end of the top bar
    const topModeBar = document.querySelector(".top-mode-bar");
    if (topModeBar) {
      group.classList.add("sos-in-topmode");
      topModeBar.appendChild(group);
      return;
    }

    // 4. Other headers (.header-actions / .topbar-actions / .nav-actions / .hub-actions)
    const targetContainer =
      document.querySelector(".header-actions") ||
      document.querySelector(".topbar-actions") ||
      document.querySelector(".nav-actions") ||
      document.querySelector(".hub-actions");

    if (targetContainer) {
      targetContainer.appendChild(group);
      return;
    }

    // 5. Clean top-right fixed dual-action pill fallback
    group.classList.add("sos-trigger-floating");
    document.body.appendChild(group);
  }

  // ==================== BUILD MODAL UI ====================
  let overlayEl, searchInputEl, resultsEl, chatScrollEl, chatInputEl, sendBtnEl, statusPillEl, settingsPanelEl, pingResultEl;

  function buildModal() {
    if (document.getElementById("sos-overlay")) return;

    overlayEl = document.createElement("div");
    overlayEl.id = "sos-overlay";
    overlayEl.className = "sos-overlay";
    overlayEl.innerHTML = `
      <div class="sos-modal" role="dialog" aria-modal="true" aria-label="ค้นหาข้ามระบบ คลังตำรา + WAR ROOM และ AI วิเคราะห์เสนาธิการ">
        <div class="sos-head">
          <div class="sos-tabs">
            <button type="button" class="sos-tab active" data-sos-tab="search">🔎 ค้นหาด่วน คลังตำรา + WAR ROOM</button>
            <button type="button" class="sos-tab" data-sos-tab="ai">🤖 AI วิเคราะห์สด</button>
          </div>
          <div class="sos-head-right">
            <span class="sos-status-pill" id="sosStatusPill">🟢 AI สดพร้อมวิเคราะห์</span>
            <button type="button" class="sos-icon-btn" id="sosClearChatBtn" title="ล้างบทสนทนา AI" style="display:none;">🗑️</button>
            <button type="button" class="sos-icon-btn" id="sosSettingsBtn" title="ตั้งค่า & ทดสอบการเชื่อมต่อ AI">⚙️</button>
            <button type="button" class="sos-icon-btn" id="sosCloseBtn" title="ปิดหน้าต่าง (Esc)">✕</button>
          </div>
        </div>

        <!-- Settings Drawer -->
        <div class="sos-settings-panel" id="sosSettingsPanel">
          <div class="sos-cfg-row">
            <span class="sos-cfg-label">☁️ Cloudflare Worker URL:</span>
            <input type="url" class="sos-cfg-input" id="sosWorkerUrlInput" placeholder="https://staff-ai.defferroom.workers.dev" />
          </div>
          <div class="sos-cfg-row">
            <span class="sos-cfg-label">🔑 คีย์สำรอง (ไม่จำเป็น):</span>
            <input type="password" class="sos-cfg-input" id="sosDirectKeyInput" placeholder="เว้นว่างไว้เพื่อใช้ Cloudflare Worker หลักฟรี" />
          </div>
          <div class="sos-cfg-row">
            <button type="button" class="sos-btn-sm primary" id="sosSaveCfgBtn">💾 บันทึก</button>
            <button type="button" class="sos-btn-sm" id="sosPingBtn">🔌 ทดสอบการเชื่อมต่อ AI</button>
            <button type="button" class="sos-btn-sm" id="sosResetCfgBtn">↺ คืนค่า Worker หลัก</button>
            <span id="sosPingResult" style="font-weight:600;color:#475569;"></span>
          </div>
        </div>

        <!-- PANE 1: INSTANT SEARCH -->
        <div class="sos-pane active" id="sosPaneSearch">
          <div class="sos-search-bar-wrap">
            <div class="sos-search-row">
              <input type="text" class="sos-input" id="sosSearchInput" placeholder="ค้นหาข้ามตำรา + WAR ROOM เช่น กฎ 1/3, IPB, OCOKA, ตาราง ๓-๑๖, ฝอ.1, COG, 3:1, RDSP..." autocomplete="off" />
              <button type="button" class="sos-ask-ai-mini" id="sosJumpToAiBtn">🤖 ให้ AI วิเคราะห์</button>
            </div>
            <div class="sos-filters" id="sosFilterRow">
              <button type="button" class="sos-filter-chip active" data-filter="ALL">ทั้งหมด</button>
              <button type="button" class="sos-filter-chip" data-filter="W1">📚 คลังตำรา &amp; IPB</button>
              <button type="button" class="sos-filter-chip" data-filter="W2">⚔️ WAR ROOM ห้องฝึก ฝอ.</button>
              <button type="button" class="sos-filter-chip" data-filter="นส. 100-9">นส. 100-9</button>
              <button type="button" class="sos-filter-chip" data-filter="รส. 101-5">รส. 101-5</button>
              <button type="button" class="sos-filter-chip" data-filter="ร่าง รส. 7 ขั้นตอน">ร่าง รส. 7 ขั้นตอน</button>
              <button type="button" class="sos-filter-chip" data-filter="บทที่ 6 : IPB">🗺️ บทที่ 6 : IPB</button>
            </div>
          </div>
          <div class="sos-results" id="sosResults"></div>
        </div>

        <!-- PANE 2: LIVE AI ANALYST CHAT -->
        <div class="sos-pane" id="sosPaneAi">
          <div class="sos-chat-scroll" id="sosChatScroll"></div>
          <div class="sos-chat-compose">
            <textarea class="sos-chat-textarea" id="sosChatInput" rows="1" placeholder="พิมพ์โจทย์หรือคำถามเพื่อให้ AI อาจารย์เสนาธิการช่วยวิเคราะห์จริง... (กด Enter เพื่อส่ง, Shift+Enter ขึ้นบรรทัดใหม่)"></textarea>
            <button type="button" class="sos-send-btn" id="sosSendBtn">วิเคราะห์ 🚀</button>
          </div>
        </div>

        <div class="sos-foot-hint">
          <span>ฐานข้อมูลกลาง คลังตำรา &amp; IPB + WAR ROOM (ADM / ฝอ.1 / ฝอ.2 / ฝอ.3) • เชื่อมต่อ AI สดผ่าน Gemini 3.5 Flash-Lite</span>
          <span>คีย์ลัด: <strong>Ctrl+K</strong> เปิด • <strong>Esc</strong> ปิด</span>
        </div>
      </div>
    `;

    document.body.appendChild(overlayEl);

    searchInputEl = document.getElementById("sosSearchInput");
    resultsEl = document.getElementById("sosResults");
    chatScrollEl = document.getElementById("sosChatScroll");
    chatInputEl = document.getElementById("sosChatInput");
    sendBtnEl = document.getElementById("sosSendBtn");
    statusPillEl = document.getElementById("sosStatusPill");
    settingsPanelEl = document.getElementById("sosSettingsPanel");
    pingResultEl = document.getElementById("sosPingResult");

    // Events
    overlayEl.addEventListener("click", e => {
      if (e.target === overlayEl) closeModal();
    });
    document.getElementById("sosCloseBtn").addEventListener("click", closeModal);

    overlayEl.querySelectorAll(".sos-tab").forEach(btn => {
      btn.addEventListener("click", () => switchTab(btn.dataset.sosTab));
    });

    document.getElementById("sosSettingsBtn").addEventListener("click", () => {
      settingsOpen = !settingsOpen;
      settingsPanelEl.classList.toggle("open", settingsOpen);
      if (settingsOpen) syncSettingsInputs();
    });

    document.getElementById("sosClearChatBtn").addEventListener("click", () => {
      chatMessages = [];
      renderChat();
    });

    document.getElementById("sosSaveCfgBtn").addEventListener("click", () => {
      const wUrl = document.getElementById("sosWorkerUrlInput").value.trim() || DEFAULT_WORKER_URL;
      const dKey = document.getElementById("sosDirectKeyInput").value.trim();
      aiConfig = {
        workerUrl: wUrl.replace(/\/+$/, ""),
        directApiKey: dKey,
        mode: dKey ? "direct" : "worker"
      };
      saveConfig(aiConfig);
      updateStatusPill();
      pingResultEl.style.color = "#059669";
      pingResultEl.textContent = "✅ บันทึกการตั้งค่าแล้ว";
    });

    document.getElementById("sosResetCfgBtn").addEventListener("click", () => {
      aiConfig = { workerUrl: DEFAULT_WORKER_URL, directApiKey: "", mode: "worker" };
      saveConfig(aiConfig);
      syncSettingsInputs();
      updateStatusPill();
      pingResultEl.style.color = "#059669";
      pingResultEl.textContent = "✅ คืนค่า Worker หลักเรียบร้อย";
    });

    document.getElementById("sosPingBtn").addEventListener("click", async () => {
      pingResultEl.style.color = "#2563eb";
      pingResultEl.textContent = "⏳ กำลังทดสอบ...";
      try {
        const res = await testAiConnection();
        pingResultEl.style.color = "#059669";
        pingResultEl.textContent = `✅ เชื่อมต่อสำเร็จ (${res.model || "gemini-3.5-flash-lite"})`;
      } catch (err) {
        pingResultEl.style.color = "#dc2626";
        pingResultEl.textContent = `❌ ${err.message}`;
      }
    });

    // Search interactions
    searchInputEl.addEventListener("input", () => renderSearchResults());
    searchInputEl.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        const q = searchInputEl.value.trim();
        if (q) {
          const hits = searchDB(q, currentFilter, 1);
          if (!hits.length) {
            sendQueryToAi(q);
          }
        }
      }
    });

    document.getElementById("sosJumpToAiBtn").addEventListener("click", () => {
      const q = searchInputEl.value.trim();
      switchTab("ai");
      if (q) {
        sendQueryToAi(q);
      } else {
        chatInputEl.focus();
      }
    });

    document.getElementById("sosFilterRow").addEventListener("click", e => {
      const chip = e.target.closest(".sos-filter-chip");
      if (!chip) return;
      currentFilter = chip.dataset.filter;
      document.querySelectorAll(".sos-filter-chip").forEach(c => c.classList.toggle("active", c === chip));
      renderSearchResults();
    });

    // Chat compose interactions
    sendBtnEl.addEventListener("click", () => {
      const q = chatInputEl.value.trim();
      if (q) sendQueryToAi(q);
    });
    chatInputEl.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        const q = chatInputEl.value.trim();
        if (q) sendQueryToAi(q);
      }
    });
    chatInputEl.addEventListener("input", () => {
      chatInputEl.style.height = "42px";
      chatInputEl.style.height = Math.min(chatInputEl.scrollHeight, 120) + "px";
    });

    updateStatusPill();
    renderSearchResults();
    renderChat();
  }

  function syncSettingsInputs() {
    document.getElementById("sosWorkerUrlInput").value = aiConfig.workerUrl || DEFAULT_WORKER_URL;
    document.getElementById("sosDirectKeyInput").value = aiConfig.directApiKey || "";
  }

  function updateStatusPill() {
    if (!statusPillEl) return;
    if (aiConfig.mode === "direct" && aiConfig.directApiKey) {
      statusPillEl.textContent = "🟢 AI สด (คีย์ส่วนตัว)";
    } else {
      statusPillEl.textContent = "🟢 AI สดพร้อมวิเคราะห์";
    }
  }

  function switchTab(tabName) {
    currentTab = tabName === "ai" ? "ai" : "search";
    overlayEl.querySelectorAll(".sos-tab").forEach(b => b.classList.toggle("active", b.dataset.sosTab === currentTab));
    document.getElementById("sosPaneSearch").classList.toggle("active", currentTab === "search");
    document.getElementById("sosPaneAi").classList.toggle("active", currentTab === "ai");
    document.getElementById("sosClearChatBtn").style.display = currentTab === "ai" ? "inline-flex" : "none";

    if (currentTab === "search") {
      setTimeout(() => searchInputEl && searchInputEl.focus(), 40);
    } else {
      setTimeout(() => chatInputEl && chatInputEl.focus(), 40);
    }
  }

  function openModal(initialTab) {
    buildModal();
    overlayEl.classList.add("open");
    document.body.style.overflow = "hidden";
    switchTab(initialTab || currentTab);
  }

  function closeModal() {
    if (!overlayEl) return;
    overlayEl.classList.remove("open");
    document.body.style.overflow = "";
  }

  // ==================== RENDER SEARCH RESULTS ====================
  function renderSearchResults() {
    if (!resultsEl) return;
    const q = (searchInputEl ? searchInputEl.value : "").trim();
    const hits = searchDB(q, currentFilter, 40);
    const totalDB = getDB().length;

    if (!hits.length) {
      resultsEl.innerHTML = `
        <div style="text-align:center;padding:28px 16px;color:#475569;">
          <div style="font-size:1.5rem;margin-bottom:6px;">🤔</div>
          <div style="font-weight:700;color:#0f172a;margin-bottom:4px;">ไม่พบคำว่า "${escapeHtml(q)}" แบบตรงตัวในดัชนี</div>
          <div style="font-size:0.84rem;margin-bottom:14px;">ลองส่งคำถามนี้ให้ <strong>AI อาจารย์เสนาธิการ</strong> ช่วยวิเคราะห์เชิงลึกและเชื่อมโยงหลักนิยมแทนได้เลยครับ</div>
          <button type="button" class="sos-ask-ai-mini" id="sosEmptyAskAi">🤖 ส่ง "${escapeHtml(q.slice(0, 36))}" ให้ AI วิเคราะห์สด</button>
        </div>
      `;
      const btn = document.getElementById("sosEmptyAskAi");
      if (btn) btn.addEventListener("click", () => sendQueryToAi(q));
      return;
    }

    const metaText = q
      ? `พบ ${hits.length} หัวข้อที่เกี่ยวข้อง (จากฐานข้อมูลทั้งหมด ${totalDB} หัวข้อ คลังตำรา + WAR ROOM)`
      : `ฐานข้อมูลพร้อมค้นหา ${totalDB} หัวข้อ — แสดง ${hits.length} รายการ (คลิกเพื่อกระโดดเปิดบทนั้นทันที)`;

    let html = `<div class="sos-result-meta"><span>${metaText}</span></div>`;
    hits.forEach(({ item }) => {
      html += `
        <div class="sos-card" data-item-id="${escapeHtml(item.id)}">
          <div class="sos-card-top">
            <span class="sos-sys-tag">${escapeHtml(item.system)}</span>
            <span class="sos-badge" style="background:${escapeHtml(item.bookColor || '#1e40af')}">${escapeHtml(item.book)}</span>
            <span class="sos-card-sec">${escapeHtml(item.section)}</span>
          </div>
          <div class="sos-card-title">${highlightText(item.title, q)}</div>
          <div class="sos-card-sum">${highlightText(item.summary || item.snippet, q)}</div>
        </div>
      `;
    });

    resultsEl.innerHTML = html;
    resultsEl.querySelectorAll(".sos-card").forEach(card => {
      card.addEventListener("click", () => {
        const id = card.dataset.itemId;
        const found = getDB().find(x => x.id === id);
        if (found) jumpToItem(found);
      });
    });
  }

  // ==================== RENDER LIVE AI CHAT ====================
  const STARTER_PROMPTS = [
    {
      label: "⏱️ คำนวณเวลา 1/3–2/3 (โจทย์ 24 ชม.)",
      prompt: "หน่วยได้รับภารกิจเวลา 0800 และต้องเริ่มเข้าตีเวลา 0800 วันรุ่งขึ้น ช่วยคำนวณเวลาตามกฎ 1/3–2/3 พร้อมแบ่งห้วงเวลา MDMP 7 ขั้นตอน และระบุว่า ฝอ.2 ต้องส่งผล IPB ให้ ฝอ.3 ตอนไหน?"
    },
    {
      label: "🎯 เทียบ นส.100-9 vs ร่าง รส.7 ขั้นตอน",
      prompt: "เปรียบเทียบความแตกต่างสำคัญระหว่าง MDMP ใน นส. 100-9 กับ (ร่าง) รส. 7 ขั้นตอน เป็นตาราง พร้อมสรุปจุดที่มักออกสอบ"
    },
    {
      label: "🧠 วิธีแยก COG–CC–CR–CV ไม่ให้โดนติง",
      prompt: "อธิบายวิธีแยก COG, CC, CR, CV ในการทำ ADM ไม่ให้โดนอาจารย์ติง พร้อมยกตัวอย่างประกอบให้เห็นภาพชัด"
    },
    {
      label: "⚔️ วิเคราะห์ Combat Ratio & แก้เกม ฝอ.3",
      prompt: "หากฝ่ายเรามี 3 พัน.ร. ความพร้อมรบ 85% ต้องเข้าตีที่มั่นดัดแปลงข้าศึก 1 พัน.ร. เต็มอัตรา อัตราส่วนกำลังรบผ่านเกณฑ์หลักนิยมหรือไม่ และ ฝอ.3 ควรเสนอแนวทางแก้ยังไง?"
    }
  ];

  function renderChat() {
    if (!chatScrollEl) return;

    if (!chatMessages.length) {
      chatScrollEl.innerHTML = `
        <div class="sos-welcome-box">
          <div class="sos-welcome-title">🎖️ อาจารย์เสนาธิการ AI (วิเคราะห์สดด้วย Gemini 3.5 Flash-Lite + ฐานข้อมูลคลังตำรา & WAR ROOM)</div>
          <div class="sos-welcome-sub">
            พิมพ์โจทย์คำนวณเวลา, เปรียบเทียบตำรา, ตรวจร่าง Problem Statement/Mission Statement หรือถามต่อยอดได้ต่อเนื่อง ระบบจะดึงหลักนิยมที่เกี่ยวข้องจากตำรา 3 เล่ม + ห้องปฏิบัติการ W2 ไปประกอบการคิดวิเคราะห์จริงให้ครับ
          </div>
          <div class="sos-starters">
            ${STARTER_PROMPTS.map((s, idx) => `
              <button type="button" class="sos-starter-btn" data-starter-idx="${idx}">
                <strong>${escapeHtml(s.label)}</strong>
                <span>${escapeHtml(s.prompt.slice(0, 74))}...</span>
              </button>
            `).join("")}
          </div>
        </div>
      `;
      chatScrollEl.querySelectorAll(".sos-starter-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          const item = STARTER_PROMPTS[parseInt(btn.dataset.starterIdx, 10)];
          if (item) sendQueryToAi(item.prompt);
        });
      });
      return;
    }

    let html = "";
    chatMessages.forEach((msg, idx) => {
      if (msg.role === "user") {
        html += `
          <div class="sos-msg user">
            <div class="sos-bubble">${escapeHtml(msg.text).replace(/\n/g, "<br>")}</div>
          </div>
        `;
      } else if (msg.loading) {
        html += `
          <div class="sos-msg model">
            <div class="sos-bubble">
              <div class="sos-thinking">
                <span class="sos-spinner"></span>
                <span>กำลังค้นหลักนิยม คลังตำรา + WAR ROOM (${msg.ctxCount || 0} แหล่ง) และส่งให้ AI วิเคราะห์โจทย์จริง...</span>
              </div>
            </div>
          </div>
        `;
      } else if (msg.error) {
        html += `
          <div class="sos-msg model is-error">
            <div class="sos-bubble">
              <div style="font-weight:700;margin-bottom:4px;">⚠️ ไม่สามารถเชื่อมต่อ AI วิเคราะห์สดได้ชั่วคราว</div>
              <div style="font-size:0.84rem;margin-bottom:8px;">สาเหตุ: ${escapeHtml(msg.text)}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="sos-btn-sm primary" data-retry-idx="${idx}">🔄 ลองส่งใหม่อีกครั้ง</button>
                <button type="button" class="sos-btn-sm" data-open-cfg="1">⚙️ เช็กการตั้งค่า Worker</button>
              </div>
            </div>
          </div>
        `;
      } else {
        const ctxChips = (msg.contexts || []).slice(0, 5).map((c, ci) => `
          <button type="button" class="sos-cite-chip" data-cite-id="${escapeHtml(c.id)}" title="${escapeHtml(c.section + ' : ' + c.title)}">
            📖 [${ci + 1}] ${escapeHtml(c.book)}
          </button>
        `).join("");

        html += `
          <div class="sos-msg model">
            <div class="sos-bubble">
              <div class="sos-md-body">${renderMarkdown(msg.text, msg.contexts)}</div>
              <div class="sos-msg-foot">
                <div class="sos-sources-row">${ctxChips}</div>
                <button type="button" class="sos-btn-sm" data-copy-idx="${idx}">📋 คัดลอกคำตอบ</button>
              </div>
            </div>
          </div>
        `;
      }
    });

    chatScrollEl.innerHTML = html;
    chatScrollEl.scrollTop = chatScrollEl.scrollHeight;

    // Bind interactive citation chips
    chatScrollEl.querySelectorAll(".sos-cite-chip[data-cite-id]").forEach(btn => {
      btn.addEventListener("click", () => {
        const found = getDB().find(x => x.id === btn.dataset.citeId);
        if (found) jumpToItem(found);
      });
    });

    // Bind copy buttons
    chatScrollEl.querySelectorAll("[data-copy-idx]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const m = chatMessages[parseInt(btn.dataset.copyIdx, 10)];
        if (!m) return;
        try {
          await navigator.clipboard.writeText(m.text);
          btn.textContent = "✅ คัดลอกแล้ว";
          setTimeout(() => (btn.textContent = "📋 คัดลอกคำตอบ"), 1600);
        } catch (_) {
          btn.textContent = "⚠️ คัดลอกไม่ได้";
        }
      });
    });

    // Bind retry / cfg buttons
    chatScrollEl.querySelectorAll("[data-retry-idx]").forEach(btn => {
      btn.addEventListener("click", () => {
        const errIdx = parseInt(btn.dataset.retryIdx, 10);
        const prevUser = chatMessages[errIdx - 1];
        if (prevUser && prevUser.role === "user") {
          const q = prevUser.text;
          chatMessages.splice(errIdx - 1, 2);
          sendQueryToAi(q);
        }
      });
    });
    chatScrollEl.querySelectorAll("[data-open-cfg]").forEach(btn => {
      btn.addEventListener("click", () => {
        settingsOpen = true;
        settingsPanelEl.classList.add("open");
        syncSettingsInputs();
      });
    });
  }

  async function sendQueryToAi(question) {
    const q = (question || "").trim();
    if (!q || isAiBusy) return;

    switchTab("ai");
    if (chatInputEl) {
      chatInputEl.value = "";
      chatInputEl.style.height = "42px";
    }

    isAiBusy = true;
    if (sendBtnEl) sendBtnEl.disabled = true;

    // Retrieve top 8 relevant contexts across W1 + W2
    const retrieved = searchDB(q, "ALL", 8).map(x => x.item);
    const historySnapshot = chatMessages.slice();

    chatMessages.push({ role: "user", text: q });
    chatMessages.push({ role: "model", loading: true, ctxCount: retrieved.length });
    renderChat();

    try {
      const res = await callLiveAI(q, retrieved, historySnapshot);
      chatMessages.pop();
      chatMessages.push({
        role: "model",
        text: res.answer,
        model: res.model,
        contexts: retrieved
      });
    } catch (err) {
      chatMessages.pop();
      chatMessages.push({
        role: "model",
        error: true,
        text: err.message || "เกิดข้อผิดพลาดระหว่างเชื่อมต่อเครือข่าย"
      });
    } finally {
      isAiBusy = false;
      if (sendBtnEl) sendBtnEl.disabled = false;
      renderChat();
      if (chatInputEl) chatInputEl.focus();
    }
  }

  // ==================== GLOBAL SHORTCUTS & INIT ====================
  function bindGlobalShortcuts() {
    document.addEventListener("keydown", e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (overlayEl && overlayEl.classList.contains("open")) {
          closeModal();
        } else {
          openModal("search");
        }
      } else if (e.key === "Escape" && overlayEl && overlayEl.classList.contains("open")) {
        e.preventDefault();
        closeModal();
      }
    });
  }

  function init() {
    injectStyles();
    mountTriggerButton();
    bindGlobalShortcuts();
    checkInitialHashJump();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // Expose minimal API if any page wants to open AI directly
  window.StaffOSSearch = {
    open: (tab) => openModal(tab || "search"),
    askAI: (q) => { openModal("ai"); if (q) sendQueryToAi(q); },
    close: closeModal
  };
})();
