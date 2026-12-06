"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { createMonitor } = require("./monitor.cjs");
const { createPeople, validatePassword } = require("./people.cjs");
const { createMembers } = require("./members.cjs");
const { createActivities } = require("./activities.cjs");
const { createCanzoniere } = require("./canzoniere.cjs");
const { createVotes } = require("./votes.cjs");
const { createPrivateDocuments, decodePdf } = require("./private-documents.cjs");
const { createSharedFiles } = require("./shared-files.cjs");
const documents = require("../assets/js/documents-model.js");

const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const SESSION_SECONDS = 8 * 60 * 60;
const PDF_LIMIT = 20 * 1024 * 1024;
const PUBLIC_STATE = new Set(["/assemblea/stato", "/live/stato", "/modifiche/patch", "/modifiche/t", "/presenza"]);

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function body(request, limit = 1024 * 1024) {
  if (Number(request.headers["content-length"]) > limit) fail(413, "Richiesta troppo grande");
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) fail(413, "Richiesta troppo grande");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    fail(400, "JSON non valido");
  }
}

async function createNasServer({
  dataDir,
  filesDir = "",
  siteRoot = path.resolve(__dirname, ".."),
  password,
  censusCodes = "",
  publicOrigin,
  basePath = "",
  secureCookie = true,
  telemetryEnabled = true,
  hostProc = "",
  release = "manual",
} = {}) {
  validatePassword(password);
  if (!publicOrigin || new URL(publicOrigin).origin !== publicOrigin)
    throw new Error("NAS_PUBLIC_ORIGIN deve essere una origine senza percorso");
  if (secureCookie && !publicOrigin.startsWith("https://")) throw new Error("In produzione serve una origine HTTPS");
  if (basePath && !/^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(basePath)) throw new Error("Percorso base NAS non valido");
  fs.mkdirSync(dataDir, { recursive: true });
  const database = new DatabaseSync(path.join(dataDir, "site.sqlite"));
  database.exec(
    "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS content (name TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS pdf (name TEXT PRIMARY KEY, value BLOB NOT NULL); CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);",
  );
  const read = (name) => database.prepare("SELECT value FROM content WHERE name = ?").get(name)?.value;
  const write = (name, value) =>
    database
      .prepare("INSERT INTO content(name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value")
      .run(name, value);
  const transaction = (run) => {
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };
  transaction(() => {
    if (!read("state"))
      write(
        "state",
        JSON.stringify({
          assemblea: { stato: { attiva: false } },
          live: { stato: { pos: 0, max: 0 } },
          modifiche: { patch: null, t: null },
        }),
      );
    if (!read("dati.js"))
      write("dati.js", fs.readFileSync(path.join(siteRoot, "area-riservata/assemblea/dati.js"), "utf8"));
    if (!read("documents")) {
      const seed = path.join(siteRoot, "documents");
      const items = fs.existsSync(path.join(seed, "index.json"))
        ? documents.validate(JSON.parse(fs.readFileSync(path.join(seed, "index.json"), "utf8")))
        : [];
      for (const item of items) {
        database
          .prepare("INSERT INTO pdf(name, value) VALUES (?, ?)")
          .run(item.file, fs.readFileSync(path.join(seed, "pdf", item.file)));
      }
      write("documents", JSON.stringify(items));
    }
  });
  const people = await createPeople(database, password, censusCodes);
  const members = createMembers(database, people);
  const activities = createActivities(database, people);
  const canzoniere = createCanzoniere(database, people);
  const votes = createVotes(database, people);
  const privateDocuments = createPrivateDocuments(database);
  const sharedFiles = createSharedFiles(filesDir, people);
  const streams = new Map();
  const presence = new Map();
  const attempts = new Map();
  const monitor = createMonitor(database, {
    dataDir,
    telemetryEnabled,
    hostProc,
    release,
  });
  const rateLimit = (key, limit, period) => {
    const now = Date.now();
    const current = attempts.get(key);
    if (!current || current.until < now) attempts.set(key, { count: 1, until: now + period });
    else if (++current.count > limit) fail(429, "Troppe richieste: riprova piu tardi");
  };
  const sessionId = (request) => {
    const token = /(?:^|;\s*)nas-session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || "")?.[1];
    return token ? hash(token) : "";
  };
  const authorized = (request) => !!people.user(sessionId(request));
  const cookie = (token, seconds) =>
    `nas-session=${token}; Path=${basePath}/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secureCookie ? "; Secure" : ""}`;
  const state = () => JSON.parse(read("state"));
  const stateValue = (route) => {
    if (route === "/presenza") return Object.fromEntries(presence);
    return (
      route
        .split("/")
        .filter(Boolean)
        .reduce((value, key) => value?.[key], state()) ?? null
    );
  };
  const broadcast = () => {
    for (const [response, route] of streams)
      response.write(`event: put\ndata: ${JSON.stringify({ path: "/", data: stateValue(route) })}\n\n`);
  };
  const send = (response, status, value, type = "application/json; charset=utf-8", headers = {}) => {
    response.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    });
    response.end(type.startsWith("application/json") ? JSON.stringify(value) : value);
  };
  const updateState = (route, value) => {
    if (!object(value)) fail(400, "Stato non valido");
    const next = state();
    const updates = route === "/" ? value : { [route.slice(1)]: value };
    if (Object.keys(updates).some((key) => !["assemblea", "live", "modifiche"].includes(key)))
      fail(400, "Nodo non consentito");
    for (const [key, update] of Object.entries(updates)) {
      if (!object(update)) fail(400, "Nodo non valido");
      if (key === "assemblea") {
        if (!object(update.stato) || typeof update.stato.attiva !== "boolean") fail(400, "Stato assemblea non valido");
        next.assemblea = { stato: { attiva: update.stato.attiva } };
      } else if (key === "live") {
        const { pos, max } = update.stato || {};
        if (
          ![pos, max].every((number) => Number.isSafeInteger(number) && number >= 0 && number <= 100000000) ||
          max < pos
        )
          fail(400, "Posizione live non valida");
        next.live = { stato: { pos, max } };
      } else {
        if (update.patch !== null && (typeof update.patch !== "string" || update.patch.length >= 1000000))
          fail(400, "Modifiche non valide");
        if (update.patch !== null) {
          try {
            if (!object(JSON.parse(update.patch))) fail(400, "Patch non valida");
          } catch {
            fail(400, "Patch non valida");
          }
        }
        next.modifiche = { patch: update.patch, t: Date.now() };
      }
    }
    write("state", JSON.stringify(next));
    broadcast();
  };
  const server = http.createServer(async (request, response) => {
    const requestStart = process.hrtime.bigint();
    let requestPath = "";
    response.once("finish", () => {
      try {
        monitor.request(
          requestPath,
          response.statusCode,
          Number(process.hrtime.bigint() - requestStart) / 1e6,
          String(response.getHeader("Content-Type") || "").startsWith("text/event-stream"),
        );
      } catch {}
    });
    try {
      const url = new URL(request.url, publicOrigin);
      if (basePath && url.pathname !== "/healthz") {
        if (!url.pathname.startsWith(basePath + "/")) fail(404, "Risorsa non trovata");
        url.pathname = url.pathname.slice(basePath.length);
      }
      requestPath = url.pathname;
      const method = request.method;
      const forwardedIp = request.headers["x-real-ip"] || "";
      const ip = /^[a-f0-9:.]{3,45}$/i.test(forwardedIp) ? forwardedIp : request.socket.remoteAddress;
      if (!["GET", "HEAD"].includes(method)) {
        if (request.headers.origin !== publicOrigin) fail(403, "Origine non consentita");
        rateLimit("write:" + ip, 3000, 60000);
      }
      if (url.pathname === "/healthz") return send(response, 200, { ok: true });
      if (url.pathname === "/api/authorize" && method === "GET")
        return send(response, authorized(request) ? 204 : 401, "", "text/plain; charset=utf-8");
      if (await people.handle(url.pathname, request, response,
        { body, send, cookie, sessionId, rateLimit, clearLimit: (key) => attempts.delete(key), ip, seconds: SESSION_SECONDS })) return;
      if (await canzoniere.handle(url.pathname, request, response, { body, send, sessionId, url })) return;
      if (await members.handle(url.pathname, request, response, { body, send, sessionId })) return;
      if (await activities.handle(url.pathname, request, response, { body, send, sessionId })) return;
      if (await votes.handle(url.pathname, request, response, { body, send, sessionId, ip })) return;
      if (await sharedFiles.handle(url.pathname, request, response, { body, send, sessionId, url })) return;
      if (url.pathname === "/api/private-documents") {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        if (method === "GET") return send(response, 200, privateDocuments.list(current));
        if (method === "POST")
          return send(response, 200, privateDocuments.save(current, await body(request, 28 * 1024 * 1024)));
        fail(405, "Metodo non consentito");
      }
      const privatePdf = /^\/api\/private-documents\/([0-9a-f-]{36})\/pdf$/i.exec(url.pathname);
      if (privatePdf && ["GET", "HEAD"].includes(method)) {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        const pdf = privateDocuments.pdf(current, privatePdf[1]);
        return send(response, 200, method === "HEAD" ? "" : pdf, "application/pdf", {
          "Content-Disposition": 'inline; filename="document.pdf"',
        });
      }
      if (url.pathname === "/api/telemetry/config" && method === "GET")
        return send(response, 200, { enabled: monitor.enabled });
      if (url.pathname === "/api/telemetry" && method === "POST") {
        rateLimit("telemetry:" + ip, 1200, 60000);
        monitor.telemetry(await body(request, 8192));
        return send(response, 200, { ok: true });
      }
      if (url.pathname === "/api/metrics" && method === "GET") {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        const view = url.searchParams.get("view") || "full";
        if (!["full", "live", "summary"].includes(view)) fail(400, "Vista metriche non valida");
        if (view !== "live" && !current.admin) fail(403, "Statistiche riservate all'amministratore");
        const devices = [...presence.values()].filter((value) => value.t > Date.now() - 60000).length;
        return send(response, 200, monitor.snapshot(streams.size, devices, view));
      }
      if (url.pathname === "/config/site.js" && ["GET", "HEAD"].includes(method)) {
        return send(
          response,
          200,
          fs.readFileSync(path.join(siteRoot, "config/site.js"), "utf8") +
            "\nwindow.NAS=" + JSON.stringify({ ...people.client(sessionId(request)), basePath }) + ";\n",
          "application/javascript; charset=utf-8",
        );
      }
      if (url.pathname === "/api/session" && method === "GET") {
        const current = people.client(sessionId(request));
        return send(response, 200, { authenticated: !!current.user, ...current });
      }
      if (url.pathname === "/calendars/events.json" && ["GET", "HEAD"].includes(method)) {
        const snapshot = path.join(dataDir, "calendars/events.json");
        return send(
          response,
          200,
          JSON.parse(
            fs.readFileSync(fs.existsSync(snapshot) ? snapshot : path.join(siteRoot, "calendars/events.json"), "utf8"),
          ),
        );
      }
      if (url.pathname === "/api/logout" && method === "POST") {
        database.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId(request));
        return send(response, 200, { ok: true }, undefined, { "Set-Cookie": cookie("", 0) });
      }
      if (url.pathname.startsWith("/api/state/")) {
        const route =
          url.pathname
            .slice("/api/state".length)
            .replace(/\.json$/, "")
            .replace(/\/$/, "") || "/";
        if (method === "GET" && PUBLIC_STATE.has(route)) {
          if (
            request.headers.accept?.includes("text/event-stream") &&
            ["/live/stato", "/modifiche/patch"].includes(route)
          ) {
            if (streams.size >= 500) fail(503, "Limite connessioni live raggiunto");
            monitor.connection(route === "/live/stato" ? url.searchParams.get("visitor") : null);
            response.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store, no-transform",
              "X-Accel-Buffering": "no",
            });
            response.write(
              `retry: 3000\nevent: put\ndata: ${JSON.stringify({ path: "/", data: stateValue(route) })}\n\n`,
            );
            streams.set(response, route);
            response.on("close", () => streams.delete(response));
            return;
          }
          return send(response, 200, stateValue(route));
        }
        const match = /^\/presenza\/([a-zA-Z0-9_-]{1,24})$/.exec(route);
        if (route === "/presenza" && method === "PATCH") {
          if (!authorized(request)) fail(401, "Sessione scaduta");
          const cleanup = await body(request);
          if (
            !object(cleanup) ||
            Object.entries(cleanup).some(([id, value]) => !/^[a-zA-Z0-9_-]{1,24}$/.test(id) || value !== null)
          )
            fail(400, "Pulizia presenze non valida");
          for (const id of Object.keys(cleanup)) presence.delete(id);
          return send(response, 200, { ok: true });
        }
        if (match && ["PUT", "DELETE"].includes(method)) {
          rateLimit("presence:" + ip, 1200, 60000);
          if (method === "DELETE") presence.delete(match[1]);
          else {
            const value = await body(request, 4096);
            if (!object(value) || typeof value.r !== "string" || value.r.length >= 12) fail(400, "Presenza non valida");
            if (!presence.has(match[1]) && presence.size >= 2000) fail(503, "Limite presenze raggiunto");
            presence.set(match[1], { t: Date.now(), r: value.r });
          }
          return send(response, 200, { ok: true });
        }
        if (["PUT", "PATCH"].includes(method) && ["/", "/assemblea", "/live", "/modifiche"].includes(route)) {
          if (!authorized(request)) fail(401, "Sessione scaduta: accedi di nuovo");
          updateState(route, await body(request));
          return send(response, 200, { ok: true });
        }
        fail(404, "Nodo non disponibile");
      }
      if (url.pathname === "/documents/index.json" && ["GET", "HEAD"].includes(method))
        return send(response, 200, JSON.parse(read("documents")));
      if (url.pathname.startsWith("/documents/pdf/") && ["GET", "HEAD"].includes(method)) {
        const name = decodeURIComponent(url.pathname.slice("/documents/pdf/".length));
        if (!documents.safeName(name)) fail(400, "Nome PDF non valido");
        const pdf = database.prepare("SELECT value FROM pdf WHERE name = ?").get(name)?.value;
        if (!pdf) fail(404, "PDF non trovato");
        return send(response, 200, method === "HEAD" ? "" : Buffer.from(pdf), "application/pdf");
      }
      if (url.pathname === "/area-riservata/assemblea/dati.js" && ["GET", "HEAD"].includes(method))
        return send(response, 200, read("dati.js"), "application/javascript; charset=utf-8");
      if (url.pathname === "/api/documents/visibility" && method === "POST") {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        const change = await body(request, 28 * 1024 * 1024);
        if (!object(change) || !["public", "private"].includes(change.source) ||
            !object(change.previous) || !object(change.document))
          fail(400, "Cambio di visibilità documento non valido");
        const targetVisibility = change.source === "public" ? "private" : "public";
        if (change.document.visibility !== targetVisibility)
          fail(400, "Visibilità di destinazione non valida");

        const result = transaction(() => {
          const items = JSON.parse(read("documents"));
          if (change.source === "public") {
            const category = documents.categoryOf(change.previous);
            if (!documents.privateCategories.includes(category))
              fail(400, "I documenti Pubblico e Preparatorio assemblea restano sempre pubblici");
            if (!current.admin && documents.branchCategories.includes(category) &&
                category !== current.serviceBranch)
              fail(403, "Non puoi modificare i documenti di un'altra branca");
            let nextItems;
            try {
              nextItems = documents.apply(items, {
                operation: "delete",
                previous: change.previous,
              });
            } catch (error) {
              fail(409, error.message.replace(/su GitHub/g, "sul NAS"));
            }
            const sourcePdf = database.prepare("SELECT value FROM pdf WHERE name = ?")
              .get(change.previous.file)?.value;
            if (!sourcePdf) fail(404, "PDF pubblico non trovato");
            const document = {
              title: change.document.title,
              description: change.document.description,
              year: change.document.year,
              publishedAt: change.document.publishedAt,
              category: change.document.category,
              visibility: "private",
            };
            const saved = privateDocuments.save(current, {
              operation: "save",
              document,
              content: change.content === undefined ? Buffer.from(sourcePdf).toString("base64") : change.content,
            });
            const removed = database.prepare("DELETE FROM pdf WHERE name = ?").run(change.previous.file);
            if (!removed.changes) fail(404, "PDF pubblico non trovato");
            write("documents", JSON.stringify(nextItems));
            return { visibility: "private", document: saved };
          }

          const sourcePdf = privateDocuments.pdf(current, change.previous.id);
          const publicDocument = {
            title: change.document.title,
            description: change.document.description,
            year: change.document.year,
            publishedAt: change.document.publishedAt,
            category: change.document.category,
            visibility: "public",
          };
          ["assemblyYear", "assemblyType"].forEach((field) => {
            if (change.document[field] !== undefined) publicDocument[field] = change.document[field];
          });
          if (change.document.file !== undefined) {
            if (!documents.safeName(change.document.file)) fail(400, "Nome PDF non valido");
            if (items.some((item) => item.file === change.document.file) ||
                database.prepare("SELECT 1 FROM pdf WHERE name = ?").get(change.document.file))
              fail(409, "Nome PDF già presente nell'archivio pubblico");
            publicDocument.file = change.document.file;
          } else {
            const stem = String(publicDocument.title || "").normalize("NFD")
              .replace(/[\u0300-\u036f]/g, "")
              .toLocaleLowerCase("it")
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-+|-+$/g, "")
              .slice(0, 80)
              .replace(/-+$/g, "") || "documento";
            const id = change.previous.id.replace(/-/g, "");
            for (let length = 8; length <= id.length; length += 4) {
              const candidate = stem + "-" + id.slice(0, length) + ".pdf";
              const exists = items.some((item) => item.file === candidate) ||
                database.prepare("SELECT 1 FROM pdf WHERE name = ?").get(candidate);
              if (!exists) {
                publicDocument.file = candidate;
                break;
              }
            }
            if (!publicDocument.file) fail(409, "Impossibile assegnare un nome univoco al PDF pubblico");
          }
          let nextItems;
          try {
            nextItems = documents.apply(items, { operation: "save", document: publicDocument });
          } catch (error) {
            fail(400, error.message.replace(/su GitHub/g, "sul NAS"));
          }
          const pdf = change.content === undefined ? sourcePdf : decodePdf(change.content);
          privateDocuments.save(current, { operation: "delete", previous: change.previous });
          database.prepare("INSERT INTO pdf(name, value) VALUES (?, ?)").run(publicDocument.file, pdf);
          write("documents", JSON.stringify(nextItems));
          return { visibility: "public", document: publicDocument };
        });
        return send(response, 200, result);
      }
      if (url.pathname === "/api/documents" && method === "POST") {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        const change = await body(request, 28 * 1024 * 1024);
        if (!object(change)) fail(400, "Modifica documento non valida");
        const next = transaction(() => {
          let items;
          try {
            items = documents.apply(JSON.parse(read("documents")), change);
          } catch (error) {
            fail(409, error.message.replace(/su GitHub/g, "sul NAS"));
          }
          if (change.operation === "delete")
            database.prepare("DELETE FROM pdf WHERE name = ?").run(change.previous.file);
          else if (change.content) {
            if (typeof change.content !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(change.content))
              fail(400, "PDF non valido");
            const pdf = decodePdf(change.content);
            database
              .prepare(
                "INSERT INTO pdf(name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
              )
              .run(change.document.file, pdf);
          } else if (!change.previous) fail(400, "PDF mancante");
          write("documents", JSON.stringify(items));
          return items;
        });
        return send(response, 200, next);
      }
      if (url.pathname === "/api/content/dati.js") {
        if (!authorized(request)) fail(401, "Sessione scaduta: accedi di nuovo");
        if (method === "GET") {
          const source = read("dati.js");
          return send(response, 200, { content: Buffer.from(source).toString("base64"), sha: hash(source) });
        }
        if (method === "PUT") {
          const change = await body(request, 2 * 1024 * 1024);
          if (typeof change?.content !== "string") fail(400, "Contenuto mancante");
          const source = Buffer.from(change.content, "base64").toString("utf8");
          if (Buffer.byteLength(source) > 1000000 || !source.includes("window.DATI"))
            fail(400, "Contenuto assemblea non valido");
          if (change.sha !== hash(read("dati.js"))) fail(409, "Contenuti cambiati: ricarica prima di salvare");
          write("dati.js", source);
          return send(response, 200, { sha: hash(source) });
        }
      }
      fail(404, "Risorsa non disponibile");
    } catch (error) {
      if (!response.headersSent)
        send(
          response,
          error.status || 500,
          error.status ? error.message : "Errore interno NAS",
          "text/plain; charset=utf-8",
        );
      else response.destroy();
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [id, value] of presence) if (value.t < now - 90000) presence.delete(id);
    for (const [id, value] of attempts) if (value.until < now) attempts.delete(id);
    database.prepare("DELETE FROM sessions WHERE expires < ?").run(now);
    for (const response of streams.keys()) response.write(": heartbeat\n\n");
  }, 15000);
  cleanup.unref();
  server.on("close", () => {
    clearInterval(cleanup);
    monitor.stop();
    database.close();
  });
  server.stop = () => {
    for (const response of streams.keys()) response.end();
    server.close();
    server.closeIdleConnections();
  };
  return server;
}

module.exports = { createNasServer };

if (require.main === module) {
  createNasServer({
    dataDir: process.env.NAS_DATA_DIR || "/data",
    filesDir: process.env.NAS_FILES_ENABLED === "true" ? "/files" : "",
    password: process.env.NAS_ADMIN_PASSWORD,
    censusCodes: process.env.NAS_CAPO_CODES || "",
    publicOrigin: process.env.NAS_PUBLIC_ORIGIN,
    basePath: "/agesci-canicattini1",
    telemetryEnabled: process.env.NAS_TELEMETRY_ENABLED !== "false",
    hostProc: process.env.NAS_HOST_PROC || "",
    release: process.env.NAS_RELEASE_REVISION || "manual",
  })
    .then((server) => {
      server.listen(Number(process.env.PORT || 3000), "0.0.0.0");
      process.on("SIGTERM", () => server.stop());
      process.on("SIGINT", () => server.stop());
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
