/* =========================================================
   NORA CORE 4,7B — chat client v4
   одна модель · память · дообучение · скачивание файлов
   ========================================================= */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // Куда отправлять запросы к Норе.
  // Локально — тот же адрес. На GitHub Pages — адрес туннеля из настроек.
  const API_KEY = "nora.api.v1";
  const TOKEN_KEY = "nora.token.v1";
  const IS_REMOTE = !["localhost", "127.0.0.1", "::1"].includes(location.hostname);

  function readStore(key) {
    try { return localStorage.getItem(key) || ""; } catch { return ""; }
  }

  function writeStore(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch { /* приватный режим — просто не запомним */ }
  }

  const API_BASE = readStore(API_KEY).replace(/\/+$/, "");
  const TOKEN_META = document.querySelector('meta[name="nora-token"]');
  const TOKEN = (TOKEN_META && TOKEN_META.content) || readStore(TOKEN_KEY);

  const apiUrl = (path) => `${API_BASE}${path}`;

  if (TOKEN || API_BASE) {
    const rawFetch = window.fetch.bind(window);
    window.fetch = (url, options = {}) => {
      if (typeof url === "string" && url.includes("/api/")) {
        const headers = { ...(options.headers || {}) };
        if (TOKEN) headers["X-Nora-Token"] = TOKEN;
        options = { ...options, headers };
      }
      return rawFetch(url, options);
    };
  }

  const stage = $("stage");
  const chat = $("chat");
  const form = $("form");
  const input = $("input");
  const sendBtn = $("send");
  const fileInput = $("file");
  const pickImage = $("pickImage");
  const attach = $("attach");
  const attachImg = $("attachImg");
  const attachRemove = $("attachRemove");
  const statusEl = $("status");
  const statusText = $("statusText");
  const rotator = $("rotator");
  const chips = $("chips");

  const sidebar = $("sidebar");
  const backdrop = $("backdrop");
  const menuBtn = $("menuBtn");
  const sidebarClose = $("sidebarClose");
  const newChatBtn = $("newChat");
  const chatList = $("chatList");
  const chatCount = $("chatCount");
  const chatTitle = $("chatTitle");
  const chatSub = $("chatSub");

  const memoryBtn = $("memoryBtn");
  const memoryCount = $("memoryCount");
  const learnBtn = $("learnBtn");
  const learnCount = $("learnCount");

  const memoryModal = $("memoryModal");
  const memoryClose = $("memoryClose");
  const memoryList = $("memoryList");
  const memoryForm = $("memoryForm");
  const memoryInput = $("memoryInput");
  const memoryHint = $("memoryHint");

  const learnModal = $("learnModal");
  const learnClose = $("learnClose");
  const learnChats = $("learnChats");
  const learnPairs = $("learnPairs");
  const prepareBtn = $("prepareBtn");
  const learnHint = $("learnHint");

  const connectModal = $("connectModal");
  const connectClose = $("connectClose");
  const connectForm = $("connectForm");
  const connectUrl = $("connectUrl");
  const connectToken = $("connectToken");
  const connectHint = $("connectHint");

  const toastEl = $("toast");

  const CHATS_KEY = "nora.chats.v4";
  const MODE_KEY = "nora.mode.v1"; // старый ключ — просто чистим
  const LEGACY_KEY = "nora.chat.v2";
  const MAX_HISTORY = 16;
  const MAX_CHATS = 60;

  const MODEL_LABEL = "Nora Core 4,7B";

  const state = {
    chats: [],
    activeId: null,
    generating: false,
    controller: null,
    image: null,
  };

  /* ------------------------------------------------ markdown */

  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));

  function renderInline(escaped) {
    const codes = [];
    let text = escaped.replace(/`([^`\n]+)`/g, (_, code) => {
      codes.push(code);
      return `\u0000${codes.length - 1}\u0000`;
    });
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    text = text.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
    return text;
  }

  function renderTextBlock(escaped) {
    const lines = escaped.split("\n");
    let html = "";
    let list = null;
    let para = [];

    const flushPara = () => {
      if (para.length) {
        html += `<p>${renderInline(para.join(" "))}</p>`;
        para = [];
      }
    };
    const flushList = () => {
      if (list) {
        html += `</${list}>`;
        list = null;
      }
    };

    for (const raw of lines) {
      const line = raw.trimEnd();

      if (!line.trim()) { flushPara(); flushList(); continue; }

      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      if (heading) {
        flushPara(); flushList();
        const level = Math.min(4, heading[1].length + 1);
        html += `<h${level}>${renderInline(heading[2])}</h${level}>`;
        continue;
      }

      if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
        flushPara(); flushList();
        html += '<div class="rule"></div>';
        continue;
      }

      const bullet = /^[-*•]\s+(.*)$/.exec(line);
      if (bullet) {
        flushPara();
        if (list !== "ul") { flushList(); html += "<ul>"; list = "ul"; }
        html += `<li>${renderInline(bullet[1])}</li>`;
        continue;
      }

      const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
      if (numbered) {
        flushPara();
        if (list !== "ol") { flushList(); html += "<ol>"; list = "ol"; }
        html += `<li>${renderInline(numbered[1])}</li>`;
        continue;
      }

      if (list) flushList();
      para.push(line.trim());
    }

    flushPara();
    flushList();
    return html;
  }

  /* ------------------------------------------------ math */
  // Модель иногда пишет LaTeX. Показываем его человеческими символами:
  // \sqrt{50} -> √50, x^{2} -> x², \frac{a}{b} -> a/b, \cdot -> ·.

  const SUP_MAP = {
    "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵",
    "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻",
    "=": "⁼", "(": "⁽", ")": "⁾", "n": "ⁿ", "i": "ⁱ", "x": "ˣ", "y": "ʸ",
  };

  const SUB_MAP = {
    "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅",
    "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋",
    "=": "₌", "(": "₍", ")": "₎", "n": "ₙ", "i": "ᵢ", "j": "ⱼ", "k": "ₖ", "x": "ₓ",
  };

  const GREEK = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
    zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ",
    nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ",
    phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  };

  const MATH_OPS = {
    cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤",
    ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡",
    infty: "∞", to: "→", rightarrow: "→", leftarrow: "←", iff: "⇔",
    degree: "°", circ: "°", angle: "∠", triangle: "△", parallel: "∥",
    perp: "⊥", in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩",
  };

  const script = (value, map) =>
    [...String(value)].map((ch) => map[ch] || ch).join("");

  const MATH_HINT = /\\[a-zA-Z()[\]$]|\$\$|\^|_\{|_(?:[0-9nijkx])(?![a-zA-Zа-яА-Я])/;

  function prettyMath(source) {
    let text = String(source || "");
    // Обычный текст не трогаем: иначе пути вида C:\Users и слова с «_» ломаются.
    if (!MATH_HINT.test(text)) return text;

    // Прячем Windows-пути, чтобы не съесть обратные слэши.
    const paths = [];
    text = text.replace(/[A-Za-z]:\\[^\s,;)]+/g, (match) => {
      paths.push(match);
      return `\u0001${paths.length - 1}\u0001`;
    });

    // разделители LaTeX: \( \) \[ \] $$ 
    text = text.replace(/\\[()[\]]/g, "").replace(/\$\$/g, "");
    text = text.replace(/\\left|\\right/g, "");
    text = text.replace(/\\text\s*\{([^{}]*)\}/g, "$1");
    text = text.replace(/\\mathrm\s*\{([^{}]*)\}/g, "$1");
    text = text.replace(/\\[,;:!]/g, " ");
    text = text.replace(/\\quad|\\qquad/g, "  ");
    text = text.replace(/\\\\/g, "\n");

    // \frac{a}{b}
    for (let i = 0; i < 8; i += 1) {
      const next = text.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => {
        const wrap = (part) => (/^[0-9a-zA-Zα-ωΑ-Ωπ√.]+$/.test(part) ? part : `(${part})`);
        return `${wrap(a)}/${wrap(b)}`;
      });
      if (next === text) break;
      text = next;
    }

    // \sqrt{x} и \sqrt[3]{x}
    for (let i = 0; i < 8; i += 1) {
      const next = text.replace(/\\sqrt\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g, (_, index, body) => {
        const prefix = index ? script(index, SUP_MAP) : "";
        return /^[0-9a-zA-Zα-ωΑ-Ωπ.]+$/.test(body) ? `${prefix}√${body}` : `${prefix}√(${body})`;
      });
      if (next === text) break;
      text = next;
    }

    // степени и индексы
    for (let i = 0; i < 6; i += 1) {
      const next = text
        .replace(/\^\{([^{}]+)\}/g, (_, value) => script(value, SUP_MAP))
        .replace(/\^([0-9nixy+\-=()])/g, (_, value) => SUP_MAP[value] || value)
        .replace(/_\{([^{}]+)\}/g, (_, value) => script(value, SUB_MAP))
        .replace(/_([0-9nijkx])(?![a-zA-Zа-яА-Я])/g, (_, value) => SUB_MAP[value] || value);
      if (next === text) break;
      text = next;
    }

    // греческие буквы и операторы
    text = text.replace(/\\([a-zA-Z]+)/g, (_, name) =>
      GREEK[name] || MATH_OPS[name] || name);

    // остатки LaTeX
    text = text.replace(/[{}]/g, "").replace(/\\/g, "");
    text = text.replace(/\u0001(\d+)\u0001/g, (_, index) => paths[Number(index)]);
    return text.replace(/[ \t]{2,}/g, " ");
  }

  const EXT = {
    python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts",
    html: "html", htm: "html", css: "css", json: "json", sql: "sql", bash: "sh", sh: "sh",
    shell: "sh", powershell: "ps1", ps1: "ps1", c: "c", cpp: "cpp", "c++": "cpp",
    csharp: "cs", cs: "cs", java: "java", go: "go", rust: "rs", rs: "rs", php: "php",
    ruby: "rb", rb: "rb", kotlin: "kt", swift: "swift", yaml: "yml", yml: "yml",
    xml: "xml", svg: "svg", markdown: "md", md: "md", text: "txt", txt: "txt",
  };

  const FILE_NAMES = {
    html: "index.html",
    python: "script.py",
    py: "script.py",
    javascript: "script.js",
    js: "script.js",
    typescript: "script.ts",
    css: "style.css",
    json: "data.json",
    sql: "query.sql",
    bash: "script.sh",
    sh: "script.sh",
    powershell: "script.ps1",
    ps1: "script.ps1",
    markdown: "text.md",
    md: "text.md",
    svg: "image.svg",
  };

  function detectLang(lang, code) {
    let key = String(lang || "").trim().toLowerCase();
    if (key.startsWith("language-")) key = key.slice(9);
    if (!key) {
      const head = String(code || "").trim().slice(0, 160).toLowerCase();
      if (/^<!doctype html|^<html|^<head|^<body/.test(head)) key = "html";
      else if (/^import |^from \w+ import |^def |^print\(|^class \w+.*:/.test(head)) key = "python";
      else if (/^function |^const |^let |^var |^document\./.test(head)) key = "javascript";
    }
    return key;
  }

  function fileNameFor(lang) {
    return FILE_NAMES[lang] || `nora.${EXT[lang] || "txt"}`;
  }

  function renderCode(code, lang) {
    const key = detectLang(lang, code);
    const label = key || "code";
    const file = fileNameFor(key);
    const mime = key === "html" ? "text/html;charset=utf-8" : "text/plain;charset=utf-8";
    const open = key === "html"
      ? '<button class="open" type="button" title="Открыть в новой вкладке">открыть</button>'
      : "";
    return (
      `<div class="code" data-lang="${escapeHtml(key)}" data-file="${escapeHtml(file)}" data-mime="${mime}">` +
        '<div class="code__bar">' +
          `<span class="code__lang">${escapeHtml(label)}</span>` +
          '<div class="code__actions">' +
            open +
            `<button class="dl" type="button">скачать ${escapeHtml(file)}</button>` +
          "</div>" +
        "</div>" +
        `<pre><code>${escapeHtml(code)}</code></pre>` +
      "</div>"
    );
  }

  function renderMarkdown(source) {
    if (!source) return "";
    const out = [];
    const fence = /```([^\n`]*)\n([\s\S]*?)(?:```|$)/g;
    let last = 0;
    let match;

    while ((match = fence.exec(source)) !== null) {
      out.push(renderTextBlock(escapeHtml(prettyMath(source.slice(last, match.index)))));
      out.push(renderCode(match[2], match[1].trim()));
      last = fence.lastIndex;
    }
    out.push(renderTextBlock(escapeHtml(prettyMath(source.slice(last)))));
    return out.join("");
  }

  function hasDownloadable(source) {
    return /```([^\n`]*)\n/.test(source || "");
  }

  /* -------------------------------------------------- render */

  const nearBottom = () =>
    stage.scrollHeight - stage.scrollTop - stage.clientHeight < 160;

  function scrollDown(force) {
    if (force || nearBottom()) stage.scrollTop = stage.scrollHeight;
  }

  function buildUser(text, images) {
    const wrap = document.createElement("article");
    wrap.className = "msg msg--user";

    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = text;

    if (images && images.length) {
      const row = document.createElement("div");
      row.className = "bubble__imgs";
      for (const src of images) {
        const link = document.createElement("a");
        link.href = src;
        link.target = "_blank";
        link.rel = "noopener";
        const img = document.createElement("img");
        img.src = src;
        img.alt = "Прикреплённое изображение";
        link.appendChild(img);
        row.appendChild(link);
      }
      bubble.appendChild(row);
    }

    wrap.appendChild(bubble);
    return wrap;
  }

  const FROG_SVG = [
    '<svg class="frog" viewBox="0 0 16 14" shape-rendering="crispEdges" focusable="false" aria-hidden="true">',
    '<g class="frog__body" fill="currentColor">',
    '<rect x="3" y="1" width="3" height="3"/><rect x="10" y="1" width="3" height="3"/>',
    '<rect x="3" y="2" width="10" height="2"/><rect x="2" y="3" width="12" height="9"/>',
    '<rect x="1" y="5" width="1" height="5"/><rect x="14" y="5" width="1" height="5"/>',
    '<rect x="3" y="12" width="3" height="1"/><rect x="10" y="12" width="3" height="1"/>',
    "</g>",
    '<g class="frog__eyes">',
    '<rect x="3.5" y="1.5" width="2" height="2" fill="#ffffff"/><rect x="10.5" y="1.5" width="2" height="2" fill="#ffffff"/>',
    '<rect x="4" y="2" width="1" height="1" fill="#0b2b19"/><rect x="11" y="2" width="1" height="1" fill="#0b2b19"/>',
    "</g>",
    '<g class="frog__face" fill="#cafcca">',
    '<rect x="6" y="5" width="1" height="1"/><rect x="9" y="5" width="1" height="1"/>',
    '<rect x="4" y="7" width="1" height="1"/><rect x="11" y="7" width="1" height="1"/>',
    '<rect x="5" y="8" width="6" height="1"/>',
    "</g></svg>",
  ].join("");

  function botHead() {
    const head = document.createElement("div");
    head.className = "msg__head";
    head.innerHTML =
      `<span class="msg__avatar">${FROG_SVG}</span>` +
      `<span class="msg__tag">${MODEL_LABEL}</span>`;
    return head;
  }

  function buildAssistant() {
    const wrap = document.createElement("article");
    wrap.className = "msg msg--bot";

    const body = document.createElement("div");
    body.className = "msg__body";
    body.innerHTML =
      '<div class="thinking"><span></span><span></span><span></span><em>думает</em></div>';

    wrap.append(botHead(), body);
    return { wrap, body };
  }

  function appendMessage(message) {
    let node;
    if (message.role === "user") {
      node = buildUser(message.content, message.images);
    } else {
      node = document.createElement("article");
      node.className = "msg msg--bot";
      const body = document.createElement("div");
      body.className = "msg__body";
      body.innerHTML = renderMarkdown(message.content);
      node.append(botHead(), body);
    }
    chat.appendChild(node);
    scrollDown(true);
  }

  /* -------------------------------------------------- store */

  const uid = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function activeChat() {
    return state.chats.find((item) => item.id === state.activeId) || null;
  }

  function trimTitle(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    const title = clean.slice(0, 52).trim();
    return title.length ? title : "Новая беседа";
  }

  function saveChats() {
    try {
      const payload = state.chats.slice(0, MAX_CHATS).map((item) => ({
        id: item.id,
        title: item.title,
        updatedAt: item.updatedAt,
        messages: item.messages.slice(-80).map((message) => ({
          role: message.role,
          content: message.content,
        })),
      }));
      localStorage.setItem(CHATS_KEY, JSON.stringify(payload));
    } catch {
      /* переполнено — не критично */
    }
  }

  function loadChats() {
    try {
      const raw = JSON.parse(localStorage.getItem(CHATS_KEY) || "[]");
      if (Array.isArray(raw) && raw.length) {
        state.chats = raw
          .filter((item) => item && typeof item.id === "string" && Array.isArray(item.messages))
          .map((item) => ({
            id: item.id,
            title: typeof item.title === "string" ? item.title : "Беседа",
            updatedAt: Number(item.updatedAt) || Date.now(),
            messages: item.messages.filter(
              (message) =>
                message &&
                typeof message.content === "string" &&
                (message.role === "user" || message.role === "assistant"),
            ),
          }));
      }
    } catch {
      state.chats = [];
    }

    // перенос старой единственной беседы
    if (!state.chats.length) {
      try {
        const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || "[]");
        if (Array.isArray(legacy) && legacy.length) {
          state.chats = [{
            id: uid(),
            title: trimTitle(legacy[0].content || "Беседа"),
            updatedAt: Date.now(),
            messages: legacy,
          }];
          localStorage.removeItem(LEGACY_KEY);
        }
      } catch { /* ignore */ }
    }

    try {
      localStorage.removeItem(MODE_KEY);
    } catch { /* ignore */ }

    const sorted = [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt);
    state.activeId = sorted.length ? sorted[0].id : null;
  }

  function createChat() {
    const item = {
      id: uid(),
      title: "Новая беседа",
      updatedAt: Date.now(),
      messages: [],
    };
    state.chats.unshift(item);
    state.activeId = item.id;
    saveChats();
    renderChatList();
    paintChat();
    return item;
  }

  function ensureChat() {
    return activeChat() || createChat();
  }

  function renderChatList() {
    chatList.textContent = "";
    const sorted = [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt);
    chatCount.textContent = sorted.length ? String(sorted.length) : "0";

    if (!sorted.length) {
      const empty = document.createElement("p");
      empty.className = "chat-empty";
      empty.textContent = "Пока пусто. Задай первый вопрос — беседа появится здесь.";
      chatList.appendChild(empty);
      return;
    }

    for (const item of sorted) {
      const row = document.createElement("div");
      row.className = "chat-item" + (item.id === state.activeId ? " is-active" : "");
      row.dataset.id = item.id;

      const open = document.createElement("button");
      open.className = "chat-item__open";
      open.type = "button";
      open.dataset.open = item.id;

      const title = document.createElement("span");
      title.className = "chat-item__title";
      title.textContent = item.title || "Беседа";

      const meta = document.createElement("span");
      meta.className = "chat-item__meta";
      meta.textContent = stamp(item.updatedAt);

      open.append(title, meta);

      const del = document.createElement("button");
      del.className = "chat-item__del";
      del.type = "button";
      del.dataset.del = item.id;
      del.setAttribute("aria-label", "Удалить беседу");
      del.textContent = "×";

      row.append(open, del);
      chatList.appendChild(row);
    }
  }

  function stamp(ts) {
    const date = new Date(ts);
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    if (sameDay) return time;
    return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
  }

  function subline() {
    return API_BASE ? "через туннель · домашний сервер" : "локально · без облака";
  }

  function paintChat() {
    const item = activeChat();
    chat.textContent = "";
    document.body.classList.toggle("has-chat", Boolean(item && item.messages.length));

    if (!item) {
      chatTitle.textContent = "Новая беседа";
      chatSub.textContent = subline();
      return;
    }

    if (item.messages.length) {
      for (const message of item.messages) appendMessage(message);
      stage.scrollTop = stage.scrollHeight;
    }

    chatTitle.textContent = item.title;
    chatSub.textContent = subline();
  }

  function openChat(id) {
    if (state.generating && state.controller) state.controller.abort();
    state.activeId = id;
    renderChatList();
    paintChat();
    closeSidebar();
    if (window.innerWidth > 960) input.focus();
  }

  function deleteChat(id) {
    state.chats = state.chats.filter((item) => item.id !== id);
    if (state.activeId === id) {
      const rest = [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt);
      state.activeId = rest.length ? rest[0].id : null;
    }
    saveChats();
    renderChatList();
    paintChat();
    toast("Беседа удалена");
  }

  /* ------------------------------------------------ composer */

  function grow() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 178)}px`;
  }

  function clearImage() {
    state.image = null;
    attach.hidden = true;
    attachImg.removeAttribute("src");
    input.placeholder = "Напиши сообщение…";
  }

  function resetComposer() {
    input.value = "";
    grow();
    clearImage();
  }

  function setGenerating(flag) {
    state.generating = flag;
    document.body.classList.toggle("is-generating", flag);
    sendBtn.setAttribute("aria-label", flag ? "Остановить ответ" : "Отправить сообщение");
    chat.setAttribute("aria-busy", flag ? "true" : "false");
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const max = 1280;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.86));
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Не удалось прочитать изображение"));
      };
      img.src = url;
    });
  }

  async function acceptFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      state.image = dataUrl;
      attachImg.src = dataUrl;
      attach.hidden = false;
      input.placeholder = "Спроси про изображение…";
      input.focus();
    } catch {
      toast("Не получилось прочитать картинку");
    }
  }

  /* -------------------------------------------------- send */

  function apiMessages() {
    const item = activeChat();
    if (!item) return [];
    return item.messages.slice(-MAX_HISTORY).map((message) => {
      const out = { role: message.role, content: message.content };
      if (message.images && message.images.length) {
        out.images = message.images.map((src) => String(src).split(",").pop());
      }
      return out;
    });
  }

  async function sendMessage(rawText) {
    if (state.generating) return;

    const text = (rawText ?? input.value).trim();
    const image = state.image;
    if (!text && !image) return;

    const item = ensureChat();

    const userMessage = { role: "user", content: text || "Что на изображении?", ts: Date.now() };
    if (image) userMessage.images = [image];

    item.messages.push(userMessage);
    if (item.messages.length === 1) item.title = trimTitle(userMessage.content);
    item.updatedAt = Date.now();

    document.body.classList.add("has-chat");
    appendMessage(userMessage);
    chatTitle.textContent = item.title;
    chatSub.textContent = subline();
    renderChatList();

    resetComposer();
    setGenerating(true);

    const { wrap, body } = buildAssistant();
    chat.appendChild(wrap);
    scrollDown(true);

    let answer = "";
    let frame = null;
    let painted = false;

    const paint = () => {
      frame = null;
      const follow = nearBottom();
      body.innerHTML = renderMarkdown(answer) + '<span class="caret"></span>';
      painted = true;
      if (follow) stage.scrollTop = stage.scrollHeight;
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const keep = () => {
      answer = answer.trim();
      if (!answer) return;
      const already = item.messages[item.messages.length - 1];
      if (!(already && already.role === "assistant" && already.content === answer)) {
        item.messages.push({ role: "assistant", content: answer, ts: Date.now() });
      }
      item.updatedAt = Date.now();
    };

    try {
      const controller = new AbortController();
      state.controller = controller;

      const response = await fetch(apiUrl("/api/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiMessages() }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let detail = "";
        try {
          detail = (await response.json()).error || "";
        } catch { /* not json */ }
        throw new Error(detail || `HTTP ${response.status}`);
      }
      if (!response.body) throw new Error("Браузер не поддерживает потоковый ответ");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, cut).trim();
          buffer = buffer.slice(cut + 1);
          if (!line) continue;

          let data;
          try {
            data = JSON.parse(line);
          } catch {
            continue;
          }
          if (data.error) throw new Error(String(data.error));

          const piece = data.message && data.message.content;
          if (piece) {
            answer += piece;
            schedule();
          }
        }
      }

      if (frame) {
        cancelAnimationFrame(frame);
        frame = null;
      }

      answer = answer.trim();

      if (answer) {
        body.innerHTML = renderMarkdown(answer);
        keep();
        if (hasDownloadable(answer)) {
          toast("Код готов — нажми «скачать» у блока");
        }
      } else {
        body.innerHTML =
          '<p class="msg__body--error">Модель не вернула текст. Попробуй ещё раз' +
          " — иногда помогает переформулировать вопрос.</p>";
      }
    } catch (err) {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = null;
      }

      if (err && err.name === "AbortError") {
        answer = answer.trim();
        if (answer) {
          body.innerHTML = renderMarkdown(answer);
          keep();
        } else {
          wrap.remove();
        }
      } else if (answer.trim()) {
        body.innerHTML =
          renderMarkdown(answer.trim()) +
          '<p class="msg__body--error">Связь прервалась — ответ не дописан.</p>';
        keep();
      } else {
        body.innerHTML =
          '<p class="msg__body--error">Не получилось получить ответ. ' +
          `${escapeHtml(err && err.message ? err.message : "неизвестная ошибка")}. ` +
          (API_BASE
            ? "Проверь, что домашний компьютер включён и туннель запущен."
            : "Проверь, что Ollama запущен и модель <code>nora</code> собрана.") +
          "</p>";
        wrap.dataset.failed = "1";
      }
    } finally {
      setGenerating(false);
      state.controller = null;
      saveChats();
      renderChatList();
      if (!painted && answer) body.innerHTML = renderMarkdown(answer);
      input.focus();
    }
  }

  /* ------------------------------------------------ download */

  function saveBlob(name, text, mime) {
    const blob = new Blob([text], { type: mime || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function openInTab(text) {
    const blob = new Blob([text], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, "_blank");
    if (!win) toast("Разреши всплывающие окна, чтобы открыть страницу");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* -------------------------------------------------- toast */

  let toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-on"), 2600);
  }

  /* ------------------------------------------------ sidebar */

  function openSidebar() {
    document.body.classList.add("sidebar-open");
    backdrop.hidden = false;
  }

  function closeSidebar() {
    document.body.classList.remove("sidebar-open");
    backdrop.hidden = true;
  }

  /* ------------------------------------------------- memory */

  async function loadState() {
    if (IS_REMOTE && !API_BASE) return;
    try {
      const response = await fetch(apiUrl("/api/state"), { cache: "no-store" });
      const data = await response.json();
      if (Array.isArray(data.memory)) setMemoryCount(data.memory.length);
      if (data.learn) {
        learnChats.textContent = String(data.learn.chats ?? 0);
        learnPairs.textContent = String(data.learn.pairs ?? 0);
        learnCount.textContent = `${data.learn.chats ?? 0} диалогов`;
      }
    } catch { /* ignore */ }
  }

  function setMemoryCount(count) {
    memoryCount.textContent = count ? `${count} ${plural(count, "факт", "факта", "фактов")}` : "0 фактов";
  }

  function plural(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function paintMemory(items) {
    memoryList.textContent = "";
    setMemoryCount(items.length);
    if (!items.length) {
      const empty = document.createElement("li");
      empty.className = "memory-empty";
      empty.textContent = "Пока ничего. Напиши в чат: «запомни, что меня зовут Дима» — и факт появится здесь.";
      memoryList.appendChild(empty);
      return;
    }
    items.forEach((text, index) => {
      const row = document.createElement("li");
      const span = document.createElement("span");
      span.textContent = text;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";
      del.setAttribute("aria-label", "Удалить факт");
      del.addEventListener("click", async () => {
        try {
          const response = await fetch(apiUrl("/api/memory"), {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ index }),
          });
          const data = await response.json();
          paintMemory(data.memory || []);
        } catch {
          toast("Не удалось удалить факт");
        }
      });
      row.append(span, del);
      memoryList.appendChild(row);
    });
  }

  async function openMemory() {
    memoryModal.hidden = false;
    memoryHint.textContent = "";
    memoryList.textContent = "";
    try {
      const response = await fetch(apiUrl("/api/memory"), { cache: "no-store" });
      const data = await response.json();
      paintMemory(data.memory || []);
    } catch {
      paintMemory([]);
    }
    setTimeout(() => memoryInput.focus(), 80);
  }

  memoryForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = memoryInput.value.trim();
    if (!text) return;
    try {
      const response = await fetch(apiUrl("/api/memory"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await response.json();
      paintMemory(data.memory || []);
      memoryInput.value = "";
      memoryHint.textContent = "Запомнила. Факт уже добавлен в следующий ответ.";
      toast("Запомнила");
    } catch {
      memoryHint.textContent = "Сервер не ответил — проверь, запущен ли сайт.";
    }
  });

  /* -------------------------------------------------- learn */

  async function openLearn() {
    learnModal.hidden = false;
    learnHint.innerHTML = "Потом запусти <code>6_Дообучить.bat</code> — это займёт около 10 минут.";
    await loadState();
  }

  prepareBtn.addEventListener("click", async () => {
    prepareBtn.disabled = true;
    prepareBtn.textContent = "Собираю…";
    try {
      const response = await fetch(apiUrl("/api/learn"), { method: "POST" });
      const data = await response.json();
      learnPairs.textContent = String(data.pairs ?? 0);
      learnChats.textContent = String(data.chats ?? 0);
      if (data.pairs) {
        learnHint.innerHTML =
          `Готово: ${data.pairs} ${plural(data.pairs, "пара", "пары", "пар")} в файле ` +
          "<code>data/train_from_chat.jsonl</code>. Теперь запусти <code>6_Дообучить.bat</code>.";
        toast("Датасет собран");
      } else {
        learnHint.textContent =
          "Пока нечего брать: нужно несколько ответов Норы. Поговори с ней и попробуй снова.";
      }
    } catch {
      learnHint.textContent = "Сервер не ответил — проверь, запущен ли сайт.";
    } finally {
      prepareBtn.disabled = false;
      prepareBtn.textContent = "Подготовить датасет";
    }
  });

  /* ------------------------------------------------- status */

  function setStatus(mode, text) {
    statusEl.dataset.state = mode;
    statusText.textContent = text;
  }

  async function checkHealth() {
    if (IS_REMOTE && !API_BASE) {
      setStatus("offline", "не подключено");
      return;
    }
    try {
      const response = await fetch(apiUrl("/api/health"), { cache: "no-store" });
      const data = await response.json();
      if (data.ok && data.ready) {
        setStatus("online", API_BASE ? "онлайн" : "локально · онлайн");
      } else if (data.ok) {
        setStatus("offline", "модель не найдена");
      } else {
        setStatus("offline", "нет связи с Ollama");
      }
    } catch {
      setStatus("offline", API_BASE ? "нет связи с домом" : "нет связи с сервером");
    }
  }

  /* --------------------------------------------- connection */

  function openConnect() {
    connectModal.hidden = false;
    connectUrl.value = API_BASE;
    connectToken.value = readStore(TOKEN_KEY);
    connectHint.textContent = IS_REMOTE && !API_BASE
      ? "Сайт открыт не на твоём компьютере: без адреса туннеля чат не заработает."
      : "";
    setTimeout(() => connectUrl.focus(), 80);
  }

  connectForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const url = connectUrl.value.trim().replace(/\/+$/, "");
    if (url && !/^https?:\/\//i.test(url)) {
      connectHint.textContent = "Адрес должен начинаться с https://";
      return;
    }
    writeStore(API_KEY, url);
    writeStore(TOKEN_KEY, connectToken.value.trim());
    connectHint.textContent = "Готово, перезагружаю…";
    setTimeout(() => location.reload(), 400);
  });

  /* ------------------------------------------------ restore */

  function boot() {
    if (IS_REMOTE) document.body.classList.add("is-remote");
    loadChats();
    renderChatList();
    paintChat();
  }

  /* ------------------------------------------------- rotator */

  function startRotator() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const words = [
      "что угодно",
      "про бюджет",
      "про код",
      "про фото",
      "про планы",
      "про ужин",
    ];
    let index = 0;

    setInterval(() => {
      if (document.body.classList.contains("has-chat")) return;
      rotator.classList.remove("is-in");
      rotator.classList.add("is-out");
      setTimeout(() => {
        index = (index + 1) % words.length;
        rotator.textContent = words[index];
        rotator.classList.remove("is-out");
        rotator.classList.add("is-in");
      }, 400);
    }, 3400);
  }

  /* ------------------------------------------------ events */

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (state.generating) return;
    sendMessage();
  });

  sendBtn.addEventListener("click", (event) => {
    if (state.generating) {
      event.preventDefault();
      if (state.controller) state.controller.abort();
    }
  });

  input.addEventListener("input", grow);

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!state.generating) sendMessage();
    }
  });

  input.addEventListener("paste", (event) => {
    const items = event.clipboardData && event.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          acceptFile(file);
        }
        break;
      }
    }
  });

  form.addEventListener("dragover", (event) => {
    event.preventDefault();
    form.classList.add("is-drag");
  });

  form.addEventListener("dragleave", (event) => {
    if (!form.contains(event.relatedTarget)) form.classList.remove("is-drag");
  });

  form.addEventListener("drop", (event) => {
    event.preventDefault();
    form.classList.remove("is-drag");
    const file = event.dataTransfer && event.dataTransfer.files[0];
    if (file) acceptFile(file);
  });

  pickImage.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files[0]) acceptFile(fileInput.files[0]);
    fileInput.value = "";
  });

  attachRemove.addEventListener("click", () => {
    clearImage();
    input.focus();
  });

  chips.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    sendMessage(chip.dataset.q || chip.textContent);
  });

  newChatBtn.addEventListener("click", () => {
    if (state.generating && state.controller) state.controller.abort();
    const current = activeChat();
    if (current && !current.messages.length) {
      resetComposer();
      document.body.classList.remove("has-chat");
      chat.textContent = "";
      closeSidebar();
      input.focus();
      return;
    }
    createChat();
    resetComposer();
    chatTitle.textContent = "Новая беседа";
    chatSub.textContent = subline();
    document.body.classList.remove("has-chat");
    chat.textContent = "";
    closeSidebar();
    input.focus();
  });

  chatList.addEventListener("click", (event) => {
    const del = event.target.closest("[data-del]");
    if (del) {
      deleteChat(del.dataset.del);
      return;
    }
    const open = event.target.closest("[data-open]");
    if (open) openChat(open.dataset.open);
  });

  chat.addEventListener("click", (event) => {
    const block = event.target.closest(".code");
    if (!block) return;

    const code = block.querySelector("pre code").textContent;
    const file = block.dataset.file || "nora.txt";
    const mime = block.dataset.mime || "text/plain;charset=utf-8";

    if (event.target.closest(".dl")) {
      saveBlob(file, code, mime);
      toast(`Файл ${file} скачан`);
      return;
    }

    if (event.target.closest(".open")) {
      openInTab(code);
    }
  });

  menuBtn.addEventListener("click", openSidebar);
  sidebarClose.addEventListener("click", closeSidebar);
  backdrop.addEventListener("click", closeSidebar);

  memoryBtn.addEventListener("click", openMemory);
  memoryClose.addEventListener("click", () => { memoryModal.hidden = true; });
  memoryModal.addEventListener("click", (event) => {
    if (event.target === memoryModal) memoryModal.hidden = true;
  });

  learnBtn.addEventListener("click", openLearn);
  learnClose.addEventListener("click", () => { learnModal.hidden = true; });
  learnModal.addEventListener("click", (event) => {
    if (event.target === learnModal) learnModal.hidden = true;
  });

  statusEl.addEventListener("click", openConnect);
  connectClose.addEventListener("click", () => { connectModal.hidden = true; });
  connectModal.addEventListener("click", (event) => {
    if (event.target === connectModal) connectModal.hidden = true;
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      memoryModal.hidden = true;
      learnModal.hidden = true;
      connectModal.hidden = true;
      closeSidebar();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
      event.preventDefault();
      newChatBtn.click();
    }
  });

  /* ---------------------------------------------------- init */

  boot();
  checkHealth();
  loadState();
  setInterval(checkHealth, 20000);
  startRotator();
  grow();

  if (IS_REMOTE && !API_BASE) {
    setTimeout(openConnect, 700);
  }

  if (!document.body.classList.contains("has-chat")) {
    setTimeout(() => input.focus({ preventScroll: true }), 500);
  }
})();
