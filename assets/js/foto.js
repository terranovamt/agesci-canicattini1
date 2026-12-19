(function () {
  const results = document.getElementById("photo-results");
  const M = window.FOTO_MODEL;
  if (!results || !M) return;

  const $ = (id) => document.getElementById(id);
  const form = $("photo-filters");
  const search = $("photo-search");
  const branchSelect = $("photo-branch");
  const yearSelect = $("photo-year");
  const monthSelect = $("photo-month");
  const clear = $("photo-clear");
  const status = $("photo-status");
  const retry = $("photo-retry");
  const views = { folder: $("photo-view-folder"), date: $("photo-view-date") };
  const endpoint = new URL("../api/foto", window.location.href);
  const iconRoot = new URL("../assets/img/", window.location.href);
  const ICONS = {
    "L/C": "branca-lc-cappellino.svg",
    "E/G": "branca-eg-tenda.svg",
    "R/S": "branca-rs-forcola.svg",
    Gruppo: "emblema-2colori-noname.svg",
  };
  const number = new Intl.NumberFormat("it-IT");
  let albums = [];
  let view = "folder";
  let restored = false;

  const branchSlug = (id) => id.toLowerCase().replace("/", "");

  function node(tagName, text, className) {
    const element = document.createElement(tagName);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function skeleton() {
    const grid = node("div", "", "photo-grid");
    grid.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 3; index++) grid.append(node("article", "", "loading-skeleton photo-skeleton"));
    return grid;
  }

  function choose(select, value) {
    select.value = value;
    if (select.selectedIndex < 0) select.value = "";
  }

  function fill(select, first, entries) {
    const current = select.value;
    select.replaceChildren(new Option(first, ""));
    for (const [label, value] of entries) select.append(new Option(label, value));
    choose(select, current);
  }

  function populate() {
    const present = new Set(albums.map((album) => album.branch));
    fill(branchSelect, "Tutte le branche",
      M.BRANCHES.filter((branch) => present.has(branch.id)).map((branch) => [branch.label, branch.id]));
    fill(yearSelect, "Tutti gli anni", M.years(albums).map((year) => [String(year), String(year)]));
    fill(monthSelect, "Tutti i mesi",
      M.MONTHS.map((name, index) => [name.charAt(0).toUpperCase() + name.slice(1), String(index + 1)]));
  }

  function readLocation() {
    const params = new URLSearchParams(window.location.search);
    search.value = params.get("q") || "";
    const branch = M.BRANCHES.find((entry) => branchSlug(entry.id) === params.get("branca"));
    choose(branchSelect, branch ? branch.id : "");
    choose(yearSelect, params.get("anno") || "");
    choose(monthSelect, params.get("mese") || "");
    view = params.get("vista") === "data" ? "date" : "folder";
  }

  function writeLocation() {
    const params = new URLSearchParams();
    const query = search.value.trim();
    if (query) params.set("q", query);
    if (branchSelect.value) params.set("branca", branchSlug(branchSelect.value));
    if (yearSelect.value) params.set("anno", yearSelect.value);
    if (monthSelect.value) params.set("mese", monthSelect.value);
    if (view === "date") params.set("vista", "data");
    const text = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (text ? "?" + text : "") + window.location.hash);
  }

  function clean(album) {
    if (!album || typeof album !== "object" || typeof album.title !== "string") return null;
    const url = M.normalizeUrl(album.url);
    if (!url) return null;
    const start = M.isoDate(album.start) ? album.start : "";
    return {
      title: album.title,
      url,
      branch: M.BRANCH_IDS.includes(album.branch) ? album.branch : "Altro",
      start,
      end: start && M.isoDate(album.end) && album.end >= start ? album.end : start,
      photos: Number.isSafeInteger(album.photos) && album.photos >= 0 ? album.photos : null,
    };
  }

  function describe(found) {
    const photos = found.reduce((sum, album) => sum + (album.photos || 0), 0);
    const count = found.length === albums.length ? found.length + " album" : found.length + " album su " + albums.length;
    return photos ? count + " · " + number.format(photos) + " foto" : count;
  }

  function resetFilters() {
    search.value = "";
    for (const select of [branchSelect, yearSelect, monthSelect]) select.value = "";
    update();
    search.focus();
  }

  function message(title, text, withReset) {
    const box = node("div", "", "photo-empty");
    box.append(node("h2", title), node("p", text));
    if (withReset) {
      const button = node("button", "Azzera filtri", "button button-secondary");
      button.type = "button";
      button.addEventListener("click", resetFilters);
      box.append(button);
    }
    return box;
  }

  function card(album) {
    const item = node("li", "", "photo-card");
    item.dataset.branch = album.branch;
    const chip = node("p", "", "photo-branch");
    if (ICONS[album.branch]) {
      const icon = new Image(28, 28);
      icon.src = new URL(ICONS[album.branch], iconRoot).href;
      icon.alt = "";
      icon.decoding = "async";
      chip.append(icon);
    }
    chip.append(node("span", album.branch));
    item.append(chip, node("h3", album.title));
    const meta = node("p", "", "photo-card-meta");
    const range = M.formatRange(album.start, album.end);
    if (range) meta.append(node("span", range));
    if (album.photos !== null) meta.append(node("span", number.format(album.photos) + " foto"));
    if (meta.childElementCount) item.append(meta);
    const link = node("a", "Apri album ", "button button-primary");
    link.href = album.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const arrow = node("span", "↗");
    arrow.setAttribute("aria-hidden", "true");
    link.append(arrow, node("span", " «" + album.title + "», si apre in una nuova scheda", "visually-hidden"));
    item.append(link);
    return item;
  }

  function renderGroup(entry, index) {
    const section = node("section", "", "photo-group");
    const heading = node("h2");
    heading.id = "photo-group-" + index;
    heading.append(node("span", entry.title), node("span", entry.albums.length + " album", "photo-group-count"));
    section.setAttribute("aria-labelledby", heading.id);
    const list = node("ul", "", "photo-grid");
    entry.albums.forEach((album) => list.append(card(album)));
    section.append(heading, list);
    results.append(section);
  }

  function render() {
    const found = M.filter(albums, {
      query: search.value,
      branch: branchSelect.value,
      year: yearSelect.value,
      month: monthSelect.value,
    });
    views.folder.setAttribute("aria-pressed", String(view === "folder"));
    views.date.setAttribute("aria-pressed", String(view === "date"));
    results.replaceChildren();
    results.setAttribute("aria-busy", "false");
    retry.hidden = true;
    if (!albums.length) {
      status.textContent = "";
      results.append(message("Gli album fotografici arriveranno presto",
        "Qui compariranno i link agli album condivisi su Synology Photos."));
      return;
    }
    if (!found.length) {
      status.textContent = "Nessun album trovato.";
      results.append(message("Nessun album corrisponde alla ricerca", "Prova con meno parole oppure azzera i filtri.", true));
      return;
    }
    status.textContent = describe(found);
    M.group(found, view).forEach(renderGroup);
  }

  function update() {
    render();
    writeLocation();
  }

  async function fetchAlbums() {
    let response;
    try {
      response = await fetch(endpoint, { cache: "no-store" });
    } catch {
      throw new Error("Impossibile raggiungere gli album. Controlla la connessione e riprova.");
    }
    if (!response.ok) throw new Error("Album non disponibili (HTTP " + response.status + ").");
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("Elenco degli album non valido.");
    }
    if (!Array.isArray(data?.albums)) throw new Error("Elenco degli album non valido.");
    return data.albums.map(clean).filter(Boolean);
  }

  async function load() {
    retry.hidden = true;
    status.textContent = "Caricamento degli album…";
    results.setAttribute("aria-busy", "true");
    results.replaceChildren(skeleton());
    try {
      albums = await fetchAlbums();
      populate();
      if (!restored) {
        readLocation();
        restored = true;
      }
      render();
    } catch (error) {
      results.replaceChildren();
      results.setAttribute("aria-busy", "false");
      status.textContent = error.message;
      retry.hidden = false;
      console.error("Caricamento album non riuscito", error);
    }
  }

  form.addEventListener("submit", (event) => event.preventDefault());
  search.addEventListener("input", update);
  for (const select of [branchSelect, yearSelect, monthSelect]) select.addEventListener("change", update);
  clear.addEventListener("click", resetFilters);
  for (const [name, button] of Object.entries(views)) {
    button.addEventListener("click", () => {
      view = name;
      update();
    });
  }
  retry.addEventListener("click", load);
  load();
})();
