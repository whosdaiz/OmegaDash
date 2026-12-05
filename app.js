const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

function remapLegacyScriptKey(key) {
  return String(key || "").replace(/omegastats\.lua/gi, "omegadash.lua");
}

function normalizeHiddenScripts(value) {
  if (!Array.isArray(value)) return [];
  const next = [];
  const seen = new Set();
  for (const raw of value) {
    const key = remapLegacyScriptKey(String(raw || "").trim().slice(0, 80));
    if (!key || seen.has(key)) continue;
    if (!key.startsWith("id:") && !key.startsWith("name:")) continue;
    if (key === "name:") continue;
    seen.add(key);
    next.push(key);
    if (next.length >= 200) break;
  }
  return next;
}

function normalizeHiddenScriptFields(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [rawKey, rawFields] of Object.entries(value)) {
    const key = remapLegacyScriptKey(String(rawKey || "").trim().slice(0, 80));
    if (!key || key === "name:" || out[key]) continue;
    if (!key.startsWith("id:") && !key.startsWith("name:")) continue;
    const src = rawFields && typeof rawFields === "object" && !Array.isArray(rawFields)
      ? rawFields
      : Array.isArray(rawFields)
        ? Object.fromEntries(rawFields.map(name => [name, true]))
        : {};
    const fields = {};
    for (const [rawField, on] of Object.entries(src)) {
      const name = String(rawField || "").trim().slice(0, 80);
      if (!name || !on) continue;
      fields[name] = true;
      if (Object.keys(fields).length >= 80) break;
    }
    if (Object.keys(fields).length) out[key] = fields;
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

function cloneConfigSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  try {
    const parsed = JSON.parse(JSON.stringify(value));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeScriptBaselines(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [rawKey, rawCfg] of Object.entries(value)) {
    const key = remapLegacyScriptKey(String(rawKey || "").trim().slice(0, 80));
    if (!key || key === "name:" || out[key]) continue;
    if (!key.startsWith("id:") && !key.startsWith("name:")) continue;
    out[key] = cloneConfigSettings(rawCfg);
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

function normalizeLogColor(value) {
  const hex = String(value || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    const r = hex[1];
    const g = hex[2];
    const b = hex[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return "";
}

function normalizeLogScriptMap(value, asColor) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [raw, rawVal] of Object.entries(value)) {
    const src = String(raw || "").trim().slice(0, 80);
    if (!src) continue;
    if (asColor) {
      const color = normalizeLogColor(rawVal);
      if (!color) continue;
      out[src] = color;
    } else if (rawVal) {
      out[src] = true;
    }
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

function normalizeLogLineHighlights(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [raw, rawVal] of Object.entries(value)) {
    const key = String(raw || "").slice(0, 240);
    const color = normalizeLogColor(rawVal);
    if (!key || !color) continue;
    out[key] = color;
    if (Object.keys(out).length >= 500) break;
  }
  return out;
}

function asSteam64(value) {
  const text = String(value || "").trim();
  if (/^7656119\d{8,}$/.test(text)) return text;
  if (/^\d{1,16}$/.test(text)) {
    try {
      const n = BigInt(text);
      const base = 76561197960265728n;
      if (n > 0n && n < base) return String(n + base);
    } catch { /* ignore */ }
    return "";
  }
  const steam2 = /^STEAM_[0-5]:([01]):(\d+)$/i.exec(text);
  if (steam2) return String(BigInt(steam2[2]) * 2n + BigInt(steam2[1]) + 76561197960265728n);
  const steam3 = /\[U:1:(\d+)\]/i.exec(text);
  return steam3 ? asSteam64(steam3[1]) : "";
}

function closeUiSelects(except) {
  $$(".ui-select.open").forEach(wrap => {
    if (wrap === except) return;
    wrap.classList.remove("open");
    if (wrap._menu) {
      wrap._menu.hidden = true;
      wrap.appendChild(wrap._menu);
    }
  });
}

function placeUiSelectMenu(wrap) {
  const btn = wrap._btn;
  const menu = wrap._menu;
  if (!btn || !menu) return;
  const r = btn.getBoundingClientRect();
  const minW = r.width;
  menu.style.minWidth = `${minW}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - minW - 8))}px`;
  menu.hidden = false;
  const h = menu.offsetHeight;
  const below = r.bottom + 4;
  const top = below + h > window.innerHeight - 8 && r.top - 4 - h > 8 ? r.top - 4 - h : below;
  menu.style.top = `${top}px`;
}

function syncUiSelect(select) {
  if (!select) return;
  const wrap = select.closest(".ui-select");
  if (!wrap || !wrap._btn || !wrap._menu) return;
  const label = wrap._btn.querySelector("span");
  if (label) label.textContent = select.options[select.selectedIndex]?.text || "";
  wrap.classList.toggle("is-disabled", select.disabled);
  wrap.classList.toggle("is-tagged", select.classList.contains("match-mode") && Boolean(select.value));
  wrap._btn.disabled = select.disabled;
  wrap._menu.innerHTML = [...select.options].map(opt =>
    `<button type="button" class="${opt.value === select.value ? "is-active" : ""}" data-value="${esc(opt.value)}">${esc(opt.text)}</button>`
  ).join("");
  wrap._menu.querySelectorAll("button").forEach(item => {
    item.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const next = item.dataset.value;
      if (select.value !== next) {
        select.value = next;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      syncUiSelect(select);
      closeUiSelects();
    });
  });
}

function enhanceSelect(select) {
  if (!select) return;
  let wrap = select.closest(".ui-select");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "ui-select";
    if (select.classList.contains("match-mode")) wrap.classList.add("match-mode-wrap");
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ui-select-btn";
    btn.innerHTML = `<span></span><svg viewBox="0 0 24 24"><path d="m7 9 5 5 5-5"/></svg>`;
    const menu = document.createElement("div");
    menu.className = "ui-select-menu";
    menu.hidden = true;
    wrap.appendChild(btn);
    wrap.appendChild(menu);
    wrap._btn = btn;
    wrap._menu = menu;
    btn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (select.disabled) return;
      const open = !wrap.classList.contains("open");
      closeUiSelects(open ? wrap : null);
      wrap.classList.toggle("open", open);
      if (open) {
        syncUiSelect(select);
        document.body.appendChild(wrap._menu || menu);
        placeUiSelectMenu(wrap);
      } else {
        menu.hidden = true;
        wrap.appendChild(menu);
      }
    });
    menu.addEventListener("mousedown", event => event.stopPropagation());
    menu.addEventListener("click", event => event.stopPropagation());
  }
  wrap._btn = wrap._btn || wrap.querySelector(".ui-select-btn");
  wrap._menu = wrap._menu || wrap.querySelector(".ui-select-menu");
  syncUiSelect(select);
}

function bindUiSelects() {
  if (bindUiSelects.bound) return;
  bindUiSelects.bound = true;
  document.addEventListener("click", () => closeUiSelects());
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeUiSelects();
  });
  window.addEventListener("resize", () => closeUiSelects());
  document.addEventListener("scroll", () => closeUiSelects(), true);
}

function showToast(message) {
  if (!message) return;
  (showToast.queue ||= []).push(String(message));
  pumpToasts();
}

function pumpToasts() {
  if (showToast.busy) return;
  const toast = $("#toast");
  if (!toast) {
    showToast.queue = [];
    return;
  }
  const message = showToast.queue.shift();
  if (!message) return;
  showToast.busy = true;
  const copy = toast.querySelector("p");
  if (copy) copy.textContent = message;
  toast.classList.remove("show");
  void toast.offsetWidth;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
    showToast.busy = false;
    if (showToast.queue?.length) showToast.timer = setTimeout(pumpToasts, 160);
  }, 2200);
}

let confirmResolver = null;
let confirmMode = "action";

function resetConfirmChrome() {
  confirmMode = "action";
  const overlay = $("#confirmModal");
  const extra = $("#confirmExtra");
  const ok = $("#confirmOk");
  const cancel = $("#confirmCancel");
  overlay?.classList.remove("is-unsaved");
  if (extra) extra.hidden = true;
  if (cancel) {
    cancel.hidden = false;
    cancel.textContent = "Cancel";
  }
  if (ok) {
    ok.className = "danger-btn";
    ok.textContent = "Delete";
  }
}

function closeConfirm(result) {
  const overlay = $("#confirmModal");
  if (overlay) {
    overlay.classList.remove("open");
    overlay.hidden = true;
  }
  resetConfirmChrome();
  const resolve = confirmResolver;
  confirmResolver = null;
  resolve?.(result);
}

function confirmAction({ title, copy, confirmLabel = "Delete", kicker = "CONFIRM" } = {}) {
  return new Promise(resolve => {
    if (confirmResolver) confirmResolver(false);
    confirmResolver = resolve;
    confirmMode = "action";
    const overlay = $("#confirmModal");
    if (!overlay) {
      resolve(false);
      return;
    }
    resetConfirmChrome();
    confirmMode = "action";
    const kickerEl = $("#confirmKicker");
    const titleEl = $("#confirmTitle");
    const copyEl = $("#confirmCopy");
    const ok = $("#confirmOk");
    if (kickerEl) kickerEl.textContent = kicker;
    if (titleEl) titleEl.textContent = title || "Are you sure?";
    if (copyEl) copyEl.textContent = copy || "";
    if (ok) ok.textContent = confirmLabel;
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add("open"));
    $("#confirmCancel")?.focus();
  });
}

function confirmUnsavedScript() {
  return new Promise(resolve => {
    if (confirmResolver) confirmResolver("stay");
    confirmResolver = resolve;
    confirmMode = "unsaved";
    const overlay = $("#confirmModal");
    if (!overlay) {
      resolve("stay");
      return;
    }
    const extra = $("#confirmExtra");
    const ok = $("#confirmOk");
    const cancel = $("#confirmCancel");
    const kickerEl = $("#confirmKicker");
    const titleEl = $("#confirmTitle");
    const copyEl = $("#confirmCopy");
    overlay.classList.add("is-unsaved");
    if (kickerEl) kickerEl.textContent = "UNSAVED CHANGES";
    if (titleEl) titleEl.textContent = "Leave without saving?";
    if (copyEl) copyEl.textContent = "Save these values to Omega, or continue without saving.";
    if (extra) {
      extra.hidden = false;
      extra.textContent = "Continue without saving";
    }
    if (cancel) cancel.hidden = true;
    if (ok) {
      ok.className = "settings-save";
      ok.textContent = "Save";
    }
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add("open"));
    ok?.focus();
  });
}

function bindConfirmModal() {
  $("#confirmCancel")?.addEventListener("click", () => closeConfirm(confirmMode === "unsaved" ? "stay" : false));
  $("#confirmExtra")?.addEventListener("click", () => closeConfirm("discard"));
  $("#confirmOk")?.addEventListener("click", () => closeConfirm(confirmMode === "unsaved" ? "save" : true));
  $("#confirmModal")?.addEventListener("click", event => {
    if (event.target.id !== "confirmModal") return;
    closeConfirm(confirmMode === "unsaved" ? "stay" : false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!$("#confirmModal")?.classList.contains("open")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeConfirm(confirmMode === "unsaved" ? "stay" : false);
  });
}

const THEMES = {
  omega: { accent: "#79f2b0", accent2: "#3ddc97", gradient: ["#79f2b0", "#1a3d32"], blue: "#69a7ff", orange: "#ff9d66", red: "#ff6b78" },
  neon: { accent: "#ff4fd8", accent2: "#8b5cff", gradient: ["#ff4fd8", "#7aa2ff"], blue: "#34d9ff", orange: "#ffdf5d", red: "#ff4778" },
  aurora: { accent: "#8b9dff", accent2: "#ba70ff", gradient: ["#8b9dff", "#ba70ff"], blue: "#51e5ff", orange: "#ff9fe5", red: "#ff6f91" },
  ember: { accent: "#ffb347", accent2: "#ff5f6d", gradient: ["#ffb347", "#ff5f6d"], blue: "#7ec8ff", orange: "#ff7547", red: "#ff4d62" },
  violet: { accent: "#3800BA", accent2: "#4a1ad4", gradient: ["#3800BA", "#1c0068"], blue: "#7a8cff", orange: "#ffb07c", red: "#ff6b91" },
  prism: { accent: "#a855f7", accent2: "#7dd3fc", blue: "#67e8f9", orange: "#c4b5fd", red: "#f472b6", anim: "prism" },
  spectrum: { accent: "#ff4d4d", accent2: "#ffe14d", blue: "#3b82f6", orange: "#ff9f1c", red: "#ff3b3b", anim: "spectrum" },
  magma: { accent: "#ff3b30", accent2: "#ffd166", blue: "#ff8a4c", orange: "#ff7a18", red: "#ff2d2d", anim: "magma" },
  tide: { accent: "#22d3ee", accent2: "#2dd4bf", blue: "#38bdf8", orange: "#7dd3fc", red: "#fb7185", anim: "tide" },
  voltage: { accent: "#bef264", accent2: "#22d3ee", blue: "#67e8f9", orange: "#facc15", red: "#fb7185", anim: "voltage" }
};

function defaultCustomTheme(kind) {
  if (kind === "custom-anim") {
    return { name: "Custom", accent: "#e879f9", accent2: "#22d3ee", blue: "#67e8f9", orange: "#facc15", red: "#fb7185", animMode: "rgb" };
  }
  return { name: "Custom", accent: "#5eead4", accent2: "#14b8a6", blue: "#69a7ff", orange: "#ff9d66", red: "#ff6b78", gradientPct: 50, gradientFade: 80, gradientAngle: 135 };
}

const COLOR_SLOT_COUNT = 5;

function normalizeColorSlots(value) {
  const src = Array.isArray(value) ? value : [];
  return Array.from({ length: COLOR_SLOT_COUNT }, (_, i) => {
    const parsed = parseScriptColor(src[i]);
    return parsed ? parsed.hex8 : "";
  });
}

function clampInt(n, min, max, fallback) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function gradientBlendStops(pos, fade) {
  const p = clampInt(pos, 0, 100, 50);
  const f = clampInt(fade, 0, 100, 80);
  if (f <= 0) return { start: p, end: p };
  const half = f / 2;
  let start = p - half;
  let end = p + half;
  if (start < 0) {
    end = Math.min(100, end - start);
    start = 0;
  }
  if (end > 100) {
    start = Math.max(0, start - (end - 100));
    end = 100;
  }
  if (end < start) end = start;
  return { start, end };
}

function normalizeCustomTheme(value, kind) {
  const base = defaultCustomTheme(kind);
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const name = String(raw.name || base.name).trim().slice(0, 18) || base.name;
  const next = {
    name,
    accent: normalizeLogColor(raw.accent) || base.accent,
    accent2: normalizeLogColor(raw.accent2) || base.accent2,
    blue: normalizeLogColor(raw.blue) || base.blue,
    orange: normalizeLogColor(raw.orange) || base.orange,
    red: normalizeLogColor(raw.red) || base.red
  };
  if (kind === "custom-anim") {
    next.animMode = raw.animMode === "fade" ? "fade" : "rgb";
    return next;
  }
  next.gradientPct = clampInt(raw.gradientPct, 0, 100, base.gradientPct);
  next.gradientFade = clampInt(raw.gradientFade, 0, 100, base.gradientFade);
  next.gradientAngle = clampInt(raw.gradientAngle, 0, 360, base.gradientAngle);
  return next;
}

function customThemeSettings(kind) {
  if (kind === "custom-anim") return settings.customAnim || defaultCustomTheme(kind);
  return settings.customStatic || defaultCustomTheme(kind);
}

function isKnownTheme(name) {
  return Boolean(THEMES[name]) || name === "custom" || name === "custom-anim";
}

function themeDef(name = settings?.theme) {
  if (name === "custom") {
    const c = customThemeSettings("custom");
    return { accent: c.accent, accent2: c.accent2, gradient: [c.accent, c.accent2], gradientPct: c.gradientPct, gradientFade: c.gradientFade, gradientAngle: c.gradientAngle, blue: c.blue, orange: c.orange, red: c.red };
  }
  if (name === "custom-anim") {
    const c = customThemeSettings("custom-anim");
    return { accent: c.accent, accent2: c.accent2, blue: c.blue, orange: c.orange, red: c.red, anim: "custom", animMode: c.animMode };
  }
  return THEMES[name] || THEMES.omega;
}

function themeAccent() {
  return themeDef().accent;
}

function isAnimatedTheme(name = settings?.theme) {
  return Boolean(themeDef(name)?.anim);
}

const FROST_SCALE = 2;
const FROST_STRENGTH_DEFAULT = 8;

const defaultSettings = {
  theme: "omega", compactNav: false, altNav: false, frostNav: true, frostLogs: false, frostStrength: FROST_STRENGTH_DEFAULT, frostScale: FROST_SCALE, autoHideNav: false, reduceMotion: false, themeSpeed: 5, simulateLoot: false,
  staticGradients: false, bgFx: "off", bgFxOpts: {},
  hiddenScripts: [], hiddenScriptFields: {}, scriptBaselines: {}, scriptAutoSave: false, cloudSortPopular: false, cloudHideLibraries: true, omegaRestartOnStall: true, fullscreenMaximize: true,
  colorSlots: ["", "", "", "", ""],
  menuHotkey: "insert", menuAlwaysOnTop: true,
  logScriptColors: {}, logScriptHighlight: {}, logScriptHidden: {}, logLineHighlights: {},
  customStatic: defaultCustomTheme("custom"),
  customAnim: defaultCustomTheme("custom-anim")
};

let settings = { ...defaultSettings };

const BG_FX_MODES = ["off", "particles", "neural", "mesh", "hive", "stars"];
const BG_FX_DEFAULT_OPTS = {
  particles: { count: 6, speed: 5, attract: 5, size: 5, links: 3, click: 1, clickAmt: 5 },
  neural: { count: 6, speed: 3, link: 7, mouse: 7, glow: 6, click: 1, clickAmt: 5 },
  mesh: { density: 5, pull: 6, radius: 6, click: 1, clickAmt: 10, clickScale: 2 },
  hive: { density: 5, radius: 6, glow: 6, click: 1, clickAmt: 5 },
  stars: { density: 6, size: 5, sizeJitter: 5, twinkle: 4, twinkleSpeed: 5, parallax: 0, showers: 5, showerJitter: 0, meteorSize: 5, meteorJitter: 5, meteorSpeed: 5, meteorSpeedScale: 2, burnout: 4, burnoutJitter: 4 }
};
const BG_FX_FIELDS = {
  particles: [
    { key: "count", label: "Density", min: 1, max: 10 },
    { key: "speed", label: "Drift", min: 1, max: 10 },
    { key: "attract", label: "Mouse pull", min: 0, max: 10 },
    { key: "size", label: "Size", min: 1, max: 10 },
    { key: "links", label: "Links", min: 0, max: 10 },
    { key: "click", label: "Click effects", type: "toggle" },
    { key: "clickAmt", label: "Click amount", min: 1, max: 10 }
  ],
  neural: [
    { key: "count", label: "Density", min: 1, max: 10 },
    { key: "link", label: "Link distance", min: 1, max: 10 },
    { key: "speed", label: "Drift", min: 1, max: 10 },
    { key: "mouse", label: "Cursor links", min: 0, max: 10 },
    { key: "glow", label: "Glow", min: 0, max: 10 },
    { key: "click", label: "Click effects", type: "toggle" },
    { key: "clickAmt", label: "Click amount", min: 1, max: 10 }
  ],
  mesh: [
    { key: "density", label: "Grid density", min: 1, max: 10 },
    { key: "pull", label: "Warp", min: 0, max: 10 },
    { key: "radius", label: "Area of effect", min: 1, max: 10 },
    { key: "click", label: "Click effects", type: "toggle" },
    { key: "clickAmt", label: "Click amount", min: 1, max: 10 }
  ],
  hive: [
    { key: "density", label: "Cell size", min: 1, max: 10 },
    { key: "radius", label: "Area of effect", min: 1, max: 10 },
    { key: "glow", label: "Glow", min: 0, max: 10 },
    { key: "click", label: "Click effects", type: "toggle" },
    { key: "clickAmt", label: "Click amount", min: 1, max: 10 }
  ],
  stars: [
    { type: "section", label: "Stars" },
    { key: "density", label: "Count", min: 1, max: 10 },
    { key: "size", label: "Size", min: 1, max: 10 },
    { key: "sizeJitter", label: "Size randomness", min: 0, max: 10 },
    { key: "twinkle", label: "Twinkle count", min: 0, max: 10 },
    { key: "twinkleSpeed", label: "Twinkle speed", min: 1, max: 10 },
    { key: "parallax", label: "Mouse parallax", type: "toggle" },
    { type: "section", label: "Shooting stars" },
    { key: "showers", label: "Frequency", min: 0, max: 10 },
    { key: "showerJitter", label: "Random frequency", min: 0, max: 10 },
    { key: "meteorSize", label: "Size", min: 1, max: 10 },
    { key: "meteorJitter", label: "Size randomness", min: 0, max: 10 },
    { key: "meteorSpeed", label: "Speed", min: 1, max: 10 },
    { key: "burnout", label: "Burnout", min: 0, max: 10 },
    { key: "burnoutJitter", label: "Burnout randomness", min: 0, max: 10 }
  ]
};
const BG_FX_HINTS = {
  particles: "Dots drift and pull toward the cursor. Click to ease them apart.",
  neural: "Nearby nodes link into a web. Click to ease the cluster apart.",
  mesh: "A grid that warps and lights up around the cursor.",
  hive: "A honeycomb that lights up around the cursor.",
  stars: "A night sky with shooting stars from above."
};
const BG_FX_TITLES = {
  particles: "Edit particles",
  neural: "Edit neural",
  mesh: "Edit mesh",
  hive: "Edit hive",
  stars: "Edit stars"
};

function normalizeBgFx(value) {
  const name = String(value || "off").toLowerCase();
  if (name === "orbits") return "hive";
  if (name === "ripples") return "stars";
  return BG_FX_MODES.includes(name) ? name : "off";
}

function clampFxOpt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeBgFxOpts(value) {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const out = {};
  for (const [mode, fields] of Object.entries(BG_FX_FIELDS)) {
    const raw = src[mode] && typeof src[mode] === "object" ? src[mode] : {};
    const defaults = BG_FX_DEFAULT_OPTS[mode];
    const next = {};
    for (const field of fields) {
      if (!field.key) continue;
      next[field.key] = clampFxOpt(raw[field.key], field.min ?? 0, field.max ?? 1, defaults[field.key]);
    }
    if (mode === "mesh") {
      if (Number(raw.clickScale) !== 2) {
        if (Object.prototype.hasOwnProperty.call(raw, "clickAmt")) {
          next.clickAmt = Math.min(10, Math.max(1, Math.round(next.clickAmt * 10 / 3)));
        } else {
          next.clickAmt = defaults.clickAmt;
        }
      }
      next.clickScale = 2;
    }
    if (mode === "stars") {
      next.meteorSpeedScale = 2;
    }
    out[mode] = next;
  }
  return out;
}

function bgFxOptsFor(mode) {
  return { ...BG_FX_DEFAULT_OPTS[mode], ...(settings.bgFxOpts?.[mode] || {}) };
}

function saveSettings() {
  localStorage.setItem("omegaSettings", JSON.stringify(settings));
  const api = window.pywebview?.api;
  if (api?.save_ui_settings) {
    Promise.resolve(api.save_ui_settings(JSON.stringify(settings))).catch(() => {});
  }
}

function whenNativeReady() {
  return new Promise(resolve => {
    if (window.pywebview?.api) return resolve();
    window.addEventListener("pywebviewready", resolve, { once: true });
    setTimeout(resolve, 2000);
  });
}

async function loadPersistedSettings() {
  let local = {};
  let file = {};
  try { local = JSON.parse(localStorage.getItem("omegaSettings") || "{}"); } catch { local = {}; }
  if (window.pywebview?.api?.load_ui_settings) {
    try {
      const result = await window.pywebview.api.load_ui_settings();
      if (result?.ok && result.data && typeof result.data === "object") file = result.data;
    } catch { /* keep localStorage copy */ }
  }
  const persisted = { ...local, ...file };
  if (Number(persisted.frostScale) !== FROST_SCALE) {
    if (Object.prototype.hasOwnProperty.call(persisted, "frostStrength")) {
      const old = Math.min(10, Math.max(1, Math.round(Number(persisted.frostStrength) || 5)));
      persisted.frostStrength = Math.min(10, old + 3);
    }
    persisted.frostScale = FROST_SCALE;
  }
  settings = { ...defaultSettings, ...persisted };
  if (settings.theme === "ice") settings.theme = "violet";
  if (!isKnownTheme(settings.theme)) settings.theme = "omega";
  settings.themeSpeed = Math.min(10, Math.max(1, Math.round(Number(settings.themeSpeed) || 5)));
  settings.frostStrength = Math.min(10, Math.max(1, Math.round(Number(settings.frostStrength) || FROST_STRENGTH_DEFAULT)));
  settings.frostScale = FROST_SCALE;
  settings.staticGradients = Boolean(settings.staticGradients);
  settings.bgFx = normalizeBgFx(settings.bgFx);
  settings.bgFxOpts = normalizeBgFxOpts(settings.bgFxOpts);
  settings.hiddenScripts = normalizeHiddenScripts(settings.hiddenScripts);
  settings.hiddenScriptFields = normalizeHiddenScriptFields(settings.hiddenScriptFields);
  settings.scriptBaselines = normalizeScriptBaselines(settings.scriptBaselines);
  settings.scriptAutoSave = Boolean(settings.scriptAutoSave);
  settings.cloudSortPopular = Boolean(settings.cloudSortPopular);
  settings.cloudHideLibraries = settings.cloudHideLibraries !== false;
  settings.omegaRestartOnStall = settings.omegaRestartOnStall !== false;
  settings.fullscreenMaximize = settings.fullscreenMaximize !== false;
  settings.menuHotkey = normalizeHotkey(settings.menuHotkey);
  settings.menuAlwaysOnTop = settings.menuAlwaysOnTop !== false;
  settings.autoHideNav = Boolean(settings.autoHideNav);
  settings.altNav = Boolean(settings.altNav);
  settings.frostNav = settings.frostNav !== false;
  settings.frostLogs = Boolean(settings.frostLogs);
  settings.compactNav = Boolean(settings.compactNav);
  settings.logScriptColors = normalizeLogScriptMap(settings.logScriptColors, true);
  settings.logScriptHighlight = normalizeLogScriptMap(settings.logScriptHighlight, false);
  settings.logScriptHidden = normalizeLogScriptMap(settings.logScriptHidden, false);
  settings.logLineHighlights = normalizeLogLineHighlights(settings.logLineHighlights);
  settings.customStatic = normalizeCustomTheme(settings.customStatic, "custom");
  settings.customAnim = normalizeCustomTheme(settings.customAnim, "custom-anim");
  settings.colorSlots = normalizeColorSlots(settings.colorSlots);
}

let themeRaf = 0;
const PRISM_A = [168, 85, 247];
const PRISM_B = [125, 211, 252];
const MAGMA_STOPS = [[255, 45, 48], [255, 122, 24], [255, 209, 102]];
const TIDE_STOPS = [[3, 105, 161], [34, 211, 238], [45, 212, 191]];
const VOLTAGE_STOPS = [[190, 242, 100], [250, 204, 21], [34, 211, 238]];

function hexFromRgb(rgb) {
  return `#${rgb.map(n => n.toString(16).padStart(2, "0")).join("")}`;
}

function mixRgb(a, b, t) {
  return a.map((value, i) => Math.round(value + (b[i] - value) * t));
}

function scaleRgb(rgb, t) {
  const k = Math.min(1, Math.max(0, t));
  return rgb.map(c => Math.round(c * k));
}

function pulseColors(a, b, t) {
  const w = Math.abs(Math.cos(Math.min(1, Math.max(0, t)) * Math.PI));
  return scaleRgb(t < 0.5 ? a : b, w);
}

function mixHsl(a, b, t) {
  const ha = rgbToHsl(a);
  const hb = rgbToHsl(b);
  const ht = Math.min(1, Math.max(0, t));
  const dh = ((hb[0] - ha[0] + 540) % 360) - 180;
  return hslToRgb(
    (ha[0] + dh * ht + 360) % 360,
    ha[1] + (hb[1] - ha[1]) * ht,
    ha[2] + (hb[2] - ha[2]) * ht
  );
}

function pingPong01(elapsed, period = 2800) {
  const x = ((elapsed / Math.max(400, period)) % 2 + 2) % 2;
  return x <= 1 ? x : 2 - x;
}

function rgbLuma(rgb) {
  const r = Number(rgb?.[0]) / 255;
  const g = Number(rgb?.[1]) / 255;
  const b = Number(rgb?.[2]) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function themeOnAccent(name, rgb) {
  if (name === "neon" || name === "aurora") return "#f4f1ff";
  if (themeDef(name)?.anim) return "#101611";
  return rgbLuma(rgb) < 0.28 ? "#f4f1ff" : "#101611";
}

function hslToRgb(h, s, l) {
  s /= 100;
  l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs(hp % 2 - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [r, g, b].map(v => Math.round((v + m) * 255));
}

function rgbToHsl(rgb) {
  const r = Number(rgb[0]) / 255;
  const g = Number(rgb[1]) / 255;
  const b = Number(rgb[2]) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = (l > 0.5 ? d / (2 - max - min) : d / (max + min)) * 100;
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l * 100];
}

function cycleStops(stops, t) {
  const x = ((t % 1) + 1) % 1 * stops.length;
  const i = Math.floor(x) % stops.length;
  const f = x - Math.floor(x);
  return mixRgb(stops[i], stops[(i + 1) % stops.length], f);
}

function hexToRgbArr(hex) {
  const m = String(hex || "").match(/\w\w/g);
  if (!m || m.length < 3) return [121, 242, 176];
  return m.slice(0, 3).map(v => parseInt(v, 16));
}

function packColors(rgb, rgb2) {
  return { rgb, rgb2, hex: hexFromRgb(rgb), hex2: hexFromRgb(rgb2) };
}

function themeSpeedScale() {
  return (Math.min(10, Math.max(1, Number(settings.themeSpeed) || 5))) / 5;
}

function themeColorsAt(name, elapsed) {
  const theme = themeDef(name);
  const anim = theme.anim;
  if (anim === "spectrum") {
    const hue = (elapsed / 8000) * 360;
    return packColors(hslToRgb(hue, 82, 62), hslToRgb(hue + 48, 78, 58));
  }
  if (anim === "prism") {
    const t = (Math.sin(elapsed / 1400) + 1) / 2;
    return packColors(mixRgb(PRISM_A, PRISM_B, t), mixRgb(PRISM_B, PRISM_A, t));
  }
  if (anim === "magma") {
    const rgb = cycleStops(MAGMA_STOPS, elapsed / 4200);
    return packColors(rgb, cycleStops(MAGMA_STOPS, elapsed / 4200 + 0.33));
  }
  if (anim === "tide") {
    const rgb = cycleStops(TIDE_STOPS, elapsed / 4800);
    return packColors(rgb, cycleStops(TIDE_STOPS, elapsed / 4800 + 0.38));
  }
  if (anim === "voltage") {
    const rgb = cycleStops(VOLTAGE_STOPS, elapsed / 3600);
    return packColors(rgb, cycleStops(VOLTAGE_STOPS, elapsed / 3600 + 0.42));
  }
  if (anim === "custom") {
    const a = hexToRgbArr(theme.accent);
    const b = hexToRgbArr(theme.accent2);
    const t = pingPong01(elapsed, 2800);
    const rgb = theme.animMode === "fade" ? pulseColors(a, b, t) : mixHsl(a, b, t);
    return packColors(rgb, rgb);
  }
  return packColors(hexToRgbArr(theme.accent), hexToRgbArr(theme.accent2));
}

function themeGradientFill(theme, from, to) {
  if (theme.gradientPct == null && theme.gradientFade == null && theme.gradientAngle == null) {
    if (!theme.anim && Array.isArray(theme.gradient) && theme.gradient.length >= 2) {
      return `linear-gradient(135deg, ${theme.gradient[0]}, ${theme.gradient[1]})`;
    }
    return `linear-gradient(135deg, ${from}, ${to})`;
  }
  const angle = clampInt(theme.gradientAngle, 0, 360, 135);
  const { start, end } = gradientBlendStops(theme.gradientPct, theme.gradientFade);
  return `linear-gradient(${angle}deg, ${from} ${start}%, ${to} ${end}%)`;
}

function paintThemeVars(colors) {
  document.documentElement.style.setProperty("--accent", colors.hex);
  document.documentElement.style.setProperty("--accent-2", colors.hex2);
  document.documentElement.style.setProperty("--accent-rgb", colors.rgb.join(", "));
  const theme = themeDef();
  const from = !theme.anim && theme.gradient?.[0] ? theme.gradient[0] : colors.hex;
  const to = !theme.anim && theme.gradient?.[1] ? theme.gradient[1] : colors.hex2;
  document.documentElement.style.setProperty("--theme-gradient", themeGradientFill(theme, from, to));
  document.documentElement.style.setProperty("--gradient-from", from);
  document.documentElement.style.setProperty("--gradient-to", to);
  document.documentElement.style.setProperty("--theme-glow", `rgba(${colors.rgb.join(",")}, .16)`);
  document.documentElement.style.setProperty("--on-accent", themeOnAccent(settings.theme, colors.rgb));
  const stops = document.querySelectorAll("#gaugeGrad stop");
  if (stops[0]) stops[0].setAttribute("stop-color", from);
  if (stops[1]) stops[1].setAttribute("stop-color", to);
}

function paintThemeCharts(hex) {}

function stopThemeAnim() {
  if (themeRaf) cancelAnimationFrame(themeRaf);
  themeRaf = 0;
}

function startThemeAnim() {
  stopThemeAnim();
  if (!isAnimatedTheme() || document.body.classList.contains("reduce-motion")) return;
  const running = themeDef().anim;
  const started = performance.now();
  let lastChart = 0;
  const step = now => {
    if (themeDef().anim !== running) return;
    const colors = themeColorsAt(settings.theme, (now - started) * themeSpeedScale());
    paintThemeVars(colors);
    if (now - lastChart > 160) {
      lastChart = now;
      paintThemeCharts(colors.hex);
    }
    themeRaf = requestAnimationFrame(step);
  };
  themeRaf = requestAnimationFrame(step);
}

function syncStaticGradients() {
  const row = $("#staticGradientRow");
  const input = row?.querySelector("input");
  const staticTheme = !isAnimatedTheme();
  const on = Boolean(settings.staticGradients) && staticTheme;
  document.body.classList.toggle("static-gradients", on);
  row?.classList.toggle("is-disabled", !staticTheme);
  if (input) input.disabled = !staticTheme;
  paintThemeCharts(themeAccent());
}

function syncThemeSpeedUi() {
  const slider = $("#themeSpeed");
  const output = $("#themeSpeedValue");
  const row = $("#themeSpeedRow");
  if (!slider) return;
  slider.value = String(settings.themeSpeed);
  if (output) output.textContent = `${themeSpeedScale().toFixed(1)}×`;
  const enabled = isAnimatedTheme() && !settings.reduceMotion;
  slider.disabled = !enabled;
  row?.classList.toggle("is-disabled", !enabled);
  document.documentElement.style.setProperty("--theme-anim-ms", `${Math.round(3500 / themeSpeedScale())}ms`);
}

function applyTheme(name, persist = true) {
  const next = isKnownTheme(name) ? name : "omega";
  const theme = themeDef(next);
  settings.theme = next;
  stopThemeAnim();
  document.body.dataset.theme = settings.theme;
  Object.entries(theme).forEach(([key, value]) => {
    if (key === "anim" || key === "gradient" || key === "animMode" || key === "gradientPct" || key === "gradientFade" || key === "gradientAngle") return;
    document.documentElement.style.setProperty(`--${key.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`, value);
  });
  paintThemeVars(themeColorsAt(settings.theme, 0));
  $$(".theme-option[data-theme]").forEach(option => option.classList.toggle("active", option.dataset.theme === settings.theme));
  paintThemeCharts(theme.accent);
  paintCustomThemeCards();
  syncThemeSpeedUi();
  syncStaticGradients();
  if (isAnimatedTheme()) startThemeAnim();
  if (persist) saveSettings();
}

let themeEditKind = "custom";

function paintCustomPreview(el, colors) {
  if (!el || !colors) return;
  el.style.setProperty("--c1", colors.accent);
  el.style.setProperty("--c2", colors.accent2);
  if (colors.animMode != null || el.classList.contains("custom-anim-preview")) {
    el.style.setProperty("--ga", "135deg");
    el.style.setProperty("--gs", "10%");
    el.style.setProperty("--ge", "90%");
    return;
  }
  const angle = clampInt(colors.gradientAngle, 0, 360, 135);
  const { start, end } = gradientBlendStops(colors.gradientPct, colors.gradientFade);
  el.style.setProperty("--ga", `${angle}deg`);
  el.style.setProperty("--gs", `${start}%`);
  el.style.setProperty("--ge", `${end}%`);
}

function paintThemeEditPreview() {
  const el = $("#themeEditGradPreview");
  if (!el) return;
  const c = customThemeSettings(themeEditKind);
  el.style.background = themeGradientFill(c, c.accent, c.accent2);
}

function paintCustomThemeCards() {
  const stat = customThemeSettings("custom");
  const anim = customThemeSettings("custom-anim");
  const statName = $("#customStaticName");
  const animName = $("#customAnimName");
  if (statName) statName.textContent = stat.name;
  if (animName) animName.textContent = anim.name;
  paintCustomPreview($("#customStaticPreview"), stat);
  paintCustomPreview($("#customAnimPreview"), anim);
  if (themeEditorIsOpen()) paintThemeEditPreview();
}

function themeEditorIsOpen() {
  return Boolean($("#themeEditor")?.classList.contains("open"));
}

function fillThemeEditor() {
  const c = customThemeSettings(themeEditKind);
  const isAnim = themeEditKind === "custom-anim";
  const name = $("#themeEditName");
  const title = $("#themeEditTitle");
  const mix = $("#themeEditGradient");
  const mixOut = $("#themeEditGradientValue");
  const fade = $("#themeEditFade");
  const fadeOut = $("#themeEditFadeValue");
  const angle = $("#themeEditAngle");
  const angleOut = $("#themeEditAngleValue");
  const gradBlock = $("#themeEditGradientBlock");
  const animRow = $("#themeEditAnimRow");
  if (name) name.value = c.name;
  if (title) title.textContent = isAnim ? "Edit animated theme" : "Edit theme";
  $$("#themeEditor [data-theme-color]").forEach(input => {
    input.value = c[input.dataset.themeColor] || "#79f2b0";
  });
  if (mix) mix.value = String(c.gradientPct ?? 50);
  if (mixOut) mixOut.textContent = `${c.gradientPct ?? 50}%`;
  if (fade) fade.value = String(c.gradientFade ?? 80);
  if (fadeOut) fadeOut.textContent = `${c.gradientFade ?? 80}%`;
  if (angle) angle.value = String(c.gradientAngle ?? 135);
  if (angleOut) angleOut.textContent = `${c.gradientAngle ?? 135}°`;
  if (gradBlock) gradBlock.hidden = isAnim;
  if (animRow) animRow.hidden = !isAnim;
  $$("#themeEditAnimMode button").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.animMode === (c.animMode || "rgb"));
  });
  paintThemeEditPreview();
}

function commitThemeEditor() {
  const key = themeEditKind === "custom-anim" ? "customAnim" : "customStatic";
  const next = { ...customThemeSettings(themeEditKind) };
  next.name = String($("#themeEditName")?.value || "").trim().slice(0, 18) || defaultCustomTheme(themeEditKind).name;
  $$("#themeEditor [data-theme-color]").forEach(input => {
    const hex = normalizeLogColor(input.value);
    if (hex) next[input.dataset.themeColor] = hex;
  });
  if (themeEditKind === "custom-anim") {
    delete next.gradientPct;
    delete next.gradientFade;
    delete next.gradientAngle;
    next.animMode = $("#themeEditAnimMode .active")?.dataset.animMode === "fade" ? "fade" : "rgb";
  } else {
    next.gradientPct = clampInt($("#themeEditGradient")?.value, 0, 100, 50);
    next.gradientFade = clampInt($("#themeEditFade")?.value, 0, 100, 80);
    next.gradientAngle = clampInt($("#themeEditAngle")?.value, 0, 360, 135);
    const mixOut = $("#themeEditGradientValue");
    const fadeOut = $("#themeEditFadeValue");
    const angleOut = $("#themeEditAngleValue");
    if (mixOut) mixOut.textContent = `${next.gradientPct}%`;
    if (fadeOut) fadeOut.textContent = `${next.gradientFade}%`;
    if (angleOut) angleOut.textContent = `${next.gradientAngle}°`;
  }
  settings[key] = next;
  paintCustomThemeCards();
  if (settings.theme !== themeEditKind) {
    applyTheme(themeEditKind);
    return;
  }
  const theme = themeDef(themeEditKind);
  Object.entries(theme).forEach(([prop, value]) => {
    if (prop === "anim" || prop === "gradient" || prop === "animMode" || prop === "gradientPct" || prop === "gradientFade" || prop === "gradientAngle") return;
    document.documentElement.style.setProperty(`--${prop.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`, value);
  });
  if (!theme.anim || !themeRaf) {
    paintThemeVars(themeColorsAt(themeEditKind, 0));
    paintThemeCharts(theme.accent);
  }
  saveSettings();
}

function closeThemeEditor() {
  const overlay = $("#themeEditor");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
}

function openThemeEditor(kind) {
  themeEditKind = kind === "custom-anim" ? "custom-anim" : "custom";
  fillThemeEditor();
  applyTheme(themeEditKind);
  const overlay = $("#themeEditor");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function bindThemeEditor() {
  $$("[data-edit-theme]").forEach(btn => {
    btn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      openThemeEditor(btn.dataset.editTheme);
    });
  });
  $("#themeEditorClose")?.addEventListener("click", closeThemeEditor);
  $("#themeEditor")?.addEventListener("click", event => {
    if (event.target.id !== "themeEditor") return;
    closeThemeEditor();
  });
  $("#themeEditName")?.addEventListener("input", commitThemeEditor);
  $("#themeEditGradient")?.addEventListener("input", commitThemeEditor);
  $("#themeEditFade")?.addEventListener("input", commitThemeEditor);
  $("#themeEditAngle")?.addEventListener("input", commitThemeEditor);
  $$("#themeEditor [data-theme-color]").forEach(input => {
    input.addEventListener("input", commitThemeEditor);
  });
  $("#themeEditAnimMode")?.addEventListener("click", event => {
    const btn = event.target.closest("[data-anim-mode]");
    if (!btn) return;
    $$("#themeEditAnimMode button").forEach(el => el.classList.toggle("active", el === btn));
    commitThemeEditor();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if ($("#confirmModal")?.classList.contains("open")) return;
    if (logSettingsIsOpen()) return;
    if (!themeEditorIsOpen()) return;
    event.preventDefault();
    closeThemeEditor();
  });
}

let bgFxRaf = 0;
let bgFxMode = "off";
let bgFxPts = [];
let bgFxRipples = [];
let bgFxMouse = { x: 0, y: 0, tx: 0, ty: 0, on: false };
let bgFxBound = false;
let bgFxSeedKey = "";
let bgFxLastRipple = 0;

function accentRgbArr() {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--accent-rgb");
  const parts = raw.split(",").map(n => Number(String(n).trim()));
  if (parts.length >= 3 && parts.every(n => Number.isFinite(n))) return parts;
  return [121, 242, 176];
}

function rgbaAccent(rgb, a) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

function syncBgFxPicker() {
  const current = normalizeBgFx(settings.bgFx);
  $$("[data-bg-fx]").forEach(btn => btn.classList.toggle("active", btn.dataset.bgFx === current));
  $("#bgFxGroup")?.classList.toggle("is-disabled", Boolean(settings.reduceMotion));
}

function setBgFx(name) {
  settings.bgFx = normalizeBgFx(name);
  syncBgFx();
  saveSettings();
}

function stopBgFx() {
  if (bgFxRaf) cancelAnimationFrame(bgFxRaf);
  bgFxRaf = 0;
  bgFxMode = "off";
  bgFxPts = [];
  bgFxRipples = [];
  bgFxSeedKey = "";
  const canvas = $("#bgFxCanvas");
  if (canvas) {
    canvas.hidden = true;
    const ctx = canvas.getContext("2d");
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }
  document.body.classList.remove("has-bg-fx");
}

function bindBgFxPointer() {
  if (bgFxBound) return;
  bgFxBound = true;
  document.addEventListener("mousemove", event => {
    bgFxMouse.tx = event.clientX;
    bgFxMouse.ty = event.clientY;
    bgFxMouse.on = true;
  }, { passive: true });
  document.addEventListener("mouseleave", () => { bgFxMouse.on = false; });
  document.addEventListener("click", event => {
    if (!bgFxOptsFor(bgFxMode).click) return;
    const cfg = bgFxOptsFor(bgFxMode);
    const amt = bgFxMode === "mesh"
      ? Math.max(0.08, (cfg.clickAmt || 10) / 10 * 0.6)
      : Math.max(0.2, (cfg.clickAmt || 5) / 5);
    const x = event.clientX;
    const y = event.clientY;
    if (bgFxMode === "particles" || bgFxMode === "neural") {
      const force = (bgFxMode === "neural" ? 2.35 : 2.8) * amt;
      const radius = 120 + amt * 85;
      burstBgFx(x, y, force, radius);
      return;
    }
    if (bgFxMode === "mesh") {
      burstBgMesh(x, y, amt);
      return;
    }
    if (bgFxMode === "hive") {
      const glowR = 90 + (cfg.radius || 5) * 24;
      bgFxRipples.push({ x, y, r: Math.max(40, glowR - 12), vr: 3.2 + amt * 3.4, life: 1 });
      if (bgFxRipples.length > 16) bgFxRipples.shift();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (bgFxRaf) cancelAnimationFrame(bgFxRaf);
      bgFxRaf = 0;
      return;
    }
    if (normalizeBgFx(settings.bgFx) !== "off" && !settings.reduceMotion) startBgFx();
  });
}

function seedBgFx(mode, w, h) {
  const cfg = bgFxOptsFor(mode);
  const pts = [];
  if (mode === "mesh") {
    const gap = Math.max(28, 76 - cfg.density * 4.4);
    const cols = Math.max(8, Math.ceil(w / gap) + 2);
    const rows = Math.max(6, Math.ceil(h / gap) + 2);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const rx = (x - 0.5) * (w / (cols - 1));
        const ry = (y - 0.5) * (h / (rows - 1));
        pts.push({ x: rx, y: ry, rx, ry, vx: 0, vy: 0, heat: 0, col: x, row: y, cols, rows });
      }
    }
    return pts;
  }
  if (mode === "hive") {
    const size = Math.max(16, 38 - cfg.density * 2);
    const hexW = size * Math.sqrt(3);
    const hexH = size * 1.5;
    const cols = Math.ceil(w / hexW) + 3;
    const rows = Math.ceil(h / hexH) + 3;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        pts.push({
          cx: (col + (row % 2) * 0.5) * hexW,
          cy: row * hexH,
          size
        });
      }
    }
    return pts;
  }
  if (mode === "stars") {
    const count = Math.round(90 + cfg.density * 32);
    const base = 0.35 + cfg.size * 0.28;
    const jitter = cfg.sizeJitter / 10;
    for (let i = 0; i < count; i++) {
      const roll = 1 + (Math.random() * 2 - 1) * jitter * 0.9;
      pts.push({
        x: Math.random() * w,
        y: Math.random() * h,
        z: 0.2 + Math.random() * 0.8,
        phase: Math.random() * Math.PI * 2,
        size: Math.max(0.22, base * roll),
        twinkling: false,
        twinkleUntil: 0,
        twinkleRate: 0.008,
        gradStar: Math.random() < 0.09
      });
    }
    return pts;
  }
  if (mode === "neural") {
    const count = Math.round(52 + cfg.count * 16);
    const clusters = [];
    for (let i = 0; i < 6; i++) {
      clusters.push({
        x: w * (0.12 + Math.random() * 0.76),
        y: h * (0.14 + Math.random() * 0.72)
      });
    }
    for (let i = 0; i < count; i++) {
      let x;
      let y;
      if (Math.random() < 0.64) {
        const c = clusters[i % clusters.length];
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.pow(Math.random(), 0.65) * Math.min(w, h) * 0.24;
        x = c.x + Math.cos(ang) * rad;
        y = c.y + Math.sin(ang) * rad;
      } else {
        x = Math.random() * w;
        y = Math.random() * h;
      }
      pts.push({
        x, y,
        z: 0.22 + Math.random() * 0.78,
        vx: (Math.random() - 0.5) * 0.22,
        vy: (Math.random() - 0.5) * 0.22,
        vz: (Math.random() - 0.5) * 0.0035
      });
    }
    return pts;
  }
  const count = Math.round(40 + cfg.count * 12);
  for (let i = 0; i < count; i++) {
    pts.push({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      r: 1.1 + Math.random() * 1.3
    });
  }
  return pts;
}

function startBgFx() {
  const canvas = $("#bgFxCanvas");
  const mode = settings.reduceMotion ? "off" : normalizeBgFx(settings.bgFx);
  syncBgFxPicker();
  if (!canvas || mode === "off") {
    stopBgFx();
    return;
  }
  bindBgFxPointer();
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    stopBgFx();
    return;
  }
  if (!bgFxMouse.tx && !bgFxMouse.ty) {
    bgFxMouse.tx = window.innerWidth * 0.62;
    bgFxMouse.ty = window.innerHeight * 0.42;
    bgFxMouse.x = bgFxMouse.tx;
    bgFxMouse.y = bgFxMouse.ty;
  }
  canvas.hidden = false;
  document.body.classList.add("has-bg-fx");
  if (bgFxMode !== mode) {
    bgFxMode = mode;
    bgFxPts = [];
    bgFxRipples = [];
    bgFxSeedKey = "";
  }
  if (bgFxRaf) cancelAnimationFrame(bgFxRaf);

  const step = () => {
    const w = document.documentElement.clientWidth || window.innerWidth;
    const h = document.documentElement.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    const bw = Math.floor(w * dpr);
    const bh = Math.floor(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    const cfg = bgFxOptsFor(mode);
    const seedKey = mode === "mesh"
      ? `mesh:${cfg.density}:${Math.ceil(w / Math.max(28, 76 - cfg.density * 4.4))}`
      : mode === "hive"
        ? `hive:${cfg.density}:${w >> 6}x${h >> 6}`
        : mode === "stars"
          ? `stars:${cfg.density}:${cfg.size}:${cfg.sizeJitter}:${w >> 7}x${h >> 7}`
          : `${mode}:${cfg.count || 0}:${w >> 7}x${h >> 7}`;
    if (bgFxSeedKey !== seedKey) {
      bgFxSeedKey = seedKey;
      bgFxPts = seedBgFx(mode, w, h);
    }

    bgFxMouse.x += (bgFxMouse.tx - bgFxMouse.x) * 0.12;
    bgFxMouse.y += (bgFxMouse.ty - bgFxMouse.y) * 0.12;
    if (!bgFxMouse.on) {
      bgFxMouse.tx += (w * 0.55 - bgFxMouse.tx) * 0.01;
      bgFxMouse.ty += (h * 0.42 - bgFxMouse.ty) * 0.01;
    }

    const rgb = accentRgbArr();
    ctx.clearRect(0, 0, w, h);

    if (mode === "mesh") drawBgMesh(ctx, w, h, rgb);
    else if (mode === "hive") drawBgHive(ctx, rgb);
    else if (mode === "stars") drawBgStars(ctx, w, h, rgb);
    else if (mode === "neural") drawBgNeural(ctx, w, h, rgb);
    else drawBgNodes(ctx, w, h, rgb);

    bgFxRaf = requestAnimationFrame(step);
  };
  bgFxRaf = requestAnimationFrame(step);
}

function syncBgFx() {
  const mode = normalizeBgFx(settings.bgFx);
  settings.bgFx = mode;
  syncBgFxPicker();
  if (mode === "off" || settings.reduceMotion) {
    stopBgFx();
    return;
  }
  if (bgFxRaf && bgFxMode === mode) return;
  startBgFx();
}

function burstBgFx(x, y, force, radius) {
  for (const p of bgFxPts) {
    if (p.x == null || p.y == null || p.rx != null) continue;
    const dx = p.x - x;
    const dy = p.y - y;
    const d = Math.hypot(dx, dy) || 1;
    if (d > radius) continue;
    const falloff = (1 - d / radius) ** 1.45;
    p.vx = (p.vx || 0) + (dx / d) * force * falloff;
    p.vy = (p.vy || 0) + (dy / d) * force * falloff;
    p.stun = Math.max(p.stun || 0, 0.42 + falloff * 0.38);
    p.glowTint = Math.max(p.glowTint || 0, Math.min(1, falloff ** 0.78));
  }
}

function burstBgMesh(x, y, amt = 1) {
  const radius = 210 + amt * 90;
  for (const p of bgFxPts) {
    if (p.rx == null) continue;
    const dx = p.rx - x;
    const dy = p.ry - y;
    const d = Math.hypot(dx, dy) || 1;
    if (d > radius) continue;
    const falloff = (1 - d / radius) ** 0.9;
    p.heat = Math.max(p.heat || 0, falloff);
    p.glowTint = Math.max(p.glowTint || 0, falloff);
    p.vx = (p.vx || 0) + (dx / d) * 22 * amt * falloff;
    p.vy = (p.vy || 0) + (dy / d) * 22 * amt * falloff;
  }
}

function bgFxWaveEnergy(x, y, radius) {
  let energy = 0;
  if (radius > 0) {
    energy = Math.max(0, 1 - Math.hypot(x - bgFxMouse.x, y - bgFxMouse.y) / radius);
  }
  for (const wave of bgFxRipples) {
    const band = 1 - Math.abs(Math.hypot(x - wave.x, y - wave.y) - wave.r) / 34;
    if (band > 0) energy = Math.max(energy, band * wave.life);
  }
  return energy;
}

function drawBgNodes(ctx, w, h, rgb) {
  const cfg = bgFxOptsFor("particles");
  const pts = bgFxPts;
  const mx = bgFxMouse.x;
  const my = bgFxMouse.y;
  const reach = 80 + cfg.attract * 18;
  const reach2 = reach * reach;
  const link = cfg.links <= 0 ? 0 : 40 + cfg.links * 12;
  const link2 = link * link;
  const pull = cfg.attract * 0.012;
  const drift = 0.55 + cfg.speed * 0.12;
  const size = 0.55 + cfg.size * 0.18;

  for (const p of pts) {
    p.stun = Math.max(0, (p.stun || 0) - 0.0053);
    p.glowTint = Math.max(0, (p.glowTint || 0) * 0.9956);
    const dx = mx - p.x;
    const dy = my - p.y;
    const d2 = dx * dx + dy * dy;
    if (!p.stun && pull && d2 < reach2 && d2 > 16) {
      const d = Math.sqrt(d2) || 1;
      p.vx += (dx / d) * pull;
      p.vy += (dy / d) * pull;
    }
    p.vx *= p.stun ? 0.985 : 0.96;
    p.vy *= p.stun ? 0.985 : 0.96;
    p.x += p.vx * (p.stun ? 1.35 : drift);
    p.y += p.vy * (p.stun ? 1.35 : drift);
    if (p.x < -24) p.x = w + 24;
    else if (p.x > w + 24) p.x = -24;
    if (p.y < -24) p.y = h + 24;
    else if (p.y > h + 24) p.y = -24;
  }

  if (link) {
    ctx.lineWidth = 0.7;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      for (let j = i + 1; j < pts.length; j++) {
        const b = pts[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > link2) continue;
        const t = 1 - d2 / link2;
        const color = fxClickTint(rgb, ((a.glowTint || 0) + (b.glowTint || 0)) / 2);
        ctx.strokeStyle = rgbaAccent(color, 0.14 * t);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  for (const p of pts) {
    ctx.fillStyle = rgbaAccent(fxClickTint(rgb, p.glowTint || 0), 0.55);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * size, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const wave of bgFxRipples) {
    wave.r += wave.vr;
    wave.life -= 0.02;
    if (wave.life <= 0) continue;
    ctx.strokeStyle = rgbaAccent(rgb, 0.28 * wave.life);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, wave.r, 0, Math.PI * 2);
    ctx.stroke();
  }
  bgFxRipples = bgFxRipples.filter(wave => wave.life > 0);
}

function drawBgNeural(ctx, w, h, rgb) {
  const cfg = bgFxOptsFor("neural");
  const pts = bgFxPts;
  const mx = bgFxMouse.x;
  const my = bgFxMouse.y;
  const link = 72 + cfg.link * 14;
  const link2 = link * link;
  const mouseR = cfg.mouse <= 0 ? 0 : 48 + cfg.mouse * 16;
  const mouseR2 = mouseR * mouseR;
  const glow = cfg.glow / 10;
  const drift = 0.35 + cfg.speed * 0.12;

  for (const p of pts) {
    p.z += p.vz;
    if (p.z < 0.2 || p.z > 1) p.vz *= -1;
    p.z = Math.min(1, Math.max(0.2, p.z));
    p.stun = Math.max(0, (p.stun || 0) - 0.0047);
    p.glowTint = Math.max(0, (p.glowTint || 0) * 0.9956);
    if (!p.stun && mouseR && bgFxMouse.on) {
      const dx = mx - p.x;
      const dy = my - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < mouseR2 && d2 > 36) {
        const d = Math.sqrt(d2) || 1;
        p.vx += (dx / d) * 0.01 * (cfg.mouse / 10);
        p.vy += (dy / d) * 0.01 * (cfg.mouse / 10);
      }
    }
    p.vx *= p.stun ? 0.99 : 0.992;
    p.vy *= p.stun ? 0.99 : 0.992;
    p.x += p.vx * (p.stun ? 1.45 : drift);
    p.y += p.vy * (p.stun ? 1.45 : drift);
    if (p.x < -30) p.x = w + 30;
    else if (p.x > w + 30) p.x = -30;
    if (p.y < -30) p.y = h + 30;
    else if (p.y > h + 30) p.y = -30;
  }

  ctx.lineCap = "round";
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    for (let j = i + 1; j < pts.length; j++) {
      const b = pts[j];
      if (Math.abs(a.z - b.z) > 0.42) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > link2) continue;
      const t = 1 - Math.sqrt(d2) / link;
      const depth = Math.min(a.z, b.z);
      const color = fxClickTint(rgb, ((a.glowTint || 0) + (b.glowTint || 0)) / 2);
      ctx.lineWidth = 0.55 + depth * 0.7;
      ctx.strokeStyle = rgbaAccent(color, (0.08 + t * t * 0.42) * depth);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  if (mouseR) {
    for (const p of pts) {
      const dx = p.x - mx;
      const dy = p.y - my;
      const d2 = dx * dx + dy * dy;
      if (d2 > mouseR2) continue;
      const t = 1 - Math.sqrt(d2) / mouseR;
      const color = fxClickTint(rgb, p.glowTint || 0);
      ctx.lineWidth = 0.7 + p.z * 0.5;
      ctx.strokeStyle = rgbaAccent(color, 0.16 + t * 0.38 * p.z);
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
  }

  for (const p of pts) {
    const hit = p.glowTint || 0;
    const tint = fxClickTint(rgb, hit);
    const core = mixRgb(tint, [255, 255, 255], 0.28 * p.z * (1 - hit * 0.7));
    if (glow) {
      ctx.fillStyle = rgbaAccent(tint, (0.07 + hit * 0.16) * glow * p.z);
      ctx.beginPath();
      ctx.arc(p.x, p.y, (3.2 + p.z * 5.5) * (0.45 + glow), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = `rgba(${core[0]},${core[1]},${core[2]},${0.4 + p.z * 0.55})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 0.7 + p.z * 1.85, 0, Math.PI * 2);
    ctx.fill();
  }

  if (mouseR) {
    ctx.fillStyle = rgbaAccent(rgb, 0.22);
    ctx.beginPath();
    ctx.arc(mx, my, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBgMesh(ctx, w, h, rgb) {
  const cfg = bgFxOptsFor("mesh");
  const pts = bgFxPts;
  const mx = bgFxMouse.x;
  const my = bgFxMouse.y;
  const cols = pts[0]?.cols || 1;
  const radius = 90 + cfg.radius * 22;
  for (const wave of bgFxRipples) {
    wave.r += wave.vr;
    wave.life -= 0.016;
  }
  bgFxRipples = bgFxRipples.filter(wave => wave.life > 0);
  for (const p of pts) {
    const dx = p.rx - mx;
    const dy = p.ry - my;
    const dist = Math.hypot(dx, dy) || 1;
    const inAoE = cfg.pull > 0 && dist < radius && (p.heat || 0) < 0.35;
    const pull = inAoE ? Math.min(12 + cfg.pull * 4, (2400 + cfg.pull * 180) / (dist + 28)) : 0;
    p.vx = (p.vx || 0) * 0.9;
    p.vy = (p.vy || 0) * 0.9;
    p.x += p.vx;
    p.y += p.vy;
    const heat = p.heat || 0;
    const settle = heat > 0.12 ? 0.03 : 0.16;
    const tx = p.rx - (dx / dist) * pull;
    const ty = p.ry - (dy / dist) * pull;
    p.x += (tx - p.x) * settle;
    p.y += (ty - p.y) * settle;
    p.heat = Math.max(0, heat * 0.965);
    p.glowTint = Math.max(0, (p.glowTint || 0) * 0.987);
  }
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const right = (p.col + 1) < cols ? pts[i + 1] : null;
    const down = pts[i + cols];
    const drawSeg = (other) => {
      if (!other) return;
      const x = (p.x + other.x) / 2;
      const y = (p.y + other.y) / 2;
      const energy = Math.max(bgFxWaveEnergy(x, y, radius), (p.heat + (other.heat || 0)) / 2);
      const color = fxClickTint(rgb, (p.glowTint + (other.glowTint || 0)) / 2);
      ctx.lineWidth = 0.8 + energy * 1.1;
      ctx.strokeStyle = rgbaAccent(color, 0.07 + energy * 0.5);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(other.x, other.y);
      ctx.stroke();
    };
    if (right && right.row === p.row) drawSeg(right);
    if (down) drawSeg(down);
  }
  for (const p of pts) {
    const near = Math.max(bgFxWaveEnergy(p.x, p.y, radius), p.heat || 0);
    ctx.fillStyle = rgbaAccent(fxClickTint(rgb, p.glowTint || 0), 0.1 + near * 0.62);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.05 + near * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function hexPath(ctx, cx, cy, size) {
  const start = -Math.PI / 6;
  ctx.moveTo(cx + size * Math.cos(start), cy + size * Math.sin(start));
  for (let i = 1; i <= 6; i++) {
    const a = start + i * Math.PI / 3;
    ctx.lineTo(cx + size * Math.cos(a), cy + size * Math.sin(a));
  }
  ctx.closePath();
}

function themeGradientRgb() {
  const css = getComputedStyle(document.documentElement).getPropertyValue("--gradient-to").trim();
  if (css) return hexToRgbArr(css);
  const theme = themeDef();
  return hexToRgbArr(theme.gradient?.[1] || theme.accent2);
}

function fxWaveTint(rgb, life) {
  if (!settings.staticGradients || isAnimatedTheme()) return rgb;
  const u = Math.min(1, Math.max(0, (1 - life) / 0.68));
  const t = u * u * (3 - 2 * u);
  return mixRgb(rgb, themeGradientRgb(), t);
}

function fxClickTint(rgb, heat) {
  if (!settings.staticGradients || isAnimatedTheme()) return rgb;
  const t = Math.min(1, Math.max(0, heat));
  if (t < 0.02) return rgb;
  return mixRgb(rgb, themeGradientRgb(), t);
}

function drawBgHive(ctx, rgb) {
  const cfg = bgFxOptsFor("hive");
  const cells = bgFxPts;
  const radius = 90 + cfg.radius * 24;
  const glow = cfg.glow / 10;
  const size = cells[0]?.size || 22;
  for (const wave of bgFxRipples) {
    wave.r += wave.vr;
    wave.life -= 0.012;
    wave.tint = fxWaveTint(rgb, wave.life);
  }
  bgFxRipples = bgFxRipples.filter(wave => wave.life > 0);

  ctx.lineJoin = "round";
  ctx.lineWidth = 1;
  ctx.strokeStyle = rgbaAccent(rgb, 0.055 + glow * 0.04);
  ctx.beginPath();
  for (const cell of cells) hexPath(ctx, cell.cx, cell.cy, size);
  ctx.stroke();

  for (const cell of cells) {
    let energy = radius > 0 ? Math.max(0, 1 - Math.hypot(cell.cx - bgFxMouse.x, cell.cy - bgFxMouse.y) / radius) : 0;
    let color = rgb;
    for (const wave of bgFxRipples) {
      const band = 1 - Math.abs(Math.hypot(cell.cx - wave.x, cell.cy - wave.y) - wave.r) / 34;
      if (band <= 0) continue;
      const next = band * wave.life;
      if (next > energy) {
        energy = next;
        color = wave.tint || rgb;
      }
    }
    if (energy < 0.05) continue;
    const alpha = (0.12 + energy * 0.62) * (0.45 + glow);
    ctx.lineWidth = 1 + energy * 1.4;
    ctx.strokeStyle = rgbaAccent(color, alpha);
    ctx.beginPath();
    hexPath(ctx, cell.cx, cell.cy, size);
    ctx.stroke();
    if (energy > 0.35) {
      ctx.fillStyle = rgbaAccent(color, 0.04 * energy * glow);
      ctx.fill();
    }
  }
}

function starShowerDelay(cfg) {
  if (cfg.showers <= 0) return 1e9;
  const base = Math.max(520, 3600 - cfg.showers * 300);
  const jitter = Math.max(0, Math.min(10, Number(cfg.showerJitter) || 0)) / 10;
  const minMul = 1 - jitter * 0.85;
  const maxMul = 1 + jitter * 2.8;
  return base * (minMul + Math.random() * Math.max(0, maxMul - minMul));
}

function spawnAmbientMeteor(w, h) {
  const cfg = bgFxOptsFor("stars");
  const x = w * (0.04 + Math.random() * 0.92);
  const y = -22 - Math.random() * 40;
  const ang = Math.PI / 2 + (Math.random() * 2 - 1) * 0.95;
  const n = Math.min(10, Math.max(1, Number(cfg.meteorSpeed) || 5));
  const oldN = n >= 5 ? n - 4 : n / 5;
  const speed = 3.6 + oldN * 1.35 + Math.random() * 2.2;
  const jitter = cfg.meteorJitter / 10;
  const sizeRoll = 1 + (Math.random() * 2 - 1) * jitter * 0.85;
  const size = Math.max(0.35, (0.45 + cfg.meteorSize * 0.22) * sizeRoll);
  const burn = cfg.burnout / 10;
  const rand = cfg.burnoutJitter / 10;
  let dieY = h + 120;
  if (burn > 0) {
    const base = 1.12 - burn * 0.94;
    const minT = base + (0.1 - base) * rand;
    const maxT = base + (1.14 - base) * rand;
    const travel = minT + Math.random() * Math.max(0.02, maxT - minT);
    dieY = y + Math.max(70, travel * h);
  }
  const gradStar = Math.random() < 0.04;
  bgFxRipples.push({
    x,
    y,
    spawnY: y,
    dieY,
    vx: Math.cos(ang) * speed,
    vy: Math.sin(ang) * speed,
    life: 1,
    len: (36 + cfg.meteorSize * 6) * sizeRoll,
    width: size,
    star: true,
    gradStar,
    whiteStar: !gradStar && Math.random() < 0.1
  });
  if (bgFxRipples.length > 14) bgFxRipples.shift();
}

function tickStarTwinkle(pts, want, now) {
  let active = 0;
  for (const p of pts) {
    if ((p.twinkleUntil || 0) > now) active++;
    else p.twinkling = false;
  }
  let guard = 0;
  while (active < want && guard++ < 16) {
    const p = pts[Math.floor(Math.random() * pts.length)];
    if (!p || p.twinkling) continue;
    p.twinkling = true;
    const speed = 0.0025 + (bgFxOptsFor("stars").twinkleSpeed / 10) * 0.018;
    p.twinkleRate = speed * (0.55 + Math.random() * 0.9);
    p.twinkleUntil = now + (260 + Math.random() * 820) / (0.55 + (bgFxOptsFor("stars").twinkleSpeed / 10) * 0.9);
    p.phase = Math.random() * Math.PI * 2;
    active++;
  }
}

function drawBgStars(ctx, w, h, rgb) {
  const cfg = bgFxOptsFor("stars");
  const now = performance.now();
  const mx = bgFxMouse.x;
  const my = bgFxMouse.y;
  const want = Math.round(bgFxPts.length * (cfg.twinkle / 10) * 0.42);
  tickStarTwinkle(bgFxPts, want, now);
  if (cfg.showers <= 0) {
    bgFxLastRipple = 0;
  } else if (!bgFxLastRipple) {
    bgFxLastRipple = now + starShowerDelay(cfg);
  } else if (now >= bgFxLastRipple) {
    spawnAmbientMeteor(w, h);
    bgFxLastRipple = now + starShowerDelay(cfg);
  }

  for (const p of bgFxPts) {
    const ox = cfg.parallax ? (mx - w / 2) * 0.016 * p.z : 0;
    const oy = cfg.parallax ? (my - h / 2) * 0.016 * p.z : 0;
    let pulse = 1;
    if (p.twinkling && (p.twinkleUntil || 0) > now) {
      pulse = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(now * p.twinkleRate + p.phase));
    }
    const alpha = (0.22 + p.z * 0.65) * pulse;
    if (p.gradStar == null) p.gradStar = Math.random() < 0.09;
    const useGrad = p.gradStar && settings.staticGradients && !isAnimatedTheme();
    const core = useGrad
      ? (p.z > 0.72 ? mixRgb(themeGradientRgb(), [255, 255, 255], 0.28) : themeGradientRgb())
      : (p.z > 0.72 ? mixRgb(rgb, [255, 255, 255], 0.55) : [220, 228, 235]);
    ctx.fillStyle = `rgba(${core[0]},${core[1]},${core[2]},${alpha})`;
    ctx.beginPath();
    ctx.arc(p.x + ox, p.y + oy, p.size * (0.55 + p.z * 0.7), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.lineCap = "round";
  for (const m of bgFxRipples) {
    if (!m.star) continue;
    m.x += m.vx;
    m.y += m.vy;
    if (m.y > (m.dieY ?? h + 80) || m.x < -80 || m.x > w + 80) continue;
    if ((m.dieY ?? h + 80) > h + 40) {
      m.life = 1;
    } else {
      const span = Math.max(60, m.dieY - (m.spawnY ?? -30));
      const progress = (m.y - (m.spawnY ?? -30)) / span;
      m.life = progress < 0.7 ? 1 : Math.max(0, (1 - progress) / 0.3);
    }
    if (m.life <= 0) continue;
    const ang = Math.atan2(m.vy, m.vx);
    const tail = m.len * m.life;
    const x2 = m.x - Math.cos(ang) * tail;
    const y2 = m.y - Math.sin(ang) * tail;
    const useGrad = m.gradStar && settings.staticGradients && !isAnimatedTheme();
    const gRgb = useGrad ? themeGradientRgb() : rgb;
    const white = Boolean(m.whiteStar) && !useGrad;
    const tip = white
      ? `rgba(255,255,255,${0.85 * m.life})`
      : rgbaAccent(gRgb, 0.9 * m.life);
    const grad = ctx.createLinearGradient(x2, y2, m.x, m.y);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.55, rgbaAccent(gRgb, (white ? 0.18 : 0.28) * m.life));
    grad.addColorStop(1, tip);
    ctx.strokeStyle = grad;
    ctx.lineWidth = (m.width || 1.2) * (1 + m.life * 0.35);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(m.x, m.y);
    ctx.stroke();
    ctx.fillStyle = white ? `rgba(255,255,255,${0.8 * m.life})` : rgbaAccent(gRgb, 0.85 * m.life);
    ctx.beginPath();
    ctx.arc(m.x, m.y, 0.7 + (m.width || 1.2) * 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  bgFxRipples = bgFxRipples.filter(m => m.star && m.life > 0 && m.x > -80 && m.x < w + 80 && m.y < h + 80);
}

let bgFxEditMode = "neural";

function bgFxEditorIsOpen() {
  return Boolean($("#bgFxEditor")?.classList.contains("open"));
}

function closeBgFxEditor() {
  const overlay = $("#bgFxEditor");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
}

function fillBgFxEditor() {
  const mode = bgFxEditMode;
  const title = $("#bgFxEditTitle");
  const hint = $("#bgFxEditHint");
  const box = $("#bgFxEditFields");
  if (title) title.textContent = BG_FX_TITLES[mode] || "Edit background";
  if (hint) hint.textContent = BG_FX_HINTS[mode] || "";
  if (!box) return;
  const cfg = bgFxOptsFor(mode);
  box.innerHTML = (BG_FX_FIELDS[mode] || []).map(field => {
    if (field.type === "section") {
      return `<p class="theme-group-label bg-fx-edit-section">${field.label}</p>`;
    }
    if (field.type === "toggle") {
      const on = Boolean(cfg[field.key]);
      return `<label class="setting-toggle bg-fx-edit-toggle"><span><strong>${field.label}</strong></span><input type="checkbox" data-bg-fx-opt="${field.key}"${on ? " checked" : ""}><i></i></label>`;
    }
    return `<label class="theme-edit-slider"><span>${field.label} <output data-bg-fx-out="${field.key}">${cfg[field.key]}</output></span><input type="range" min="${field.min}" max="${field.max}" step="1" value="${cfg[field.key]}" data-bg-fx-opt="${field.key}"></label>`;
  }).join("");
}

function commitBgFxEditor() {
  const mode = bgFxEditMode;
  const fields = BG_FX_FIELDS[mode] || [];
  const defaults = BG_FX_DEFAULT_OPTS[mode] || {};
  const next = { ...defaults };
  for (const field of fields) {
    if (!field.key) continue;
    const input = $(`#bgFxEditFields [data-bg-fx-opt="${field.key}"]`);
    const value = field.type === "toggle"
      ? (input?.checked ? 1 : 0)
      : clampFxOpt(input?.value, field.min, field.max, defaults[field.key]);
    next[field.key] = value;
    const out = $(`#bgFxEditFields [data-bg-fx-out="${field.key}"]`);
    if (out) out.textContent = String(next[field.key]);
  }
  settings.bgFxOpts = normalizeBgFxOpts({ ...settings.bgFxOpts, [mode]: next });
  saveSettings();
}

function openBgFxEditor(mode) {
  const name = normalizeBgFx(mode);
  if (name === "off") return;
  bgFxEditMode = name;
  if (settings.bgFx !== name) setBgFx(name);
  fillBgFxEditor();
  const overlay = $("#bgFxEditor");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function bindBgFxEditor() {
  $$("[data-edit-bg-fx]").forEach(btn => {
    btn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      openBgFxEditor(btn.dataset.editBgFx);
    });
  });
  $("#bgFxEditorClose")?.addEventListener("click", closeBgFxEditor);
  $("#bgFxEditReset")?.addEventListener("click", () => {
    settings.bgFxOpts = normalizeBgFxOpts({
      ...settings.bgFxOpts,
      [bgFxEditMode]: { ...BG_FX_DEFAULT_OPTS[bgFxEditMode] }
    });
    fillBgFxEditor();
    saveSettings();
  });
  $("#bgFxEditFields")?.addEventListener("input", event => {
    if (!event.target.closest("[data-bg-fx-opt]")) return;
    commitBgFxEditor();
  });
  $("#bgFxEditFields")?.addEventListener("change", event => {
    if (!event.target.closest("[data-bg-fx-opt]")) return;
    commitBgFxEditor();
  });
  $("#bgFxEditor")?.addEventListener("click", event => {
    if (event.target.id !== "bgFxEditor") return;
    closeBgFxEditor();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !bgFxEditorIsOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeBgFxEditor();
  });
}

function frostEditorIsOpen() {
  return Boolean($("#frostNavEditor")?.classList.contains("open"));
}

function closeFrostEditor() {
  const overlay = $("#frostNavEditor");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
}

function openFrostEditor() {
  applyFrostStrength();
  const overlay = $("#frostNavEditor");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function bindFrostEditor() {
  $("#frostNavEdit")?.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    openFrostEditor();
  });
  $("#frostNavEditorClose")?.addEventListener("click", closeFrostEditor);
  $("#frostNavEditReset")?.addEventListener("click", () => {
    settings.frostStrength = FROST_STRENGTH_DEFAULT;
    settings.frostLogs = false;
    const frostLogsToggle = document.querySelector("[data-setting='frostLogs']");
    if (frostLogsToggle) frostLogsToggle.checked = false;
    document.body.classList.toggle("frost-logs", false);
    applyFrostStrength();
    saveSettings();
  });
  $("#frostStrength")?.addEventListener("input", event => {
    settings.frostStrength = Math.min(10, Math.max(1, Math.round(Number(event.target.value) || FROST_STRENGTH_DEFAULT)));
    applyFrostStrength();
    saveSettings();
  });
  $("#frostNavEditor")?.addEventListener("click", event => {
    if (event.target.id !== "frostNavEditor") return;
    closeFrostEditor();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !frostEditorIsOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeFrostEditor();
  });
}

function hydrateSettings() {
  $$("[data-setting]").forEach(input => { input.checked = Boolean(settings[input.dataset.setting]); });
  document.body.classList.toggle("reduce-motion", settings.reduceMotion);
  syncNavLayout();
  applyFrostStrength();
  syncThemeSpeedUi();
  syncStaticGradients();
  applyTheme(settings.theme, false);
  syncBgFx();
  syncLootRollButton();
  syncScriptEditorChrome();
  syncCloudPopularUi();
  setHotkeyButton(settings.menuHotkey);
  pushMenuPrefs();
}

// --- menu hotkey -----------------------------------------------------------
// The toggle key is polled natively (app.py), so it fires while a game has
// focus. These helpers only let you rebind it and keep the button in sync.

const HOTKEY_NAMED_CODES = {
  ShiftLeft: "lshift", ShiftRight: "rshift",
  ControlLeft: "lctrl", ControlRight: "rctrl",
  AltLeft: "lalt", AltRight: "ralt",
  MetaLeft: "lwin", MetaRight: "rwin",
  Space: "space", Tab: "tab", CapsLock: "capslock",
  Enter: "enter", NumpadEnter: "enter", Backspace: "backspace",
  Insert: "insert", Home: "home", End: "end", Delete: "delete",
  PageUp: "pageup", PageDown: "pagedown",
  ArrowUp: "arrowup", ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft", ArrowRight: "arrowright",
  ScrollLock: "scrolllock", Pause: "pause"
};

const HOTKEY_NAMES = new Set([
  "mouse1", "mouse2", "mouse3", "mouse4", "mouse5",
  "shift", "lshift", "rshift", "ctrl", "lctrl", "rctrl", "alt", "lalt", "ralt",
  "lwin", "rwin", "space", "tab", "capslock", "enter", "backspace",
  "insert", "home", "end", "delete", "escape", "pageup", "pagedown",
  "arrowup", "arrowdown", "arrowleft", "arrowright", "scrolllock", "pause"
]);

function normalizeHotkey(value) {
  const name = String(value || "").toLowerCase().trim();
  if (HOTKEY_NAMES.has(name)) return name;
  if (/^[a-z0-9]$/.test(name)) return name;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(name)) return name;
  return "insert";
}

function hotkeyFromKeyEvent(event) {
  const code = String(event.code || "");
  if (HOTKEY_NAMED_CODES[code]) return HOTKEY_NAMED_CODES[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  const fKey = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code) || /^F([1-9]|1[0-9]|2[0-4])$/.exec(String(event.key || ""));
  if (fKey) return `f${fKey[1]}`;
  const key = String(event.key || "").toLowerCase();
  if (key.length === 1 && key !== " ") return key;
  return "";
}

function hotkeyFromMouseEvent(button) {
  return ["mouse1", "mouse3", "mouse2", "mouse4", "mouse5"][button] || "";
}

let hotkeyListening = false;
let hotkeyPrev = "";
let hotkeySuppressClick = false;

function hotkeyButton() {
  return $("#menuHotkey");
}

function setHotkeyButton(value) {
  const btn = hotkeyButton();
  if (!btn || hotkeyListening) return;
  btn.textContent = String(value || "insert");
  btn.classList.remove("is-listening");
}

function setHotkeyCapture(on) {
  // The toggle key is polled natively, so pressing the current key to rebind
  // it would otherwise hide the window mid-capture.
  Promise.resolve(window.pywebview?.api?.set_hotkey_capture?.(Boolean(on))).catch(() => {});
}

function startHotkeyListen() {
  const btn = hotkeyButton();
  if (!btn || hotkeyListening) return;
  hotkeyListening = true;
  hotkeyPrev = settings.menuHotkey;
  btn.classList.add("is-listening");
  btn.textContent = "Press a key…";
  setHotkeyCapture(true);
}

function cancelHotkeyListen() {
  if (!hotkeyListening) return;
  hotkeyListening = false;
  setHotkeyCapture(false);
  setHotkeyButton(hotkeyPrev);
}

function commitHotkey(name) {
  if (!hotkeyListening) return;
  hotkeyListening = false;
  setHotkeyCapture(false);
  hotkeySuppressClick = true;
  setTimeout(() => { hotkeySuppressClick = false; }, 0);
  settings.menuHotkey = normalizeHotkey(name);
  setHotkeyButton(settings.menuHotkey);
  saveSettings();
  pushMenuPrefs();
  showToast(`Toggle key set to ${settings.menuHotkey}`);
}

function pushMenuPrefs() {
  const api = window.pywebview?.api;
  if (!api) return;
  Promise.resolve(api.set_menu_hotkey?.(settings.menuHotkey)).catch(() => {});
  Promise.resolve(api.set_always_on_top?.(settings.menuAlwaysOnTop)).catch(() => {});
}

function bindMenuHotkey() {
  const btn = hotkeyButton();
  if (!btn) return;
  btn.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    if (hotkeySuppressClick) {
      hotkeySuppressClick = false;
      return;
    }
    startHotkeyListen();
  });
  window.addEventListener("keydown", event => {
    if (!hotkeyListening) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.code === "Escape" || event.key === "Escape") {
      cancelHotkeyListen();
      return;
    }
    if (event.repeat) return;
    const name = hotkeyFromKeyEvent(event);
    if (name) commitHotkey(name);
  }, true);
  window.addEventListener("mousedown", event => {
    if (!hotkeyListening) return;
    event.preventDefault();
    event.stopPropagation();
    const name = hotkeyFromMouseEvent(event.button);
    if (name) commitHotkey(name);
  }, true);
  // Clicking away from the button cancels, so capture never stays latched.
  window.addEventListener("blur", () => cancelHotkeyListen());
}

// The Constelia key lives in the shared API keys dialog (inventory.js), next
// to the CSFloat and Leetify keys. It is saved through inv_save_key, which
// fires this event so whatever depends on the key reloads.
function bindApiKeys() {
  window.addEventListener("omega:key-changed", event => {
    if (event.detail?.name !== "constelia") return;
    profileFetchStarted = false;
    loadForumWidget();
    loadOmegaSoftware({ force: true });
  });
}

const LOG_POLL_MS = 400;
const LOG_MAX_LINES = 50000;
const LOG_HEAD_RE = /^\[\d{2}:\d{2}:\d{2}\]\s+\[[^\]]+\]/;
const LOG_LINE_HL_MAX = 500;
const LOG_LINE_DEFAULT = "#ff9a3d";
let logOffset = 0;
let logTimer = 0;
let logBusy = false;
let logFollow = true;
let logIgnoreScroll = false;
let logDayOffset = 0;
let logLastRaw = null;
let logTimeMin = null;
let logTimeMax = null;
let logRangeStart = 0;
let logRangeEnd = 0;
let logPinnedStart = true;
let logPinnedEnd = true;
let logScriptListKey = "";
let logLinePopBlock = null;
let logPickBlocks = [];
let logDrag = null;
let logLineLastColor = LOG_LINE_DEFAULT;
const logLineColorMemory = {};

function logSettingsIsOpen() {
  return Boolean($("#logSettings")?.classList.contains("open"));
}

function parseHms(hms) {
  const m = String(hms || "").match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function parseLogHead(line) {
  const m = String(line).match(/^\[(\d{2}:\d{2}:\d{2})\]\s+\[([^\]]+)\]\s*(.*)$/);
  if (!m) return null;
  return { time: m[1], src: m[2].trim(), msg: m[3] };
}

function logAbsTime(hms) {
  const sec = parseHms(hms);
  if (sec == null) return null;
  if (logLastRaw != null && sec + 3600 < logLastRaw) logDayOffset += 86400;
  logLastRaw = sec;
  return sec + logDayOffset;
}

function logClock(abs) {
  if (abs == null || !Number.isFinite(abs)) return "—";
  const s = ((abs % 86400) + 86400) % 86400;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map(n => String(n).padStart(2, "0")).join(":");
}

function resetLogTimeState() {
  logDayOffset = 0;
  logLastRaw = null;
  logTimeMin = null;
  logTimeMax = null;
  logRangeStart = 0;
  logRangeEnd = 0;
  logPinnedStart = true;
  logPinnedEnd = true;
}

function logRangeIsAll() {
  return logPinnedStart && logPinnedEnd;
}

function logSourceClass(src, msg) {
  const blob = `${src} ${msg}`.toLowerCase();
  if (/\berror\b|\bfail(?:ed|ure)?\b|\bexception\b/.test(blob)) return "is-err";
  if (/omegadash|ingest/i.test(src)) return "is-dash";
  if (/\.lua$/i.test(src) || src.toLowerCase() === "lua" || src.toLowerCase() === "file") return "is-lua";
  return "";
}

function logFallbackColor(src) {
  if (/omegadash/i.test(src)) {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    return normalizeLogColor(accent) || "#79f2b0";
  }
  if (/\.lua$/i.test(src) || src.toLowerCase() === "lua") return "#8bb4ff";
  return "#69a7ff";
}

function logSrcColor(src) {
  return settings.logScriptColors?.[src] || "";
}

function formatLogLine(line) {
  const parsed = parseLogHead(line);
  if (!parsed) return `<span class="log-plain">${esc(line)}</span>`;
  const kind = logSourceClass(parsed.src, parsed.msg);
  const color = logSrcColor(parsed.src);
  const style = color ? ` style="color:${esc(color)}"` : "";
  return `<span class="log-time">[${esc(parsed.time)}]</span> <span class="log-src ${kind}"${style}>[${esc(parsed.src)}]</span> <span class="log-msg ${kind === "is-err" ? "is-err" : ""}">${esc(parsed.msg)}</span>`;
}

function isLogHead(line) {
  return LOG_HEAD_RE.test(String(line));
}

function logBlockIdFromLine(line) {
  const parsed = parseLogHead(line);
  const raw = parsed ? `${parsed.time}|${parsed.src}|${parsed.msg}` : String(line || "");
  return raw.slice(0, 240);
}

function ensureLogBlockId(block) {
  if (!block) return "";
  if (block.dataset.lid) return block.dataset.lid;
  const first = block.querySelector(".log-line")?.textContent || block.textContent || "";
  block.dataset.lid = logBlockIdFromLine(first);
  return block.dataset.lid;
}

function logLineColorFor(lid) {
  return (settings.logLineHighlights || {})[lid] || logLineColorMemory[lid] || logLineLastColor || LOG_LINE_DEFAULT;
}

function setLogLineHighlights(lids, color) {
  const list = [...new Set((Array.isArray(lids) ? lids : [lids]).map(id => String(id || "")).filter(Boolean))];
  if (!list.length) return;
  const next = { ...(settings.logLineHighlights || {}) };
  const hex = normalizeLogColor(color);
  if (hex) logLineLastColor = hex;
  for (const lid of list) {
    if (!hex) {
      delete next[lid];
      continue;
    }
    delete next[lid];
    next[lid] = hex;
    logLineColorMemory[lid] = hex;
  }
  const keys = Object.keys(next);
  if (keys.length > LOG_LINE_HL_MAX) {
    keys.slice(0, keys.length - LOG_LINE_HL_MAX).forEach(k => delete next[k]);
  }
  settings.logLineHighlights = next;
  saveSettings();
  applyLogHighlight();
  if (logLinePopIsOpen()) paintLogLinePop();
}

function setLogLineHighlight(lid, color) {
  setLogLineHighlights([lid], color);
}

function applyLogHighlight() {
  const marks = settings.logScriptHighlight || {};
  const lineMarks = settings.logLineHighlights || {};
  const anyScript = Object.values(marks).some(Boolean);
  const view = $("#logsView");
  view?.classList.toggle("is-hl", anyScript);
  $$("#logsView .log-block").forEach(el => {
    const src = el.dataset.src || "";
    const scriptOn = Boolean(marks[src]);
    const lineColor = lineMarks[el.dataset.lid];
    const lineOn = Boolean(lineColor);
    el.classList.toggle("is-hl", scriptOn);
    el.classList.toggle("is-line-hl", lineOn);
    if (lineOn) {
      el.style.setProperty("--log-line-hl", lineColor);
      el.style.setProperty("--log-hl", lineColor);
    } else if (scriptOn) {
      el.style.setProperty("--log-hl", logSrcColor(src) || logFallbackColor(src));
      el.style.removeProperty("--log-line-hl");
    } else {
      el.style.removeProperty("--log-hl");
      el.style.removeProperty("--log-line-hl");
    }
  });
}

function restyleLogSources() {
  $$("#logsView .log-src").forEach(el => {
    const src = el.closest(".log-block")?.dataset.src;
    const color = logSrcColor(src);
    if (color) el.style.color = color;
    else el.style.removeProperty("color");
  });
  applyLogHighlight();
}

function applyLogFilter() {
  const q = ($("#logsFilter")?.value || "").trim().toLowerCase();
  const ranged = logTimeMin != null && logTimeMax != null && !logRangeIsAll();
  const hidden = settings.logScriptHidden || {};
  $$("#logsView .log-block").forEach(el => {
    const textOk = !q || el.textContent.toLowerCase().includes(q);
    let timeOk = true;
    if (ranged) {
      const t = Number(el.dataset.t);
      timeOk = !Number.isFinite(t) || (t >= logRangeStart && t <= logRangeEnd);
    }
    const srcOk = !hidden[el.dataset.src];
    el.hidden = !(textOk && timeOk && srcOk);
  });
  applyLogHighlight();
}

function visibleLogBlocks() {
  return [...document.querySelectorAll("#logsView > .log-block")].filter(el => !el.hidden);
}

function buildLogTxtExport(blocks) {
  return blocks.map(block =>
    [...block.querySelectorAll(".log-line")].map(line => (line.textContent || "").replace(/\u00a0/g, " ")).join("\n")
  ).join("\n");
}

function bakeLogBlockHtml(block) {
  const clone = block.cloneNode(true);
  clone.hidden = false;
  clone.removeAttribute("hidden");
  clone.querySelectorAll(".log-src").forEach((src, i) => {
    const live = block.querySelectorAll(".log-src")[i];
    const color = live ? getComputedStyle(live).color : "";
    if (color) src.style.color = color;
  });
  clone.classList.remove("is-picked");
  if (clone.classList.contains("is-hl")) {
    const hl = getComputedStyle(block).getPropertyValue("--log-hl").trim()
      || logSrcColor(block.dataset.src || "")
      || logFallbackColor(block.dataset.src || "");
    if (hl) clone.style.setProperty("--log-hl", hl);
  }
  if (clone.classList.contains("is-line-hl")) {
    const lineHl = getComputedStyle(block).getPropertyValue("--log-line-hl").trim()
      || (settings.logLineHighlights || {})[block.dataset.lid];
    if (lineHl) clone.style.setProperty("--log-line-hl", lineHl);
  }
  return clone.outerHTML;
}

function buildLogHtmlExport(blocks) {
  const highlighted = Boolean($("#logsView")?.classList.contains("is-hl"));
  const inner = blocks.map(bakeLogBlockHtml).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OmegaDash log</title>
<style>
  html, body { margin: 0; background: #080c10; color: #c5ced4; }
  .logs-view {
    padding: 16px 18px 24px;
    font: 11px/1.55 DM Mono, ui-monospace, monospace;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .log-block { display: block; }
  .log-line { display: block; }
  .log-cont { color: #9aa6b0; }
  .log-time { color: #5a6772; }
  .log-src { color: #69a7ff; }
  .log-src.is-lua { color: #8bb4ff; }
  .log-src.is-dash { color: #79f2b0; }
  .log-src.is-err { color: #ff6b78; }
  .log-msg.is-err { color: #ff9aa3; }
  .logs-view.is-hl .log-block { opacity: .32; }
  .logs-view.is-hl .log-block.is-hl,
  .logs-view.is-hl .log-block.is-line-hl {
    opacity: 1;
    background: color-mix(in srgb, var(--log-hl, var(--log-line-hl, #79f2b0)) 10%, transparent);
    box-shadow: inset 3px 0 0 var(--log-hl, var(--log-line-hl, #79f2b0));
  }
  .log-block.is-line-hl {
    background: color-mix(in srgb, var(--log-line-hl, #79f2b0) 14%, transparent);
    box-shadow: inset 3px 0 0 var(--log-line-hl, #79f2b0);
  }
</style>
</head>
<body>
<div class="logs-view${highlighted ? " is-hl" : ""}">${inner}</div>
</body>
</html>`;
}

async function exportVisibleLog(format) {
  const kind = format === "html" ? "html" : "txt";
  const blocks = visibleLogBlocks();
  if (!blocks.length) {
    showToast("Nothing to export");
    return;
  }
  const content = kind === "html" ? buildLogHtmlExport(blocks) : buildLogTxtExport(blocks);
  if (!window.pywebview?.api?.export_log) {
    showToast("Open OmegaDash to export logs");
    return;
  }
  try {
    const result = await window.pywebview.api.export_log(JSON.stringify({ format: kind, content }));
    if (result?.error === "cancelled") return;
    if (!result?.ok) {
      showToast(result?.error || "Could not export log");
      return;
    }
    showToast(kind === "html" ? "Log exported as HTML" : "Log exported as text");
  } catch {
    showToast("Could not export log");
  }
}

function logSpanBounds() {
  const lo = logTimeMin ?? 0;
  const hi = logTimeMax == null || logTimeMax <= lo ? lo + 1 : logTimeMax;
  return { lo, hi };
}

function syncLogRangeUi() {
  const start = $("#logRangeStart");
  const end = $("#logRangeEnd");
  const allBtn = $("#logRangeAll");
  const fill = $("#logDualFill");
  const startLabel = $("#logRangeStartLabel");
  const endLabel = $("#logRangeEndLabel");
  const status = $("#logRangeStatus");
  const { lo, hi } = logSpanBounds();
  const hasTimes = logTimeMin != null && logTimeMax != null;
  const canSlide = hasTimes && logTimeMax > logTimeMin;
  const all = !hasTimes || logRangeIsAll();
  if (start) {
    start.min = String(lo);
    start.max = String(hi);
    start.value = String(hasTimes ? logRangeStart : lo);
    start.disabled = !canSlide;
  }
  if (end) {
    end.min = String(lo);
    end.max = String(hi);
    end.value = String(hasTimes ? logRangeEnd : hi);
    end.disabled = !canSlide;
  }
  if (allBtn) allBtn.classList.toggle("is-on", all);
  if (startLabel) startLabel.textContent = hasTimes ? logClock(logRangeStart) : "—";
  if (endLabel) endLabel.textContent = hasTimes ? logClock(logRangeEnd) : "—";
  if (status) status.textContent = all ? "All" : `${logClock(logRangeStart)} – ${logClock(logRangeEnd)}`;
  if (fill) {
    const span = Math.max(1, hi - lo);
    const a = hasTimes ? ((logRangeStart - lo) / span) * 100 : 0;
    const b = hasTimes ? ((logRangeEnd - lo) / span) * 100 : 100;
    fill.style.left = `${Math.min(a, b)}%`;
    fill.style.width = `${Math.max(0, Math.abs(b - a))}%`;
  }
  if (start && end) {
    const mid = lo + (hi - lo) / 2;
    start.style.zIndex = logRangeStart >= mid ? "5" : "4";
    end.style.zIndex = logRangeEnd <= mid ? "5" : "3";
  }
}

function setLogRangeStart(value) {
  if (logTimeMin == null) return;
  const next = Math.max(logTimeMin, Math.min(Number(value), logRangeEnd));
  logRangeStart = next;
  logPinnedStart = next <= logTimeMin;
  syncLogRangeUi();
  applyLogFilter();
}

function setLogRangeEnd(value) {
  if (logTimeMax == null) return;
  const next = Math.min(logTimeMax, Math.max(Number(value), logRangeStart));
  logRangeEnd = next;
  logPinnedEnd = next >= logTimeMax;
  syncLogRangeUi();
  applyLogFilter();
}

function resetLogRangeAll() {
  logPinnedStart = true;
  logPinnedEnd = true;
  if (logTimeMin != null) logRangeStart = logTimeMin;
  if (logTimeMax != null) logRangeEnd = logTimeMax;
  syncLogRangeUi();
  applyLogFilter();
}

function expandLogRangePins() {
  if (logTimeMin == null) return;
  if (logPinnedStart) logRangeStart = logTimeMin;
  if (logPinnedEnd) logRangeEnd = logTimeMax;
  logRangeStart = Math.max(logTimeMin, Math.min(logRangeStart, logTimeMax));
  logRangeEnd = Math.max(logRangeStart, Math.min(logRangeEnd, logTimeMax));
}

function stampLogHead(block, line) {
  const parsed = parseLogHead(line);
  if (!parsed) return;
  block.dataset.src = parsed.src;
  block.dataset.lid = logBlockIdFromLine(line);
  const abs = logAbsTime(parsed.time);
  if (abs == null) return;
  block.dataset.t = String(abs);
  if (logTimeMin == null || abs < logTimeMin) logTimeMin = abs;
  if (logTimeMax == null || abs > logTimeMax) logTimeMax = abs;
}

function collectLogSources() {
  const set = new Set();
  $$("#logsView .log-block").forEach(el => {
    if (el.dataset.src) set.add(el.dataset.src);
  });
  Object.keys(settings.logScriptColors || {}).forEach(k => set.add(k));
  Object.keys(settings.logScriptHighlight || {}).forEach(k => set.add(k));
  Object.keys(settings.logScriptHidden || {}).forEach(k => set.add(k));
  return [...set].sort((a, b) => a.localeCompare(b));
}

function paintLogScriptList() {
  const list = $("#logScriptList");
  if (!list) return;
  const sources = collectLogSources();
  const key = sources.join("\0");
  if (key === logScriptListKey && list.childElementCount) return;
  logScriptListKey = key;
  if (!sources.length) {
    list.innerHTML = `<p class="log-scripts-empty">No scripts in this log yet.</p>`;
    return;
  }
  list.innerHTML = sources.map(src => {
    const color = logSrcColor(src) || logFallbackColor(src);
    const hl = Boolean(settings.logScriptHighlight?.[src]);
    const hide = Boolean(settings.logScriptHidden?.[src]);
    return `<div class="log-script-row${hide ? " is-hidden" : ""}">
      <span class="log-script-name" style="color:${esc(color)}">[${esc(src)}]</span>
      <input type="color" class="log-color" data-log-color="${esc(src)}" value="${esc(color)}" title="Script color" aria-label="Color for ${esc(src)}">
      <label class="log-hl-toggle" title="Highlight this script">
        <input type="checkbox" data-log-hl="${esc(src)}" ${hl ? "checked" : ""}>
        <i></i>
        <em>HL</em>
      </label>
      <label class="log-hl-toggle" title="Hide this script from the log">
        <input type="checkbox" data-log-hide="${esc(src)}" ${hide ? "checked" : ""}>
        <i></i>
        <em>Hide</em>
      </label>
    </div>`;
  }).join("");
}

function resetLogScriptStyles() {
  settings.logScriptColors = {};
  settings.logScriptHighlight = {};
  saveSettings();
  logScriptListKey = "";
  paintLogScriptList();
  restyleLogSources();
}

function closeLogSettings() {
  const overlay = $("#logSettings");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
  $("#logsSettings")?.classList.remove("is-on");
}

function openLogSettings() {
  closeLogLinePop();
  logScriptListKey = "";
  paintLogScriptList();
  syncLogRangeUi();
  const overlay = $("#logSettings");
  if (!overlay) return;
  overlay.hidden = false;
  $("#logsSettings")?.classList.add("is-on");
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function syncLogFollowBtn() {
  const btn = $("#logsFollow");
  if (!btn) return;
  btn.classList.toggle("is-on", logFollow);
  btn.setAttribute("aria-pressed", String(logFollow));
  btn.textContent = logFollow ? "Follow" : "Paused";
}

function trimLogView(view) {
  const blocks = [...view.querySelectorAll(":scope > .log-block")];
  const extra = blocks.length - LOG_MAX_LINES;
  if (extra <= 0) return;
  for (let i = 0; i < extra; i += 1) blocks[i].remove();
  const first = view.querySelector(":scope > .log-block[data-t]");
  if (!first) return;
  const t = Number(first.dataset.t);
  if (!Number.isFinite(t) || t <= (logTimeMin ?? t)) return;
  logTimeMin = t;
  if (logPinnedStart) logRangeStart = logTimeMin;
  else logRangeStart = Math.max(logRangeStart, logTimeMin);
}

function appendLogText(text, { reset = false, truncated = false } = {}) {
  const view = $("#logsView");
  if (!view) return;
  if (reset) {
    closeLogLinePop();
    view.innerHTML = "";
    resetLogTimeState();
  }
  const chunk = String(text || "").replace(/\n+$/, "");
  if (!chunk) {
    if (reset && !view.childElementCount) {
      view.innerHTML = `<div class="log-line logs-empty">Waiting for Omega to write logs…</div>`;
    }
    if (logSettingsIsOpen()) {
      syncLogRangeUi();
      paintLogScriptList();
    }
    return;
  }
  if (view.querySelector(":scope > .logs-empty")) view.innerHTML = "";
  const frag = document.createDocumentFragment();
  if (truncated && !view.querySelector(".log-block")) {
    const note = document.createElement("div");
    note.className = "log-line logs-empty";
    note.textContent = "Log is huge — showing the most recent 8 MB.";
    frag.appendChild(note);
  }
  let block = (!reset && view.lastElementChild?.classList.contains("log-block"))
    ? view.lastElementChild
    : null;
  for (const line of chunk.split("\n")) {
    const head = isLogHead(line);
    if (!block || head) {
      if (!head && !String(line).trim()) continue;
      block = document.createElement("div");
      block.className = "log-block";
      if (head) stampLogHead(block, line);
      else if (!block.dataset.lid) block.dataset.lid = logBlockIdFromLine(line);
      frag.appendChild(block);
    }
    const row = document.createElement("div");
    row.className = head ? "log-line" : "log-line log-cont";
    row.innerHTML = formatLogLine(line);
    block.appendChild(row);
  }
  view.appendChild(frag);
  trimLogView(view);
  if (logPickBlocks.length) {
    const left = logPickBlocks.filter(el => el.isConnected);
    if (!left.length) closeLogLinePop();
    else if (left.length !== logPickBlocks.length) setLogPickedBlocks(left);
  }
  expandLogRangePins();
  applyLogFilter();
  if (logSettingsIsOpen()) {
    syncLogRangeUi();
    paintLogScriptList();
  }
  if (logFollow) {
    logIgnoreScroll = true;
    view.scrollTop = view.scrollHeight;
    requestAnimationFrame(() => { logIgnoreScroll = false; });
  }
}

async function pullOmegaLog() {
  if (logBusy) return;
  const api = window.pywebview?.api;
  if (!api?.read_omega_log) return;
  logBusy = true;
  try {
    const result = await api.read_omega_log(JSON.stringify({ offset: logOffset }));
    const live = $("#logsLive");
    const pathEl = $("#logsPath");
    if (pathEl && result?.path) pathEl.textContent = result.path;
    if (!result?.ok) {
      if (live) live.hidden = true;
      if (pathEl && result?.error) pathEl.textContent = result.error;
      if (result?.reset) {
        logOffset = 0;
        appendLogText("", { reset: true });
      }
      return;
    }
    if (live) live.hidden = false;
    if (result.reset) logOffset = 0;
    if (result.omegaRestart) showToast(result.omegaRestart);
    if (result.text || result.reset) {
      appendLogText(result.text || "", { reset: Boolean(result.reset), truncated: Boolean(result.truncated) });
    }
    logOffset = Number.isFinite(Number(result.offset)) ? Number(result.offset) : logOffset;
  } catch {
    const live = $("#logsLive");
    if (live) live.hidden = true;
  } finally {
    logBusy = false;
  }
}

function startLogWatch() {
  syncLogFollowBtn();
  pullOmegaLog();
  if (logTimer) return;
  logTimer = setInterval(pullOmegaLog, LOG_POLL_MS);
}

function stopLogWatch() {
  if (!logTimer) return;
  clearInterval(logTimer);
  logTimer = 0;
}

function logLinePopIsOpen() {
  return Boolean($("#logLinePop") && !$("#logLinePop").hidden);
}

function logPickTargets() {
  const blocks = logPickBlocks.length
    ? logPickBlocks
    : (logLinePopBlock ? [logLinePopBlock] : []);
  return blocks.filter(el => el?.isConnected);
}

function logBlockPlainText(block) {
  if (!block) return "";
  const rows = [...block.querySelectorAll(":scope > .log-line")];
  const parts = (rows.length ? rows : [block]).map(el =>
    String(el.innerText || el.textContent || "").replace(/\u00a0/g, " ").replace(/\s+\n/g, "\n").trimEnd()
  );
  return parts.filter(line => line.length).join("\n");
}

function logCopySourceText() {
  const sel = window.getSelection?.();
  const selected = String(sel?.toString() || "").replace(/\r\n/g, "\n");
  if (selected.trim()) {
    const node = sel.anchorNode;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (el?.closest?.("#logsView")) return selected;
  }
  return logPickTargets().map(logBlockPlainText).filter(Boolean).join("\n");
}

function writeClipboardText(text) {
  const fallback = () => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    if (!ok) throw new Error("copy failed");
  };
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(fallback);
  }
  return Promise.resolve().then(fallback);
}

async function copyLogLines() {
  const text = logCopySourceText();
  if (!text) return false;
  try {
    await writeClipboardText(text);
  } catch {
    showToast("Couldn't copy");
    return false;
  }
  const n = logPickTargets().length;
  const selected = Boolean((window.getSelection?.()?.toString() || "").trim());
  showToast(selected || n <= 1 ? "Copied" : `Copied ${n} logs`);
  return true;
}

function clearLogPicked() {
  logPickBlocks.forEach(el => el.classList?.remove("is-picked"));
  if (logLinePopBlock) logLinePopBlock.classList.remove("is-picked");
  logPickBlocks = [];
  logLinePopBlock = null;
}

function setLogPickedBlocks(blocks) {
  $$("#logsView .log-block.is-picked").forEach(el => el.classList.remove("is-picked"));
  const unique = [];
  const seen = new Set();
  for (const block of blocks || []) {
    if (!block || !block.isConnected || seen.has(block)) continue;
    seen.add(block);
    ensureLogBlockId(block);
    block.classList.add("is-picked");
    unique.push(block);
  }
  logPickBlocks = unique;
  logLinePopBlock = unique[0] || null;
}

function logBlocksBetween(a, b) {
  const all = visibleLogBlocks();
  const i = all.indexOf(a);
  const j = all.indexOf(b);
  if (i < 0 && j < 0) return [];
  if (i < 0) return b ? [b] : [];
  if (j < 0) return a ? [a] : [];
  const lo = Math.min(i, j);
  const hi = Math.max(i, j);
  return all.slice(lo, hi + 1);
}

function closeLogLinePop() {
  clearLogPicked();
  const view = $("#logsView");
  view?.classList.remove("is-selecting");
  const pop = $("#logLinePop");
  if (!pop) return;
  pop.hidden = true;
}

function paintLogLinePop() {
  const pop = $("#logLinePop");
  if (!pop) return;
  const blocks = logPickTargets();
  if (!blocks.length) return;
  const n = blocks.length;
  const lid = ensureLogBlockId(blocks[0]);
  const marks = settings.logLineHighlights || {};
  const onCount = blocks.filter(el => marks[el.dataset.lid]).length;
  const color = logLineColorFor(lid);
  const src = blocks[0].dataset.src || "log";
  const kicker = $("#logLinePopKicker");
  const srcEl = $("#logLinePopSrc");
  const hint = $("#logLinePopHint");
  const toggle = $("#logLineHlOn");
  const picker = $("#logLineColorPick");
  if (kicker) kicker.textContent = n > 1 ? "SELECTED LOGS" : "THIS LOG";
  if (srcEl) srcEl.textContent = n > 1 ? `${n} logs` : `[${src}]`;
  if (hint) {
    hint.textContent = n > 1
      ? "Highlight and color apply to every selected log."
      : "Applies to the whole block, including wrapped lines from the same print.";
  }
  if (toggle) {
    toggle.checked = onCount === n;
    toggle.indeterminate = onCount > 0 && onCount < n;
  }
  if (picker) picker.value = color;
  $$("#logLinePopColors .log-line-swatch").forEach(btn => {
    btn.classList.toggle("is-on", normalizeLogColor(btn.dataset.logLineColor) === color);
  });
}

function placeLogLinePop(x, y) {
  const pop = $("#logLinePop");
  if (!pop) return;
  pop.hidden = false;
  const pad = 10;
  const width = pop.offsetWidth || 260;
  const height = pop.offsetHeight || 180;
  let left = x + 10;
  let top = y + 10;
  if (left + width > window.innerWidth - pad) left = x - width - 10;
  if (top + height > window.innerHeight - pad) top = y - height - 10;
  pop.style.left = `${Math.max(pad, left)}px`;
  pop.style.top = `${Math.max(pad, top)}px`;
}

function openLogLinePopFor(blocks, x, y, { toggle = true } = {}) {
  const unique = [];
  const seen = new Set();
  for (const block of blocks || []) {
    if (!block || !block.isConnected || seen.has(block)) continue;
    seen.add(block);
    ensureLogBlockId(block);
    unique.push(block);
  }
  if (!unique.length) return;
  if (
    toggle
    && unique.length === 1
    && logLinePopIsOpen()
    && logPickBlocks.length === 1
    && logPickBlocks[0] === unique[0]
  ) {
    closeLogLinePop();
    return;
  }
  setLogPickedBlocks(unique);
  paintLogLinePop();
  placeLogLinePop(x, y);
}

function logBlockFromPoint(x, y) {
  const el = document.elementFromPoint(x, y);
  const block = el?.closest?.("#logsView .log-block");
  if (!block || block.hidden) return null;
  return block;
}

function scrollLogsForDrag(y) {
  const view = $("#logsView");
  if (!view) return;
  const r = view.getBoundingClientRect();
  const edge = 36;
  if (y < r.top + edge) view.scrollTop -= Math.max(10, Math.round(r.top + edge - y));
  else if (y > r.bottom - edge) view.scrollTop += Math.max(10, Math.round(y - (r.bottom - edge)));
}

function stopLogDragTick() {
  if (!logDrag?.raf) return;
  cancelAnimationFrame(logDrag.raf);
  logDrag.raf = 0;
}

function tickLogDrag() {
  if (!logDrag?.ranging) return;
  scrollLogsForDrag(logDrag.lastY);
  const over = logBlockFromPoint(logDrag.lastX, logDrag.lastY) || logDrag.lastOver || logDrag.anchor;
  if (over) logDrag.lastOver = over;
  setLogPickedBlocks(logBlocksBetween(logDrag.anchor, over));
  logDrag.raf = requestAnimationFrame(tickLogDrag);
}

function beginLogDragRange() {
  if (!logDrag || logDrag.ranging) return;
  logDrag.ranging = true;
  window.getSelection?.()?.removeAllRanges();
  $("#logsView")?.classList.add("is-selecting");
  const pop = $("#logLinePop");
  if (pop) pop.hidden = true;
  if (logFollow) {
    logFollow = false;
    syncLogFollowBtn();
  }
  tickLogDrag();
}

function updateLogDrag(event) {
  if (!logDrag || logDrag.skip) return;
  logDrag.lastX = event.clientX;
  logDrag.lastY = event.clientY;
  const dx = event.clientX - logDrag.x;
  const dy = event.clientY - logDrag.y;
  const over = logBlockFromPoint(event.clientX, event.clientY);
  if (!logDrag.ranging) {
    if (over && over !== logDrag.anchor) beginLogDragRange();
    else if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      if (over && over !== logDrag.anchor) beginLogDragRange();
    }
  }
  if (!logDrag.ranging) return;
  event.preventDefault();
  if (over) logDrag.lastOver = over;
  setLogPickedBlocks(logBlocksBetween(logDrag.anchor, over || logDrag.lastOver || logDrag.anchor));
}

function endLogDrag(event) {
  if (!logDrag) return;
  const drag = logDrag;
  stopLogDragTick();
  logDrag = null;
  $("#logsView")?.classList.remove("is-selecting");
  if (drag.skip) return;
  if (drag.ranging) {
    const blocks = logPickBlocks.length
      ? logPickBlocks
      : logBlocksBetween(drag.anchor, drag.lastOver || drag.anchor);
    if (blocks.length) {
      openLogLinePopFor(blocks, event.clientX, event.clientY, { toggle: false });
      return;
    }
    closeLogLinePop();
    return;
  }
  const over = event.target?.closest?.("#logsView .log-block");
  if (over !== drag.anchor) return;
  if ((window.getSelection?.()?.toString() || "").trim()) return;
  openLogLinePopFor([drag.anchor], event.clientX, event.clientY);
}

function bindLogs() {
  $("#logsFollow")?.addEventListener("click", () => {
    logFollow = !logFollow;
    syncLogFollowBtn();
    if (logFollow) {
      const view = $("#logsView");
      if (view) view.scrollTop = view.scrollHeight;
    }
  });
  $("#logsClear")?.addEventListener("click", () => {
    closeLogLinePop();
    const view = $("#logsView");
    if (view) view.innerHTML = "";
    resetLogTimeState();
    logScriptListKey = "";
    applyLogFilter();
    if (logSettingsIsOpen()) {
      syncLogRangeUi();
      paintLogScriptList();
    }
  });
  $("#logsFilter")?.addEventListener("input", applyLogFilter);
  $("#logsFilter")?.addEventListener("search", applyLogFilter);
  $("#logsView")?.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    const block = event.target.closest("#logsView .log-block");
    if (!block || block.hidden) {
      logDrag = null;
      return;
    }
    if (event.shiftKey) {
      const anchor = logPickBlocks[0] || logLinePopBlock;
      if (anchor && anchor !== block) {
        event.preventDefault();
        openLogLinePopFor(logBlocksBetween(anchor, block), event.clientX, event.clientY, { toggle: false });
        logDrag = { skip: true };
        return;
      }
    }
    logDrag = {
      anchor: block,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      lastOver: block,
      ranging: false,
      skip: false
    };
  });
  document.addEventListener("pointermove", event => {
    if (!logDrag || logDrag.skip) return;
    updateLogDrag(event);
  });
  document.addEventListener("pointerup", event => {
    if (!logDrag) return;
    endLogDrag(event);
  });
  document.addEventListener("pointercancel", () => {
    if (!logDrag) return;
    stopLogDragTick();
    logDrag = null;
    $("#logsView")?.classList.remove("is-selecting");
  });
  document.addEventListener("selectstart", event => {
    if (logDrag?.ranging) event.preventDefault();
  });
  $("#logLineHlOn")?.addEventListener("change", event => {
    const lids = logPickTargets().map(ensureLogBlockId);
    if (!lids.length) return;
    if (event.target.checked) setLogLineHighlights(lids, logLineLastColor);
    else setLogLineHighlights(lids, "");
  });
  $("#logLinePopColors")?.addEventListener("click", event => {
    const swatch = event.target.closest(".log-line-swatch");
    if (!swatch) return;
    const lids = logPickTargets().map(ensureLogBlockId);
    const color = normalizeLogColor(swatch.dataset.logLineColor);
    if (!lids.length || !color) return;
    setLogLineHighlights(lids, color);
  });
  $("#logLineColorPick")?.addEventListener("input", event => {
    const lids = logPickTargets().map(ensureLogBlockId);
    const color = normalizeLogColor(event.target.value);
    if (!lids.length || !color) return;
    setLogLineHighlights(lids, color);
  });
  $("#logLineCopy")?.addEventListener("click", () => {
    copyLogLines();
  });
  document.addEventListener("mousedown", event => {
    if (!logLinePopIsOpen()) return;
    if (event.target.closest("#logLinePop")) return;
    if (event.target.closest("#logsView .log-block")) return;
    closeLogLinePop();
  });
  $("#logLinePop")?.addEventListener("mousedown", event => event.stopPropagation());
  $("#logsView")?.addEventListener("scroll", () => {
    if (logIgnoreScroll) return;
    const view = $("#logsView");
    if (!view) return;
    const atBottom = view.scrollHeight - view.scrollTop - view.clientHeight < 48;
    if (atBottom !== logFollow) {
      logFollow = atBottom;
      syncLogFollowBtn();
    }
  });
  $("#logsSettings")?.addEventListener("click", openLogSettings);
  $("#logSettingsClose")?.addEventListener("click", closeLogSettings);
  $("#logSettings")?.addEventListener("click", event => {
    if (event.target.id !== "logSettings") return;
    closeLogSettings();
  });
  $("#logRangeAll")?.addEventListener("click", resetLogRangeAll);
  $("#logScriptsReset")?.addEventListener("click", resetLogScriptStyles);
  $("#logExportHtml")?.addEventListener("click", () => exportVisibleLog("html"));
  $("#logExportTxt")?.addEventListener("click", () => exportVisibleLog("txt"));
  $("#logRangeStart")?.addEventListener("input", event => setLogRangeStart(event.target.value));
  $("#logRangeEnd")?.addEventListener("input", event => setLogRangeEnd(event.target.value));
  $("#logDual")?.addEventListener("pointerdown", event => {
    if (event.target.tagName === "INPUT" || logTimeMin == null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const { lo, hi } = logSpanBounds();
    const v = Math.round(lo + t * (hi - lo));
    if (Math.abs(v - logRangeStart) <= Math.abs(v - logRangeEnd)) setLogRangeStart(v);
    else setLogRangeEnd(v);
  });
  $("#logScriptList")?.addEventListener("input", event => {
    const color = event.target.closest("[data-log-color]");
    if (!color) return;
    const src = color.dataset.logColor;
    const hex = normalizeLogColor(color.value);
    settings.logScriptColors = { ...(settings.logScriptColors || {}) };
    if (hex) settings.logScriptColors[src] = hex;
    else delete settings.logScriptColors[src];
    saveSettings();
    const name = color.closest(".log-script-row")?.querySelector(".log-script-name");
    if (name && hex) name.style.color = hex;
    restyleLogSources();
  });
  $("#logScriptList")?.addEventListener("change", event => {
    const hl = event.target.closest("[data-log-hl]");
    if (hl) {
      const src = hl.dataset.logHl;
      settings.logScriptHighlight = { ...(settings.logScriptHighlight || {}) };
      if (hl.checked) settings.logScriptHighlight[src] = true;
      else delete settings.logScriptHighlight[src];
      saveSettings();
      applyLogHighlight();
      return;
    }
    const hide = event.target.closest("[data-log-hide]");
    if (!hide) return;
    const src = hide.dataset.logHide;
    settings.logScriptHidden = { ...(settings.logScriptHidden || {}) };
    if (hide.checked) settings.logScriptHidden[src] = true;
    else delete settings.logScriptHidden[src];
    hide.closest(".log-script-row")?.classList.toggle("is-hidden", hide.checked);
    saveSettings();
    applyLogFilter();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if ($("#confirmModal")?.classList.contains("open")) return;
    if (logLinePopIsOpen()) {
      event.preventDefault();
      closeLogLinePop();
      return;
    }
    if (!logSettingsIsOpen()) return;
    event.preventDefault();
    closeLogSettings();
  });
  document.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "c") return;
    if (event.altKey || event.shiftKey) return;
    if (document.querySelector(".tab-panel.active")?.id !== "logs") return;
    
    if (event.target.closest("input, textarea, select, [contenteditable='true']")) return;
    if ($("#confirmModal")?.classList.contains("open")) return;
    if (!logCopySourceText()) return;
    event.preventDefault();
    copyLogLines();
  });
}

function activateTab(id) {
  closeUiSelects();
  if (id !== "logs") closeLogLinePop();
  $$(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.tab === id));
  $$(".tab-panel").forEach(panel => panel.classList.toggle("active", panel.id === id));
  const titles = {
    loot:["ABUNDANCE OF JUPITER","Loot"],
    quests:["CONSTELIA","Quests"],
    xp:["CONSTELIA","XP"],
    board:["CONSTELIA","Leaderboard"],
    config:["SCRIPTS","Scripts"],
    logs:["OMEGA PROCESS","Logs"],
    inventory:["STEAM INVENTORY","Inventory"],
    stats:["CS2 STATS","CS2 stats"],
    grenades:["LINEUPS","Grenade helper"],
    settings:["APPLICATION","Settings"]
  };
  const title = titles[id] || titles.config;
  $("#pageEyebrow").textContent = title[0];
  $("#pageTitle").textContent = title[1];
  if (id === "config") {
    paintConfig();
    startConfigWatch();
    ensureCloudCatalog();
  } else {
    stopConfigWatch();
    closeChangelog();
  }
  if (id === "quests") {
    paintQuests();
    refreshMemberConfig();
    startQuestWatch();
  } else {
    stopQuestWatch();
  }
  if (id === "xp") {
    paintXpHistory();
    refreshMemberConfig();
  }
  if (id === "board") loadLeaderboard();
  else closeBoardUserPopup();
  if (id === "logs") startLogWatch();
  else {
    stopLogWatch();
    closeLogSettings();
  }
  if (id !== "settings") closeThemeEditor();
  if (id === "inventory") window.ArgusInventory?.onShow();
  if (id === "stats") window.ArgusStats?.onShow();
  if (id === "grenades") window.ArgusGrenades?.onShow();
  else window.ArgusGrenades?.onHide();
  if (settings.autoHideNav) document.activeElement?.blur?.();
}

// inventory.js and stats.js came from a sibling app and call these two by the
// bare names it used.
function showTab(id) {
  activateTab(id);
}

function toast(message) {
  showToast(message);
}

function syncMaxButton(maximized) {
  const btn = $("#winMax");
  if (!btn) return;
  btn.classList.toggle("is-max", Boolean(maximized));
  btn.setAttribute("aria-label", maximized ? "Restore" : "Maximize");
  document.body.classList.toggle("is-max", Boolean(maximized));
}

async function pullWindowChrome() {
  try {
    const chrome = await window.pywebview?.api?.window_state?.();
    if (chrome && typeof chrome.maximized === "boolean") syncMaxButton(chrome.maximized);
  } catch {
    /* native bridge not ready */
  }
}

function watchWindowChrome() {
  pullWindowChrome();
  [80, 200, 400, 700, 1100, 1600].forEach(ms => setTimeout(pullWindowChrome, ms));
}

async function toggleWindowMax() {
  if (!window.pywebview?.api?.window_toggle_max) return;
  const result = await window.pywebview.api.window_toggle_max();
  syncMaxButton(result?.maximized);
}

function syncLaunchOmega() {
  const btn = $("#launchOmega");
  if (!btn) return;
  const running = Boolean(omegaLaunchRunning);
  const dir = String(memberConfig.directory || "").trim();
  btn.classList.toggle("is-running", running);
  btn.textContent = running ? "Omega running - relaunch" : "Launch Omega";
  btn.title = running
    ? "Stop the running Omega payload and start earthbound again"
    : (dir ? `Launch Omega from ${dir}` : "Launch Omega");
}

let omegaLaunchRunning = false;
let omegaStatusTimer = 0;

async function pullOmegaStatus() {
  const api = window.pywebview?.api;
  if (!api?.omega_status) return;
  try {
    const result = await api.omega_status();
    omegaLaunchRunning = Boolean(result?.ok && result.running);
  } catch {
    return;
  }
  syncLaunchOmega();
}

function startOmegaStatusWatch() {
  pullOmegaStatus();
  if (omegaStatusTimer) return;
  omegaStatusTimer = setInterval(pullOmegaStatus, 1500);
}

let launchOmegaBusy = false;

async function onLaunchOmega() {
  if (launchOmegaBusy) return;
  const api = window.pywebview?.api;
  if (!api?.launch_omega) {
    showToast("Open OmegaDash to launch Omega");
    return;
  }
  launchOmegaBusy = true;
  const btn = $("#launchOmega");
  if (btn) btn.disabled = true;
  try {
    const result = await api.launch_omega();
    if (!result?.ok) showToast(result?.error || "Could not launch Omega");
    else if (result.relaunch) showToast("Relaunching Omega");
  } catch {
    showToast("Could not launch Omega");
  } finally {
    launchOmegaBusy = false;
    if (btn) btn.disabled = false;
    pullOmegaStatus();
  }
}

let omegaSoftware = { name: "", version: "", lastUpdate: null };

function paintOmegaVersion() {
  const btn = $("#omegaVersion");
  if (btn) btn.textContent = omegaSoftware.version || "—";
}

function omegaVersionPopupIsOpen() {
  return Boolean($("#omegaVersionPopup")?.classList.contains("open"));
}

function closeOmegaVersionPopup() {
  const overlay = $("#omegaVersionPopup");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
}

function openOmegaVersionPopup() {
  const name = omegaSoftware.name || "Omega";
  const title = $("#omegaVersionTitle");
  const nameEl = $("#omegaVersionName");
  const versionEl = $("#omegaVersionValue");
  const updatedEl = $("#omegaVersionUpdated");
  if (title) title.textContent = name;
  if (nameEl) nameEl.textContent = name;
  if (versionEl) versionEl.textContent = omegaSoftware.version || "—";
  if (updatedEl) updatedEl.textContent = fmtUnix(omegaSoftware.lastUpdate);
  const overlay = $("#omegaVersionPopup");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

async function loadOmegaSoftware({ force = false } = {}) {
  paintOmegaVersion();
  if (!window.pywebview?.api?.get_omega_software) return;
  try {
    const result = await window.pywebview.api.get_omega_software(Boolean(force));
    if (!result?.ok || !result.data) return;
    omegaSoftware = {
      name: String(result.data.name || "Omega").trim() || "Omega",
      version: String(result.data.version || "").trim(),
      lastUpdate: Number.isFinite(Number(result.data.lastUpdate)) ? Number(result.data.lastUpdate) : null
    };
    paintOmegaVersion();
  } catch {
    /* keep last known version */
  }
}

function bindWindowChrome() {
  $("#winMin")?.addEventListener("click", () => {
    window.pywebview?.api?.window_minimize?.();
  });
  $("#winMax")?.addEventListener("click", () => { toggleWindowMax(); });
  $("#winClose")?.addEventListener("click", () => {
    window.pywebview?.api?.window_close?.();
  });
  const drag = $(".titlebar-drag");
  drag?.addEventListener("mousedown", event => {
    if (event.button !== 0 || event.target.closest(".win-btn")) return;
    const startX = event.screenX;
    const startY = event.screenY;
    const onMove = ev => {
      if (Math.abs(ev.screenX - startX) + Math.abs(ev.screenY - startY) < 4) return;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.pywebview?.api?.window_begin_drag?.();
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
  drag?.addEventListener("dblclick", () => { toggleWindowMax(); });
  $("#omegaVersion")?.addEventListener("click", openOmegaVersionPopup);
  $("#omegaVersionPopup")?.addEventListener("click", event => {
    if (event.target.id !== "omegaVersionPopup") return;
    closeOmegaVersionPopup();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !omegaVersionPopupIsOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeOmegaVersionPopup();
  });
  $("#launchOmega")?.addEventListener("click", onLaunchOmega);
  $$(".win-resize").forEach(handle => {
    handle.addEventListener("mousedown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      window.pywebview?.api?.window_begin_resize?.(handle.dataset.edge);
    });
  });
}

function bindInteractions() {
  if (bindInteractions.bound) return;
  bindInteractions.bound = true;
  bindUiSelects();
  enhanceSelect($("#protectionSelect"));
  enhanceSelect($("#cloudCategory"));
  $$(".nav-item").forEach(button=>button.addEventListener("click",()=>activateTab(button.dataset.tab)));
  bindLogs();
  bindChangelog();
  $$("#configMode button").forEach(button => button.addEventListener("click", () => {
    activateConfigTab(button.dataset.configTab);
  }));
  $("#cloudSearch")?.addEventListener("input", paintConfigCloud);
  $("#cloudCategory")?.addEventListener("change", paintConfigCloud);
  $("#config")?.addEventListener("click", event => {
    const hideBtn = event.target.closest("[data-hide-script]");
    if (hideBtn) {
      event.preventDefault();
      event.stopPropagation();
      toggleHiddenScript(hideBtn.dataset.hideScript);
      return;
    }
    const editBtn = event.target.closest("[data-edit-script]");
    if (editBtn) {
      event.preventDefault();
      event.stopPropagation();
      openScriptEditor(editBtn.dataset.editScript);
      return;
    }
    const changelogBtn = event.target.closest("[data-changelog]");
    if (changelogBtn) {
      event.preventDefault();
      event.stopPropagation();
      openChangelog(changelogBtn.dataset.changelog);
      return;
    }
    if (event.target.closest("#configCloud, a, button, select, input")) return;
    const item = event.target.closest("[data-config-expand]");
    if (!item) return;
    item.classList.toggle("open");
  });
  $("#configCloud")?.addEventListener("click", event => {
    const toggle = event.target.closest("[data-cloud-toggle]");
    if (toggle) {
      event.preventDefault();
      event.stopPropagation();
      toggleCloudScript(toggle.dataset.cloudToggle);
      return;
    }
    const head = event.target.closest("[data-cloud-group]");
    if (head) {
      const name = head.dataset.cloudGroup || "";
      const group = head.closest(".config-cloud-group");
      const open = group?.classList.toggle("open");
      head.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) cloudOpenGroups.add(name);
      else cloudOpenGroups.delete(name);
      return;
    }
    const chip = event.target.closest("[data-cloud-cat]");
    if (!chip) return;
    const select = $("#cloudCategory");
    if (!select) return;
    const name = chip.dataset.cloudCat || "";
    select.value = select.value === name ? "" : name;
    syncUiSelect(select);
    paintConfigCloud();
  });
  $("#protectionSelect")?.addEventListener("change", onProtectionChange);
  $$(".theme-option[data-theme]").forEach(button=>button.addEventListener("click",()=>applyTheme(button.dataset.theme)));
  $$("[data-bg-fx]").forEach(button => button.addEventListener("click", () => setBgFx(button.dataset.bgFx)));
  bindThemeEditor();
  bindBgFxEditor();
  bindFrostEditor();
  $("#themeSpeed")?.addEventListener("input", e => {
    settings.themeSpeed = Math.min(10, Math.max(1, Number(e.target.value) || 5));
    syncThemeSpeedUi();
    if (isAnimatedTheme()) startThemeAnim();
    saveSettings();
  });
  bindApiKeys();
  bindMenuHotkey();
  $$("[data-setting]").forEach(input=>input.addEventListener("change",e=>{
    settings[e.target.dataset.setting] = e.target.checked;
    document.body.classList.toggle("reduce-motion", settings.reduceMotion);
    syncNavLayout();
    if (isAnimatedTheme()) {
      if (settings.reduceMotion) stopThemeAnim();
      else startThemeAnim();
    }
    syncBgFx();
    syncThemeSpeedUi();
    syncStaticGradients();
    saveSettings();
    if (e.target.dataset.setting === "simulateLoot") syncLootRollButton();
    if (e.target.dataset.setting === "menuAlwaysOnTop") {
      Promise.resolve(window.pywebview?.api?.set_always_on_top?.(settings.menuAlwaysOnTop)).catch(() => {});
    }
    if (e.target.dataset.setting === "scriptAutoSave") {
      syncScriptEditorChrome();
      if (settings.scriptAutoSave) flushScriptAutoSave();
    }
    if (e.target.dataset.setting === "cloudSortPopular" || e.target.dataset.setting === "cloudHideLibraries") {
      syncCloudPopularUi();
      paintConfigCloud();
    }
  }));
  $("#resetSettings")?.addEventListener("click",()=>{
    settings = {
      ...defaultSettings,
      hiddenScripts: [],
      hiddenScriptFields: {},
      scriptBaselines: {},
      logScriptColors: {},
      logScriptHighlight: {},
      logScriptHidden: {},
      logLineHighlights: {},
      customStatic: defaultCustomTheme("custom"),
      customAnim: defaultCustomTheme("custom-anim"),
      colorSlots: ["", "", "", "", ""],
      bgFxOpts: {}
    };
    hydrateSettings();
    saveSettings();
    syncLootRollButton();
    paintConfig();
    restyleLogSources();
    applyLogFilter();
    closeLogLinePop();
    logScriptListKey = "";
    if (logSettingsIsOpen()) paintLogScriptList();
  });
  $("#refreshBtn")?.addEventListener("click",e=>{
    e.currentTarget.classList.remove("spin");void e.currentTarget.offsetWidth;e.currentTarget.classList.add("spin");
    profileFetchStarted = false;
    loadForumWidget();
    loadOmegaSoftware({ force: true });
    refreshMemberConfig();
    loadLootHistory();
    if (document.querySelector(".tab-panel.active")?.id === "quests") paintQuests();
    if (document.querySelector(".tab-panel.active")?.id === "xp") paintXpHistory();
    if (document.querySelector(".tab-panel.active")?.id === "board") loadLeaderboard({ force: true });
  });
  bindConfirmModal();
  bindProfile();
  bindLoot();
  bindWindowChrome();
  bindScriptEditor();
  bindScriptColorPicker();
  bindBonePicker();
  bindLeaderboard();
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function initials(name) {
  const text = String(name || "").trim();
  if (!text) return "?";
  const parts = text.split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : text.slice(0, 2)).toUpperCase();
}

function fmtNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString() : "—";
}

function fmtUnix(ts) {
  const n = Number(ts);
  if (!n) return "—";
  return new Date(n * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function setAvatar(url, name) {
  const avatar = $("#profileAvatar");
  const initialsEl = $("#profileAvatarInitials");
  if (initialsEl) initialsEl.textContent = initials(name);
  if (url) {
    const probe = new Image();
    probe.onload = () => {
      avatar.style.backgroundImage = `url("${url}")`;
      avatar.classList.add("has-image");
    };
    probe.onerror = () => {
      avatar.style.backgroundImage = "";
      avatar.classList.remove("has-image");
    };
    probe.src = url;
    return;
  }
  avatar.style.backgroundImage = "";
  avatar.classList.remove("has-image");
}

function setNotice(id, count) {
  const value = Number(count) || 0;
  const countEl = $(id);
  const btn = countEl?.closest(".profile-notice");
  if (countEl) countEl.textContent = String(value);
  if (btn) btn.classList.toggle("unread", value > 0);
  syncNoticeBadge();
}

function syncNoticeBadge() {
  const dms = Number($("#noticeConversations")?.textContent) || 0;
  const alerts = Number($("#noticeAlerts")?.textContent) || 0;
  const wrap = document.querySelector(".avatar-wrap");
  if (wrap) wrap.classList.toggle("has-notice", dms + alerts > 0);
}

const COMPACT_SIDEBAR_MQ = window.matchMedia("(max-width: 800px)");

function isCompactSidebar() {
  return Boolean(settings.compactNav) || Boolean(settings.altNav) || COMPACT_SIDEBAR_MQ.matches;
}

function applyFrostStrength() {
  const n = Math.min(10, Math.max(1, Math.round(Number(settings.frostStrength) || FROST_STRENGTH_DEFAULT)));
  settings.frostStrength = n;
  const blur = Math.max(0, 4 + (n - 4) * 4);
  const shift = (n - 8) * 0.04;
  const clampFill = value => Math.min(0.94, Math.max(0.22, value)).toFixed(2);
  const root = document.documentElement.style;
  root.setProperty("--nav-frost", `${blur}px`);
  root.setProperty("--nav-frost-fill", clampFill(0.78 - shift));
  root.setProperty("--nav-frost-fill-fx", clampFill(0.62 - shift));
  root.setProperty("--nav-frost-alt", clampFill(0.62 - shift));
  root.setProperty("--nav-frost-alt-fx", clampFill(0.5 - shift));
  root.setProperty("--nav-frost-sheet", clampFill(0.78 - shift));
  const slider = $("#frostStrength");
  const output = $("#frostStrengthValue");
  if (slider && slider.value !== String(n)) slider.value = String(n);
  if (output) output.textContent = String(n);
}

function syncNavLayout() {
  document.body.classList.toggle("alt-nav", Boolean(settings.altNav));
  document.body.classList.toggle("frost-nav", settings.frostNav !== false);
  document.body.classList.toggle("frost-logs", Boolean(settings.frostLogs));
  document.body.classList.toggle("compact-nav", Boolean(settings.compactNav));
  document.body.classList.toggle("auto-hide-nav", Boolean(settings.autoHideNav));
  const dock = $("#profileDock");
  const sidebar = document.querySelector(".sidebar");
  const altBar = document.querySelector(".alt-nav-bar");
  const btn = $("#profileBtn");
  if (dock && sidebar && altBar) {
    const dest = settings.altNav ? altBar : sidebar;
    if (dock.parentElement !== dest) {
      dock.classList.remove("open");
      btn?.setAttribute("aria-expanded", "false");
      dest.append(dock);
    }
  }
  syncCompactSidebarChrome();
  syncAltNavHit();
}

let altNavHitObs = null;

function syncAltNavHit() {
  const bar = document.querySelector(".alt-nav-bar");
  const root = document.documentElement.style;
  if (!settings.altNav || !settings.autoHideNav || !bar) {
    altNavHitObs?.disconnect();
    altNavHitObs = null;
    root.removeProperty("--alt-nav-hit-w");
    return;
  }
  const apply = () => {
    if (!settings.altNav || !settings.autoHideNav) return;
    const width = Math.round(bar.getBoundingClientRect().width + 240);
    root.setProperty("--alt-nav-hit-w", `${Math.max(400, width)}px`);
  };
  apply();
  requestAnimationFrame(apply);
  if (!altNavHitObs) altNavHitObs = new ResizeObserver(apply);
  altNavHitObs.disconnect();
  altNavHitObs.observe(bar);
}

function syncCompactSidebarChrome() {
  const notices = $("#profileNotices");
  const sheet = $("#profileSheet");
  const card = document.querySelector(".profile-card");
  if (!notices || !sheet || !card) return;
  const compact = isCompactSidebar();
  if (compact) {
    if (notices.parentElement !== sheet) sheet.prepend(notices);
  } else if (notices.parentElement !== card) {
    card.append(notices);
  }
}

const NOTICE_HEARTBEAT_MS = 5 * 60 * 1000;
const CONFIG_WATCH_MS = 15 * 1000;
const CONFIG_POLL_MS = 2500;
const CONFIG_POLL_MAX = 16;
let noticeTimer = 0;
let configWatchTimer = 0;
let configPollTimer = 0;
const pendingConfig = new Map();
let memberFetchBusy = false;
let memberFetchQueued = false;

async function refreshMemberConfig() {
  if (!window.pywebview?.api?.get_member) return;
  if (memberFetchBusy) {
    memberFetchQueued = true;
    return;
  }
  memberFetchBusy = true;
  try {
    const result = await window.pywebview.api.get_member();
    if (!result?.ok || !result.data) {
      if (!questsLoaded) {
        questsError = result?.error || "Could not load quests";
        if (document.querySelector(".tab-panel.active")?.id === "quests") paintQuests();
      }
      if (!xpHistoryLoaded) {
        xpHistoryError = result?.error || "Could not load XP history";
        if (document.querySelector(".tab-panel.active")?.id === "xp") paintXpHistory();
      }
      return;
    }
    setNotice("#noticeConversations", result.data.unread_conversations);
    setNotice("#noticeAlerts", result.data.unread_alerts);
    ingestMemberConfig(result.data);
  } catch {
    if (!questsLoaded) {
      questsError = "Could not load quests";
      if (document.querySelector(".tab-panel.active")?.id === "quests") paintQuests();
    }
    if (!xpHistoryLoaded) {
      xpHistoryError = "Could not load XP history";
      if (document.querySelector(".tab-panel.active")?.id === "xp") paintXpHistory();
    }
  }
  finally {
    memberFetchBusy = false;
    if (memberFetchQueued) {
      memberFetchQueued = false;
      refreshMemberConfig();
    }
  }
}

async function refreshUnreadNotices() {
  await refreshMemberConfig();
}

function startNoticeHeartbeat() {
  if (noticeTimer) clearInterval(noticeTimer);
  noticeTimer = 0;
  if (!window.pywebview?.api?.get_member) return;
  noticeTimer = setInterval(refreshUnreadNotices, NOTICE_HEARTBEAT_MS);
}

function startConfigWatch() {
  refreshMemberConfig();
  if (configWatchTimer) return;
  configWatchTimer = setInterval(refreshMemberConfig, CONFIG_WATCH_MS);
}

function stopConfigWatch() {
  if (!configWatchTimer) return;
  clearInterval(configWatchTimer);
  configWatchTimer = 0;
}

function scriptConfigReady(id) {
  const item = [...(memberConfig.scripts || []), ...(memberConfig.libs || [])]
    .find(entry => asCloudId(entry?.id) === id);
  return Boolean(item && scriptSettings(item).length);
}

function startConfigPoll(id) {
  if (id == null) return;
  pendingConfig.set(id, 0);
  if (configPollTimer) return;
  configPollTimer = setInterval(tickConfigPoll, CONFIG_POLL_MS);
}

async function tickConfigPoll() {
  await refreshMemberConfig();
  let changed = false;
  for (const [id, tries] of [...pendingConfig]) {
    const next = tries + 1;
    if (scriptConfigReady(id) || !cloudIsEnabled({ id }) || next >= CONFIG_POLL_MAX) {
      pendingConfig.delete(id);
      changed = true;
    } else {
      pendingConfig.set(id, next);
    }
  }
  if (!pendingConfig.size && configPollTimer) {
    clearInterval(configPollTimer);
    configPollTimer = 0;
  }
  if (changed && document.querySelector(".tab-panel.active")?.id === "config") paintConfig();
}

const LOOT_ITEM_W = 148;
const LOOT_GAP = 10;
const LOOT_WIN_INDEX = 36;
const LOOT_POOL = [
  { kind: "XP", title: "12 XP", rarity: "milspec" },
  { kind: "XP", title: "25 XP", rarity: "milspec" },
  { kind: "XP", title: "40 XP", rarity: "restricted" },
  { kind: "XP", title: "55 XP", rarity: "restricted" },
  { kind: "XP", title: "77 XP", rarity: "classified" },
  { kind: "XP", title: "100 XP", rarity: "classified" },
  { kind: "XP", title: "150 XP", rarity: "covert" },
  { kind: "XP", title: "250 XP", rarity: "gold" },
  { kind: "GIFT", title: "Daily gift", rarity: "restricted" }
];

function lootDailyPrize(n) {
  const task = `die ${n} times`;
  return {
    kind: "DAILY",
    title: task,
    rarity: "restricted",
    subtitle: `You unlocked a new daily quest: ${task}`
  };
}

function lootWeeklyPrize(n) {
  const task = `kill ${n} enemies`;
  return {
    kind: "WEEKLY",
    title: task,
    rarity: "classified",
    subtitle: `You unlocked a new weekly quest: ${task}`
  };
}

function lootFreeRollPrize() {
  return { kind: "LOOT", title: "Free roll", rarity: "restricted", subtitle: "Free roll" };
}

function lootMultiplierPrize(base) {
  const n = Math.max(1, Math.round(Number(base) || 0));
  return {
    kind: "MULT",
    title: `x10 of ${n}`,
    rarity: "gold",
    subtitle: `You rolled a x10 multiplier of ${n} (${n * 10})`
  };
}

function lootRng(seedText) {
  let x = 2166136261;
  const s = String(seedText || "loot");
  for (let i = 0; i < s.length; i++) {
    x ^= s.charCodeAt(i);
    x = Math.imul(x, 16777619);
  }
  x = x >>> 0 || 1;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

function pickCommonLoot(rng = Math.random) {
  return LOOT_POOL[Math.floor(rng() * LOOT_POOL.length)];
}

function pickLootCard(rng = Math.random) {
  const roll = rng();
  if (roll < 0.01) return lootMultiplierPrize(20 + Math.floor(rng() * 80));
  if (roll < 0.025) return lootFreeRollPrize();
  if (roll < 0.04) return lootDailyPrize([25, 50, 75][Math.floor(rng() * 3)]);
  if (roll < 0.055) return lootWeeklyPrize([10, 20, 30][Math.floor(rng() * 3)]);
  return pickCommonLoot(rng);
}

let lootBusy = false;
let lootCanRoll = false;

function pickLootFiller() {
  return pickLootCard();
}

function titleCaseLoot(value) {
  return String(value || "").replace(/\w\S*/g, word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

function lootIsReplacedPrize(text) {
  return /\bperk\b|perk shard|protection|rootlink|\baura\b|crate\s*fill|cratefill/i.test(text);
}

function parseLootPrize(message, seedKey) {
  const text = String(message || "").trim();
  const quoted = text.match(/['"‘’“”]([^'"‘’“”]+)['"‘’“”]/);
  const named = quoted ? titleCaseLoot(quoted[1].trim()) : "";
  const xp = text.match(/(\d+)\s*xp/i);
  if (xp) {
    const amount = Number(xp[1]);
    const rarity = amount >= 200 ? "gold" : amount >= 120 ? "covert" : amount >= 70 ? "classified" : amount >= 40 ? "restricted" : "milspec";
    return { kind: "XP", title: `${amount} XP`, rarity, subtitle: text };
  }
  if (lootIsReplacedPrize(text) || lootIsReplacedPrize(named)) {
    return pickLootCard(lootRng(seedKey || text));
  }
  if (/free roll|earned nothing/i.test(text)) return lootFreeRollPrize();
  if (named) return { kind: "LOOT", title: named, rarity: "classified", subtitle: text };
  return { kind: "LOOT", title: text || "Loot", rarity: "classified", subtitle: text || "Loot" };
}

function lootItemHtml(item, winner = false) {
  const compact = String(item.title || "").length > 14 ? " compact" : "";
  const kind = String(item.kind || "LOOT").toLowerCase();
  return `<div class="loot-item ${esc(item.rarity)}${compact}${winner ? " winner" : ""}" data-kind="${esc(kind)}"><em>${esc(item.kind)}</em><div class="loot-gem" aria-hidden="true"><i></i></div><strong>${esc(item.title)}</strong></div>`;
}

function fillLootTrack(items) {
  const track = $("#lootTrack");
  if (!track) return;
  track.style.transition = "none";
  track.style.transform = "translateX(0)";
  track.innerHTML = items.map((item, i) => lootItemHtml(item, false)).join("");
}

function seedLootReel() {
  fillLootTrack(Array.from({ length: 18 }, pickLootFiller));
}

function lootSimulateOn() {
  return Boolean(settings.simulateLoot);
}

function syncLootRollButton() {
  const btn = $("#rollLootBtn");
  if (!btn || lootBusy) return;
  const sim = lootSimulateOn();
  const can = sim || lootCanRoll;
  btn.disabled = !can;
  btn.textContent = sim ? "Simulate roll" : (lootCanRoll ? "Roll loot" : "Loot not ready");
}

function renderLoot(loot = {}) {
  lootCanRoll = Boolean(loot.can_roll);
  const badge = $("#lootReadyBadge");
  if (badge) {
    badge.textContent = lootCanRoll ? "Loot ready to roll" : "Loot not ready";
    badge.className = `loot-badge ${lootCanRoll ? "ready" : "cooldown"}`;
  }
  const last = $("#lootLastRoll");
  const next = $("#lootNextRoll");
  if (last) last.textContent = fmtUnix(loot.last_roll);
  if (next) next.textContent = loot.next_roll ? fmtUnix(loot.next_roll) : (lootCanRoll ? "Ready now" : "—");
  $$(".loot-dot").forEach(dot => { dot.hidden = !lootCanRoll; });
  syncLootRollButton();
  if ($("#lootTrack") && !$("#lootTrack").children.length) seedLootReel();
}

let lootAudioCtx = null;
let lootNoiseBuffer = null;

function getLootAudio() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!lootAudioCtx) lootAudioCtx = new AudioCtx();
  if (lootAudioCtx.state === "suspended") lootAudioCtx.resume();
  return lootAudioCtx;
}

function lootNoise(ctx) {
  if (!lootNoiseBuffer || lootNoiseBuffer.sampleRate !== ctx.sampleRate) {
    lootNoiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = lootNoiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return lootNoiseBuffer;
}

function lootNoiseBurst(ctx, time, { duration = 0.03, freq = 2000, q = 2.4, gain = 0.16, type = "bandpass", freqEnd } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = lootNoise(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(freq, time);
  if (freqEnd) filter.frequency.exponentialRampToValueAtTime(freqEnd, time + duration);
  filter.Q.value = q;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(Math.max(gain, 0.0001), time);
  amp.gain.exponentialRampToValueAtTime(0.0001, time + duration);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(ctx.destination);
  src.start(time);
  src.stop(time + duration + 0.02);
}

function playLootOpen() {
  const ctx = getLootAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  lootNoiseBurst(ctx, t, { duration: 0.08, freq: 240, freqEnd: 90, q: 0.8, gain: 0.18, type: "lowpass" });
  lootNoiseBurst(ctx, t + 0.02, { duration: 0.04, freq: 1800, q: 2.2, gain: 0.08 });
}

function playLootTick() {
  const ctx = getLootAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  lootNoiseBurst(ctx, t, { duration: 0.022, freq: 2650 + Math.random() * 350, q: 4.6, gain: 0.2 });
  lootNoiseBurst(ctx, t, { duration: 0.016, freq: 380, q: 0.9, gain: 0.1, type: "lowpass" });
}

function playLootReveal(rarity) {
  const ctx = getLootAudio();
  if (!ctx) return;
  const t = ctx.currentTime;
  lootNoiseBurst(ctx, t, { duration: 0.16, freq: 700, freqEnd: 2800, q: 0.7, gain: 0.1, type: "lowpass" });

  const knock = ctx.createOscillator();
  const knockGain = ctx.createGain();
  knock.type = "sine";
  knock.frequency.setValueAtTime(72, t);
  knock.frequency.exponentialRampToValueAtTime(38, t + 0.14);
  knockGain.gain.setValueAtTime(0.16, t);
  knockGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  knock.connect(knockGain);
  knockGain.connect(ctx.destination);
  knock.start(t);
  knock.stop(t + 0.18);

  const bells = rarity === "gold"
    ? [987.8, 1480, 1975.5]
    : rarity === "covert"
      ? [880, 1318.5]
      : [830.6, 1244.5];
  bells.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.97, t + 0.45);
    filter.type = "lowpass";
    filter.frequency.value = 2400;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.07 / (i + 1), t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.58);
  });
}

function watchLootTicks(track, windowEl, ticking) {
  let last = -1;
  const stride = LOOT_ITEM_W + LOOT_GAP;
  const step = () => {
    if (ticking.stop) return;
    const transform = getComputedStyle(track).transform;
    let x = 0;
    if (transform && transform !== "none") {
      const parts = transform.match(/matrix\(([^)]+)\)/);
      if (parts) x = Number(parts[1].split(",")[4]) || 0;
    }
    const center = windowEl.clientWidth / 2 - x;
    const idx = Math.floor((center - 10) / stride);
    if (idx !== last && idx >= 0) {
      last = idx;
      playLootTick();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function spinLootTrack(winIndex) {
  const track = $("#lootTrack");
  const windowEl = $(".loot-window");
  if (!track || !windowEl) return Promise.resolve();
  const stride = LOOT_ITEM_W + LOOT_GAP;
  const itemCenter = 10 + winIndex * stride + LOOT_ITEM_W / 2;
  const jitter = (Math.random() - 0.5) * 36;
  const x = windowEl.clientWidth / 2 - itemCenter + jitter;
  track.style.transition = "none";
  track.style.transform = "translateX(40px)";
  void track.offsetWidth;
  const ticking = { stop: false };
  watchLootTicks(track, windowEl, ticking);
  return new Promise(resolve => {
    const finish = () => {
      ticking.stop = true;
      track.removeEventListener("transitionend", finish);
      resolve();
    };
    track.addEventListener("transitionend", finish);
    requestAnimationFrame(() => {
      track.style.transition = "transform 8.4s cubic-bezier(0.05, 0.88, 0.45, 1)";
      track.style.transform = `translateX(${x}px)`;
    });
    setTimeout(finish, 8600);
  });
}

async function refreshLootFromWidget() {
  if (!window.pywebview?.api?.get_forum_widget) return;
  try {
    const result = await window.pywebview.api.get_forum_widget();
    if (result?.ok) renderLoot(result.data.loot || {});
  } catch { /* keep current loot state */ }
}

async function rollLoot() {
  const simulate = lootSimulateOn();
  if (lootBusy || (!simulate && !lootCanRoll)) return;
  const btn = $("#rollLootBtn");
  const resultEl = $("#lootResult");
  const stage = $("#lootStage");
  lootBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = simulate ? "Simulating…" : "Opening…"; }
  if (resultEl) { resultEl.classList.remove("win"); resultEl.textContent = simulate ? "Simulating crate…" : "Opening crate…"; }
  stage?.classList.add("rolling");
  getLootAudio();
  playLootOpen();

  try {
    if (!window.pywebview?.api?.roll_loot) throw new Error("Desktop app only");
    const response = await window.pywebview.api.roll_loot(simulate);
    const message = response?.message || response?.data?.message || "Loot roll failed";
    if (!response?.ok && !response?.success) throw new Error(message);

    const latest = Array.isArray(response?.history) ? response.history[0] : null;
    const prize = parseLootPrize(message, `${message}|${latest?.rolledAt ?? ""}|${latest?.id ?? ""}`);
    const reel = Array.from({ length: LOOT_WIN_INDEX + 8 }, pickLootFiller);
    reel[LOOT_WIN_INDEX] = prize;
    fillLootTrack(reel);

    if (document.body.classList.contains("reduce-motion")) {
      $("#lootTrack")?.children[LOOT_WIN_INDEX]?.classList.add("winner");
    } else {
      await spinLootTrack(LOOT_WIN_INDEX);
      $("#lootTrack")?.children[LOOT_WIN_INDEX]?.classList.add("winner");
    }
    playLootReveal(prize.rarity);

    if (resultEl) {
      resultEl.classList.add("win");
      resultEl.textContent = prize.subtitle || message;
    }
    renderLootHistory(Array.isArray(response?.history) ? response.history : null);
    if (!Array.isArray(response?.history)) await loadLootHistory();
    await refreshLootFromWidget();
  } catch (error) {
    if (resultEl) {
      resultEl.classList.remove("win");
      resultEl.textContent = error?.message || "Could not roll loot";
    }
  } finally {
    lootBusy = false;
    stage?.classList.remove("rolling");
    syncLootRollButton();
  }
}

function renderLootHistory(rows) {
  if (rows == null) return;
  const list = $("#lootHistoryList");
  const count = $("#lootHistoryCount");
  const items = Array.isArray(rows) ? rows : [];
  if (count) count.textContent = items.length === 1 ? "1 roll" : `${items.length} rolls`;
  if (!list) return;
  if (!items.length) {
    list.innerHTML = `<p class="loot-history-empty">No rolls yet. Open a crate to start a history.</p>`;
    return;
  }
  list.innerHTML = items.map((row) => {
    const prize = parseLootPrize(row.message, `${row.message}|${row.rolledAt}|${row.id}`);
    const sim = Boolean(row.simulate);
    const subtitle = prize.subtitle && prize.subtitle !== prize.title ? prize.subtitle : "";
    const when = Number(row.rolledAt) ? new Date(Number(row.rolledAt) * 1000).toISOString() : "";
    return `<div class="loot-history-row">
      <span class="loot-history-kind ${sim ? "sim" : "live"}">${sim ? "SIM" : "LIVE"}</span>
      <div>
        <strong class="${esc(prize.rarity)}">${esc(prize.title)}</strong>
        ${subtitle ? `<small>${esc(subtitle)}</small>` : ""}
      </div>
      <time datetime="${esc(when)}">${esc(fmtUnix(row.rolledAt))}</time>
    </div>`;
  }).join("");
}

async function loadLootHistory() {
  if (!window.pywebview?.api?.get_loot_history) return;
  try {
    const result = await window.pywebview.api.get_loot_history();
    if (result?.ok) renderLootHistory(result.data || []);
  } catch { /* keep current history */ }
}

function bindLoot() {
  const btn = $("#rollLootBtn");
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = "1";
  btn.addEventListener("click", rollLoot);
  seedLootReel();
  loadLootHistory();
}

let leaderboardRows = [];
let leaderboardError = "";
let leaderboardLoading = false;

function boardYouName() {
  return String(memberConfig.username || $("#profilePersona")?.textContent || "").trim().toLowerCase();
}

function consteliaProfileUrl(name, userId) {
  const slug = String(name || "").trim().toLowerCase().replace(/\s+/g, "-");
  const id = Number(userId);
  if (!slug || !Number.isInteger(id) || id <= 0) return "";
  return `https://constelia.ai/forums/index.php?members/${encodeURIComponent(slug)}.${id}/`;
}

function consteliaCanvasUrl(name) {
  const user = String(name || "").trim();
  if (!user) return "";
  return `https://constelia.ai/@${encodeURIComponent(user)}`;
}

function openConsteliaLink(url) {
  if (!url) return;
  if (window.pywebview?.api?.open_url) {
    window.pywebview.api.open_url(url);
    return;
  }
  window.open(url, "_blank", "noopener");
}

function paintLeaderboard() {
  const table = $("#boardTable");
  const meta = $("#boardMeta");
  if (!table) return;
  if (leaderboardLoading && !leaderboardRows.length) {
    table.innerHTML = `<p class="board-empty">Loading community ranks…</p>`;
    if (meta) meta.textContent = "Fetching Constelia leaderboard…";
    return;
  }
  if (leaderboardError && !leaderboardRows.length) {
    table.innerHTML = `<p class="board-empty">${esc(leaderboardError)}</p>`;
    if (meta) meta.textContent = leaderboardError;
    return;
  }
  const you = boardYouName();
  const rows = leaderboardRows.map((row, i) => {
    const pos = i + 1;
    const rank = row.rank || "—";
    const next = row.nextRank || "";
    const progress = Math.max(0, Math.min(100, Number(row.progress) || 0));
    const needed = Number(row.xpNeeded);
    const maxed = !next;
    const path = maxed ? `${esc(rank)} · Max rank` : `${esc(rank)} → ${esc(next)}`;
    const stat = maxed ? "100%" : `${progress}% · ${esc(fmtNum(needed))} XP needed`;
    const mine = you && String(row.username || "").toLowerCase() === you;
    const name = row.username || "—";
    const nameHtml = `<button type="button" class="board-name" data-board-user="${esc(row.username || "")}" data-board-id="${esc(row.userId || "")}">${esc(name)}</button>`;
    return `<article class="board-row${mine ? " is-you" : ""}">
      <strong class="board-pos">${pos}</strong>
      <div class="board-user">${nameHtml}${mine ? "<em>you</em>" : ""}</div>
      <span class="board-rank">${esc(rank)}</span>
      <span class="board-xp">${esc(fmtNum(row.xp))}</span>
      <div class="board-progress">
        <div class="board-progress-copy"><span>${path}</span><b>${stat}</b></div>
        <div class="board-bar" style="--p:${maxed ? 100 : progress}%"><i></i></div>
      </div>
    </article>`;
  }).join("");
  table.innerHTML = `
    <div class="board-head">
      <span>#</span><span>Username</span><span>Rank</span><span>XP</span><span>Progress</span>
    </div>
    <div class="board-body">${rows}</div>`;
  if (meta) meta.textContent = `${leaderboardRows.length} players · sorted by XP`;
}

async function loadLeaderboard({ force = false } = {}) {
  if (leaderboardLoading) {
    paintLeaderboard();
    return;
  }
  if (!force && leaderboardRows.length) {
    paintLeaderboard();
    return;
  }
  if (!window.pywebview?.api?.get_leaderboard) {
    leaderboardError = "Open OmegaDash to load the leaderboard";
    paintLeaderboard();
    return;
  }
  leaderboardLoading = true;
  leaderboardError = "";
  paintLeaderboard();
  try {
    const result = await window.pywebview.api.get_leaderboard(Boolean(force));
    if (!result?.ok) throw new Error(result?.error || "Could not load leaderboard");
    leaderboardRows = Array.isArray(result.data) ? result.data : [];
  } catch (error) {
    leaderboardError = error?.message || "Could not load leaderboard";
  } finally {
    leaderboardLoading = false;
    paintLeaderboard();
  }
}

let boardUserLinks = { profile: "", canvas: "" };

function boardUserPopupIsOpen() {
  return Boolean($("#boardUserPopup")?.classList.contains("open"));
}

function closeBoardUserPopup() {
  const overlay = $("#boardUserPopup");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
  boardUserLinks = { profile: "", canvas: "" };
}

function openBoardUserPopup(name, userId) {
  const profile = consteliaProfileUrl(name, userId);
  const canvas = consteliaCanvasUrl(name);
  if (!profile && !canvas) {
    showToast("No Constelia page for this member");
    return;
  }
  boardUserLinks = { profile, canvas };
  const title = $("#boardUserTitle");
  const copy = $("#boardUserCopy");
  const profileBtn = $("#boardUserProfile");
  const canvasBtn = $("#boardUserCanvas");
  if (title) title.textContent = name || "Member";
  if (copy) copy.textContent = "Open their Constelia profile or canvas.";
  if (profileBtn) profileBtn.hidden = !profile;
  if (canvasBtn) canvasBtn.hidden = !canvas;
  const overlay = $("#boardUserPopup");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function bindLeaderboard() {
  if (bindLeaderboard.bound) return;
  bindLeaderboard.bound = true;
  $("#boardTable")?.addEventListener("click", event => {
    const btn = event.target.closest("[data-board-user]");
    if (!btn) return;
    event.preventDefault();
    openBoardUserPopup(btn.dataset.boardUser, btn.dataset.boardId);
  });
  $("#boardUserProfile")?.addEventListener("click", () => {
    if (!boardUserLinks.profile) return;
    openConsteliaLink(boardUserLinks.profile);
    closeBoardUserPopup();
  });
  $("#boardUserCanvas")?.addEventListener("click", () => {
    if (!boardUserLinks.canvas) return;
    openConsteliaLink(boardUserLinks.canvas);
    closeBoardUserPopup();
  });
  $("#boardUserPopup")?.addEventListener("click", event => {
    if (event.target.id !== "boardUserPopup") return;
    closeBoardUserPopup();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !boardUserPopupIsOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeBoardUserPopup();
  });
}

let memberConfig = { scripts: [], libs: [], protection: null, protectionName: "", directory: "", steam64: "", username: "" };
let protectionBusy = false;
let memberQuests = [];
let questsLoaded = false;
let questsError = "";
let questWatchTimer = 0;
const QUEST_WEEKLY_SPAN = 2.5 * 24 * 60 * 60;

function questKind(quest) {
  const span = Number(quest?.expires) - Number(quest?.assigned);
  return Number.isFinite(span) && span >= QUEST_WEEKLY_SPAN ? "weekly" : "daily";
}

function questNow() {
  return Date.now() / 1000;
}

function questIsActive(quest, now = questNow()) {
  return !quest.completed && Number(quest.expires) > now;
}

function questIsExpired(quest, now = questNow()) {
  return !quest.completed && Number(quest.expires) <= now;
}

function fmtRemaining(ts) {
  const n = Number(ts);
  if (!n) return "—";
  const ms = n * 1000 - Date.now();
  if (ms <= 0) return "Expired";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

function questTimeLeft(quest) {
  if (quest.completed) return "Done";
  const expires = Number(quest.expires);
  const elapsed = String(quest.expiredElapsed || "").trim();
  if (!expires) return elapsed ? `Expires ${elapsed}` : "—";
  if (expires <= questNow()) return elapsed ? `Expired ${elapsed}` : "Expired";
  return `Expires ${fmtRemaining(expires)}`;
}

function questRewardLabel(quest) {
  const paid = Number(quest.rewardPaid);
  const amount = quest.completed && paid > 0 ? paid : quest.reward;
  return `+${fmtNum(amount)} XP`;
}

function questResetLabel(rows, empty) {
  if (!rows.length) return empty;
  const soonest = Math.min(...rows.map(quest => Number(quest.expires)).filter(n => Number.isFinite(n) && n > 0));
  if (!Number.isFinite(soonest)) return `${rows.length} active`;
  return `Resets in ${fmtRemaining(soonest)}`;
}

function questProgressPct(quest) {
  const goal = Number(quest.goal) || 1;
  const progress = Math.max(0, Number(quest.progress) || 0);
  return Math.max(0, Math.min(100, Math.round((progress / goal) * 100)));
}

function questCardHtml(quest, { showKind = false } = {}) {
  const kind = questKind(quest);
  const done = Boolean(quest.completed);
  const expired = questIsExpired(quest);
  const cls = done ? " is-done" : expired ? " is-expired" : "";
  const kindTag = showKind
    ? `<em class="quest-kind${kind === "weekly" ? " is-weekly" : ""}">${kind}</em>`
    : "";
  return `<article class="quest-card${cls}">
    <div class="quest-card-main">
      <div class="quest-card-title">
        ${kindTag}
        <strong>${esc(quest.name || "Quest")}</strong>
      </div>
      <b class="quest-reward">${esc(questRewardLabel(quest))}</b>
    </div>
    <div class="quest-card-meta">
      <span>${esc(fmtNum(quest.progress))} / ${esc(fmtNum(quest.goal))}</span>
      <span>${esc(questTimeLeft(quest))}</span>
    </div>
    <div class="board-bar quest-bar" style="--p:${questProgressPct(quest)}%"><i></i></div>
  </article>`;
}

function paintQuestList(id, rows, empty, { showKind = false } = {}) {
  const root = $(id);
  if (!root) return;
  if (!rows.length) {
    root.innerHTML = `<p class="quest-empty">${esc(empty)}</p>`;
    return;
  }
  root.innerHTML = rows.map(quest => questCardHtml(quest, { showKind })).join("");
}

function paintQuests() {
  const summary = $("#questSummary");
  const dailyMeta = $("#questDailyMeta");
  const weeklyMeta = $("#questWeeklyMeta");
  const completedCount = $("#questCompletedCount");
  const expiredCount = $("#questExpiredCount");
  if (!questsLoaded && !window.pywebview?.api?.get_member) {
    questsError = "Open via OmegaDash";
  }
  if (!questsLoaded) {
    if (summary) summary.textContent = questsError || "Loading quests…";
    if (dailyMeta) dailyMeta.textContent = questsError || "Loading quests…";
    if (weeklyMeta) weeklyMeta.textContent = questsError || "Loading quests…";
    paintQuestList("#questDaily", [], questsError || "Loading quests…");
    paintQuestList("#questWeekly", [], questsError || "Loading quests…");
    paintQuestList("#questCompleted", [], questsError || "Loading quests…", { showKind: true });
    paintQuestList("#questExpired", [], questsError || "Loading quests…", { showKind: true });
    if (completedCount) completedCount.textContent = "0";
    if (expiredCount) expiredCount.textContent = "0";
    return;
  }
  const now = questNow();
  const daily = [];
  const weekly = [];
  const completed = [];
  const expired = [];
  for (const quest of memberQuests) {
    if (quest.completed) completed.push(quest);
    else if (questIsActive(quest, now)) {
      if (questKind(quest) === "weekly") weekly.push(quest);
      else daily.push(quest);
    } else expired.push(quest);
  }
  daily.sort((a, b) => Number(a.expires) - Number(b.expires));
  weekly.sort((a, b) => Number(a.expires) - Number(b.expires));
  completed.sort((a, b) => Number(b.completedAt || b.expires) - Number(a.completedAt || a.expires));
  expired.sort((a, b) => Number(b.expires) - Number(a.expires));
  if (dailyMeta) dailyMeta.textContent = questResetLabel(daily, "No active quests");
  if (weeklyMeta) weeklyMeta.textContent = questResetLabel(weekly, "No active quests");
  paintQuestList("#questDaily", daily, "No active daily quests");
  paintQuestList("#questWeekly", weekly, "No active weekly quests");
  paintQuestList("#questCompleted", completed, "No completed quests yet", { showKind: true });
  paintQuestList("#questExpired", expired, "No expired quests", { showKind: true });
  if (completedCount) completedCount.textContent = String(completed.length);
  if (expiredCount) expiredCount.textContent = String(expired.length);
  const active = daily.length + weekly.length;
  if (summary) summary.textContent = `${completed.length} completed - ${active} active - ${expired.length} expired`;
}

function startQuestWatch() {
  if (questWatchTimer) return;
  questWatchTimer = setInterval(() => {
    if (document.querySelector(".tab-panel.active")?.id === "quests") paintQuests();
  }, 30000);
}

function stopQuestWatch() {
  if (!questWatchTimer) return;
  clearInterval(questWatchTimer);
  questWatchTimer = 0;
}

let memberSession = {};
let memberSessionHistory = { successes: [], fails: [] };
let memberXpHistory = [];
let xpHistoryLoaded = false;
let xpHistoryError = "";

function sessionSoftwareLabel(row) {
  const name = String(row?.software || "").trim() || "Omega";
  const version = String(row?.version || "").trim();
  return version ? `${name} ${version}` : name;
}

function currentSessionView() {
  const latest = (memberSessionHistory.successes || [])[0] || {};
  return {
    ...memberSession,
    software: String(memberSession.software || latest.software || "").trim(),
    version: String(memberSession.version || latest.version || "").trim(),
    directory: String(memberSession.directory || latest.directory || "").trim()
  };
}

function sessionPopupIsOpen() {
  return Boolean($("#sessionPopup")?.classList.contains("open"));
}

function closeSessionPopup() {
  const overlay = $("#sessionPopup");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
}

function sessionFactsHtml(rows) {
  return `<div class="session-facts">${rows.map(([label, value]) => `
    <div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>
  `).join("")}</div>`;
}

function paintSessionPopup() {
  const body = $("#sessionPopupBody");
  if (!body) return;
  const currentSession = currentSessionView();
  const frozen = Boolean(currentSession.frozen);
  const current = [
    ["Status", frozen ? "Frozen" : "Active"],
    ["Software", currentSession.software || "Omega"],
    ["Version", currentSession.version || "—"],
    ["Directory", currentSession.directory || "—"],
    ["Started", fmtUnix(currentSession.started)],
    ["Expires", fmtUnix(currentSession.expires)],
    ["IP", currentSession.lastIp || "—"]
  ];
  if (currentSession.launchArgs) current.push(["Launch args", currentSession.launchArgs]);
  const successes = memberSessionHistory.successes || [];
  const fails = memberSessionHistory.fails || [];
  const successHtml = successes.length
    ? successes.map(row => `<article class="session-hist-item">
        ${sessionFactsHtml([
          ["Software", row.software || "Omega"],
          ["Version", row.version || "—"],
          ["Directory", row.directory || "—"],
          ["Started", fmtUnix(row.started)],
          ["Expires", fmtUnix(row.expires)],
          ["IP", row.ip || "—"],
          ["When", row.elapsed || fmtUnix(row.time)]
        ])}
      </article>`).join("")
    : `<p class="session-empty">No successful session refreshes.</p>`;
  const failHtml = fails.length
    ? fails.map(row => `<article class="session-hist-item is-fail">
        <header>
          <strong>${esc(row.reason || "Failed")}</strong>
          <em>${esc(row.elapsed || fmtUnix(row.time))}</em>
        </header>
        <p>${esc(sessionSoftwareLabel(row))}${row.ip ? ` · ${esc(row.ip)}` : ""}${row.directory ? `<br>${esc(row.directory)}` : ""}</p>
      </article>`).join("")
    : `<p class="session-empty">No failed sessions.</p>`;
  body.innerHTML = `
    <section class="session-now">
      <p class="eyebrow">CURRENT SESSION</p>
      ${sessionFactsHtml(current)}
    </section>
    <section class="session-hist">
      <p class="eyebrow">SUCCESSES · ${successes.length}</p>
      <div class="session-hist-list">${successHtml}</div>
    </section>
    <section class="session-hist">
      <p class="eyebrow">FAILS · ${fails.length}</p>
      <div class="session-hist-list">${failHtml}</div>
    </section>`;
}

function openSessionPopup() {
  paintSessionPopup();
  const overlay = $("#sessionPopup");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function paintXpHistory() {
  const summary = $("#xpSummary");
  const list = $("#xpList");
  if (!list) return;
  if (!xpHistoryLoaded && !window.pywebview?.api?.get_member) {
    xpHistoryError = "Open via OmegaDash";
  }
  if (!xpHistoryLoaded) {
    if (summary) summary.textContent = xpHistoryError || "Loading XP history…";
    list.innerHTML = `<p class="xp-empty">${esc(xpHistoryError || "Loading XP history…")}</p>`;
    return;
  }
  const rows = memberXpHistory.slice().sort((a, b) => Number(b.time) - Number(a.time));
  const total = rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  if (summary) {
    summary.textContent = rows.length
      ? `${rows.length} entries · ${total >= 0 ? "+" : ""}${fmtNum(total)} XP`
      : "No XP history";
  }
  if (!rows.length) {
    list.innerHTML = `<p class="xp-empty">No XP history yet.</p>`;
    return;
  }
  list.innerHTML = rows.map(row => {
    const amount = Number(row.amount) || 0;
    const cls = amount < 0 ? " is-loss" : amount === 0 ? " is-zero" : "";
    const signed = `${amount > 0 ? "+" : ""}${fmtNum(amount)} XP`;
    return `<article class="xp-row">
      <b class="${cls}">${esc(signed)}</b>
      <strong>${esc(row.reason || "XP")}</strong>
      <time>${esc(fmtUnix(row.time))}</time>
    </article>`;
  }).join("");
}

const PROTECTION_NAMES = {
  0: "Standard (usermode)",
  1: "IPC/Zombie",
  2: "Kernel Mode Protection",
  3: "Minimum (Usermode)",
  4: "Minimum (Kernel)",
  5: "Rootlink"
};

function ingestMemberConfig(member) {
  if (!member) return;
  const level = Number(member.protection);
  memberConfig = {
    scripts: mergeConfigItems(memberConfig.scripts, member.scripts),
    libs: mergeConfigItems(memberConfig.libs, member.libs),
    protection: Number.isInteger(level) && level in PROTECTION_NAMES ? level : memberConfig.protection,
    protectionName: member.protection_name || memberConfig.protectionName || "",
    directory: String(member.directory || memberConfig.directory || "").trim(),
    steam64: asSteam64(member.steam64) || memberConfig.steam64 || "",
    username: String(member.username || memberConfig.username || "").trim()
  };
  rememberScriptUsers(memberConfig.scripts);
  rememberScriptUsers(memberConfig.libs);
  syncLaunchOmega();
  syncProtectionSelect();
  paintProfileProtection();
  if (Object.prototype.hasOwnProperty.call(member, "quests")) {
    memberQuests = Array.isArray(member.quests) ? member.quests : [];
    questsLoaded = true;
    questsError = "";
  }
  if (Object.prototype.hasOwnProperty.call(member, "session")) {
    memberSession = member.session && typeof member.session === "object" ? member.session : {};
  }
  if (Object.prototype.hasOwnProperty.call(member, "sessionHistory")) {
    const hist = member.sessionHistory && typeof member.sessionHistory === "object" ? member.sessionHistory : {};
    memberSessionHistory = {
      successes: Array.isArray(hist.successes) ? hist.successes : [],
      fails: Array.isArray(hist.fails) ? hist.fails : []
    };
  }
  if (Object.prototype.hasOwnProperty.call(member, "xpHistory")) {
    memberXpHistory = Array.isArray(member.xpHistory) ? member.xpHistory : [];
    xpHistoryLoaded = true;
    xpHistoryError = "";
  }
  if (document.querySelector(".tab-panel.active")?.id === "config") paintConfig();
  if (document.querySelector(".tab-panel.active")?.id === "quests") paintQuests();
  if (document.querySelector(".tab-panel.active")?.id === "xp") paintXpHistory();
  if (sessionPopupIsOpen()) paintSessionPopup();
}

function syncProtectionSelect() {
  const select = $("#protectionSelect");
  if (!select) return;
  if (!protectionBusy) {
    const known = Number.isInteger(memberConfig.protection);
    select.disabled = !known || !window.pywebview?.api?.set_protection;
    if (known) select.value = String(memberConfig.protection);
  }
  syncUiSelect(select);
}

function paintProfileProtection() {
  const name = memberConfig.protectionName || PROTECTION_NAMES[memberConfig.protection] || "";
  if (name && $("#profileProtection")) $("#profileProtection").textContent = name;
}

async function onProtectionChange(event) {
  const select = event.currentTarget;
  const next = Number(select.value);
  if (!Number.isInteger(next) || !(next in PROTECTION_NAMES) || next === memberConfig.protection) return;
  if (!window.pywebview?.api?.set_protection) {
    showToast("Open OmegaDash to change protection");
    syncProtectionSelect();
    return;
  }
  const previous = memberConfig.protection;
  protectionBusy = true;
  select.disabled = true;
  syncUiSelect(select);
  try {
    const result = await window.pywebview.api.set_protection(next);
    if (!result?.ok) {
      showToast(result?.error || "Could not set protection");
      memberConfig.protection = previous;
      syncProtectionSelect();
      return;
    }
    memberConfig.protection = Number(result.data?.protection ?? next);
    memberConfig.protectionName = result.data?.protection_name || PROTECTION_NAMES[next];
    paintProfileProtection();
    const panel = $("#profilePanel");
    if (panel) {
      const row = [...panel.querySelectorAll(".profile-row")].find(el => el.querySelector("span")?.textContent === "Protection");
      const strong = row?.querySelector("strong");
      if (strong) strong.textContent = memberConfig.protectionName;
    }
    showToast(`Protection set to ${memberConfig.protectionName}`);
  } catch {
    showToast("Could not set protection");
    memberConfig.protection = previous;
  } finally {
    protectionBusy = false;
    syncProtectionSelect();
  }
}

function prettyConfigKey(key) {
  return String(key || "").replace(/_/g, " ").replace(/\b\w/g, ch => ch.toUpperCase());
}

function formatConfigValue(value) {
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (value == null || value === "") return "—";
  if (typeof value === "object") {
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

function scriptSettings(item) {
  if (!item?.settings || typeof item.settings !== "object" || Array.isArray(item.settings)) return [];
  const settings = item.settings;
  const schemaKeys = Object.keys(scriptUiSchema(item));
  if (schemaKeys.length && !isCustomBonesScript(item)) {
    const seen = new Set();
    const out = [];
    for (const key of schemaKeys) {
      if (!Object.prototype.hasOwnProperty.call(settings, key) || seen.has(key)) continue;
      seen.add(key);
      out.push([key, settings[key]]);
    }
    for (const key of Object.keys(settings)) {
      if (seen.has(key)) continue;
      out.push([key, settings[key]]);
    }
    return out;
  }
  const entries = Object.entries(settings);
  const enabled = entries.filter(([key]) => key === "enabled");
  const rest = entries.filter(([key]) => key !== "enabled");
  return [...enabled, ...rest];
}

function scriptMergeKey(item) {
  const id = asCloudId(item?.id);
  if (id != null) return `id:${id}`;
  return `name:${String(item?.name || "").trim().toLowerCase()}`;
}

function scriptUiSchema(item) {
  const raw = item?.uiSchema;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw;
}

function fieldSpec(item, key) {
  const spec = scriptUiSchema(item)[key];
  return spec && typeof spec === "object" && !Array.isArray(spec) ? spec : null;
}

function keepUiSchema(item, extra) {
  const schema = scriptUiSchema(item);
  const more = extra && typeof extra === "object" && !Array.isArray(extra) ? extra : null;
  const picked = Object.keys(schema).length ? schema : more;
  if (!picked || !Object.keys(picked).length) return item;
  return { ...item, uiSchema: picked };
}

function mergeConfigItems(prev, next) {
  if (!Array.isArray(next)) return Array.isArray(prev) ? prev : [];
  const prevMap = new Map((prev || []).map(item => [scriptMergeKey(item), item]));
  return next.map(item => {
    const old = prevMap.get(scriptMergeKey(item));
    if (!old) return item;
    if (scriptSettings(item).length) return keepUiSchema(item, old.uiSchema);
    if (scriptSettings(old).length) {
      return keepUiSchema({ ...item, settings: old.settings, enabled: item.enabled ?? old.enabled }, old.uiSchema);
    }
    return keepUiSchema(item, old.uiSchema);
  });
}

function scriptLabel(name) {
  return String(name || "").replace(/\.lua$/i, "") || "Script";
}

function cloudAuthorLine(item) {
  const author = String(item?.author || "").trim();
  const when = item?.last_update ? fmtUnix(item.last_update) : "";
  const date = when && when !== "—" ? when : "";
  if (author && date) return `${author} - ${date}`;
  return author || date;
}

function mergeCloudItem(item, owned) {
  if (!owned) return item;
  return keepUiSchema({
    ...item,
    author: item.author || owned.author || "",
    last_update: item.last_update ?? owned.last_update,
    update_notes: item.update_notes || owned.update_notes || "",
    forums: item.forums || owned.forums || "",
    users: item.users ?? owned.users,
    enabled: item.enabled ?? owned.enabled,
    settings: item.settings || owned.settings
  }, owned.uiSchema);
}

function hiddenScriptKeys() {
  return Array.isArray(settings.hiddenScripts) ? settings.hiddenScripts : [];
}

function isScriptHidden(item) {
  const key = scriptMergeKey(item);
  return Boolean(key) && key !== "name:" && hiddenScriptKeys().includes(key);
}

function hiddenScriptsList() {
  return (memberConfig.scripts || []).filter(isScriptHidden);
}

function visibleScripts() {
  return (memberConfig.scripts || []).filter(item => !isScriptHidden(item));
}

function activateConfigTab(tab) {
  if (!tab) return;
  const hiddenBtn = $("#configHiddenTab");
  if (tab === "hidden" && hiddenBtn?.hidden) tab = "scripts";
  $$("#configMode button").forEach(b => b.classList.toggle("active", b.dataset.configTab === tab));
  $$("[data-config-panel]").forEach(panel => panel.classList.toggle("active", panel.dataset.configPanel === tab));
  paintConfigMeta();
  if (tab === "cloud") ensureCloudCatalog();
}

function syncHiddenTab() {
  const btn = $("#configHiddenTab");
  const has = hiddenScriptsList().length > 0;
  if (btn) btn.hidden = !has;
  if (!has && configSubTab() === "hidden") activateConfigTab("scripts");
}

function toggleHiddenScript(rawKey) {
  const key = String(rawKey || "").trim();
  if (!key || key === "name:") return;
  const next = new Set(hiddenScriptKeys());
  if (next.has(key)) next.delete(key);
  else next.add(key);
  settings.hiddenScripts = [...next];
  saveSettings();
  paintConfig();
}

let scriptEditorKey = "";
let scriptEditorSaving = false;
let scriptEditorClean = "";
let scriptEditorBonesOpen = false;
let scriptEditorBonesSection = "";
const scriptEditorSectionsOpen = new Set();
let scriptEditorTab = "";
let scriptShowHidden = false;
let scriptAutoSaveTimer = 0;
const scriptSavePending = new Map();
let scriptSaveDrain = null;

function scriptAutoSaveOn() {
  return Boolean(settings.scriptAutoSave);
}

function syncScriptEditorChrome() {
  const note = $(".script-edit-note");
  if (note) {
    note.textContent = scriptAutoSaveOn()
      ? "Auto save is on. Each change is pushed to Omega."
      : "Reset restores the first saved copy and pushes it to Omega.";
  }
  const close = $("#scriptEditorClose");
  if (close) {
    const hide = scriptEditorBonesOpen && !isCustomBonesScript();
    close.hidden = hide;
  }
}

function scriptSaveJob(values, key = scriptEditorKey) {
  const match = String(key || "").trim();
  const item = findConfigScript(match);
  return {
    key: match,
    id: item?.id ?? null,
    name: item?.name || "",
    settings: cloneConfigSettings(values)
  };
}

function enqueueScriptConfig(job) {
  if (!job?.key) return;
  scriptSavePending.set(job.key, job);
  drainScriptConfig();
}

function drainScriptConfig() {
  if (scriptSaveDrain) {
    return scriptSaveDrain.then(ok => {
      if (scriptSavePending.size) return drainScriptConfig().then(next => ok !== false && next);
      return ok;
    });
  }
  if (!scriptSavePending.size) return Promise.resolve(true);
  scriptSaveDrain = (async () => {
    let ok = true;
    while (scriptSavePending.size) {
      const key = scriptSavePending.keys().next().value;
      const job = scriptSavePending.get(key);
      scriptSavePending.delete(key);
      if (job && !await sendScriptConfig(job)) ok = false;
    }
    return ok;
  })().finally(() => {
    scriptSaveDrain = null;
  });
  return scriptSaveDrain;
}

function snapshotScriptEditorSave() {
  if (!scriptEditorKey) return { ok: false };
  const parsed = collectScriptEditorValues();
  if (!parsed.ok) return parsed;
  enqueueScriptConfig(scriptSaveJob(parsed.values, scriptEditorKey));
  return parsed;
}

function scheduleScriptAutoSave({ immediate = false } = {}) {
  if (!scriptAutoSaveOn() || !scriptEditorKey) return;
  clearTimeout(scriptAutoSaveTimer);
  scriptAutoSaveTimer = 0;
  if (immediate) {
    snapshotScriptEditorSave();
    return;
  }
  scriptAutoSaveTimer = setTimeout(() => snapshotScriptEditorSave(), 450);
}

function flushScriptAutoSave() {
  clearTimeout(scriptAutoSaveTimer);
  scriptAutoSaveTimer = 0;
  if (!scriptAutoSaveOn() || !scriptEditorKey) return;
  snapshotScriptEditorSave();
}

function findConfigScript(key) {
  const match = String(key || "").trim();
  if (!match || match === "name:") return null;
  return (memberConfig.scripts || []).find(item => scriptMergeKey(item) === match) || null;
}

function findConfigItem(key) {
  const match = String(key || "").trim();
  if (!match || match === "name:") return null;
  const owned = findConfigScript(match)
    || (memberConfig.libs || []).find(item => scriptMergeKey(item) === match)
    || null;
  const cloud = (cloudCatalog.scripts || []).find(item => scriptMergeKey(item) === match);
  if (owned && cloud) return mergeCloudItem(cloud, owned);
  return owned || cloud || null;
}

function closeChangelog() {
  const overlay = $("#changelogPopup");
  if (!overlay) return;
  overlay.classList.remove("open");
  overlay.hidden = true;
}

function openChangelog(key) {
  const item = findConfigItem(key);
  if (!item) return;
  const notes = String(item.update_notes || "").trim();
  const title = $("#changelogTitle");
  const body = $("#changelogBody");
  if (title) title.textContent = scriptLabel(item.name) || item.name || "Changelog";
  if (body) body.textContent = notes || "No changelog.";
  const overlay = $("#changelogPopup");
  if (!overlay) return;
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function bindChangelog() {
  $("#changelogClose")?.addEventListener("click", closeChangelog);
  $("#changelogPopup")?.addEventListener("click", event => {
    if (event.target.id !== "changelogPopup") return;
    closeChangelog();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!$("#changelogPopup")?.classList.contains("open")) return;
    event.preventDefault();
    closeChangelog();
  });
}

function configFieldKind(value) {
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value) ? "int" : "number";
  }
  if (value != null && typeof value === "object") return "json";
  return "text";
}

function parseScriptColor(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const quoted = /^(['"]).+\1$/.test(text);
  const quote = quoted ? text[0] : "";
  const inner = quoted ? text.slice(1, -1).trim() : text;
  const hash = inner.startsWith("#");
  const hex = (hash ? inner.slice(1) : inner).toUpperCase();
  if (!/^[0-9A-F]{6}([0-9A-F]{2})?$/.test(hex)) return null;
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
    a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    compact: hex.length === 6,
    quoted,
    quote,
    hash,
    hex6: hex.slice(0, 6),
    hex8: `${hex.slice(0, 6)}${hex.length === 8 ? hex.slice(6, 8) : "FF"}`
  };
}

function isScriptColorField(key, value) {
  if (!/colou?r/i.test(String(key || ""))) return false;
  if (typeof value === "boolean" || typeof value === "number") return false;
  if (value != null && typeof value === "object") return false;
  return Boolean(parseScriptColor(value));
}

function rgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max ? d / max : 0, v: max };
}

function hsvToRgb(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function byteHex(n) {
  return Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();
}

function formatScriptColor(input, r, g, b, a) {
  const hex6 = `${byteHex(r)}${byteHex(g)}${byteHex(b)}`;
  const hex8 = `${hex6}${byteHex(a * 255)}`;
  const compact = input?.dataset.colorCompact === "1";
  const hash = input?.dataset.colorHash === "1";
  const quote = input?.dataset.colorQuoted || "";
  let out = `${hash ? "#" : ""}${compact ? hex6 : hex8}`;
  if (quote) out = `${quote}${out}${quote}`;
  return out;
}

function cssRgba(r, g, b, a = 1) {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.min(1, Math.max(0, a))})`;
}

const colorPicker = {
  open: false,
  field: null,
  h: 0,
  s: 1,
  v: 1,
  a: 1,
  dragging: "",
  writing: false,
  slotHold: 0,
  slotIndex: -1,
  slotSaved: false
};

function colorPickerRoot() {
  return $("#scriptColorPicker");
}

function currentPickerRgb() {
  return hsvToRgb(colorPicker.h, colorPicker.s, colorPicker.v);
}

function syncColorSwatch(input) {
  const wrap = input?.closest(".script-color-ctrl");
  const swatch = wrap?.querySelector("[data-color-open]");
  if (!swatch) return;
  const parsed = parseScriptColor(input.value);
  const r = parsed?.r ?? 121;
  const g = parsed?.g ?? 242;
  const b = parsed?.b ?? 176;
  const a = parsed?.a ?? 1;
  swatch.style.setProperty("--swatch", cssRgba(r, g, b, 1));
  swatch.style.setProperty("--swatch-a", String(a));
  swatch.classList.toggle("is-open", colorPicker.open && colorPicker.field === input);
}

function rememberColorFormat(input, parsed) {
  if (!input || !parsed) return;
  input.dataset.colorCompact = parsed.compact ? "1" : "0";
  input.dataset.colorHash = parsed.hash ? "1" : "0";
  if (parsed.quoted) input.dataset.colorQuoted = parsed.quote;
  else delete input.dataset.colorQuoted;
}

function paintColorPicker({ slots = true } = {}) {
  const root = colorPickerRoot();
  if (!root) return;
  const [r, g, b] = currentPickerRgb();
  const [hr, hg, hb] = hsvToRgb(colorPicker.h, 1, 1);
  const hueCss = cssRgba(hr, hg, hb, 1);
  const rgbCss = cssRgba(r, g, b, 1);
  root.style.setProperty("--pick-hue", hueCss);
  root.style.setProperty("--pick-rgb", rgbCss);
  root.style.setProperty("--pick-rgba", cssRgba(r, g, b, colorPicker.a));
  const svThumb = $("#colorPickerSvThumb");
  const hueThumb = $("#colorPickerHueThumb");
  const alphaThumb = $("#colorPickerAlphaThumb");
  if (svThumb) {
    svThumb.style.left = `${colorPicker.s * 100}%`;
    svThumb.style.top = `${(1 - colorPicker.v) * 100}%`;
  }
  if (hueThumb) hueThumb.style.left = `${(colorPicker.h / 360) * 100}%`;
  if (alphaThumb) alphaThumb.style.left = `${colorPicker.a * 100}%`;
  const hex = $("#colorPickerHex");
  if (hex && document.activeElement !== hex) hex.value = `${byteHex(r)}${byteHex(g)}${byteHex(b)}`;
  const alphaOut = $("#colorPickerAlphaVal");
  if (alphaOut) alphaOut.textContent = `${Math.round(colorPicker.a * 100)}%`;
  if (slots) paintColorSlots();
}

function paintColorSlots() {
  const row = $("#colorPickerSlots");
  if (!row) return;
  const slots = normalizeColorSlots(settings.colorSlots);
  const current = `${byteHex(currentPickerRgb()[0])}${byteHex(currentPickerRgb()[1])}${byteHex(currentPickerRgb()[2])}${byteHex(colorPicker.a * 255)}`;
  row.innerHTML = slots.map((hex, i) => {
    const parsed = parseScriptColor(hex);
    const filled = Boolean(parsed);
    const active = parsed?.hex8 === current;
    const fill = parsed ? cssRgba(parsed.r, parsed.g, parsed.b, parsed.a) : "transparent";
    return `<button type="button" class="color-picker-slot${filled ? " is-filled" : ""}${active ? " is-active" : ""}" data-color-slot="${i}" title="${filled ? "Click to use · hold to save" : "Click to save this color"}" aria-label="${filled ? `Use saved color ${i + 1}` : `Save to slot ${i + 1}`}" style="--slot:${fill}">${active ? "<svg viewBox='0 0 24 24'><path d='m5 12 5 5 9-9'/></svg>" : ""}</button>`;
  }).join("");
}

function writePickerToField({ silent = false } = {}) {
  const input = colorPicker.field;
  if (!input) return;
  const [r, g, b] = currentPickerRgb();
  input.value = formatScriptColor(input, r, g, b, colorPicker.a);
  rememberColorFormat(input, parseScriptColor(input.value));
  syncColorSwatch(input);
  if (silent) return;
  colorPicker.writing = true;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  colorPicker.writing = false;
}

function setPickerFromParsed(parsed, { silent = false } = {}) {
  if (!parsed) return;
  const hsv = rgbToHsv(parsed.r, parsed.g, parsed.b);
  if (hsv.s > 0.01) colorPicker.h = hsv.h;
  colorPicker.s = hsv.s;
  colorPicker.v = hsv.v;
  colorPicker.a = parsed.a;
  paintColorPicker();
  writePickerToField({ silent });
}

function loadColorPickerFromField(input, { silent = true } = {}) {
  const parsed = parseScriptColor(input?.value);
  if (!parsed) return;
  rememberColorFormat(input, parsed);
  setPickerFromParsed(parsed, { silent });
}

function placeColorPicker(anchor) {
  const root = colorPickerRoot();
  if (!root || !anchor) return;
  const r = anchor.getBoundingClientRect();
  const pw = root.offsetWidth || 268;
  const ph = root.offsetHeight || 372;
  const pad = 12;
  const minTop = 46;
  let left = r.right + 10;
  let top = r.top;
  if (left + pw > window.innerWidth - pad) left = r.left - pw - 10;
  if (left < pad) left = Math.max(pad, Math.min(window.innerWidth - pw - pad, r.left));
  if (top + ph > window.innerHeight - pad) top = window.innerHeight - ph - pad;
  if (top < minTop) top = minTop;
  root.style.left = `${Math.round(left)}px`;
  root.style.top = `${Math.round(top)}px`;
}

function openScriptColorPicker(swatch) {
  const input = swatch?.closest(".script-color-ctrl")?.querySelector("[data-script-field]");
  const root = colorPickerRoot();
  if (!input || !root) return;
  colorPicker.field = input;
  colorPicker.open = true;
  loadColorPickerFromField(input, { silent: true });
  root.hidden = false;
  $$("[data-color-open]").forEach(el => el.classList.toggle("is-open", el === swatch));
  requestAnimationFrame(() => {
    placeColorPicker(swatch);
    root.classList.add("open");
  });
}

function closeScriptColorPicker() {
  const root = colorPickerRoot();
  colorPicker.open = false;
  colorPicker.field = null;
  colorPicker.dragging = "";
  clearTimeout(colorPicker.slotHold);
  colorPicker.slotHold = 0;
  if (root) {
    root.classList.remove("open");
    root.hidden = true;
  }
  $$("[data-color-open]").forEach(el => el.classList.remove("is-open"));
}

function pickerRatio(el, event, vertical = false) {
  const rect = el.getBoundingClientRect();
  if (vertical) return Math.min(1, Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height)));
  return Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
}

function applyPickerDrag(event) {
  if (colorPicker.dragging === "sv") {
    const sv = $("#colorPickerSv");
    if (!sv) return;
    colorPicker.s = pickerRatio(sv, event);
    colorPicker.v = 1 - pickerRatio(sv, event, true);
  } else if (colorPicker.dragging === "hue") {
    colorPicker.h = pickerRatio($("#colorPickerHue"), event) * 360;
  } else if (colorPicker.dragging === "alpha") {
    colorPicker.a = pickerRatio($("#colorPickerAlpha"), event);
  } else return;
  paintColorPicker({ slots: false });
  writePickerToField();
}

function startPickerDrag(kind, event) {
  if (event.button != null && event.button !== 0) return;
  event.preventDefault();
  colorPicker.dragging = kind;
  event.currentTarget.setPointerCapture?.(event.pointerId);
  applyPickerDrag(event);
}

function saveColorSlot(index) {
  const slots = normalizeColorSlots(settings.colorSlots);
  const [r, g, b] = currentPickerRgb();
  slots[index] = `${byteHex(r)}${byteHex(g)}${byteHex(b)}${byteHex(colorPicker.a * 255)}`;
  settings.colorSlots = slots;
  saveSettings();
  paintColorSlots();
  showToast(`Saved to slot ${index + 1}`);
}

function applyColorSlot(index) {
  const parsed = parseScriptColor(normalizeColorSlots(settings.colorSlots)[index]);
  if (!parsed) return;
  setPickerFromParsed(parsed);
}

function bindScriptColorPicker() {
  if (bindScriptColorPicker.bound) return;
  bindScriptColorPicker.bound = true;
  const root = colorPickerRoot();
  if (!root) return;
  const drop = $("#colorPickerDrop");
  if (drop && !window.EyeDropper) {
    drop.hidden = true;
    root.classList.add("no-drop");
  }
  $("#colorPickerSv")?.addEventListener("pointerdown", event => startPickerDrag("sv", event));
  $("#colorPickerHue")?.addEventListener("pointerdown", event => startPickerDrag("hue", event));
  $("#colorPickerAlpha")?.addEventListener("pointerdown", event => startPickerDrag("alpha", event));
  window.addEventListener("pointermove", event => {
    if (!colorPicker.dragging) return;
    applyPickerDrag(event);
  });
  window.addEventListener("pointerup", () => {
    if (!colorPicker.dragging) return;
    colorPicker.dragging = "";
    paintColorSlots();
  });
  window.addEventListener("pointercancel", () => { colorPicker.dragging = ""; });
  window.addEventListener("resize", () => {
    if (!colorPicker.open || !colorPicker.field) return;
    const swatch = colorPicker.field.closest(".script-color-ctrl")?.querySelector("[data-color-open]");
    if (swatch) placeColorPicker(swatch);
  });
  $("#colorPickerHex")?.addEventListener("input", event => {
    const parsed = parseScriptColor(event.target.value);
    if (!parsed) return;
    if (colorPicker.field) {
      colorPicker.field.dataset.colorCompact = parsed.compact ? "1" : "0";
    }
    setPickerFromParsed({ ...parsed, a: parsed.compact ? colorPicker.a : parsed.a });
  });
  $("#colorPickerCopy")?.addEventListener("click", async () => {
    const value = colorPicker.field?.value || $("#colorPickerHex")?.value || "";
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      showToast("Copied color");
    } catch {
      showToast("Could not copy");
    }
  });
  drop?.addEventListener("click", async () => {
    if (!window.EyeDropper) {
      showToast("Eyedropper is not available here");
      return;
    }
    try {
      const result = await new window.EyeDropper().open();
      const parsed = parseScriptColor(result?.sRGBHex);
      if (!parsed) return;
      setPickerFromParsed({ ...parsed, a: colorPicker.a });
    } catch {
      /* user cancelled */
    }
  });
  $("#colorPickerSlots")?.addEventListener("pointerdown", event => {
    const btn = event.target.closest("[data-color-slot]");
    if (!btn || (event.button != null && event.button !== 0)) return;
    const index = Number(btn.dataset.colorSlot);
    clearTimeout(colorPicker.slotHold);
    colorPicker.slotIndex = index;
    colorPicker.slotSaved = false;
    colorPicker.slotHold = setTimeout(() => {
      colorPicker.slotSaved = true;
      saveColorSlot(index);
    }, 450);
  });
  $("#colorPickerSlots")?.addEventListener("pointerup", event => {
    const btn = event.target.closest("[data-color-slot]");
    const index = Number(btn?.dataset.colorSlot);
    const saved = colorPicker.slotSaved;
    const same = colorPicker.slotIndex === index;
    clearTimeout(colorPicker.slotHold);
    colorPicker.slotHold = 0;
    colorPicker.slotIndex = -1;
    colorPicker.slotSaved = false;
    if (!same || saved || !Number.isInteger(index)) return;
    if (normalizeColorSlots(settings.colorSlots)[index]) applyColorSlot(index);
    else saveColorSlot(index);
  });
  $("#colorPickerSlots")?.addEventListener("pointerleave", event => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      clearTimeout(colorPicker.slotHold);
      colorPicker.slotHold = 0;
    }
  });
  $("#colorPickerSlots")?.addEventListener("contextmenu", event => {
    const btn = event.target.closest("[data-color-slot]");
    if (!btn) return;
    event.preventDefault();
    saveColorSlot(Number(btn.dataset.colorSlot));
  });
  document.addEventListener("mousedown", event => {
    if (!colorPicker.open) return;
    if (event.target.closest("#scriptColorPicker")) return;
    const ctrl = event.target.closest(".script-color-ctrl");
    if (ctrl && colorPicker.field && ctrl.contains(colorPicker.field)) return;
    if (event.target.closest("[data-color-open]")) return;
    closeScriptColorPicker();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !colorPicker.open) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeScriptColorPicker();
  });
}

function hiddenFieldsFor(scriptKey = scriptEditorKey) {
  const key = String(scriptKey || "").trim();
  const map = settings.hiddenScriptFields?.[key];
  return map && typeof map === "object" && !Array.isArray(map) ? map : {};
}

function setScriptFieldHidden(field, hidden) {
  const key = String(scriptEditorKey || "").trim();
  const name = String(field || "").trim();
  if (!key || !name) return;
  const map = { ...(settings.hiddenScriptFields || {}) };
  const fields = { ...(map[key] || {}) };
  if (hidden) fields[name] = true;
  else delete fields[name];
  if (Object.keys(fields).length) map[key] = fields;
  else delete map[key];
  settings.hiddenScriptFields = map;
  saveSettings();
  applyScriptFieldVisibility();
}

function applyScriptFieldVisibility() {
  const hidden = hiddenFieldsFor();
  const show = Boolean($("#scriptShowHidden")?.checked);
  let visible = 0;
  $$("#scriptEditorBody .script-edit-item").forEach(el => {
    const field = el.dataset.scriptOption;
    const isHidden = Boolean(hidden[field]);
    el.classList.toggle("is-opt-hidden", isHidden);
    el.hidden = isHidden && !show;
    if (!el.hidden) visible += 1;
    const btn = el.querySelector("[data-hide-field]");
    if (btn) {
      btn.setAttribute("aria-pressed", String(isHidden));
      btn.title = isHidden ? "Show this option" : "Hide this option";
      btn.setAttribute("aria-label", `${isHidden ? "Show" : "Hide"} ${prettyConfigKey(field)}`);
    }
  });
  $$("#scriptEditorBody .script-edit-section").forEach(sec => {
    const items = [...sec.querySelectorAll(".script-edit-item")];
    const hasBone = Boolean(sec.querySelector("[data-bone-editor]"));
    sec.hidden = items.length > 0 && items.every(el => el.hidden) && !hasBone;
  });
  const empty = $("#scriptHiddenEmpty");
  if (empty) {
    const openSection = $$("#scriptEditorBody .script-edit-section").some(sec => !sec.hidden);
    empty.hidden = visible > 0 || openSection;
  }
}

function hideControlIcon() {
  return `<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 10.6A3 3 0 1 0 13.4 13.4M9.9 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3.5 4.5M6.1 6.1C3.8 7.8 2 12 2 12s3.5 7 10 7a11 11 0 0 0 4.5-1"/></svg>`;
}

const CS2_BONES = [
  { id: 7, name: "Head", x: 49.7, y: 12.4, side: "right" },
  { id: 6, name: "Neck", x: 49.5, y: 19.5, side: "right" },
  { id: 5, name: "Spine 3", x: 49.4, y: 26.2, side: "left" },
  { id: 4, name: "Spine 2", x: 49.4, y: 31.2, side: "right" },
  { id: 3, name: "Spine 1", x: 49.3, y: 36.5, side: "left" },
  { id: 1, name: "Pelvis", x: 49.2, y: 43.8, side: "left" },
  { id: 13, name: "Shoulder R", x: 41.2, y: 19.8, side: "left" },
  { id: 14, name: "Elbow R", x: 30.5, y: 27.7, side: "left" },
  { id: 9, name: "Shoulder L", x: 57.4, y: 19.8, side: "right" },
  { id: 10, name: "Elbow L", x: 63.6, y: 30.4, side: "right" },
  { id: 19, name: "Hip R", x: 42.8, y: 46.6, side: "left" },
  { id: 20, name: "Knee R", x: 41.4, y: 71.1, side: "left" },
  { id: 21, name: "Ankle R", x: 40.8, y: 89.2, side: "left" },
  { id: 16, name: "Hip L", x: 56.6, y: 46.6, side: "right" },
  { id: 17, name: "Knee L", x: 60.2, y: 71.1, side: "right" },
  { id: 18, name: "Ankle L", x: 62.0, y: 89.2, side: "right" }
];

const CS2_BONE_MAP = new Map(CS2_BONES.map(bone => [bone.id, bone]));

const bonePicker = { open: false, field: null, selected: [], nearId: null, option: "", single: false };

function isCustomBonesScript(item = findConfigScript(scriptEditorKey)) {
  if (!item) return false;
  if (asCloudId(item.id) === 295) return true;
  return String(item.name || "").trim().toLowerCase() === "custom_bones";
}

function isBoneArrayValue(value) {
  if (Array.isArray(value)) return value.every(v => Number.isInteger(Number(v)));
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (text === "[]") return true;
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every(v => Number.isInteger(Number(v)));
  } catch {
    return false;
  }
}

function parseBoneArray(value) {
  let raw = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 0 || n > 128 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

function formatBoneArray(ids) {
  return `[${(ids || []).join(", ")}]`;
}

function parseBoneField(el) {
  if (!el) return [];
  if (el.dataset.boneMode === "single") {
    const raw = String(el.value ?? "").trim();
    if (raw === "") return [];
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 128) return [];
    return [n];
  }
  return parseBoneArray(el.value);
}

function isSchemaBoneKind(spec) {
  return Boolean(spec && (spec.kind === "boneselect" || spec.kind === "bone_multi"));
}

function coerceBoneIds(kind, value) {
  if (kind === "boneselect") {
    if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 128) return [value];
    if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
      const n = Number(value.trim());
      if (Number.isInteger(n) && n >= 0 && n <= 128) return [n];
    }
    return parseBoneArray(value).slice(0, 1);
  }
  if (isBoneArrayValue(value)) return parseBoneArray(value);
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 128) return [value];
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isInteger(n) && n >= 0 && n <= 128) return [n];
  }
  return [];
}

function schemaBoneSection(spec) {
  return typeof spec?.section === "string" && spec.section ? spec.section : "";
}

function schemaTabName(spec) {
  return typeof spec?.tab === "string" && spec.tab ? spec.tab : "";
}

function scriptEditorTabs(item) {
  const seen = new Set();
  const tabs = [];
  for (const [key] of scriptSettings(item)) {
    const tab = schemaTabName(fieldSpec(item, key));
    if (!tab || seen.has(tab)) continue;
    seen.add(tab);
    tabs.push(tab);
  }
  return tabs;
}

function activeScriptEditorTab(item) {
  const tabs = scriptEditorTabs(item);
  if (!tabs.length) return "";
  return tabs.includes(scriptEditorTab) ? scriptEditorTab : tabs[0];
}

function hiddenValueInput(key, value) {
  if (typeof value === "boolean") {
    return `<input type="checkbox" hidden data-script-field="${esc(key)}" data-kind="bool"${value ? " checked" : ""}>`;
  }
  if (value != null && typeof value === "object") {
    let text = "";
    try { text = JSON.stringify(value); } catch { text = String(value); }
    return `<input type="hidden" data-script-field="${esc(key)}" data-kind="json" value="${esc(text)}">`;
  }
  const kind = configFieldKind(value);
  return `<input type="hidden" data-script-field="${esc(key)}" data-kind="${kind}" value="${esc(value == null ? "" : String(value))}">`;
}

function schemaOffscreenFieldHtml(item, renderedKeys) {
  return scriptSettings(item).map(([key, value]) => {
    if (renderedKeys.has(key)) return "";
    if (isSchemaBoneKind(fieldSpec(item, key))) return "";
    return hiddenValueInput(key, value);
  }).join("");
}

function schemaBoneKeys(item, section) {
  if (isCustomBonesScript(item)) return [];
  return scriptSettings(item)
    .filter(([key]) => {
      const spec = fieldSpec(item, key);
      if (!isSchemaBoneKind(spec)) return false;
      if (section === undefined) return true;
      return schemaBoneSection(spec) === section;
    })
    .map(([key]) => key);
}

function boneOptionLabel(key) {
  return String(key || "").replace(/_/g, " ").replace(/Gen$/i, "").trim() || String(key || "Option");
}

function boneStudioOptions(item) {
  return scriptSettings(item)
    .filter(([key, value]) => key !== "enabled" && isBoneArrayValue(value))
    .map(([key, value]) => ({ key, ids: parseBoneArray(value) }));
}

function boneStudioField(key) {
  return $(`#scriptEditorBody [data-script-field="${CSS.escape(key)}"]`);
}

function bonePickerIsOpen() {
  return Boolean(bonePicker.open);
}

function paintBonePickSelection() {
  const chosen = new Set(bonePicker.selected);
  $$("#bonePickDots [data-bone-id]").forEach(el => {
    const on = chosen.has(Number(el.dataset.boneId));
    el.classList.toggle("is-on", on);
    el.setAttribute("aria-pressed", String(on));
  });
}

function hideBonePickTip() {
  bonePicker.nearId = null;
  const tip = $("#bonePickTip");
  if (tip) {
    tip.hidden = true;
    tip.textContent = "";
  }
  $$(".bone-dot.is-near").forEach(el => el.classList.remove("is-near"));
}

function updateBonePickHover(event) {
  const frame = $("#bonePickFrame");
  const tip = $("#bonePickTip");
  if (!frame || !tip || !bonePicker.open) return;
  const rect = frame.getBoundingClientRect();
  const reach = Math.max(32, Math.min(rect.width, rect.height) * 0.1);
  let best = null;
  let bestDist = reach;
  for (const el of $$("#bonePickDots [data-bone-id]")) {
    const box = el.getBoundingClientRect();
    const dist = Math.hypot(
      event.clientX - (box.left + box.width / 2),
      event.clientY - (box.top + box.height / 2)
    );
    if (dist < bestDist) {
      bestDist = dist;
      best = el;
    }
  }
  if (!best) {
    hideBonePickTip();
    return;
  }
  const id = Number(best.dataset.boneId);
  if (bonePicker.nearId !== id) {
    $$(".bone-dot.is-near").forEach(el => el.classList.remove("is-near"));
    best.classList.add("is-near");
    bonePicker.nearId = id;
    const bone = CS2_BONE_MAP.get(id);
    const x = Number(best.style.getPropertyValue("--x").replace("%", ""));
    let side = bone?.side || "right";
    if (x < 22) side = "right";
    else if (x > 78) side = "left";
    tip.dataset.side = side;
    tip.style.setProperty("--x", `${Number.isFinite(x) ? x : 50}%`);
    tip.style.setProperty("--y", best.style.getPropertyValue("--y") || "50%");
    tip.innerHTML = bone ? `${esc(bone.name)} <em>${id}</em>` : String(id);
  }
  tip.hidden = false;
}

function closeBonePicker() {
  hideBonePickTip();
  bonePicker.open = false;
  bonePicker.field = null;
  bonePicker.selected = [];
  bonePicker.option = "";
  bonePicker.single = false;
  $("#scriptEditor")?.classList.remove("is-bones", "is-mixed");
}

function paintBoneStudioList() {
  const list = $("#boneStudioList");
  if (!list) return;
  const items = $$("#scriptEditorBody [data-bone-array]");
  list.innerHTML = items.map(el => {
    const key = el.dataset.scriptField;
    const ids = parseBoneField(el);
    const on = key === bonePicker.option;
    return `<button type="button" class="bone-studio-item${on ? " is-on" : ""}" data-bone-option="${esc(key)}">
      <strong>${esc(boneOptionLabel(key))}</strong>
      <small>Bones: ${ids.length ? esc(ids.join(", ")) : "—"}</small>
    </button>`;
  }).join("");
}

function selectBoneStudioOption(key) {
  const field = boneStudioField(key);
  if (!field) return;
  bonePicker.option = key;
  bonePicker.field = field;
  bonePicker.single = field.dataset.boneMode === "single";
  bonePicker.selected = parseBoneField(field);
  hideBonePickTip();
  paintBonePickSelection();
  paintBoneStudioList();
}

function syncBoneStudioField() {
  const field = bonePicker.field;
  if (!field) return;
  field.value = field.dataset.boneMode === "single"
    ? String(bonePicker.selected[0] ?? "")
    : formatBoneArray(bonePicker.selected);
  paintBoneStudioList();
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

function toggleBonePick(id) {
  const n = Number(id);
  if (!Number.isInteger(n)) return;
  if (bonePicker.single) {
    bonePicker.selected = [n];
  } else {
    const i = bonePicker.selected.indexOf(n);
    if (i >= 0) bonePicker.selected.splice(i, 1);
    else bonePicker.selected.push(n);
  }
  paintBonePickSelection();
  syncBoneStudioField();
}

function boneStudioHiddenHtml(item) {
  return scriptSettings(item).map(([key, value]) => {
    if (isBoneArrayValue(value)) {
      const kind = Array.isArray(value) ? "json" : "text";
      return `<input type="hidden" data-script-field="${esc(key)}" data-kind="${kind}" data-bone-array="1" value="${esc(formatBoneArray(parseBoneArray(value)))}">`;
    }
    if (typeof value === "boolean") {
      return `<input type="checkbox" hidden data-script-field="${esc(key)}" data-kind="bool"${value ? " checked" : ""}>`;
    }
    if (value != null && typeof value === "object") {
      let text = "";
      try { text = JSON.stringify(value); } catch { text = String(value); }
      return `<input type="hidden" data-script-field="${esc(key)}" data-kind="json" value="${esc(text)}">`;
    }
    const kind = configFieldKind(value);
    return `<input type="hidden" data-script-field="${esc(key)}" data-kind="${kind}" value="${esc(value == null ? "" : String(value))}">`;
  }).join("");
}

function schemaBoneStudioHiddenHtml(item, listKeys) {
  const listed = listKeys ? new Set(listKeys) : null;
  return scriptSettings(item).map(([key, value]) => {
    const spec = fieldSpec(item, key);
    if (!isSchemaBoneKind(spec)) return "";
    const mark = !listed || listed.has(key) ? ` data-bone-array="1"` : "";
    if (spec.kind === "boneselect") {
      const ids = coerceBoneIds("boneselect", value);
      return `<input type="hidden" data-script-field="${esc(key)}" data-kind="int"${mark} data-bone-mode="single" value="${esc(ids[0] != null ? String(ids[0]) : "")}">`;
    }
    return `<input type="hidden" data-script-field="${esc(key)}" data-kind="json"${mark} data-bone-mode="multi" value="${esc(formatBoneArray(coerceBoneIds("bone_multi", value)))}">`;
  }).join("");
}

function boneStudioHtml(item, { schema = false, listKeys, extraStore = "" } = {}) {
  return `
    <div class="bone-studio-store">${schema ? schemaBoneStudioHiddenHtml(item, listKeys) : boneStudioHiddenHtml(item)}${extraStore}</div>
    <div class="bone-studio">
      <div class="bone-studio-main">
        <div class="bone-pick-stage">
          <div class="bone-pick-frame" id="bonePickFrame">
            <img src="assets/cs2-player.png" alt="CS2 player model" draggable="false">
            <div class="bone-pick-dots" id="bonePickDots"></div>
            <div class="bone-pick-tip" id="bonePickTip" hidden></div>
          </div>
        </div>
      </div>
      <div class="bone-studio-list" id="boneStudioList"></div>
    </div>`;
}

function initBoneStudio(item) {
  const dots = $("#bonePickDots");
  if (dots) {
    dots.innerHTML = CS2_BONES.map(bone => (
      `<button type="button" class="bone-dot" data-bone-id="${bone.id}" data-side="${bone.side}" style="--x:${bone.x}%;--y:${bone.y}%" aria-pressed="false" aria-label="${esc(bone.name)} ${bone.id}"></button>`
    )).join("");
  }
  const keys = [...$$("#scriptEditorBody [data-bone-array]")].map(el => el.dataset.scriptField);
  const current = bonePicker.option && keys.includes(bonePicker.option)
    ? bonePicker.option
    : keys[0] || "";
  bonePicker.open = true;
  selectBoneStudioOption(current);
}

function bindBonePicker() {
  const body = $("#scriptEditorBody");
  body?.addEventListener("pointermove", event => {
    if (!bonePicker.open || !event.target.closest("#bonePickFrame")) return;
    updateBonePickHover(event);
  });
  body?.addEventListener("pointerout", event => {
    if (!event.target.closest("#bonePickFrame")) return;
    if (event.relatedTarget?.closest?.("#bonePickFrame")) return;
    hideBonePickTip();
  });
}

function scriptEditorHideBtn(key) {
  const hidden = Boolean(hiddenFieldsFor()[key]);
  return `<button type="button" class="script-edit-hide" data-hide-field="${esc(key)}" aria-pressed="${hidden ? "true" : "false"}" title="${hidden ? "Show this option" : "Hide this option"}" aria-label="${hidden ? "Show" : "Hide"} ${esc(prettyConfigKey(key))}">
    ${hideControlIcon()}
  </button>`;
}

function snapSliderValue(n, min, max, step, integer) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step) || step <= 0) {
    return integer && Number.isFinite(n) ? Math.round(n) : n;
  }
  if (!Number.isFinite(n)) n = min;
  const clamped = Math.min(max, Math.max(min, n));
  const steps = Math.round((clamped - min) / step);
  let out = min + steps * step;
  out = Math.min(max, Math.max(min, out));
  if (integer) return Math.round(out);
  const decimals = String(step).includes(".") ? String(step).split(".")[1].length : 0;
  return Number(out.toFixed(Math.min(8, decimals)));
}

function syncScriptSliderOut(el) {
  if (!el) return;
  const integer = el.dataset.sliderInt === "1";
  const n = snapSliderValue(Number(el.value), Number(el.min), Number(el.max), Number(el.step), integer);
  el.value = String(n);
  const row = el.closest(".script-edit-row");
  const out = row?.querySelector("[data-slider-out]");
  if (out) out.textContent = String(n);
  const fill = row?.querySelector("[data-slider-fill]");
  if (fill) fill.style.setProperty("--fill", `${sliderFillPct(Number(el.min), Number(el.max), n)}%`);
}

function syncScriptRange(root) {
  if (!root) return;
  const min = Number(root.dataset.min);
  const max = Number(root.dataset.max);
  const step = Number(root.dataset.step);
  const integer = root.dataset.sliderInt === "1";
  const lowEl = root.querySelector("[data-range-low]");
  const highEl = root.querySelector("[data-range-high]");
  const field = root.querySelector("[data-script-field]");
  if (!lowEl || !highEl || !field) return;
  let low = snapSliderValue(Number(lowEl.value), min, max, step, integer);
  let high = snapSliderValue(Number(highEl.value), min, max, step, integer);
  if (low > high) {
    if (root.dataset.rangeDrag === "low") high = low;
    else low = high;
  }
  lowEl.value = String(low);
  highEl.value = String(high);
  field.value = JSON.stringify([low, high]);
  const out = root.closest(".script-edit-row")?.querySelector("[data-slider-out]");
  if (out) out.textContent = `${low} – ${high}`;
  const fill = root.querySelector("[data-slider-fill]");
  if (fill) {
    fill.style.setProperty("--start", `${sliderFillPct(min, max, low)}%`);
    fill.style.setProperty("--fill", `${sliderFillPct(min, max, high) - sliderFillPct(min, max, low)}%`);
  }
}

function enhanceScriptEditorWidgets() {
  $$("#scriptEditorBody select[data-script-field]").forEach(enhanceSelect);
  $$("#scriptEditorBody [data-kind=slider]").forEach(syncScriptSliderOut);
  $$("#scriptEditorBody [data-script-range]").forEach(syncScriptRange);
}

function scriptColorFieldHtml(key, value, label) {
  const parsed = parseScriptColor(value);
  const raw = value == null ? "" : String(value);
  const fill = parsed ? cssRgba(parsed.r, parsed.g, parsed.b, 1) : "var(--accent)";
  const alpha = parsed ? parsed.a : 1;
  return `<div class="script-edit-row is-color">${label}<div class="script-color-ctrl">
      <button type="button" class="script-color-swatch" data-color-open="${esc(key)}" style="--swatch:${fill};--swatch-a:${alpha}" title="Pick color" aria-label="Pick color for ${esc(prettyConfigKey(key))}"><i></i></button>
      <input type="hidden" data-script-field="${esc(key)}" data-kind="color" value="${esc(raw)}" data-color-compact="${parsed?.compact ? "1" : "0"}" data-color-hash="${parsed?.hash ? "1" : "0"}"${parsed?.quoted ? ` data-color-quoted="${esc(parsed.quote)}"` : ""}>
    </div></div>`;
}

function schemaText(value) {
  if (value == null) return "";
  if (typeof value === "object") {
    try { return JSON.stringify(value); } catch { return ""; }
  }
  return String(value);
}

function parseChoiceList(value) {
  if (Array.isArray(value)) return value.map(item => String(item));
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map(item => String(item));
    } catch { /* use as single */ }
    return [text];
  }
  if (value == null) return [];
  return [String(value)];
}

function parseRangePair(value, min, max, step, integer) {
  let low = min;
  let high = max;
  let raw = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  if (Array.isArray(raw) && raw.length >= 2) {
    low = Number(raw[0]);
    high = Number(raw[1]);
  }
  low = snapSliderValue(low, min, max, step, integer);
  high = snapSliderValue(high, min, max, step, integer);
  if (low > high) [low, high] = [high, low];
  return [low, high];
}

function sliderFillPct(min, max, value) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return 0;
  return Math.min(100, Math.max(0, ((Number(value) - min) / (max - min)) * 100));
}

function parseKeybindM(value) {
  let key = "";
  let mode = "toggle";
  let raw = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = [raw]; }
  }
  if (Array.isArray(raw)) {
    key = raw[0] == null ? "" : String(raw[0]);
    const next = String(raw[1] || "").toLowerCase();
    mode = next === "hold" ? "hold" : "toggle";
  } else if (typeof raw === "string") {
    key = raw;
  }
  return [key, mode];
}

const SCRIPT_CURVES = [
  { id: "ease_in", name: "Ease in", at: t => t * t },
  { id: "ease_out", name: "Ease out", at: t => 1 - (1 - t) * (1 - t) },
  { id: "exponential", name: "Exponential", at: t => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)) },
  { id: "ease_out_expo", name: "Ease out expo", at: t => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)) },
  { id: "sigmoid", name: "Sigmoid", at: t => t * t * (3 - 2 * t) },
  { id: "linear", name: "Linear", at: t => t },
  { id: "ease_in_out", name: "Ease in out", at: t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2 },
  { id: "ease_in_cubic", name: "Ease in cubic", at: t => t * t * t },
  { id: "ease_out_cubic", name: "Ease out cubic", at: t => 1 - Math.pow(1 - t, 3) }
];

const SCRIPT_CURVE_MAP = new Map(SCRIPT_CURVES.map(item => [item.id, item]));

function curvePath(fn, w = 112, h = 64, pad = 8) {
  const pts = [];
  for (let i = 0; i <= 36; i++) {
    const t = i / 36;
    const x = pad + t * (w - pad * 2);
    const y = h - pad - Math.min(1, Math.max(0, fn(t))) * (h - pad * 2);
    pts.push(`${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

function curveSvg(fn, on = false) {
  return `<svg viewBox="0 0 112 64" aria-hidden="true"><path d="${curvePath(fn)}" fill="none" stroke="${on ? "var(--accent)" : "#8b96a1"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function resolveCurveId(value) {
  const id = String(value || "").trim();
  return SCRIPT_CURVE_MAP.has(id) ? id : SCRIPT_CURVES[0].id;
}

function curveToken(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_+/g, "_");
}

function findCurve(token) {
  const key = curveToken(token);
  return SCRIPT_CURVES.find(curve => curveToken(curve.id) === key || curveToken(curve.name) === key) || null;
}

function curvesForSpec(spec) {
  const raw = spec?.choices;
  if (!Array.isArray(raw) || !raw.length) return SCRIPT_CURVES;
  const seen = new Set();
  const out = [];
  for (const choice of raw) {
    const curve = findCurve(choice);
    if (curve && !seen.has(curve.id)) {
      seen.add(curve.id);
      out.push(curve);
    }
  }
  return out.length ? out : SCRIPT_CURVES;
}

function parseCurveChoices(btn) {
  try {
    const raw = JSON.parse(btn?.dataset.curveChoices || "[]");
    return curvesForSpec({ choices: Array.isArray(raw) ? raw : [] });
  } catch {
    return SCRIPT_CURVES;
  }
}

function fireScriptField(el) {
  if (!el) return;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function placeScriptPop(root, anchor) {
  if (!root || !anchor) return;
  const r = anchor.getBoundingClientRect();
  const pw = root.offsetWidth || 280;
  const ph = root.offsetHeight || 220;
  const pad = 12;
  let left = r.right + 10;
  let top = r.top;
  if (left + pw > window.innerWidth - pad) left = r.left - pw - 10;
  if (left < pad) left = Math.max(pad, Math.min(window.innerWidth - pw - pad, r.left));
  if (top + ph > window.innerHeight - pad) top = window.innerHeight - ph - pad;
  if (top < 46) top = 46;
  root.style.left = `${Math.round(left)}px`;
  root.style.top = `${Math.round(top)}px`;
}

function schemaFieldHtml(key, value, spec, label) {
  if (!spec) return null;
  if (spec.kind === "toggle") {
    return `<label class="setting-toggle">${label}<input type="checkbox" data-script-field="${esc(key)}" data-kind="bool"${value ? " checked" : ""}><i></i></label>`;
  }
  if (spec.kind === "slider") {
    const n = snapSliderValue(Number(value), Number(spec.min), Number(spec.max), Number(spec.step), Boolean(spec.integer));
    const pct = sliderFillPct(Number(spec.min), Number(spec.max), n);
    return `<label class="script-edit-row is-slider">${label}<output data-slider-out>${esc(String(n))}</output>
      <div class="script-slider">
        <div class="script-slider-track"><i data-slider-fill style="--fill:${pct}%"></i></div>
        <input type="range" min="${esc(String(spec.min))}" max="${esc(String(spec.max))}" step="${esc(String(spec.step))}" data-script-field="${esc(key)}" data-kind="slider" data-slider-int="${spec.integer ? "1" : "0"}" value="${esc(String(n))}">
      </div></label>`;
  }
  if (spec.kind === "range") {
    const [low, high] = parseRangePair(value, Number(spec.min), Number(spec.max), Number(spec.step), Boolean(spec.integer));
    const start = sliderFillPct(Number(spec.min), Number(spec.max), low);
    const end = sliderFillPct(Number(spec.min), Number(spec.max), high);
    return `<div class="script-edit-row is-slider is-range">${label}<output data-slider-out>${esc(`${low} – ${high}`)}</output>
      <div class="script-slider is-range" data-script-range data-min="${esc(String(spec.min))}" data-max="${esc(String(spec.max))}" data-step="${esc(String(spec.step))}" data-slider-int="${spec.integer ? "1" : "0"}">
        <div class="script-slider-track"><i data-slider-fill style="--start:${start}%;--fill:${end - start}%"></i></div>
        <input type="range" min="${esc(String(spec.min))}" max="${esc(String(spec.max))}" step="${esc(String(spec.step))}" data-range-low value="${esc(String(low))}">
        <input type="range" min="${esc(String(spec.min))}" max="${esc(String(spec.max))}" step="${esc(String(spec.step))}" data-range-high value="${esc(String(high))}">
        <input type="hidden" data-script-field="${esc(key)}" data-kind="json" value="${esc(JSON.stringify([low, high]))}">
      </div></div>`;
  }
  if (spec.kind === "multidropdown") {
    const picked = parseChoiceList(value);
    const choices = spec.choices || [];
    const shown = picked.length ? picked.join(", ") : "None";
    return `<div class="script-edit-row is-select is-multi">${label}<div class="script-multi">
      <button type="button" class="script-multi-btn" data-multi-open="${esc(key)}" data-choices="${esc(JSON.stringify(choices))}"><span>${esc(shown)}</span><svg viewBox="0 0 24 24"><path d="m7 9 5 5 5-5"/></svg></button>
      <input type="hidden" data-script-field="${esc(key)}" data-kind="json" value="${esc(JSON.stringify(picked))}">
    </div></div>`;
  }
  if (spec.kind === "input") {
    return `<label class="script-edit-row">${label}<input type="text" data-script-field="${esc(key)}" data-kind="text" value="${esc(schemaText(value))}" spellcheck="false"></label>`;
  }
  if (spec.kind === "dropdown") {
    const current = schemaText(value);
    const choices = [...(spec.choices || [])];
    if (current && !choices.includes(current)) choices.unshift(current);
    const options = choices.map(choice =>
      `<option value="${esc(choice)}"${choice === current ? " selected" : ""}>${esc(choice)}</option>`
    ).join("");
    return `<label class="script-edit-row is-select">${label}<select data-script-field="${esc(key)}" data-kind="text">${options}</select></label>`;
  }
  if (spec.kind === "color") {
    return scriptColorFieldHtml(key, typeof value === "object" ? schemaText(value) : value, label);
  }
  if (spec.kind === "keybind") {
    const raw = typeof value === "string" || typeof value === "number" ? String(value) : "";
    return `<div class="script-edit-row is-keybind">${label}<div class="script-key-ctrl">
      <button type="button" class="script-key-btn" data-keybind="${esc(key)}">${esc(raw || "Set key")}</button>
      <input type="hidden" data-script-field="${esc(key)}" data-kind="keybind" value="${esc(raw)}">
    </div></div>`;
  }
  if (spec.kind === "keybindm") {
    const [bind, mode] = parseKeybindM(value);
    const shown = bind ? `${bind} · ${mode}` : "Set key";
    return `<div class="script-edit-row is-keybind">${label}<div class="script-key-ctrl">
      <button type="button" class="script-key-btn" data-keybindm="${esc(key)}">${esc(shown)}</button>
      <input type="hidden" data-script-field="${esc(key)}" data-kind="json" value="${esc(JSON.stringify([bind, mode]))}">
    </div></div>`;
  }
  if (spec.kind === "curves") {
    const allowed = curvesForSpec(spec);
    const id = resolveCurveId(value);
    const curve = SCRIPT_CURVE_MAP.get(id) || allowed[0];
    const choices = JSON.stringify((spec.choices || []).map(String));
    return `<div class="script-edit-row is-curve">${label}<button type="button" class="script-curve-btn" data-curve-open="${esc(key)}" data-curve-choices="${esc(choices)}">
      ${curveSvg(curve.at, true)}<span>${esc(curve.name)}</span>
    </button>
    <input type="hidden" data-script-field="${esc(key)}" data-kind="text" value="${esc(id)}"></div>`;
  }
  return null;
}

function inferredFieldHtml(key, value, label) {
  const kind = configFieldKind(value);
  if (kind === "bool") {
    return `<label class="setting-toggle">${label}<input type="checkbox" data-script-field="${esc(key)}" data-kind="bool"${value ? " checked" : ""}><i></i></label>`;
  }
  if (kind === "json") {
    let text = "";
    try { text = JSON.stringify(value, null, 2); } catch { text = String(value ?? ""); }
    return `<label class="script-edit-row is-json">${label}<textarea data-script-field="${esc(key)}" data-kind="json" spellcheck="false">${esc(text)}</textarea></label>`;
  }
  if (isScriptColorField(key, value)) return scriptColorFieldHtml(key, value, label);
  const raw = value == null ? "" : String(value);
  const input = kind === "int" || kind === "number"
    ? `<input type="number" step="any" data-script-field="${esc(key)}" data-kind="number" value="${esc(raw)}">`
    : `<input type="text" data-script-field="${esc(key)}" data-kind="text" value="${esc(raw)}" spellcheck="false">`;
  return `<label class="script-edit-row">${label}${input}</label>`;
}

function scriptEditorFieldHtml(key, value, item) {
  const label = `<span><strong>${esc(prettyConfigKey(key))}</strong><small>${esc(key)}</small></span>`;
  const hidden = Boolean(hiddenFieldsFor()[key]);
  const inner = schemaFieldHtml(key, value, fieldSpec(item, key), label) || inferredFieldHtml(key, value, label);
  return `<div class="script-edit-item${hidden ? " is-opt-hidden" : ""}" data-script-option="${esc(key)}">${inner}${scriptEditorHideBtn(key)}</div>`;
}

function scriptEditorTabsHtml(tabs, active) {
  if (!tabs.length) return "";
  return `<div class="script-edit-tabs" data-script-tabs>
    <div class="script-edit-tab-track" role="tablist">
      ${tabs.map(name => `<button type="button" role="tab" data-script-tab="${esc(name)}" class="${name === active ? "is-on" : ""}" aria-selected="${name === active}">${esc(prettyConfigKey(name))}</button>`).join("")}
    </div>
  </div>`;
}

function scriptEditorSectionHtml(name, rows, item) {
  const open = scriptEditorSectionsOpen.has(name);
  const fields = rows
    .filter(([key]) => !isSchemaBoneKind(fieldSpec(item, key)))
    .map(([key, value]) => scriptEditorFieldHtml(key, value, item))
    .join("");
  const hasBones = rows.some(([key]) => isSchemaBoneKind(fieldSpec(item, key)));
  return `<div class="script-edit-section${open ? " is-open" : ""}" data-script-section="${esc(name)}">
    <button type="button" class="script-edit-section-head" data-section-toggle="${esc(name)}" aria-expanded="${open ? "true" : "false"}">
      <span>${esc(prettyConfigKey(name))}</span>
      <svg viewBox="0 0 24 24"><path d="m7 9 5 5 5-5"/></svg>
    </button>
    <div class="script-edit-section-body">
      <div class="script-edit-section-inner">${hasBones ? boneEditorOpenHtml(name) : ""}${fields}</div>
    </div>
  </div>`;
}

function setScriptEditorTab(name) {
  const item = findConfigScript(scriptEditorKey);
  if (!item) return;
  const snap = editorDraft(item);
  if (!snap.ok) {
    showToast(snap.error);
    return;
  }
  scriptEditorTab = name;
  paintScriptEditor(snap.item, { markClean: false });
}

function scriptEditorFieldsHtml(rows, item) {
  const chunks = [];
  let index = 0;
  while (index < rows.length) {
    const [key, value] = rows[index];
    const section = fieldSpec(item, key)?.section;
    if (typeof section === "string" && section) {
      const group = [];
      while (index < rows.length) {
        const spec = fieldSpec(item, rows[index][0]);
        if (!spec || spec.section !== section) break;
        group.push(rows[index]);
        index += 1;
      }
      if (group.length) chunks.push(scriptEditorSectionHtml(section, group, item));
      continue;
    }
    chunks.push(scriptEditorFieldHtml(key, value, item));
    index += 1;
  }
  return chunks.join("");
}

function boneEditorOpenHtml(section = "") {
  return `<button type="button" class="script-bone-editor" data-bone-editor="${esc(section)}">Bone editor</button>`;
}

function editorDraft(item) {
  const parsed = collectScriptEditorValues();
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, item: { ...item, settings: { ...(item.settings || {}), ...parsed.values } } };
}

function openSchemaBoneEditor(section) {
  const item = findConfigScript(scriptEditorKey);
  if (!item) return;
  const snap = editorDraft(item);
  if (!snap.ok) {
    showToast(snap.error);
    return;
  }
  scriptEditorBonesOpen = true;
  scriptEditorBonesSection = section || "";
  if (scriptEditorBonesSection) scriptEditorSectionsOpen.add(scriptEditorBonesSection);
  paintScriptEditor(snap.item, { markClean: false });
}

function closeSchemaBoneEditor() {
  const item = findConfigScript(scriptEditorKey);
  if (!item) return;
  const snap = editorDraft(item);
  if (!snap.ok) {
    showToast(snap.error);
    return;
  }
  scriptEditorBonesOpen = false;
  scriptEditorBonesSection = "";
  paintScriptEditor(snap.item, { markClean: false });
}

function scriptEditorIntroHtml(name) {
  return `
    <div class="guide-intro">
      <p class="eyebrow">SCRIPT CONFIG</p>
      <h3>${esc(name)}</h3>
      <p>${scriptAutoSaveOn()
        ? "Change the values below. Auto save pushes each edit to Omega."
        : "Change the values below. Reset restores the first saved copy and pushes it to Omega."}</p>
      <label class="setting-toggle script-show-hidden">
        <span><strong>Show hidden</strong><small>Reveal options you hid from this list</small></span>
        <input type="checkbox" id="scriptShowHidden"${scriptShowHidden ? " checked" : ""}>
        <i></i>
      </label>
    </div>`;
}

function paintScriptEditor(item, { markClean = true } = {}) {
  closeScriptPops();
  cancelKeybindCapture();
  const keepBoneOption = (isCustomBonesScript(item) || schemaBoneKeys(item).length)
    ? bonePicker.option
    : "";
  closeBonePicker();
  bonePicker.option = keepBoneOption;
  const title = $("#scriptEditorTitle");
  const body = $("#scriptEditorBody");
  const overlay = $("#scriptEditor");
  const name = scriptLabel(item?.name) || "Script";
  if (title) title.textContent = name;
  syncScriptEditorChrome();
  if (!body) return;
  const rows = scriptSettings(item);
  if (!rows.length) {
    overlay?.classList.remove("is-bones", "is-mixed");
    body.innerHTML = `<p class="guide-empty">This script has no config fields.</p>`;
    if (markClean) markScriptEditorClean();
    return;
  }
  if (isCustomBonesScript(item) && boneStudioOptions(item).length) {
    overlay?.classList.add("is-bones");
    overlay?.classList.remove("is-mixed");
    body.innerHTML = boneStudioHtml(item);
    initBoneStudio(item);
    if (markClean) markScriptEditorClean();
    return;
  }
  const tabs = scriptEditorTabs(item);
  const tab = activeScriptEditorTab(item);
  scriptEditorTab = tab;
  const boneKeys = schemaBoneKeys(item);
  const topBoneKeys = schemaBoneKeys(item, "").filter(key => {
    const fieldTab = schemaTabName(fieldSpec(item, key));
    return !fieldTab || fieldTab === tab;
  });
  const fieldRows = rows.filter(([key]) => {
    const spec = fieldSpec(item, key);
    const fieldTab = schemaTabName(spec);
    if (tabs.length && fieldTab && fieldTab !== tab) return false;
    return !isSchemaBoneKind(spec) || schemaBoneSection(spec);
  });
  const renderedKeys = new Set(fieldRows
    .filter(([key]) => !isSchemaBoneKind(fieldSpec(item, key)))
    .map(([key]) => key));
  if (boneKeys.length && scriptEditorBonesOpen) {
    const listKeys = schemaBoneKeys(item, scriptEditorBonesSection).filter(key => {
      const fieldTab = schemaTabName(fieldSpec(item, key));
      return !fieldTab || fieldTab === tab;
    });
    overlay?.classList.add("is-bones");
    overlay?.classList.remove("is-mixed");
    body.innerHTML = boneStudioHtml(item, { schema: true, listKeys, extraStore: schemaOffscreenFieldHtml(item, new Set()) });
    initBoneStudio(item);
    if (markClean) markScriptEditorClean();
    return;
  }
  overlay?.classList.remove("is-bones", "is-mixed");
  body.innerHTML = `
    ${scriptEditorIntroHtml(name)}
    ${scriptEditorTabsHtml(tabs, tab)}
    ${topBoneKeys.length ? boneEditorOpenHtml("") : ""}
    <div class="script-edit-fields">${scriptEditorFieldsHtml(fieldRows, item)}</div>
    <p class="guide-empty" id="scriptHiddenEmpty" hidden>All options are hidden. Turn on Show hidden to bring them back.</p>
    <div class="bone-studio-store">${schemaBoneStudioHiddenHtml(item, [])}${schemaOffscreenFieldHtml(item, renderedKeys)}</div>`;
  enhanceScriptEditorWidgets();
  applyScriptFieldVisibility();
  if (markClean) markScriptEditorClean();
}

function markScriptEditorClean() {
  const parsed = collectScriptEditorValues();
  scriptEditorClean = parsed.ok ? JSON.stringify(parsed.values) : "";
}

function scriptEditorIsDirty() {
  if (!scriptEditorKey || !$("#scriptEditor")?.classList.contains("open")) return false;
  const parsed = collectScriptEditorValues();
  if (!parsed.ok) return true;
  return JSON.stringify(parsed.values) !== scriptEditorClean;
}

function closeScriptEditor() {
  closeScriptPops();
  cancelKeybindCapture();
  closeBonePicker();
  const overlay = $("#scriptEditor");
  if (!overlay) return;
  clearTimeout(scriptAutoSaveTimer);
  scriptAutoSaveTimer = 0;
  overlay.classList.remove("open");
  overlay.hidden = true;
  scriptEditorKey = "";
  scriptEditorClean = "";
  scriptEditorBonesOpen = false;
  scriptEditorBonesSection = "";
  scriptEditorTab = "";
  scriptEditorSectionsOpen.clear();
  scriptShowHidden = false;
  document.body.classList.remove("script-editor-open");
}

function requestCloseScriptEditor() {
  if (scriptAutoSaveOn()) {
    clearTimeout(scriptAutoSaveTimer);
    scriptAutoSaveTimer = 0;
    snapshotScriptEditorSave();
    closeScriptEditor();
    return;
  }
  if (scriptEditorSaving) return;
  if (!scriptEditorIsDirty()) {
    closeScriptEditor();
    return;
  }
  confirmUnsavedScript().then(choice => {
    if (choice === "discard") {
      closeScriptEditor();
      return;
    }
    if (choice !== "save") return;
    const parsed = collectScriptEditorValues();
    if (!parsed.ok) {
      showToast(parsed.error);
      return;
    }
    saveScriptEditorValues(parsed.values, { closeAfter: true });
  });
}

function scriptBaselineFor(key) {
  const match = String(key || "").trim();
  const stored = settings.scriptBaselines?.[match];
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  return cloneConfigSettings(stored);
}

function ensureScriptBaseline(item) {
  const key = scriptMergeKey(item);
  if (!key || key === "name:") return;
  const map = normalizeScriptBaselines(settings.scriptBaselines);
  if (!map[key]) {
    map[key] = cloneConfigSettings(item.settings);
    settings.scriptBaselines = map;
    saveSettings();
    return;
  }
  settings.scriptBaselines = map;
}

function openScriptEditor(rawKey) {
  const item = findConfigScript(rawKey);
  if (!item || !scriptSettings(item).length) {
    showToast("This script has no config to edit");
    return;
  }
  scriptEditorKey = scriptMergeKey(item);
  scriptEditorBonesOpen = false;
  scriptEditorBonesSection = "";
  scriptEditorTab = "";
  ensureScriptBaseline(item);
  paintScriptEditor(item);
  const overlay = $("#scriptEditor");
  if (!overlay) return;
  overlay.hidden = false;
  document.body.classList.add("script-editor-open");
  syncScriptEditorChrome();
  requestAnimationFrame(() => overlay.classList.add("open"));
}

function collectScriptEditorValues() {
  const out = {};
  for (const el of $$("#scriptEditorBody [data-script-field]")) {
    const key = el.dataset.scriptField;
    const kind = el.dataset.kind;
    if (!key) continue;
    if (kind === "bool") {
      out[key] = el.checked;
      continue;
    }
    if (kind === "int") {
      const raw = String(el.value ?? "").trim();
      if (raw === "" && el.dataset.boneMode === "single") {
        out[key] = 0;
        continue;
      }
      if (raw === "") return { ok: false, error: `${prettyConfigKey(key)} needs a whole number` };
      const n = Number(raw);
      if (!Number.isInteger(n)) return { ok: false, error: `${prettyConfigKey(key)} needs a whole number` };
      out[key] = n;
      continue;
    }
    if (kind === "number") {
      const raw = String(el.value ?? "").trim();
      if (raw === "") return { ok: false, error: `${prettyConfigKey(key)} needs a number` };
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: `${prettyConfigKey(key)} needs a number` };
      out[key] = n;
      continue;
    }
    if (kind === "slider") {
      const integer = el.dataset.sliderInt === "1";
      const n = snapSliderValue(Number(el.value), Number(el.min), Number(el.max), Number(el.step), integer);
      if (!Number.isFinite(n)) return { ok: false, error: `${prettyConfigKey(key)} needs a number` };
      out[key] = n;
      continue;
    }
    if (kind === "json") {
      try {
        out[key] = JSON.parse(el.value);
      } catch {
        return { ok: false, error: `${prettyConfigKey(key)} is not valid JSON` };
      }
      continue;
    }
    out[key] = el.value;
  }
  return { ok: true, values: out };
}

function saveScriptEditorValues(values, { toast = "Saved to Omega", closeAfter = false, silent = false } = {}) {
  const key = scriptEditorKey;
  if (!key) return Promise.resolve(false);
  enqueueScriptConfig(scriptSaveJob(values, key));
  return drainScriptConfig().then(ok => {
    if (!ok) return false;
    if (closeAfter) closeScriptEditor();
    if (toast) showToast(toast);
    return true;
  });
}

async function sendScriptConfig(job) {
  const api = window.pywebview?.api;
  if (!api?.set_script_config) {
    showToast("Open OmegaDash to save script config");
    return false;
  }
  scriptEditorSaving = true;
  try {
    const result = await Promise.resolve(api.set_script_config(JSON.stringify({
      key: job.key,
      id: job.id ?? null,
      name: job.name || "",
      settings: job.settings
    })));
    if (!result?.ok) {
      showToast(result?.error || "Could not save config");
      return false;
    }
    if (result.data) ingestMemberConfig(result.data);
    if (scriptEditorKey === job.key && $("#scriptEditor")?.classList.contains("open")) {
      scriptEditorClean = JSON.stringify(job.settings);
    }
    return true;
  } catch {
    showToast("Could not save config");
    return false;
  } finally {
    scriptEditorSaving = false;
    const saveBtn = $("#scriptEditorSave");
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save";
    }
  }
}

function onScriptEditorSave() {
  if (!scriptEditorKey) return;
  const parsed = collectScriptEditorValues();
  if (!parsed.ok) {
    showToast(parsed.error);
    return;
  }
  const btn = $("#scriptEditorSave");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Saving…";
  }
  saveScriptEditorValues(parsed.values);
}

async function onScriptEditorReset() {
  if (!scriptEditorKey) return;
  clearTimeout(scriptAutoSaveTimer);
  scriptAutoSaveTimer = 0;
  const item = findConfigScript(scriptEditorKey);
  if (!item) {
    showToast("This script is no longer loaded");
    return;
  }
  const baseline = scriptBaselineFor(scriptEditorKey);
  if (!baseline) {
    ensureScriptBaseline(item);
    paintScriptEditor(item, { markClean: false });
  } else {
    paintScriptEditor({ ...item, settings: { ...(item.settings || {}), ...baseline } }, { markClean: false });
  }
  const parsed = collectScriptEditorValues();
  if (!parsed.ok) {
    showToast(parsed.error);
    return;
  }
  await saveScriptEditorValues(parsed.values, { toast: "Reset saved to Omega" });
}

const keybindCapture = { field: null, btn: null, skipBtnClick: false };

const KEYS_LUA = {
  0: "MOUSE_LEFT",
  1: "MOUSE_MIDDLE",
  2: "MOUSE_RIGHT",
  3: "MOUSE_XBUTTON1",
  4: "MOUSE_XBUTTON2",
  KeyA: "A", KeyB: "B", KeyC: "C", KeyD: "D", KeyE: "E", KeyF: "F", KeyG: "G",
  KeyH: "H", KeyI: "I", KeyJ: "J", KeyK: "K", KeyL: "L", KeyM: "M", KeyN: "N",
  KeyO: "O", KeyP: "P", KeyQ: "Q", KeyR: "R", KeyS: "S", KeyT: "T", KeyU: "U",
  KeyV: "V", KeyW: "W", KeyX: "X", KeyY: "Y", KeyZ: "Z",
  Digit1: "1", Digit2: "2", Digit3: "3", Digit4: "4", Digit5: "5",
  Digit6: "6", Digit7: "7", Digit8: "8", Digit9: "9", Digit0: "0",
  Enter: "ENTER", NumpadEnter: "NUMPAD_ENTER", Escape: "ESC",
  Backspace: "BACKSPACE", Tab: "TAB", Space: "SPACE",
  Minus: "MINUS", Equal: "EQUALS",
  BracketLeft: "LEFT_BRACKET", BracketRight: "RIGHT_BRACKET", Backslash: "BACKSLASH",
  Semicolon: "SEMICOLON", Quote: "APOSTROPHE", Backquote: "GRAVE",
  Comma: "COMMA", Period: "PERIOD", Slash: "SLASH", CapsLock: "CAPS_LOCK",
  F1: "F1", F2: "F2", F3: "F3", F4: "F4", F5: "F5", F6: "F6",
  F7: "F7", F8: "F8", F9: "F9", F10: "F10", F11: "F11", F12: "F12",
  Insert: "INSERT", Home: "HOME", PageUp: "PAGE_UP",
  Delete: "DELETE", End: "END", PageDown: "PAGE_DOWN",
  ArrowRight: "RIGHT", ArrowLeft: "LEFT", ArrowDown: "DOWN", ArrowUp: "UP",
  NumLock: "NUM_LOCK",
  NumpadDivide: "NUMPAD_DIVIDE", NumpadMultiply: "NUMPAD_MULTIPLY",
  NumpadSubtract: "NUMPAD_MINUS", NumpadAdd: "NUMPAD_PLUS",
  Numpad1: "NUMPAD_1", Numpad2: "NUMPAD_2", Numpad3: "NUMPAD_3",
  Numpad4: "NUMPAD_4", Numpad5: "NUMPAD_5", Numpad6: "NUMPAD_6",
  Numpad7: "NUMPAD_7", Numpad8: "NUMPAD_8", Numpad9: "NUMPAD_9",
  Numpad0: "NUMPAD_0", NumpadDecimal: "NUMPAD_PERIOD",
  ContextMenu: "CONTEXT_MENU",
  ShiftLeft: "SHIFT", ShiftRight: "SHIFT_RIGHT",
  ControlLeft: "CTRL", ControlRight: "CTRL_RIGHT",
  AltLeft: "ALT", AltRight: "ALT_RIGHT",
  MetaLeft: "META", MetaRight: "META_RIGHT"
};

function scriptKeyName(event) {
  if (event.type === "keydown") {
    if (event.key === "Escape") return "";
    return KEYS_LUA[event.code] || "";
  }
  return KEYS_LUA[event.button] || "";
}

function cancelKeybindCapture() {
  const btn = keybindCapture.btn;
  const field = keybindCapture.field;
  if (btn) {
    btn.classList.remove("is-listening");
    btn.textContent = field?.value || "Set key";
  }
  keybindCapture.field = null;
  keybindCapture.btn = null;
}

function finishKeybindCapture(name) {
  const field = keybindCapture.field;
  const btn = keybindCapture.btn;
  keybindCapture.field = null;
  keybindCapture.btn = null;
  if (btn) btn.classList.remove("is-listening");
  if (!field || !btn || !name) {
    if (btn) btn.textContent = field?.value || "Set key";
    return;
  }
  field.value = name;
  btn.textContent = name;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

function startKeybindCapture(btn) {
  const field = btn.closest(".script-edit-item")?.querySelector("[data-script-field][data-kind=keybind]");
  if (!field) return;
  if (keybindCapture.btn === btn) {
    cancelKeybindCapture();
    return;
  }
  cancelKeybindCapture();
  keybindCapture.field = field;
  keybindCapture.btn = btn;
  btn.classList.add("is-listening");
  btn.textContent = "Press a key…";
}

function bindKeybindCapture() {
  if (bindKeybindCapture.bound) return;
  bindKeybindCapture.bound = true;
  document.addEventListener("keydown", event => {
    if (keybindM.open) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (keybindM.listening) {
          keybindM.listening = false;
          syncKeybindMChrome();
        } else {
          closeKeybindM();
        }
        return;
      }
      if (!keybindM.listening) return;
      event.preventDefault();
      event.stopPropagation();
      const name = scriptKeyName(event);
      if (name) {
        const [, mode] = parseKeybindM(keybindM.field?.value);
        writeKeybindM(name, mode);
      }
      return;
    }
    if (!keybindCapture.field) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      cancelKeybindCapture();
      return;
    }
    const name = scriptKeyName(event);
    if (name) finishKeybindCapture(name);
  }, true);
  document.addEventListener("pointerdown", event => {
    if (keybindM.open) {
      if (event.target.closest("#keybindMMode") || event.target.closest(".ui-select") || event.target.closest(".ui-select-menu")) return;
      if (!keybindM.listening) return;
      if (event.target.closest("#scriptKeybindM")) {
        const name = scriptKeyName(event);
        if (name) {
          event.preventDefault();
          event.stopPropagation();
          const [, mode] = parseKeybindM(keybindM.field?.value);
          writeKeybindM(name, mode);
          if (event.target.closest("#keybindMKey")) keybindM.skipKeyClick = true;
        }
        return;
      }
      keybindM.listening = false;
      syncKeybindMChrome();
      return;
    }
    if (!keybindCapture.field) return;
    const onSelf = event.target.closest("[data-keybind]") === keybindCapture.btn;
    const name = scriptKeyName(event);
    if (!name) return;
    event.preventDefault();
    event.stopPropagation();
    if (onSelf) keybindCapture.skipBtnClick = true;
    finishKeybindCapture(name);
  }, true);
  document.addEventListener("contextmenu", event => {
    if (keybindM.open || keybindCapture.field) event.preventDefault();
  }, true);
}

const keybindM = { open: false, field: null, btn: null, listening: false };
const curvePop = { open: false, field: null, btn: null, allowed: null };
const multiPop = { open: false, field: null, btn: null };

function closeKeybindM() {
  const root = $("#scriptKeybindM");
  const field = keybindM.field;
  const btn = keybindM.btn;
  keybindM.listening = false;
  if (btn && field) {
    const [bind, mode] = parseKeybindM(field.value);
    btn.textContent = bind ? `${bind} · ${mode}` : "Set key";
    btn.classList.remove("is-listening");
  }
  keybindM.open = false;
  keybindM.field = null;
  keybindM.btn = null;
  if (root) {
    root.hidden = true;
    root.classList.remove("open");
  }
  $("#keybindMKey")?.classList.remove("is-listening");
  $$("[data-keybindm]").forEach(el => el.classList.remove("is-listening"));
}

function closeCurvePop() {
  const root = $("#scriptCurvePop");
  curvePop.open = false;
  curvePop.field = null;
  curvePop.btn = null;
  curvePop.allowed = null;
  if (root) {
    root.hidden = true;
    root.classList.remove("open");
  }
}

function closeMultiMenu() {
  const menu = $("#scriptMultiMenu");
  multiPop.open = false;
  multiPop.field = null;
  multiPop.btn = null;
  if (menu) {
    menu.hidden = true;
    menu.innerHTML = "";
  }
}

function closeScriptPops() {
  closeScriptColorPicker();
  closeKeybindM();
  closeCurvePop();
  closeMultiMenu();
}

function syncKeybindMChrome() {
  if (!keybindM.field) return;
  const [bind, mode] = parseKeybindM(keybindM.field.value);
  const keyBtn = $("#keybindMKey");
  const modeSel = $("#keybindMMode");
  const label = keybindM.listening ? "Press a key…" : (bind || "Set key");
  if (keyBtn) {
    keyBtn.textContent = label;
    keyBtn.classList.toggle("is-listening", keybindM.listening);
  }
  if (modeSel) {
    modeSel.value = mode;
    syncUiSelect(modeSel);
  }
  if (keybindM.btn) {
    keybindM.btn.textContent = keybindM.listening ? "Press a key…" : (bind ? `${bind} · ${mode}` : "Set key");
    keybindM.btn.classList.toggle("is-listening", keybindM.listening);
  }
}

function writeKeybindM(bind, mode) {
  if (!keybindM.field) return;
  keybindM.listening = false;
  keybindM.field.value = JSON.stringify([bind, mode === "hold" ? "hold" : "toggle"]);
  syncKeybindMChrome();
  fireScriptField(keybindM.field);
}

function startKeybindMListen() {
  if (!keybindM.open || keybindM.listening) return;
  keybindM.listening = true;
  syncKeybindMChrome();
}

function openKeybindM(btn) {
  const field = btn.closest(".script-edit-item")?.querySelector("[data-script-field]");
  const root = $("#scriptKeybindM");
  if (!field || !root) return;
  closeScriptPops();
  cancelKeybindCapture();
  keybindM.open = true;
  keybindM.listening = true;
  keybindM.field = field;
  keybindM.btn = btn;
  root.hidden = false;
  enhanceSelect($("#keybindMMode"));
  syncKeybindMChrome();
  requestAnimationFrame(() => {
    placeScriptPop(root, btn);
    root.classList.add("open");
  });
}

function paintCurveGrid(active, list = SCRIPT_CURVES) {
  const grid = $("#scriptCurveGrid");
  if (!grid) return;
  grid.innerHTML = list.map(curve => `
    <button type="button" class="script-curve-card${curve.id === active ? " is-on" : ""}" data-curve-id="${esc(curve.id)}">
      ${curveSvg(curve.at, curve.id === active)}
      <span>${esc(curve.name)}</span>
    </button>`).join("");
}

function openCurvePop(btn) {
  const field = btn.closest(".script-edit-item")?.querySelector("[data-script-field]");
  const root = $("#scriptCurvePop");
  if (!field || !root) return;
  closeScriptPops();
  const allowed = parseCurveChoices(btn);
  curvePop.open = true;
  curvePop.field = field;
  curvePop.btn = btn;
  curvePop.allowed = allowed;
  paintCurveGrid(resolveCurveId(field.value), allowed);
  root.hidden = false;
  requestAnimationFrame(() => {
    placeScriptPop(root, btn);
    root.classList.add("open");
  });
}

function applyCurve(id) {
  const allowed = curvePop.allowed || SCRIPT_CURVES;
  const curve = allowed.find(item => item.id === id);
  if (!curve || !curvePop.field) return;
  curvePop.field.value = curve.id;
  if (curvePop.btn) curvePop.btn.innerHTML = `${curveSvg(curve.at, true)}<span>${esc(curve.name)}</span>`;
  fireScriptField(curvePop.field);
  paintCurveGrid(curve.id, allowed);
}

function openMultiMenu(btn) {
  const field = btn.closest(".script-multi")?.querySelector("[data-script-field]");
  const menu = $("#scriptMultiMenu");
  if (!field || !menu) return;
  if (multiPop.open && multiPop.btn === btn) {
    closeMultiMenu();
    return;
  }
  closeScriptPops();
  let choices = [];
  try { choices = JSON.parse(btn.dataset.choices || "[]"); } catch { choices = []; }
  const picked = new Set(parseChoiceList(field.value));
  multiPop.open = true;
  multiPop.field = field;
  multiPop.btn = btn;
  menu.innerHTML = choices.map(choice => {
    const on = picked.has(choice);
    return `<button type="button" class="${on ? "is-active" : ""}" data-multi-choice="${esc(choice)}" aria-pressed="${on}">${esc(choice)}</button>`;
  }).join("") || `<p class="script-pop-empty">No options</p>`;
  menu.hidden = false;
  document.body.appendChild(menu);
  const wrap = { _btn: btn, _menu: menu };
  placeUiSelectMenu(wrap);
}

function toggleMultiChoice(choice) {
  if (!multiPop.field) return;
  const next = parseChoiceList(multiPop.field.value);
  const i = next.indexOf(choice);
  if (i >= 0) next.splice(i, 1);
  else next.push(choice);
  multiPop.field.value = JSON.stringify(next);
  if (multiPop.btn) {
    const label = multiPop.btn.querySelector("span");
    if (label) label.textContent = next.length ? next.join(", ") : "None";
  }
  $$("#scriptMultiMenu [data-multi-choice]").forEach(el => {
    const on = next.includes(el.dataset.multiChoice);
    el.classList.toggle("is-active", on);
    el.setAttribute("aria-pressed", String(on));
  });
  fireScriptField(multiPop.field);
}

function bindScriptPops() {
  if (bindScriptPops.bound) return;
  bindScriptPops.bound = true;
  enhanceSelect($("#keybindMMode"));
  $("#keybindMKey")?.addEventListener("click", event => {
    event.preventDefault();
    if (keybindM.skipKeyClick) {
      keybindM.skipKeyClick = false;
      return;
    }
    startKeybindMListen();
  });
  $("#keybindMMode")?.addEventListener("change", () => {
    if (!keybindM.field) return;
    const [bind] = parseKeybindM(keybindM.field.value);
    writeKeybindM(bind, $("#keybindMMode").value);
  });
  $("#scriptCurveGrid")?.addEventListener("click", event => {
    const card = event.target.closest("[data-curve-id]");
    if (!card) return;
    event.preventDefault();
    applyCurve(card.dataset.curveId);
  });
  $("#scriptMultiMenu")?.addEventListener("click", event => {
    const item = event.target.closest("[data-multi-choice]");
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    toggleMultiChoice(item.dataset.multiChoice);
  });
  document.addEventListener("mousedown", event => {
    if (keybindM.open && !event.target.closest("#scriptKeybindM") && !event.target.closest("[data-keybindm]")) {
      closeKeybindM();
    }
    if (curvePop.open && !event.target.closest("#scriptCurvePop") && !event.target.closest("[data-curve-open]")) {
      closeCurvePop();
    }
    if (multiPop.open && !event.target.closest("#scriptMultiMenu") && !event.target.closest("[data-multi-open]")) {
      closeMultiMenu();
    }
  });
}

function bindScriptEditor() {
  bindKeybindCapture();
  bindScriptPops();
  $("#scriptEditorBack")?.addEventListener("click", () => {
    if (scriptEditorBonesOpen) {
      closeSchemaBoneEditor();
      return;
    }
    requestCloseScriptEditor();
  });
  $("#scriptEditorClose")?.addEventListener("click", () => requestCloseScriptEditor());
  $("#scriptEditorReset")?.addEventListener("click", onScriptEditorReset);
  $("#scriptEditorSave")?.addEventListener("click", onScriptEditorSave);
  $("#scriptEditor")?.addEventListener("click", event => {
    if (event.target.id !== "scriptEditor") return;
    if (scriptEditorBonesOpen) {
      closeSchemaBoneEditor();
      return;
    }
    requestCloseScriptEditor();
  });
  $("#scriptEditorBody")?.addEventListener("click", event => {
    const tabBtn = event.target.closest("[data-script-tab]");
    if (tabBtn) {
      event.preventDefault();
      const name = tabBtn.dataset.scriptTab;
      if (name && name !== scriptEditorTab) setScriptEditorTab(name);
      return;
    }
    const sectionBtn = event.target.closest("[data-section-toggle]");
    if (sectionBtn) {
      event.preventDefault();
      const name = sectionBtn.dataset.sectionToggle;
      const wrap = sectionBtn.closest(".script-edit-section");
      if (!name || !wrap) return;
      const open = !scriptEditorSectionsOpen.has(name);
      if (open) scriptEditorSectionsOpen.add(name);
      else scriptEditorSectionsOpen.delete(name);
      wrap.classList.toggle("is-open", open);
      sectionBtn.setAttribute("aria-expanded", String(open));
      return;
    }
    const boneOpen = event.target.closest("[data-bone-editor]");
    if (boneOpen) {
      event.preventDefault();
      openSchemaBoneEditor(boneOpen.dataset.boneEditor);
      return;
    }
    const optionBtn = event.target.closest("[data-bone-option]");
    if (optionBtn) {
      event.preventDefault();
      selectBoneStudioOption(optionBtn.dataset.boneOption);
      return;
    }
    const dot = event.target.closest("#bonePickDots [data-bone-id]");
    if (dot) {
      event.preventDefault();
      toggleBonePick(dot.dataset.boneId);
      return;
    }
    const keyBtn = event.target.closest("[data-keybind]");
    if (keyBtn) {
      event.preventDefault();
      if (keybindCapture.skipBtnClick) {
        keybindCapture.skipBtnClick = false;
        return;
      }
      startKeybindCapture(keyBtn);
      return;
    }
    const keyM = event.target.closest("[data-keybindm]");
    if (keyM) {
      event.preventDefault();
      openKeybindM(keyM);
      return;
    }
    const curveBtn = event.target.closest("[data-curve-open]");
    if (curveBtn) {
      event.preventDefault();
      openCurvePop(curveBtn);
      return;
    }
    const multiBtn = event.target.closest("[data-multi-open]");
    if (multiBtn) {
      event.preventDefault();
      openMultiMenu(multiBtn);
      return;
    }
    const swatch = event.target.closest("[data-color-open]");
    if (swatch) {
      event.preventDefault();
      event.stopPropagation();
      openScriptColorPicker(swatch);
      return;
    }
    const btn = event.target.closest("[data-hide-field]");
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    const field = btn.dataset.hideField;
    if (!field) return;
    setScriptFieldHidden(field, !hiddenFieldsFor()[field]);
  });
  $("#scriptEditorBody")?.addEventListener("input", event => {
    const rangeRoot = event.target.closest("[data-script-range]");
    if (rangeRoot && event.target.matches("[data-range-low], [data-range-high]")) {
      rangeRoot.dataset.rangeDrag = event.target.hasAttribute("data-range-low") ? "low" : "high";
      syncScriptRange(rangeRoot);
      if (scriptAutoSaveOn()) scheduleScriptAutoSave();
      return;
    }
    const el = event.target.closest("[data-script-field]");
    if (el?.dataset.kind === "slider") syncScriptSliderOut(el);
    if (el?.dataset.kind === "color") {
      const parsed = parseScriptColor(el.value);
      if (parsed) rememberColorFormat(el, parsed);
      syncColorSwatch(el);
      if (!colorPicker.writing && colorPicker.open && colorPicker.field === el && parsed) {
        const hsv = rgbToHsv(parsed.r, parsed.g, parsed.b);
        if (hsv.s > 0.01) colorPicker.h = hsv.h;
        colorPicker.s = hsv.s;
        colorPicker.v = hsv.v;
        colorPicker.a = parsed.a;
        paintColorPicker();
      }
    }
    if (!el || el.dataset.kind === "bool" || !scriptAutoSaveOn()) return;
    scheduleScriptAutoSave();
  });
  $("#scriptEditorBody")?.addEventListener("change", event => {
    if (event.target.id === "scriptShowHidden") {
      scriptShowHidden = event.target.checked;
      applyScriptFieldVisibility();
      return;
    }
    const rangeRoot = event.target.closest("[data-script-range]");
    if (rangeRoot && event.target.matches("[data-range-low], [data-range-high]")) {
      if (scriptAutoSaveOn()) scheduleScriptAutoSave({ immediate: true });
      return;
    }
    if (!event.target.closest("[data-script-field]") || !scriptAutoSaveOn()) return;
    scheduleScriptAutoSave({ immediate: true });
  });
}

function cloudInfoCard(item, options = {}) {
  const { toggle = false, ids, expandable = false, hideToggle = false, editable = false, details = true, showId = false } = options;
  const id = asCloudId(item.id);
  const idLabel = showId && id != null ? `<span class="config-lib-id">#${esc(id)}</span>` : "";
  let switchHtml = "";
  if (toggle && id != null) {
    const enabled = cloudIsEnabled(item, ids);
    const busy = cloudToggleBusy.has(id);
    switchHtml = `<button type="button" class="cloud-switch${enabled ? " is-on" : ""}" data-cloud-toggle="${esc(id)}" ${busy ? "disabled" : ""} aria-pressed="${enabled ? "true" : "false"}" aria-label="${enabled ? "Disable" : "Enable"} ${esc(scriptLabel(item.name) || "script")}"><i></i></button>`;
  }
  const settings = expandable ? scriptSettings(item) : [];
  const openable = settings.length > 0;
  const mergeKey = scriptMergeKey(item);
  let editHtml = "";
  if (editable && openable && mergeKey && mergeKey !== "name:") {
    editHtml = `<button type="button" class="config-edit config-badge off" data-edit-script="${esc(mergeKey)}">Edit</button>`;
  }
  let hideHtml = "";
  if (hideToggle && mergeKey && mergeKey !== "name:") {
    const hidden = isScriptHidden(item);
    const label = scriptLabel(item.name) || item.name || "script";
    hideHtml = `<button type="button" class="config-hide" data-hide-script="${esc(mergeKey)}" aria-pressed="${hidden ? "true" : "false"}" title="${hidden ? "Show this script" : "Hide this script"}" aria-label="${hidden ? "Show" : "Hide"} ${esc(label)}">${hideControlIcon()}</button>`;
  }
  const waiting = Boolean(expandable && !openable && pendingConfig.has(asCloudId(item.id)));
  const chevron = openable
    ? `<svg class="chevron" viewBox="0 0 24 24"><path d="m7 9 5 5 5-5"/></svg>`
    : "";
  const href = item.forums
    ? `<a href="${esc(item.forums)}" target="_blank" rel="noreferrer">Forum</a>`
    : "";
  const author = toggle || !details ? "" : cloudAuthorLine(item);
  const notesText = String(item.update_notes || "").trim();
  const changelog = notesText || toggle
    ? `<button type="button" class="config-lib-link" data-changelog="${esc(mergeKey)}">Changelog</button>`
    : "";
  const notes = details && notesText ? `<small>${esc(notesText)}</small>` : "";
  const linkParts = [href, changelog].filter(Boolean);
  const links = linkParts.length
    ? `<div class="config-lib-links">${linkParts.join('<span class="config-lib-sep">/</span>')}</div>`
    : "";
  const waitNote = waiting ? `<em>Checking for config…</em>` : "";
  const rows = settings.map(([key, value]) =>
    `<span>${esc(prettyConfigKey(key))}</span><strong>${esc(formatConfigValue(value))}</strong>`
  ).join("");
  const key = esc(mergeKey);
  return `<article class="config-item${openable ? " can-expand" : ""}"${openable ? " data-config-expand" : ""} data-config-key="${key}">
    <div class="config-lib">
      <strong>${esc(scriptLabel(item.name) || item.name)}</strong>
      <div class="config-lib-meta">${cloudUsersBadge(item)}${switchHtml}${editHtml}${hideHtml}${idLabel}${chevron}</div>
      ${links}
      ${author ? `<em>${esc(author)}</em>` : ""}
      ${waitNote}
      ${notes}
    </div>
    ${openable ? `<div class="config-settings">${rows}</div>` : ""}
  </article>`;
}

function paintConfigMeta() {
  const meta = $("#configMeta");
  if (!meta) return;
  const scripts = memberConfig.scripts || [];
  const libs = memberConfig.libs || [];
  const tab = configSubTab();
  if (tab === "cloud") {
    if (cloudCatalog.loading) {
      meta.textContent = "Loading cloud scripts…";
      return;
    }
    if (cloudCatalog.error && !cloudCatalog.loaded) {
      meta.textContent = cloudCatalog.error;
      return;
    }
    const shown = filteredCloudScripts().length;
    const total = cloudCatalog.scripts.length;
    const on = (cloudCatalog.scripts || []).filter(item => cloudIsEnabled(item)).length;
    const count = shown === total
      ? `${total} cloud scripts`
      : `${shown} of ${total} cloud scripts`;
    meta.textContent = on ? `${count} · ${on} enabled` : count;
    return;
  }
  if (!scripts.length && !libs.length) {
    meta.textContent = window.pywebview?.api?.get_member
      ? "No configuration loaded yet."
      : "Open OmegaDash with a Constelia key to load this.";
    return;
  }
  if (tab === "libs") {
    meta.textContent = `${libs.length} librar${libs.length === 1 ? "y" : "ies"} enabled`;
    return;
  }
  const visible = visibleScripts();
  const hidden = hiddenScriptsList();
  if (tab === "hidden") {
    meta.textContent = `${hidden.length} hidden script${hidden.length === 1 ? "" : "s"}`;
    return;
  }
  const configured = visible.filter(item => scriptSettings(item).length).length;
  let text = configured && configured !== visible.length
    ? `${visible.length} scripts · ${configured} with config`
    : `${visible.length} script${visible.length === 1 ? "" : "s"}`;
  if (hidden.length) text += ` · ${hidden.length} hidden`;
  meta.textContent = text;
}

function paintConfigScripts() {
  const root = $("#configScripts");
  if (!root) return;
  const all = memberConfig.scripts || [];
  const scripts = visibleScripts();
  if (!all.length) {
    root.innerHTML = `<div class="config-empty">No scripts enabled.</div>`;
    return;
  }
  if (!scripts.length) {
    root.innerHTML = `<div class="config-empty">All enabled scripts are hidden.</div>`;
    return;
  }
  root.innerHTML = scripts.map(item => cloudInfoCard(item, { expandable: true, hideToggle: true, editable: true, details: false })).join("");
}

function paintConfigHidden() {
  const root = $("#configHidden");
  if (!root) return;
  const scripts = hiddenScriptsList();
  if (!scripts.length) {
    root.innerHTML = `<div class="config-empty">No hidden scripts.</div>`;
    return;
  }
  root.innerHTML = scripts.map(item => cloudInfoCard(item, { expandable: true, hideToggle: true, editable: true, details: false })).join("");
}

function paintConfigLibs() {
  const root = $("#configLibs");
  if (!root) return;
  const libs = memberConfig.libs || [];
  if (!libs.length) {
    root.innerHTML = `<div class="config-empty">No libraries enabled on this account.</div>`;
    return;
  }
  root.innerHTML = libs.map(item => cloudInfoCard(item, { expandable: true, details: false })).join("");
}

let cloudCatalog = { scripts: [], loaded: false, loading: false, error: "" };
const cloudOpenGroups = new Set();
const cloudToggleBusy = new Set();

function configSubTab() {
  return $("#configMode .active")?.dataset.configTab || "scripts";
}

function fillCloudCategories() {
  const select = $("#cloudCategory");
  if (!select) return;
  const current = select.value;
  const cats = new Set();
  cloudCatalog.scripts.forEach(item => (item.category_names || []).forEach(name => cats.add(name)));
  const names = [...cats].sort((a, b) => a.localeCompare(b));
  select.innerHTML = `<option value="">All categories</option>${names.map(name =>
    `<option value="${esc(name)}">${esc(name)}</option>`
  ).join("")}`;
  if (names.includes(current)) select.value = current;
  enhanceSelect(select);
}

function asCloudId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const scriptUsers = new Map();

function rememberScriptUsers(items) {
  for (const item of items || []) {
    const id = asCloudId(item?.id);
    const n = Number(item?.users);
    if (id != null && Number.isFinite(n) && n >= 0) scriptUsers.set(id, n);
  }
}

function scriptUserCount(item) {
  const id = asCloudId(item?.id);
  if (id == null) return null;
  const n = Number(item?.users ?? scriptUsers.get(id));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function cloudUsersBadge(item) {
  const n = scriptUserCount(item);
  if (n == null) return "";
  const label = n === 1 ? "1 person using this" : `${n.toLocaleString("en-US")} people using this`;
  return `<span class="config-users" title="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>${esc(n.toLocaleString("en-US"))}</span>`;
}

function cloudPopularityOn() {
  return Boolean(settings.cloudSortPopular);
}

function syncCloudPopularUi() {
  const cloud = $("#configCloud");
  if (cloud) cloud.classList.toggle("is-popular", cloudPopularityOn());
  const popularBox = document.querySelector("[data-setting='cloudSortPopular']");
  if (popularBox) popularBox.checked = cloudPopularityOn();
  const libsBox = document.querySelector("[data-setting='cloudHideLibraries']");
  if (libsBox) libsBox.checked = settings.cloudHideLibraries !== false;
}

function isCloudLibrary(item) {
  return (item?.category_names || []).some(name => {
    const key = String(name || "").toLowerCase().replace(/\s+/g, "");
    return key === "dependency/library" || key === "dependancy/library";
  });
}

function cloudHideLibrariesOn() {
  return settings.cloudHideLibraries !== false;
}

function sortCloudRows(rows, popularity) {
  return rows.slice().sort((a, b) => {
    if (popularity) {
      const du = (scriptUserCount(b) ?? -1) - (scriptUserCount(a) ?? -1);
      if (du) return du;
    }
    return String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function ownedCloudIds() {
  const ids = new Set();
  const add = value => {
    const id = asCloudId(value);
    if (id != null) ids.add(id);
  };
  (memberConfig.scripts || []).forEach(item => add(item?.id));
  (memberConfig.libs || []).forEach(item => add(item?.id));
  return ids;
}

function ownedCloudById() {
  const map = new Map();
  for (const item of [...(memberConfig.scripts || []), ...(memberConfig.libs || [])]) {
    const id = asCloudId(item.id);
    if (id != null) map.set(id, item);
  }
  return map;
}

function cloudIsEnabled(item, ids) {
  const id = asCloudId(item?.id);
  return id != null && (ids || ownedCloudIds()).has(id);
}

function cloudInstalledItems() {
  const owned = ownedCloudById();
  const out = [];
  const seen = new Set();
  for (const item of [...(memberConfig.scripts || []), ...(memberConfig.libs || [])]) {
    const id = asCloudId(item.id);
    if (id == null || seen.has(id)) continue;
    seen.add(id);
    const catalog = (cloudCatalog.scripts || []).find(entry => asCloudId(entry.id) === id);
    out.push(catalog ? mergeCloudItem(catalog, item) : { ...item });
  }
  return out;
}

function cloudMatchesQuery(item, query) {
  if (!query) return true;
  const cats = item.category_names || [];
  const hay = [item.name, String(item.id ?? ""), item.author || "", item.update_notes || "", ...cats].join(" ").toLowerCase();
  return hay.includes(query);
}

function filteredCloudScripts() {
  const query = String($("#cloudSearch")?.value || "").trim().toLowerCase();
  const category = $("#cloudCategory")?.value || "";
  const hideLibs = cloudHideLibrariesOn();
  const owned = ownedCloudById();
  return (cloudCatalog.scripts || []).filter(item => {
    const cats = item.category_names || [];
    if (category && !cats.includes(category)) return false;
    if (hideLibs && isCloudLibrary(item)) return false;
    return cloudMatchesQuery(mergeCloudItem(item, owned.get(asCloudId(item.id))), query);
  });
}

async function toggleCloudScript(rawId) {
  const id = asCloudId(rawId);
  if (id == null || cloudToggleBusy.has(id)) return;
  if (!window.pywebview?.api?.set_script) {
    showToast("Open OmegaDash to toggle cloud scripts");
    return;
  }
  const item = (cloudCatalog.scripts || []).find(entry => asCloudId(entry.id) === id);
  const label = scriptLabel(item?.name) || `#${id}`;
  const wasOn = cloudIsEnabled(item || { id });
  cloudToggleBusy.add(id);
  paintConfigCloud();
  let toggled = false;
  try {
    const result = await window.pywebview.api.set_script(id);
    if (!result?.ok) throw new Error(result?.error || "Could not toggle script");
    ingestMemberConfig(result.data);
    showToast(`${label} ${wasOn ? "disabled" : "enabled"}`);
    toggled = true;
    showToast("Synced");
    if (wasOn) pendingConfig.delete(id);
    else startConfigPoll(id);
  } catch (error) {
    showToast(error?.message || (toggled ? "Could not sync Omega" : "Could not toggle script"));
  } finally {
    cloudToggleBusy.delete(id);
    paintConfigCloud();
  }
}

function cloudGroupHtml(title, rows, ids, extraClass = "", popularity = false) {
  const owned = ownedCloudById();
  const cards = sortCloudRows(rows, popularity).map(item => {
    const merged = mergeCloudItem(item, owned.get(asCloudId(item.id)));
    return cloudInfoCard(merged, { toggle: true, ids, showId: true, details: false });
  }).join("");
  const open = cloudOpenGroups.has(title);
  const count = rows.length;
  const label = count === 1 ? "1 script" : `${count} scripts`;
  return `<article class="match-row config-cloud-group${extraClass}${open ? " open" : ""}">
    <button type="button" class="config-cloud-summary" data-cloud-group="${esc(title)}" aria-expanded="${open ? "true" : "false"}">
      <div class="match-name">
        <strong>${esc(title)}</strong>
        <span>${esc(label)}</span>
      </div>
      <div class="match-stat"><span>Scripts</span><strong>${count}</strong></div>
      <svg class="chevron" viewBox="0 0 24 24"><path d="m7 9 5 5 5-5"/></svg>
    </button>
    <div class="config-cloud-body">${cards}</div>
  </article>`;
}

function paintConfigCloud() {
  const root = $("#configCloudList");
  if (!root) return;
  syncCloudPopularUi();
  if (cloudCatalog.loading) {
    root.innerHTML = `<div class="config-empty">Loading cloud scripts…</div>`;
    paintConfigMeta();
    return;
  }
  if (!cloudCatalog.loaded) {
    root.innerHTML = `<div class="config-empty">${esc(cloudCatalog.error || "Open the Cloud tab to load public scripts.")}</div>`;
    paintConfigMeta();
    return;
  }
  const popular = cloudPopularityOn();
  const items = filteredCloudScripts();
  const ids = ownedCloudIds();
  const query = String($("#cloudSearch")?.value || "").trim().toLowerCase();
  const category = $("#cloudCategory")?.value || "";
  const enabledItems = cloudInstalledItems().filter(item => {
    if (category && !(item.category_names || []).includes(category)) return false;
    if (cloudHideLibrariesOn() && isCloudLibrary(item)) return false;
    return cloudMatchesQuery(item, query);
  });
  if (!items.length) {
    root.innerHTML = `<div class="config-empty">No cloud scripts match this search.</div>`;
    paintConfigMeta();
    return;
  }
  const enabledHtml = enabledItems.length
    ? cloudGroupHtml("Enabled", enabledItems, ids, " is-enabled", popular)
    : "";
  if (popular) {
    const owned = ownedCloudById();
    const cards = sortCloudRows(items, true).map(item => {
      const merged = mergeCloudItem(item, owned.get(asCloudId(item.id)));
      return cloudInfoCard(merged, { toggle: true, ids, showId: true, details: false });
    }).join("");
    root.innerHTML = enabledHtml + `<div class="config-cloud-popular-list">${cards}</div>`;
    paintConfigMeta();
    return;
  }
  const filterCat = $("#cloudCategory")?.value || "";
  if (filterCat) cloudOpenGroups.add(filterCat);
  const groups = new Map();
  items.forEach(item => {
    const cats = item.category_names || [];
    const key = filterCat || cats[0] || "Uncategorized";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  root.innerHTML = enabledHtml + keys.map(key =>
    cloudGroupHtml(key, groups.get(key), ids)
  ).join("");
  paintConfigMeta();
}

async function ensureCloudCatalog() {
  if (cloudCatalog.loading) {
    paintConfigCloud();
    return;
  }
  if (cloudCatalog.loaded) {
    paintConfigCloud();
    return;
  }
  if (!window.pywebview?.api?.get_encyclopedia) {
    cloudCatalog.error = "Open OmegaDash to load cloud scripts";
    paintConfigCloud();
    return;
  }
  cloudCatalog.loading = true;
  cloudCatalog.error = "";
  paintConfigCloud();
  try {
    const result = await window.pywebview.api.get_encyclopedia();
    if (!result?.ok) throw new Error(result?.error || "Could not load cloud scripts");
    cloudCatalog.scripts = Array.isArray(result.data) ? result.data : [];
    cloudCatalog.loaded = true;
    rememberScriptUsers(cloudCatalog.scripts);
    fillCloudCategories();
  } catch (error) {
    cloudCatalog.error = error?.message || "Could not load cloud scripts";
  } finally {
    cloudCatalog.loading = false;
    paintConfig();
  }
}

function paintConfig() {
  const open = new Set(
    [...document.querySelectorAll("#configScripts [data-config-expand].open, #configLibs [data-config-expand].open, #configHidden [data-config-expand].open")]
      .map(el => el.dataset.configKey)
      .filter(Boolean)
  );
  paintConfigScripts();
  paintConfigLibs();
  paintConfigHidden();
  paintConfigCloud();
  syncHiddenTab();
  paintConfigMeta();
  syncProtectionSelect();
  if (!open.size) return;
  document.querySelectorAll("#configScripts [data-config-expand], #configLibs [data-config-expand], #configHidden [data-config-expand]").forEach(el => {
    if (open.has(el.dataset.configKey)) el.classList.add("open");
  });
}

function paintProfileError(message) {
  $("#profilePersona").textContent = "Offline";
  $("#profileProtection").textContent = message;
  setAvatar("", "?");
  $("#profilePanel").innerHTML = `<p class="profile-row"><span>Status</span><strong>${esc(message)}</strong></p>`;
  const lootResult = $("#lootResult");
  if (lootResult) {
    lootResult.classList.remove("win");
    lootResult.textContent = "Could not load loot status.";
  }
  renderLoot({});
  if (!questsLoaded) {
    questsError = message || "Could not load quests";
    if (document.querySelector(".tab-panel.active")?.id === "quests") paintQuests();
  }
  if (!xpHistoryLoaded) {
    xpHistoryError = message || "Could not load XP history";
    if (document.querySelector(".tab-panel.active")?.id === "xp") paintXpHistory();
  }
}

function paintProfile(widget, member = {}) {
  ingestMemberConfig(member);
  const username = member.username || widget?.steam?.persona || "Unknown";
  const protection = widget?.protection || "—";
  $("#profilePersona").textContent = username;
  $("#profileProtection").textContent = protection;
  $("#profilePersona").dataset.loaded = "1";
  setAvatar(member.avatar, username);
  setNotice("#noticeConversations", member.unread_conversations);
  setNotice("#noticeAlerts", member.unread_alerts);

  const rank = widget.rank || {};
  const session = widget.session || {};
  const steam = widget.steam || {};
  const astro = widget.astrology || {};
  const loot = widget.loot || {};
  const frozen = Boolean(session.frozen);
  const steamId = asSteam64(steam.id);
  if (steamId) memberConfig.steam64 = steamId;
  const steamHref = steamId ? `https://steamcommunity.com/profiles/${steamId}` : "";

  $("#profilePanel").innerHTML = `
    <div class="profile-group">
      <div class="profile-group-label">RANK</div>
      <div class="profile-row"><span>Name</span><strong>${esc(rank.name || "—")}</strong></div>
      <div class="rank-bar" style="--p:${Number(rank.progress) || 0}%"><i></i></div>
      <div class="profile-row"><span>Progress</span><strong>${esc(rank.progress ?? 0)}%</strong></div>
    </div>
    <div class="profile-group">
      <div class="profile-group-label">SESSION</div>
      <div class="profile-row"><span>Status</span><strong class="session-pill ${frozen ? "frozen" : ""}"><i></i>${frozen ? "Frozen" : "Active"}</strong></div>
      <div class="profile-row"><span>Activity</span><strong>${esc(session.last_activity || "—")}</strong></div>
    </div>
    <div class="profile-group">
      <div class="profile-group-label">STEAM</div>
      <div class="profile-row"><span>Persona</span><strong>${esc(steam.persona || "—")}</strong></div>
      <div class="profile-row"><span>ID</span>${steamHref ? `<a href="${steamHref}" target="_blank" rel="noreferrer">${esc(steamId)}</a>` : "<strong>—</strong>"}</div>
    </div>
    <div class="profile-group">
      <div class="profile-group-label">ACCOUNT</div>
      <div class="profile-row"><span>Protection</span><strong>${esc(protection)}</strong></div>
      <div class="profile-row"><span>Sign</span><strong>${esc(astro.sign || "—")}</strong></div>
      <div class="profile-row"><span>XP</span><strong>${esc(fmtNum(astro.xp))}${astro.gain ? ` · +${esc(fmtNum(astro.gain))}` : ""}</strong></div>
      ${widget.discord ? `<div class="profile-row"><span>Discord</span><strong>${esc(widget.discord)}</strong></div>` : ""}
      <div class="profile-row"><span>Loot</span><strong>${loot.can_roll ? "Ready to roll" : "On cooldown"}</strong></div>
      <div class="profile-row"><span>Last roll</span><strong>${esc(fmtUnix(loot.last_roll))}</strong></div>
    </div>`;
  renderLoot(loot);
  loadLootHistory();
  if (document.querySelector(".tab-panel.active")?.id === "board") paintLeaderboard();
}

let profileFetchStarted = false;

async function loadForumWidget() {
  if (profileFetchStarted || !window.pywebview?.api?.get_forum_widget) return;
  profileFetchStarted = true;
  try {
    const widget = await window.pywebview.api.get_forum_widget();
    if (widget?.ok) paintProfile(widget.data, {});
    const member = window.pywebview.api.get_member
      ? await window.pywebview.api.get_member()
      : { ok: false };
    if (!widget?.ok && !member?.ok) {
      profileFetchStarted = false;
      paintProfileError(widget?.error || member?.error || "Unavailable");
      return;
    }
    paintProfile(widget?.ok ? widget.data : {}, member?.ok ? member.data : {});
    startNoticeHeartbeat();
  } catch {
    profileFetchStarted = false;
    paintProfileError("Unavailable");
  }
}

function bindProfile() {
  const dock = $("#profileDock");
  const btn = $("#profileBtn");
  if (!dock || !btn) return;
  syncNavLayout();
  if (!bindProfile.mqBound) {
    bindProfile.mqBound = true;
    COMPACT_SIDEBAR_MQ.addEventListener("change", syncNavLayout);
  }
  if (btn.dataset.bound) return;
  btn.dataset.bound = "1";
  btn.addEventListener("click", () => {
    const open = dock.classList.toggle("open");
    btn.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", event => {
    if (dock.contains(event.target)) return;
    dock.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
  });
  $("#profileSessionBtn")?.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    openSessionPopup();
  });
  $("#sessionPopup")?.addEventListener("click", event => {
    if (event.target.id !== "sessionPopup") return;
    closeSessionPopup();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !sessionPopupIsOpen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeSessionPopup();
  });
  $$("[data-forum]").forEach(notice => {
    notice.addEventListener("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const kind = notice.dataset.forum;
      if (window.pywebview?.api?.open_forum) {
        await window.pywebview.api.open_forum(kind);
        return;
      }
      const urls = {
        conversations: "https://constelia.ai/forums/index.php?direct-messages/",
        alerts: "https://constelia.ai/forums/index.php?account/alerts"
      };
      if (urls[kind]) window.open(urls[kind], "_blank", "noopener");
    });
  });
}

async function init() {
  try {
    await whenNativeReady();
    await loadPersistedSettings();
    hydrateSettings();
    saveSettings();
    bindInteractions();
    watchWindowChrome();
    activateTab("config");
    startOmegaStatusWatch();
    requestAnimationFrame(() => {
      applyTheme(settings.theme, false);
    });
    loadForumWidget();
    loadOmegaSoftware();
    window.addEventListener("pywebviewready", async () => {
      await loadPersistedSettings();
      hydrateSettings();
      applyTheme(settings.theme, false);
        startOmegaStatusWatch();
      loadForumWidget();
      loadOmegaSoftware();
      loadLootHistory();
      watchWindowChrome();
    });
    setTimeout(() => {
      if (!$("#profilePersona").dataset.loaded && !window.pywebview?.api) {
        paintProfileError("Open via OmegaDash");
      }
    }, 1800);
  } catch (error) {
    console.error(error);
    try { bindInteractions(); } catch { /* keep chrome dead rather than loop */ }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
