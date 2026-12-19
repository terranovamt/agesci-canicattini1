"use strict";

const M = require("../assets/js/foto-model.js");

const BASE = "/api/foto";
const SEEDED = "photo-albums-seeded-v1";
// Albums found in the NAS archive: they start as drafts, the admin adds the Synology Photos link.
const DRAFTS = [
  ["Veglia 2026", "R/S", "2026-06-30", "2026-06-30", 219],
  ["VDB 2026", "L/C", "2026-06-24", "2026-06-29", 1026],
  ["TKD 2026", "Gruppo", "2026-02-21", "2026-02-22", 554],
  ["Promesse 2026", "L/C", "2026-02-08", "2026-02-08", 428],
  ["Campo invernale 2026", "E/G", "2026-01-02", "2026-01-04", 464],
  ["Tombolone 2025", "R/S", "2025-12-30", "2025-12-31", 418],
  ["VDB invernali 2026", "L/C", "2025-12-27", "2025-12-30", 535],
  ["Luce della pace 2025", "Gruppo", "2025-12-14", "2025-12-14", 85],
  ["Accettazione 2025", "L/C", "2025-12-07", "2025-12-07", 122],
  ["Campo estivo 2025", "E/G", "2025-07-27", "2025-08-03", 2252],
  ["VDB 2025", "L/C", "2025-07-16", "2025-07-20", 1472],
];
const FIELDS = ["title", "url", "branch", "start", "end", "photos", "published"];

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertKeys(value, allowed) {
  if (!object(value) || Object.keys(value).some((key) => !allowed.includes(key)))
    fail(400, "Campi della richiesta non validi");
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(400, label + " non valido");
  return value;
}

function link(value) {
  if (value === undefined || value === null || value === "") return "";
  const href = M.normalizeUrl(value);
  if (!href) fail(400, "Il link deve essere un indirizzo http:// o https:// senza credenziali");
  return href;
}

function period(startValue, endValue) {
  const start = startValue ?? "";
  const end = endValue ?? "";
  if (typeof start !== "string" || typeof end !== "string") fail(400, "Data non valida");
  if (!start && !end) return { start: "", end: "" };
  if (!start) fail(400, "Indica anche la data di inizio");
  if (!M.isoDate(start) || (end && !M.isoDate(end))) fail(400, "Data non valida");
  if (end && end < start) fail(400, "La data di fine precede quella di inizio");
  return { start, end: end || start };
}

function normalize(value) {
  const title = typeof value.title === "string" ? value.title.trim() : "";
  if (!title || title.length > 120 || title.includes("\0")) fail(400, "Titolo mancante o non valido");
  const url = link(value.url);
  const branch = value.branch ?? "Altro";
  if (!M.BRANCH_IDS.includes(branch)) fail(400, "Branca non valida");
  const { start, end } = period(value.start, value.end);
  const photos = value.photos === undefined || value.photos === null || value.photos === ""
    ? null
    : integer(value.photos, 0, 1000000, "Numero di foto");
  const published = value.published === undefined ? !!url : value.published;
  if (typeof published !== "boolean") fail(400, "Pubblicazione non valida");
  if (published && !url) fail(400, "Per pubblicare l'album serve il link");
  return { title, url, branch, start, end, photos, published };
}

function createPhotos(db, people, audit) {
  db.exec(`CREATE TABLE IF NOT EXISTS photo_albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  )`);
  const transaction = (run) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  transaction(() => {
    if (db.prepare("SELECT 1 FROM content WHERE name=?").get(SEEDED)) return;
    for (const [title, branch, start, end, photos] of DRAFTS)
      db.prepare("INSERT INTO photo_albums(data,revision) VALUES(?,1)").run(
        JSON.stringify({ title, url: "", branch, start, end, photos, published: false }),
      );
    db.prepare("INSERT INTO content(name,value) VALUES(?,'1')").run(SEEDED);
  });

  const row = (id) => {
    const entry = db.prepare("SELECT id,data,revision FROM photo_albums WHERE id=?").get(id);
    return entry ? { id: entry.id, data: JSON.parse(entry.data), revision: entry.revision } : null;
  };
  const record = (id) => {
    const entry = row(id);
    return entry ? { id, ...entry.data, revision: entry.revision } : null;
  };
  const records = () =>
    db.prepare("SELECT id,data,revision FROM photo_albums ORDER BY id").all()
      .map((entry) => ({ id: entry.id, ...JSON.parse(entry.data), revision: entry.revision }));
  const publicAlbum = ({ id, title, url, branch, start, end, photos }) => ({ id, title, url, branch, start, end, photos });
  const assertUniqueLink = (url, id) => {
    const clash = url && records().find((album) => album.url === url && album.id !== id);
    if (clash) fail(409, "Questo link è già usato dall'album «" + clash.title + "»");
  };
  const log = (user, operation, created, title) =>
    audit?.record(user, "content.change", "foto", { operation, created, title });

  const create = (value, user) => {
    assertKeys(value, FIELDS);
    const data = normalize(value);
    const saved = transaction(() => {
      assertUniqueLink(data.url, 0);
      const result = db.prepare("INSERT INTO photo_albums(data,revision) VALUES(?,1)").run(JSON.stringify(data));
      return record(Number(result.lastInsertRowid));
    });
    log(user, "create", true, data.title);
    return saved;
  };
  const update = (id, value, user) => {
    assertKeys(value, ["revision", ...FIELDS]);
    const revision = integer(value.revision, 1, Number.MAX_SAFE_INTEGER, "Revisione");
    let data;
    const saved = transaction(() => {
      const current = row(id);
      if (!current) fail(404, "Album non trovato");
      if (current.revision !== revision) fail(409, "Dati modificati: ricarica prima di salvare");
      data = normalize({ ...current.data, ...value });
      assertUniqueLink(data.url, id);
      const result = db.prepare("UPDATE photo_albums SET data=?,revision=revision+1 WHERE id=? AND revision=?")
        .run(JSON.stringify(data), id, revision);
      if (!result.changes) fail(409, "Dati modificati: ricarica prima di salvare");
      return record(id);
    });
    log(user, "update", false, data.title);
    return saved;
  };
  const remove = (id, value, user) => {
    assertKeys(value, ["revision"]);
    const revision = integer(value.revision, 1, Number.MAX_SAFE_INTEGER, "Revisione");
    const title = transaction(() => {
      const current = row(id);
      if (!current) fail(404, "Album non trovato");
      if (current.revision !== revision) fail(409, "Dati modificati: ricarica prima di eliminare");
      db.prepare("DELETE FROM photo_albums WHERE id=? AND revision=?").run(id, revision);
      return current.data.title;
    });
    log(user, "delete", false, title);
    return { ok: true };
  };

  return {
    async handle(route, request, response, { body, send, sessionId }) {
      if (route !== BASE && !route.startsWith(BASE + "/")) return false;
      const method = request.method;
      const reply = (status, value) => {
        send(response, status, value);
        return true;
      };
      if (["GET", "HEAD"].includes(method) && (route === BASE || route === BASE + "/"))
        return reply(200, { albums: records().filter((album) => album.published && album.url).map(publicAlbum) });

      const current = people.user(sessionId(request));
      if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
      if (!current.admin) fail(403, "Gestione foto riservata all'amministratore");
      if (method === "GET" && route === BASE + "/manage") return reply(200, { albums: records() });

      const match = /^\/api\/foto\/albums(?:\/(\d{1,9}))?$/.exec(route);
      if (!match) fail(404, "Risorsa Foto non trovata");
      const id = match[1] === undefined ? undefined : Number(match[1]);
      const allowed = { POST: id === undefined, PATCH: id !== undefined, DELETE: id !== undefined };
      if (!allowed[method]) fail(405, "Metodo non consentito");
      const value = await body(request, 16 * 1024);
      if (method === "POST") return reply(201, create(value, current));
      if (method === "PATCH") return reply(200, update(id, value, current));
      return reply(200, remove(id, value, current));
    },
  };
}

module.exports = { createPhotos };
