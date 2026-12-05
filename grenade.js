/*
  Grenade helper tab.

  Reads the lineup file OmegaDashGrenadeHelper.lua writes, plots each throw on
  the map radar, and lets you name, describe and delete them. The script reads
  the same file back about once a second, so an edit here reaches the game
  without anything being told about it.
*/
(function () {
  const el = (id) => document.getElementById(id);
  const api = () => (window.pywebview && window.pywebview.api) || null;
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const notify = (message) => { if (typeof showToast === "function") showToast(message); };

  // Every CS2 map the radar repo covers. Variant layers (_lower, _night) are
  // levels of a map rather than maps, so they are not listed separately.
  const MAPS = [
    "de_ancient", "de_anubis", "de_dust2", "de_inferno", "de_mirage", "de_cbble",
    "de_nuke", "de_overpass", "de_train", "de_vertigo",
    "de_cache", "de_dust", "cs_italy", "cs_office", "cs_shelter",
    "de_thera", "de_mills", "de_memento", "de_jura", "de_edin", "de_dogtown",
    "de_grail", "de_palais", "de_whistle", "de_transit", "de_rooftop",
    "de_golden", "de_lake", "de_sugarcane", "de_boulder", "de_fachwerk",
    "de_poseidon", "de_debris", "de_eldorado",
  ];

  // Matches the script's own naming, so "smoke #3" means the same thing here
  // and on screen in game.
  const WEAPON_LABEL = {
    weapon_smokegrenade: "smoke",
    weapon_flashbang: "flash",
    weapon_hegrenade: "he",
    weapon_molotov: "molotov",
    weapon_decoy: "decoy",
  };
  const WEAPON_TONE = {
    smoke: "is-smoke", flash: "is-flash", he: "is-he",
    molotov: "is-molotov", decoy: "is-decoy",
  };

  const RADAR_UNITS = 1024;

  // Roughly what each grenade covers in game, in world units. Divided by the
  // map's radar scale this makes the burst the size it would really be.
  const EFFECT_RADIUS = {
    smoke: 144, flash: 150, he: 180, molotov: 160, decoy: 70,
  };

  const state = {
    view: "maps",     // maps | list | editor
    map: null,
    id: null,         // keyed by id, never by index: a background refresh must
    index: -1,        //   not scroll the editor onto a different lineup
    maps: {},
    stamp: "",
    radars: {},
    installed: true,
    hasFile: false,
    loading: false,
    poll: 0,
    query: "",
    filtersOpen: false,
    filters: { kinds: [], styles: [], landing: "any", flags: [] },
    listRows: [],
    listRadar: null,
  };

  const KINDS = [["smoke", "Smoke"], ["flash", "Flash"], ["he", "HE"], ["molotov", "Molotov"], ["decoy", "Decoy"]];
  const STYLES = [
    ["standing", "Standing"], ["crouch", "Crouch"], ["shift", "Shift"], ["run", "Run"],
    ["jump", "Jump throw"], ["right", "Right click"], ["middle", "Middle click"],
  ];
  const FLAGS = [["named", "Named"], ["described", "Has description"]];

  // ------------------------------------------------------------------ naming

  function mapLabel(id) {
    const shared = window.ArgusStats;
    if (shared && typeof shared.mapName === "function") return shared.mapName(id);
    const bare = String(id || "").replace(/^(de|cs|ar|dz|gd)_/, "").replace(/_/g, " ");
    return bare ? bare.replace(/\b\w/g, (c) => c.toUpperCase()) : "Unknown map";
  }

  function mapThumb(id) {
    const shared = window.ArgusStats;
    if (shared && typeof shared.mapIcon === "function") return shared.mapIcon(id);
    return /^[a-z0-9_]+$/.test(String(id || "")) ? `https://cdn.jsdelivr.net/gh/MurkyYT/cs2-map-icons@main/images/${id}.png` : "";
  }

  function weaponKind(weapon) {
    return WEAPON_LABEL[weapon] || String(weapon || "grenade").replace(/^weapon_/, "");
  }

  /** The label the script would draw, including the running per-type number. */
  function autoLabels(rows) {
    const counts = {};
    return rows.map((row) => {
      const kind = weaponKind(row.weapon);
      counts[kind] = (counts[kind] || 0) + 1;
      const named = Array.isArray(row.name) ? row.name[1] : "";
      const custom = named && named !== "FILLME" ? named : "";
      return { custom, auto: `${kind} #${counts[kind]}`, kind };
    });
  }

  function whenRecorded(seconds) {
    const at = Number(seconds) * 1000;
    if (!Number.isFinite(at) || at <= 0) return "";
    return new Date(at).toLocaleString(undefined, {
      day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
  }

  function modifiers(row) {
    const parts = [];
    if (row.stance && row.stance !== "stand") parts.push(row.stance);
    if (row.grenade && row.grenade.jump) parts.push("jump");
    if (row.move) parts.push(row.move);
    const strength = row.grenade && row.grenade.strength;
    if (strength === 0) parts.push("right click");
    else if (strength === 0.5) parts.push("middle click");
    return parts;
  }

  // ------------------------------------------------------------------- radar

  async function radarFor(map) {
    if (state.radars[map]) return state.radars[map];
    const bridge = api();
    if (!bridge) return null;
    try {
      const res = await bridge.gren_radar(JSON.stringify({ map }));
      if (res && res.ok) {
        state.radars[map] = res;
        return res;
      }
    } catch { /* offline: the card falls back to no overlay */ }
    state.radars[map] = { ok: false, levels: {}, calibrated: false };
    return state.radars[map];
  }

  /** Which radar image a lineup belongs on, for maps drawn in two layers. */
  function levelFor(radar, row) {
    const levels = radar && radar.levels ? radar.levels : {};
    if (!levels.lower) return levels.default || null;
    const z = Number(row && row.ground_z);
    const height = Number.isFinite(z) ? z : Number((row.position || [])[2]);
    if (Number.isFinite(height) && height >= Number(radar.lower_min) && height <= Number(radar.lower_max)) {
      return levels.lower;
    }
    return levels.default || null;
  }

  function project(radar, point) {
    if (!radar || !radar.calibrated || !Array.isArray(point) || point.length < 2) return null;
    const scale = Number(radar.scale);
    if (!scale) return null;
    return {
      x: (Number(point[0]) - Number(radar.pos_x)) / scale,
      y: (Number(radar.pos_y) - Number(point[1])) / scale,
    };
  }

  /*
    The overlay is an inline SVG in radar units rather than pixels. A hidden
    tab-panel has no layout, so anything measured (canvas sizing, bounding
    rects) reads zero until the tab is shown; a viewBox needs no measurement
    and stays correct whatever resolution the source image happens to be.
  */
  function radarHtml(radar, row, options) {
    const opts = options || {};
    const level = levelFor(radar, row);
    const src = level ? (level.url || level.cdn || "") : "";
    const fallback = level && level.url && level.cdn ? ` data-cdn="${esc(level.cdn)}"` : "";
    const image = src ? `<img src="${esc(src)}" alt="" draggable="false" loading="lazy" decoding="async"${fallback} />` : "";

    const from = project(radar, row.position);
    const to = project(radar, row.landing);
    let overlay = "";
    if (from) {
      const line = to
        ? `<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" class="gren-path" vector-effect="non-scaling-stroke" />`
        : "";
      const landing = to
        ? `<circle cx="${to.x.toFixed(1)}" cy="${to.y.toFixed(1)}" r="${opts.big ? 15 : 13}" class="gren-land" vector-effect="non-scaling-stroke" />`
        : "";
      // The editor replays the throw: the grenade travels the line, then the
      // effect plays where it lands, then it starts over. Kept out of the list
      // thumbnails, where a dozen looping animations would be noise.
      let replay = "";
      if (opts.big && to) {
        const kind = weaponKind(row.weapon);
        const burst = (EFFECT_RADIUS[kind] || 140) / (Number(radar.scale) || 5);
        const vars = `--x1:${from.x.toFixed(1)}px;--y1:${from.y.toFixed(1)}px;`
          + `--x2:${to.x.toFixed(1)}px;--y2:${to.y.toFixed(1)}px;--fx:${burst.toFixed(2)}`;
        replay = `<g class="gren-replay is-${esc(kind)}" style="${vars}">
            <circle class="gren-burst" cx="0" cy="0" r="1" vector-effect="non-scaling-stroke" />
            <circle class="gren-trail" cx="0" cy="0" r="18" />
            <circle class="gren-nade" cx="0" cy="0" r="11" vector-effect="non-scaling-stroke" />
          </g>`;
      }

      overlay = `<svg viewBox="0 0 ${RADAR_UNITS} ${RADAR_UNITS}" preserveAspectRatio="none" aria-hidden="true">
          ${line}${landing}
          <circle cx="${from.x.toFixed(1)}" cy="${from.y.toFixed(1)}" r="${opts.big ? 13 : 11}" class="gren-throw" vector-effect="non-scaling-stroke" />
          ${replay}
        </svg>`;
    }

    const note = radar && !radar.calibrated && src
      ? `<span class="gren-uncal">no radar calibration for this map</span>`
      : "";
    return `<div class="gren-thumb${opts.big ? " is-big" : ""}">${image}${overlay}${note}</div>`;
  }

  // ------------------------------------------------------------ search/filter

  function styleTags(row) {
    const tags = [row.stance && row.stance !== "stand" ? row.stance : "standing"];
    if (row.grenade && row.grenade.jump) tags.push("jump");
    const strength = row.grenade && row.grenade.strength;
    if (strength === 0) tags.push("right");
    else if (strength === 0.5) tags.push("middle");
    return tags;
  }

  function searchText(row, label) {
    return [
      label.custom, label.auto, label.kind, row.description,
      ...modifiers(row), ...styleTags(row), whenRecorded(row.recorded_at),
    ].filter(Boolean).join(" ").toLowerCase();
  }

  function matches(row, label) {
    const f = state.filters;
    if (f.kinds.length && !f.kinds.includes(label.kind)) return false;
    if (f.styles.length) {
      const have = styleTags(row);
      if (!f.styles.some((tag) => have.includes(tag))) return false;
    }
    if (f.landing === "recorded" && !row.landing) return false;
    if (f.landing === "missing" && row.landing) return false;
    if (f.flags.includes("named") && !label.custom) return false;
    if (f.flags.includes("described") && !String(row.description || "").trim()) return false;
    const query = state.query.trim().toLowerCase();
    if (query) {
      const text = searchText(row, label);
      if (!query.split(/\s+/).every((word) => text.includes(word))) return false;
    }
    return true;
  }

  function activeFilters() {
    const f = state.filters;
    return f.kinds.length + f.styles.length + f.flags.length + (f.landing !== "any" ? 1 : 0);
  }

  function clearFilters() {
    state.filters = { kinds: [], styles: [], landing: "any", flags: [] };
    state.query = "";
    const input = el("grenSearch");
    if (input) input.value = "";
    paintFilters();
    paintListBody();
  }

  function toggleIn(list, value) {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  /** Counts per grenade type, from the whole map rather than the filtered view. */
  function kindCounts(rows) {
    const counts = {};
    autoLabels(rows).forEach((label) => { counts[label.kind] = (counts[label.kind] || 0) + 1; });
    return counts;
  }

  function filterPanel(rows) {
    const counts = kindCounts(rows);
    const f = state.filters;
    const kinds = KINDS.map(([id, name]) => `<button type="button" class="csi-flag gren-kind is-${id}${f.kinds.includes(id) ? " active" : ""}" data-gkind="${id}">${name} <em>${counts[id] || 0}</em></button>`).join("");
    const styles = STYLES.map(([id, name]) => `<button type="button" class="csi-flag${f.styles.includes(id) ? " active" : ""}" data-gstyle="${id}">${name}</button>`).join("");
    const flags = FLAGS.map(([id, name]) => `<button type="button" class="csi-flag${f.flags.includes(id) ? " active" : ""}" data-gflag="${id}">${name}</button>`).join("");
    const landing = [["any", "Any"], ["recorded", "Recorded"], ["missing", "Missing"]]
      .map(([id, name]) => `<button type="button" data-glanding="${id}"${f.landing === id ? ' class="active"' : ""}>${name}</button>`).join("");
    return `
      <div class="csi-filter-group"><p>Grenade</p><div class="csi-flags">${kinds}</div></div>
      <div class="csi-filter-group"><p>Throw style</p><div class="csi-flags">${styles}</div></div>
      <div class="csi-filter-group"><p>Landing</p><div class="segmented csi-seg">${landing}</div></div>
      <div class="csi-filter-group csi-filter-view">
        <p>Show only</p>
        <div class="csi-flags">${flags}</div>
        <button type="button" class="text-btn csi-clear" data-gclear>Clear filters</button>
      </div>`;
  }

  /** Re-skin the filter UI from state without touching the search box. */
  function paintFilters() {
    const panel = el("grenFilters");
    if (panel) panel.innerHTML = filterPanel(state.listRows);
    const badge = el("grenFilterCount");
    if (badge) {
      const n = activeFilters();
      badge.hidden = !n;
      badge.textContent = String(n);
    }
  }

  // ------------------------------------------------------------------ render

  function render() {
    if (state.view === "editor") return renderEditor();
    if (state.view === "list") return renderList();
    return renderMaps();
  }

  function countFor(map) {
    const rows = state.maps[map];
    return Array.isArray(rows) ? rows.length : 0;
  }

  function renderMaps() {
    show("maps");
    const host = el("grenMaps");
    if (!host) return;

    if (!state.installed) {
      host.innerHTML = emptyState(
        "Grenade helper is not installed",
        "Put OmegaDashGrenadeHelper.lua in your Omega scripts folder, then record a throw with F8 and F9."
      );
      return;
    }

    const recorded = MAPS.filter((m) => countFor(m) > 0);
    const extra = Object.keys(state.maps).filter((m) => !MAPS.includes(m) && countFor(m) > 0);
    const ordered = [...recorded, ...extra, ...MAPS.filter((m) => countFor(m) === 0)];

    if (!recorded.length && !extra.length) {
      host.innerHTML = `<p class="gren-intro">Nothing recorded yet. In game, press <kbd>F8</kbd> to arm recording, throw a grenade, then press <kbd>F9</kbd> to save it.</p>`
        + `<div class="gren-grid">${ordered.map(mapCard).join("")}</div>`;
      return;
    }
    host.innerHTML = `<div class="gren-grid">${ordered.map(mapCard).join("")}</div>`;
  }

  function mapCard(map, i) {
    const count = countFor(map);
    const icon = mapThumb(map);
    const art = icon ? `<img class="gren-card-bg" src="${esc(icon)}" alt="" draggable="false" />` : "";
    const badge = icon ? `<img src="${esc(icon)}" alt="" draggable="false" />` : "";
    return `<button type="button" class="gren-card${count ? "" : " is-empty"}" data-map="${esc(map)}" style="--d:${Math.min(i, 24) * 35}ms">
        ${art}
        <span class="gren-card-emblem"><b>${esc(mapLabel(map).slice(0, 2).toUpperCase())}</b>${badge}</span>
        <span class="gren-card-info">
          <strong>${esc(mapLabel(map))}</strong>
          <small>${count ? `${count} lineup${count === 1 ? "" : "s"}` : "no lineups"}</small>
        </span>
        <span class="gren-count${count ? " is-on" : ""}">${count}</span>
      </button>`;
  }

  async function renderList() {
    show("list");
    const host = el("grenList");
    if (!host) return;

    const map = state.map;
    const rows = Array.isArray(state.maps[map]) ? state.maps[map] : [];
    const radar = await radarFor(map);
    if (state.view !== "list" || state.map !== map) return;   // moved on while fetching
    state.listRows = rows;
    state.listRadar = radar;

    // The shell (header, search box, filters) is built once per visit. A
    // refresh from the 2 s poll only repaints the cards, so whatever is typed
    // in the search box, and which filters are open, survives it.
    if (host.dataset.shell !== map) {
      host.dataset.shell = map;
      host.innerHTML = `
        <div class="gren-head">
          <button type="button" class="reset-btn gren-back" data-back="maps">&larr; All maps</button>
          <div>
            <p class="eyebrow">LINEUPS</p>
            <h2>${esc(mapLabel(map))}</h2>
          </div>
          <span class="gren-head-count" id="grenHeadCount"></span>
        </div>
        <div class="csi-toolbar gren-toolbar">
          <div class="csi-tools">
            <label class="csi-search">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
              <input id="grenSearch" type="text" placeholder="Search lineups" autocomplete="off" spellcheck="false" value="${esc(state.query)}" />
              <kbd>/</kbd>
            </label>
            <button type="button" class="csi-btn csi-btn-ghost" id="grenFilterBtn" aria-expanded="${state.filtersOpen ? "true" : "false"}" aria-controls="grenFilters">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
              Filters<b id="grenFilterCount" hidden></b>
            </button>
          </div>
        </div>
        <div class="csi-filters gren-filters" id="grenFilters"${state.filtersOpen ? "" : " hidden"}></div>
        <p class="csi-status" id="grenStatus"></p>
        <div id="grenListBody"></div>`;
    }
    const count = el("grenHeadCount");
    if (count) count.textContent = `${rows.length} saved`;
    paintFilters();
    paintListBody();
  }

  /** The cards, and the line above them saying how many are showing. */
  function paintListBody() {
    const body = el("grenListBody");
    if (!body) return;
    const rows = state.listRows;
    const radar = state.listRadar;
    const labels = autoLabels(rows);

    // Numbering ("smoke #3") comes from the whole map, so filtering must not
    // renumber anything: keep each row's original index.
    const shown = [];
    rows.forEach((row, i) => { if (matches(row, labels[i])) shown.push(i); });

    const status = el("grenStatus");
    if (status) {
      const narrowed = shown.length !== rows.length;
      status.innerHTML = rows.length && narrowed
        ? `Showing <b>${shown.length}</b> of ${rows.length} lineups`
        : "";
    }

    if (!rows.length) {
      body.innerHTML = emptyState("No lineups on this map", "Record one in game with F8, then F9.");
      return;
    }
    if (!shown.length) {
      body.innerHTML = `<div class="gren-empty">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
          <strong>No lineups match</strong>
          <p>Nothing on this map fits the current search and filters.</p>
          <button type="button" class="csi-btn csi-btn-ghost" data-gclear>Clear filters</button>
        </div>`;
      return;
    }

    body.innerHTML = `<div class="gren-list">${shown.map((i, n) => {
      const row = rows[i];
      const label = labels[i];
      const title = label.custom || label.auto;
      const sub = label.custom ? label.auto : whenRecorded(row.recorded_at);
      const mods = modifiers(row);
      return `<button type="button" class="gren-lineup" data-id="${esc(row.id || "")}" data-index="${i}" style="--d:${Math.min(n, 24) * 30}ms">
          ${radarHtml(radar, row, {})}
          <span class="gren-lineup-body">
            <span class="gren-lineup-top">
              <strong>${esc(title)}</strong>
              <em class="gren-pill ${WEAPON_TONE[label.kind] || ""}">${esc(label.kind)}</em>
            </span>
            <small>${esc(label.custom ? `${sub} · ${whenRecorded(row.recorded_at)}` : sub)}</small>
            ${mods.length ? `<span class="gren-mods">${mods.map((m) => `<i>${esc(m)}</i>`).join("")}</span>` : ""}
            ${row.landing ? "" : `<span class="gren-nolanding">landing not recorded</span>`}
          </span>
        </button>`;
    }).join("")}</div>`;
  }

  async function renderEditor() {
    show("editor");
    const host = el("grenEditor");
    if (!host) return;

    const rows = Array.isArray(state.maps[state.map]) ? state.maps[state.map] : [];
    let index = rows.findIndex((row) => String(row.id || "") === state.id);
    if (index < 0) {
      // Deleted underneath us, or the file changed. Go back rather than show a
      // blank editor or, worse, a different lineup.
      notify("That lineup is no longer there");
      return open("list", state.map);
    }
    state.index = index;
    const row = rows[index];
    const label = autoLabels(rows)[index];
    const radar = await radarFor(state.map);
    if (state.view !== "editor" || state.id !== String(row.id || "")) return;

    const details = [
      ["Grenade", label.kind],
      ["Throw", (row.grenade && row.grenade.strength === 0) ? "short (right click)" : (row.grenade && row.grenade.strength === 0.5) ? "medium (middle click)" : "full (left click)"],
      ["Stance", row.stance || "stand"],
      ["Movement", row.move || "standing still"],
      ["Jump", row.grenade && row.grenade.jump ? "yes" : "no"],
      ["Recorded", whenRecorded(row.recorded_at) || "unknown"],
      ["Stood at", coords(row.position)],
      ["Landed at", row.landing ? coords(row.landing) : "not recorded"],
      ["Aim", Array.isArray(row.viewangles) ? `pitch ${Number(row.viewangles[0]).toFixed(2)}, yaw ${Number(row.viewangles[1]).toFixed(2)}` : "unknown"],
    ];

    host.innerHTML = `
      <div class="gren-head">
        <button type="button" class="reset-btn gren-back" data-back="list">&larr; ${esc(mapLabel(state.map))}</button>
        <div>
          <p class="eyebrow">EDIT LINEUP</p>
          <h2>${esc(label.custom || label.auto)}</h2>
        </div>
      </div>
      <div class="gren-editor">
        <div class="gren-editor-art">
          ${radarHtml(radar, row, { big: true })}
          <div class="gren-legend">
            <span><i class="gren-key-throw"></i>where you stood</span>
            ${row.landing ? `<span><i class="gren-key-land"></i>where it landed</span>` : ""}
          </div>
        </div>
        <div class="gren-editor-form">
          <label class="gren-field">
            <span>Name</span>
            <input id="grenName" type="text" maxlength="120" spellcheck="false" placeholder="${esc(label.auto)}" value="${esc(label.custom)}" />
            <small>Shown on the floor spot in game. Leave it blank for ${esc(label.auto)}.</small>
          </label>
          <label class="gren-field">
            <span>Description</span>
            <textarea id="grenDesc" rows="3" maxlength="400" spellcheck="false" placeholder="Anything you need to remember about the throw">${esc(row.description || "")}</textarea>
            <small>Shown beside the aim spot once you are standing on the lineup.</small>
          </label>
          <div class="gren-details">
            ${details.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}
          </div>
          <div class="gren-actions">
            <span class="gren-saved" id="grenSaved"></span>
            <button type="button" class="danger-btn" data-delete="1">Delete lineup</button>
          </div>
        </div>
      </div>`;
  }

  function coords(point) {
    if (!Array.isArray(point) || point.length < 3) return "unknown";
    return point.map((n) => Number(n).toFixed(0)).join(", ");
  }

  function emptyState(title, copy) {
    return `<div class="gren-empty">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c2 0 3.5 1.6 3.5 3.6 0 1.3-.5 2-1 2.8-.8 1.2-1.3 2-1.3 3.6h-2.4c0-1.6-.5-2.4-1.3-3.6-.5-.8-1-1.5-1-2.8 0-2 1.5-3.6 3.5-3.6Z"/><path d="M9.5 16.5h5M10 20h4"/></svg>
        <strong>${esc(title)}</strong>
        <p>${esc(copy)}</p>
      </div>`;
  }

  function show(view) {
    state.view = view;
    ["maps", "list", "editor"].forEach((name) => {
      const node = el("gren" + name.charAt(0).toUpperCase() + name.slice(1));
      if (node) node.hidden = name !== view;
    });
  }

  function open(view, map, id) {
    const previous = state.view;
    state.view = view;
    if (map !== undefined && map !== state.map) state.query = "";
    state.map = map ?? state.map;
    state.id = id ?? null;
    // Coming back from the editor keeps the search and filters as they were;
    // arriving from the map grid starts the list clean.
    const list = el("grenList");
    if (view === "list" && previous !== "editor" && list) {
      list.dataset.shell = "";
      state.query = "";
    }
    render();
  }

  // -------------------------------------------------------------------- data

  async function load(quiet) {
    const bridge = api();
    if (!bridge) return;
    if (!quiet) state.loading = true;
    try {
      const info = await bridge.gren_state();
      if (info && info.ok) {
        state.installed = Boolean(info.installed);
        state.hasFile = Boolean(info.hasFile);
      }
      const res = await bridge.gren_lineups();
      if (res && res.ok) {
        const changed = res.stamp !== state.stamp;
        state.maps = res.maps || {};
        state.stamp = res.stamp || "";
        if (!changed && quiet) return;
        if (quiet && state.view === "editor") {
          // Rebuilding the editor would throw away whatever is half typed in
          // it, and every save changes the file. Only react if the lineup
          // being edited has actually gone.
          const rows = Array.isArray(state.maps[state.map]) ? state.maps[state.map] : [];
          if (rows.some((row) => String(row.id || "") === state.id)) return;
        }
        render();
      }
    } catch { /* bridge not ready */ }
    state.loading = false;
  }

  async function save() {
    const name = el("grenName");
    const desc = el("grenDesc");
    const bridge = api();
    if (!name || !desc || !bridge || !state.id) return;
    try {
      const res = await bridge.gren_save(JSON.stringify({
        map: state.map,
        id: state.id,
        index: state.index,
        name: name.value,
        description: desc.value,
      }));
      if (!res || !res.ok) {
        notify((res && res.error) || "Could not save that lineup");
        return;
      }
      state.maps = res.maps || state.maps;
      const flag = el("grenSaved");
      if (flag) {
        flag.textContent = "Saved";
        flag.classList.add("is-on");
        clearTimeout(save.timer);
        save.timer = setTimeout(() => flag.classList.remove("is-on"), 1600);
      }
    } catch {
      notify("Could not save that lineup");
    }
  }

  async function remove() {
    const bridge = api();
    if (!bridge || !state.id) return;
    const rows = Array.isArray(state.maps[state.map]) ? state.maps[state.map] : [];
    const index = rows.findIndex((row) => String(row.id || "") === state.id);
    const label = index >= 0 ? (autoLabels(rows)[index].custom || autoLabels(rows)[index].auto) : "this lineup";

    const ok = typeof confirmAction === "function"
      ? await confirmAction({
          title: "Delete lineup",
          copy: `${label} on ${mapLabel(state.map)} will be removed from the lineup file.`,
          confirmLabel: "Delete",
        })
      : true;
    if (!ok) return;

    try {
      const res = await bridge.gren_delete(JSON.stringify({ map: state.map, id: state.id, index: state.index }));
      if (!res || !res.ok) {
        notify((res && res.error) || "Could not delete that lineup");
        return;
      }
      state.maps = res.maps || {};
      notify("Lineup deleted");
      open(Array.isArray(state.maps[state.map]) && state.maps[state.map].length ? "list" : "maps", state.map);
    } catch {
      notify("Could not delete that lineup");
    }
  }

  // ------------------------------------------------------------------ events

  function bind() {
    const panel = el("grenades");
    if (!panel) return;

    panel.addEventListener("click", (event) => {
      const back = event.target.closest("[data-back]");
      if (back) return open(back.dataset.back, state.map);

      const del = event.target.closest("[data-delete]");
      if (del) return remove();

      const filterBtn = event.target.closest("#grenFilterBtn");
      if (filterBtn) {
        state.filtersOpen = !state.filtersOpen;
        const box = el("grenFilters");
        if (box) box.hidden = !state.filtersOpen;
        filterBtn.setAttribute("aria-expanded", state.filtersOpen ? "true" : "false");
        return;
      }
      if (event.target.closest("[data-gclear]")) return clearFilters();

      const kind = event.target.closest("[data-gkind]");
      const style = event.target.closest("[data-gstyle]");
      const flag = event.target.closest("[data-gflag]");
      const landing = event.target.closest("[data-glanding]");
      if (kind || style || flag || landing) {
        const f = state.filters;
        if (kind) f.kinds = toggleIn(f.kinds, kind.dataset.gkind);
        if (style) f.styles = toggleIn(f.styles, style.dataset.gstyle);
        if (flag) f.flags = toggleIn(f.flags, flag.dataset.gflag);
        if (landing) f.landing = landing.dataset.glanding;
        paintFilters();
        paintListBody();
        return;
      }

      const lineup = event.target.closest(".gren-lineup");
      if (lineup) {
        state.index = Number(lineup.dataset.index);
        return open("editor", state.map, lineup.dataset.id);
      }

      const card = event.target.closest(".gren-card");
      if (card) return open("list", card.dataset.map);
    });

    // Autosave rather than a Save button: leaving through the sidebar would
    // bypass one, and the in-game label updating is the real confirmation.
    let searchTimer = 0;
    panel.addEventListener("input", (event) => {
      if (event.target.id !== "grenSearch") return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = event.target.value;
        paintListBody();
      }, 120);
    });

    panel.addEventListener("change", (event) => {
      if (event.target.id === "grenName" || event.target.id === "grenDesc") save();
    });
    panel.addEventListener("focusout", (event) => {
      if (event.target.id === "grenName" || event.target.id === "grenDesc") save();
    });

    // A radar cached on disk can go missing; fall back to the remote copy once.
    panel.addEventListener("error", (event) => {
      const img = event.target;
      if (img.tagName !== "IMG") return;
      if (img.dataset.cdn && !img.dataset.fellBack) {
        img.dataset.fellBack = "1";
        img.src = img.dataset.cdn;
        return;
      }
      img.remove();
    }, true);

    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (panel.hidden || !panel.classList.contains("active")) return;
      if (document.querySelector(".confirm-overlay.open")) return;   // let the dialog have it
      // Escape in the search box clears it first, the way the inventory does.
      const field = document.activeElement;
      if (field && field.id === "grenSearch" && field.value) {
        event.stopPropagation();
        field.value = "";
        state.query = "";
        paintListBody();
        return;
      }
      if (state.view === "editor") open("list", state.map);
      else if (state.view === "list") open("maps");
    }, true);
  }

  // "/" jumps to the search box, same as the inventory tab.
  window.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    const panel = el("grenades");
    if (!panel || panel.hidden || !panel.classList.contains("active") || state.view !== "list") return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || document.querySelector(".confirm-overlay.open, .palette-overlay.open")) return;
    event.preventDefault();
    const input = el("grenSearch");
    if (input) input.focus();
  }, true);

  function onShow() {
    load(false);
    clearInterval(state.poll);
    // The script appends a lineup every time you press F9, so a snapshot taken
    // when the tab opened is stale the moment you alt-tab back.
    state.poll = setInterval(() => {
      if (state.view === "editor" && document.activeElement && /grenName|grenDesc/.test(document.activeElement.id)) return;
      load(true);
    }, 2000);
  }

  function onHide() {
    clearInterval(state.poll);
    state.poll = 0;
  }

  function init() {
    bind();
    load(true);
  }

  window.ArgusGrenades = {
    get installed() { return state.installed; },
    onShow,
    onHide,
  };

  if (window.pywebview && window.pywebview.api) init();
  else window.addEventListener("pywebviewready", init, { once: true });
})();
