(function (root) {
  "use strict";

  const BRANCHES = Object.freeze([
    { id: "L/C", label: "L/C · Lupetti e Coccinelle", aliases: ["lc", "l/c", "lupetti", "lupetto", "coccinelle", "coccinella", "branco", "cerchio"] },
    { id: "E/G", label: "E/G · Esploratori e Guide", aliases: ["eg", "e/g", "esploratori", "esploratore", "guide", "guida", "reparto"] },
    { id: "R/S", label: "R/S · Rover e Scolte", aliases: ["rs", "r/s", "rover", "scolte", "scolta", "clan", "noviziato"] },
    { id: "Gruppo", label: "Gruppo", aliases: ["gruppo"] },
    { id: "Altro", label: "Altro", aliases: ["altro"] },
  ].map((branch) => Object.freeze({ ...branch, aliases: Object.freeze(branch.aliases) })));
  const BRANCH_IDS = Object.freeze(BRANCHES.map((branch) => branch.id));
  const MONTHS = Object.freeze(["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio",
    "agosto", "settembre", "ottobre", "novembre", "dicembre"]);
  const MONTH_ABBREVIATIONS = Object.freeze({
    gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, sett: 9, ott: 10, nov: 11, dic: 12,
  });
  const DAY = 86400000;
  const MAX_DAYS = 4000;
  const MAX_URL = 1000;

  function normalizeSearch(value) {
    return String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function isoDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === "string" ? value : "");
    if (!match) return false;
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return year >= 1900 && year <= 2200 && date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  // Only plain web links are accepted: no credentials and no script-like schemes.
  function normalizeUrl(value) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || text.length > MAX_URL) return "";
    let url;
    try {
      url = new URL(text);
    } catch {
      return "";
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname) return "";
    return url.href.length > MAX_URL ? "" : url.href;
  }

  const branchOf = (album) => BRANCHES.find((branch) => branch.id === album?.branch) || BRANCHES[BRANCHES.length - 1];
  const monthOf = (token) => {
    const index = MONTHS.indexOf(token);
    if (index !== -1) return index + 1;
    return Object.hasOwn(MONTH_ABBREVIATIONS, token) ? MONTH_ABBREVIATIONS[token] : null;
  };
  const validDay = (month, day) => month >= 1 && month <= 12 && day >= 1 && day <= 31;

  function constrain(when, field, value) {
    if (when[field] === null) when[field] = value;
    else if (when[field] !== value) when.conflict = true;
  }

  // Dates written in the search box ("luglio 2025", "27/07/2025", "2025-07") become one
  // year/month/day constraint; every other word must appear in the title or the branch names.
  function parseQuery(text) {
    const tokens = normalizeSearch(text).split(/[\s,;]+/).filter(Boolean);
    const when = { year: null, month: null, day: null, conflict: false };
    const terms = [];
    const date = (year, month, day) => {
      if (month !== null && !validDay(month, day ?? 1)) return false;
      if (year !== null) constrain(when, "year", year);
      if (month !== null) constrain(when, "month", month);
      if (day !== null && day !== undefined) constrain(when, "day", day);
      return true;
    };
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      let match;
      let handled = false;
      if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(token))) handled = date(+match[1], +match[2], +match[3]);
      else if ((match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(token))) handled = date(+match[3], +match[2], +match[1]);
      else if ((match = /^(\d{4})[/-](\d{1,2})$/.exec(token))) handled = date(+match[1], +match[2], null);
      else if ((match = /^(\d{1,2})[/-](\d{4})$/.exec(token))) handled = date(+match[2], +match[1], null);
      else if (/^\d{4}$/.test(token) && +token >= 1990 && +token <= 2100) handled = date(+token, null, null);
      else if (monthOf(token)) handled = date(null, monthOf(token), null);
      else if (/^\d{1,2}$/.test(token) && monthOf(tokens[index + 1] ?? "")) {
        handled = date(null, monthOf(tokens[index + 1]), +token);
        if (handled) index++;
      }
      if (!handled) terms.push(token);
    }
    return { terms, when };
  }

  function textMatches(album, terms) {
    const title = normalizeSearch(album.title);
    const aliases = branchOf(album).aliases;
    return terms.every((term) => title.includes(term) ||
      aliases.some((alias) => alias === term || (term.length > 2 && alias.startsWith(term))));
  }

  const time = (iso) => {
    const [year, month, day] = iso.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };

  function dateMatches(album, when) {
    if (when.conflict) return false;
    if (when.year === null && when.month === null && when.day === null) return true;
    if (!album.start) return false;
    const first = time(album.start);
    const last = Math.max(first, time(album.end || album.start));
    for (let at = first, step = 0; at <= last && step < MAX_DAYS; at += DAY, step++) {
      const date = new Date(at);
      if ((when.year === null || date.getUTCFullYear() === when.year) &&
          (when.month === null || date.getUTCMonth() + 1 === when.month) &&
          (when.day === null || date.getUTCDate() === when.day)) return true;
    }
    return false;
  }

  function filter(albums, { query = "", branch = "", year = "", month = "" } = {}) {
    const { terms, when } = parseQuery(query);
    if (year) constrain(when, "year", Number(year));
    if (month) constrain(when, "month", Number(month));
    return albums.filter((album) =>
      (!branch || album.branch === branch) && textMatches(album, terms) && dateMatches(album, when));
  }

  const newestFirst = (a, b) =>
    (b.start || "").localeCompare(a.start || "") || (b.end || "").localeCompare(a.end || "") ||
    String(a.title).localeCompare(String(b.title), "it");

  const sort = (albums) => [...albums].sort(newestFirst);

  const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

  function monthTitle(key) {
    const [year, month] = key.split("-").map(Number);
    return capitalize(MONTHS[month - 1]) + " " + year;
  }

  // "folder" groups albums by branch, "date" by the month in which they start; newest first.
  function group(albums, mode) {
    const sorted = sort(albums);
    if (mode === "date") {
      const groups = new Map();
      for (const album of sorted) {
        const key = album.start ? album.start.slice(0, 7) : "";
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(album);
      }
      return [...groups].map(([key, items]) => ({ key, title: key ? monthTitle(key) : "Senza data", albums: items }));
    }
    return BRANCHES
      .map((branch) => ({ key: branch.id, title: branch.label, albums: sorted.filter((album) => branchOf(album) === branch) }))
      .filter((entry) => entry.albums.length);
  }

  function years(albums) {
    const found = new Set();
    for (const album of albums)
      for (const value of [album.start, album.end]) if (value) found.add(Number(value.slice(0, 4)));
    return [...found].sort((a, b) => b - a);
  }

  function formatRange(start, end) {
    if (!start) return "";
    const [fromYear, fromMonth, fromDay] = start.split("-").map(Number);
    const [toYear, toMonth, toDay] = (end || start).split("-").map(Number);
    const from = MONTHS[fromMonth - 1];
    const to = MONTHS[toMonth - 1];
    if (fromYear === toYear && fromMonth === toMonth)
      return fromDay === toDay ? `${fromDay} ${from} ${fromYear}` : `${fromDay}–${toDay} ${from} ${fromYear}`;
    if (fromYear === toYear) return `${fromDay} ${from} – ${toDay} ${to} ${fromYear}`;
    return `${fromDay} ${from} ${fromYear} – ${toDay} ${to} ${toYear}`;
  }

  const model = Object.freeze({
    BRANCHES,
    BRANCH_IDS,
    MONTHS,
    normalizeSearch,
    isoDate,
    normalizeUrl,
    parseQuery,
    filter,
    sort,
    group,
    years,
    formatRange,
  });

  if (typeof module === "object" && module.exports) module.exports = model;
  root.FOTO_MODEL = model;
})(typeof window === "object" ? window : globalThis);
