(function (root) {
  const TYPES = {
    create: { label: "Creazioni", verb: "Ha creato" },
    update: { label: "Modifiche", verb: "Ha modificato" },
    delete: { label: "Eliminazioni", verb: "Ha eliminato" },
    view: { label: "Aperture pagine", verb: "Ha aperto" },
  };
  const TYPE_ORDER = ["create", "update", "delete", "view"];
  const AREAS = {
    attivita: "Attività",
    percorsi: "Percorsi",
    soci: "Soci",
    documenti: "Documenti",
    archivio: "Archivio file",
    canzoniere: "Canzoniere",
    foto: "Foto",
    persone: "Persone e accessi",
    assemblea: "Assemblea e voto",
    messa: "Messa",
    statistiche: "Statistiche",
    dashboard: "Dashboard",
    sito: "Sito pubblico",
    altro: "Altro",
  };
  const FIELDS = {
    title: "titolo", kind: "tipo", date: "data", endDate: "data finale", feeCents: "quota",
    attendance: "presenze e quote", program: "programma", tasks: "cose da fare", materials: "materiali",
    shopping: "lista della spesa", tournament: "valutazioni", olympiad: "olimpiadi", steps: "tappe",
    closed: "stato", branch: "branca", memberName: "socio", personId: "socio", place: "luogo",
    notes: "note", time: "orario",
  };
  const PAGES = {
    "": "Dashboard", index: "Dashboard", attivita: "Attività", soci: "Soci", documenti: "Documenti",
    persone: "Persone", statistiche: "Statistiche", canzoniere: "Canzoniere", foto: "Foto", messa: "Messa",
    regia: "Regia", setup: "Setup", guida: "Guida",
  };
  const areaRules = [
    [/^events(\/|$)|^\/api\/activities\/events|attivita\.html/, "attivita"],
    [/^paths(\/|$)|^\/api\/activities\/paths/, "percorsi"],
    [/^\/api\/activities/, "attivita"],
    [/^\/api\/members|soci\.html/, "soci"],
    [/^documents$|^\/api\/(documents|content)|documenti\.html/, "documenti"],
    [/^\/api\/files/, "archivio"],
    [/canzoniere/, "canzoniere"],
    [/^foto$|^\/foto(\/|$)|^\/api\/foto|foto\.html/, "foto"],
    [/^\/api\/(people|auth|session|authorize)|persone\.html/, "persone"],
    [/^\/api\/(vote|state)|\/assemblea\//, "assemblea"],
    [/^\/api\/liturgy|messa\.html/, "messa"],
    [/^\/api\/(metrics|telemetry)|statistiche\.html/, "statistiche"],
    [/^\/area-riservata\/(index\.html)?$/, "dashboard"],
  ];
  function type(entry) {
    const action = String(entry?.action || "");
    if (action === "page.view") return "view";
    if (action === "activity.create") return "create";
    if (action === "activity.delete") return "delete";
    if (action === "activity.update") return "update";
    const details = entry?.details || {};
    if (action === "content.change") {
      if (details.operation === "delete") return "delete";
      return details.created === true ? "create" : "update";
    }
    if (details.method === "DELETE") return "delete";
    if (details.method === "POST" && /\/(upload|folder|import)$|^\/api\/(members|people)$/.test(entry.target || ""))
      return "create";
    return "update";
  }
  function area(entry) {
    const target = String(entry?.target || "").replace(/^\/agesci-canicattini1(?=\/)/, "");
    for (const [rule, key] of areaRules) if (rule.test(target)) return key;
    if (entry?.action === "page.view" && !target.startsWith("/area-riservata/")) return "sito";
    return "altro";
  }
  function pageName(target) {
    const path = String(target || "").replace(/^\/agesci-canicattini1(?=\/)/, "");
    const reserved = /^\/area-riservata\/(?:assemblea\/)?([a-z-]*)(?:\.html)?$/.exec(path);
    if (reserved && reserved[1] in PAGES) return PAGES[reserved[1]];
    if (path === "/" || path === "/index.html") return "Home";
    return path.replace(/\.html$/, "").split("/").filter(Boolean).pop() || path;
  }
  function subject(entry) {
    const details = entry?.details || {};
    if (entry?.action === "page.view") return pageName(entry.target);
    const title = details.title || details.file;
    if (title) return String(title);
    if (entry?.action === "content.change") return "Archivio documenti";
    return String(entry?.target || "").replace(/^\/api\//, "").replace(/\//g, " › ");
  }
  function actor(entry) {
    return entry?.actorName === entry?.effectiveName || !entry?.effectiveName
      ? String(entry?.actorName || "Sconosciuto")
      : `${entry.actorName} (come ${entry.effectiveName})`;
  }
  const romeDay = (value) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(value));
  function normalize(entries) {
    return (Array.isArray(entries) ? entries : []).map((entry) => ({
      entry,
      type: type(entry),
      area: area(entry),
      person: String(entry?.actorName || "Sconosciuto"),
      actor: actor(entry),
      subject: subject(entry),
      day: romeDay(entry.createdAt),
      time: entry.createdAt,
    }));
  }
  function matches(item, filter = {}) {
    if (filter.hideViews && item.type === "view") return false;
    if (filter.types?.length && !filter.types.includes(item.type)) return false;
    if (filter.person && item.person !== filter.person) return false;
    if (filter.area && item.area !== filter.area) return false;
    if (filter.day && item.day !== filter.day) return false;
    if (filter.query) {
      const haystack = [item.actor, item.subject, AREAS[item.area], TYPES[item.type].label, item.entry?.target,
        ...(item.entry?.details?.changedFields || []).map((field) => FIELDS[field] || field)]
        .join(" ").toLocaleLowerCase("it-IT");
      if (!String(filter.query).toLocaleLowerCase("it-IT").split(/\s+/).filter(Boolean).every((word) => haystack.includes(word)))
        return false;
    }
    return true;
  }
  const emptyCounts = () => Object.fromEntries(TYPE_ORDER.map((key) => [key, 0]));
  function countBy(items, key) {
    const groups = new Map();
    for (const item of items) {
      const name = item[key];
      if (!groups.has(name)) groups.set(name, { key: name, total: 0, counts: emptyCounts(), areas: new Map(), last: 0 });
      const group = groups.get(name);
      group.total++;
      group.counts[item.type]++;
      group.last = Math.max(group.last, item.time || 0);
      if (key !== "area") group.areas.set(item.area, (group.areas.get(item.area) || 0) + 1);
    }
    return [...groups.values()].sort((a, b) =>
      (b.total - b.counts.view) - (a.total - a.counts.view) || b.total - a.total || String(a.key).localeCompare(String(b.key), "it"));
  }
  function timeline(items, days, now = Date.now()) {
    const result = [];
    for (let offset = days - 1; offset >= 0; offset--) {
      const day = romeDay(now - offset * 86400000);
      if (!result.some((item) => item.day === day)) result.push({ day, total: 0, counts: emptyCounts() });
    }
    const byDay = new Map(result.map((item) => [item.day, item]));
    for (const item of items) {
      const bucket = byDay.get(item.day);
      if (!bucket) continue;
      bucket.total++;
      bucket.counts[item.type]++;
    }
    return result;
  }
  // Consecutive page views by the same person on the same day collapse into one feed row.
  function feed(items) {
    const rows = [];
    for (const item of items) {
      const previous = rows.at(-1);
      if (item.type === "view" && previous?.type === "view" && previous.person === item.person && previous.day === item.day) {
        previous.items.push(item);
        continue;
      }
      rows.push({ type: item.type, person: item.person, day: item.day, items: [item] });
    }
    return rows;
  }
  function summary(items) {
    const changes = items.filter((item) => item.type !== "view");
    const people = new Set(items.map((item) => item.person));
    const areas = countBy(changes.length ? changes : items, "area");
    return { total: items.length, changes: changes.length, people: people.size, topArea: areas[0] || null };
  }
  const api = { TYPES, TYPE_ORDER, AREAS, FIELDS, type, area, subject, actor, romeDay, normalize, matches, countBy, timeline, feed, summary };
  root.AUDIT_MODEL = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window === "object" ? window : globalThis);
