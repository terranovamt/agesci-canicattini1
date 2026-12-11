"use strict";

const CEI_URL = "https://www.chiesacattolica.it/liturgia-del-giorno/";
const RESPONSE_LIMIT = 4 * 1024 * 1024;
const CACHE_MS = 6 * 60 * 60 * 1000;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function validDate(value) {
  if (!/^\d{8}$/.test(value || "")) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function decodeEntities(value) {
  const named = { amp: "&", apos: "'", gt: ">", lt: "<", nbsp: " ", quot: '"', raquo: "»" };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== "#") return named[entity.toLowerCase()] ?? match;
    const hex = entity[1].toLowerCase() === "x";
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function textContent(markup) {
  return decodeEntities(markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\r/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parsePage(html, date) {
  const documentStart = html.indexOf('id="cci_documenti_main_content"');
  const sidebarStart = html.indexOf('class="col-md-4 cci-sidebar-container"', documentStart);
  if (documentStart < 0 || sidebarStart < 0) fail(502, "Pagina liturgica CEI non riconosciuta");
  const main = html.slice(documentStart, sidebarStart);
  const titleMatch = main.match(/<h3\b[^>]*class="[^"]*\bcci_content_single_title\b[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
  const dateMatch = main.match(/<span\b[^>]*class="[^"]*\bcci-data-estesa-liturgia\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const headings = [...main.matchAll(/<h2\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-title\b[^"]*"[^>]*>([\s\S]*?)<\/h2>/gi)];
  if (!titleMatch || !headings.length) fail(502, "Testi liturgici CEI non disponibili per questa data");
  const sections = headings.map((heading, index) => {
    const end = headings[index + 1]?.index ?? main.length;
    const block = main.slice(heading.index + heading[0].length, end);
    const subtitle = block.match(/<h3\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-subtitle\b[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
    const content = block.match(/<div\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-content\b[^"]*"[^>]*>([\s\S]*?)(?=<\/div>\s*(?:<\/div>|$))/i);
    const text = textContent(content ? content[1] : block);
    return {
      title: textContent(heading[1]),
      ...(subtitle ? { subtitle: textContent(subtitle[1]) } : {}),
      text,
    };
  }).filter(section => section.title && section.text);
  if (!sections.length) fail(502, "Testi liturgici CEI vuoti o non disponibili");
  return {
    date,
    dateLabel: textContent(dateMatch?.[1] || ""),
    title: textContent(titleMatch[1]),
    sections,
    source: CEI_URL + "?data-liturgia=" + date,
  };
}

function createLiturgy(fetchImpl = globalThis.fetch, database) {
  const cache = new Map();

  return {
    async handle(pathname, request, response, { body, people, send, sessionId, url }) {
      if (pathname === "/api/liturgy/prayer") {
        if (!["GET", "PUT"].includes(request.method)) return false;
        const currentUser = people.user(sessionId(request));
        if (request.method === "PUT" && !currentUser)
          fail(401, "Sessione scaduta: accedi di nuovo");
        if (request.method === "PUT" && !currentUser.admin &&
            !["L/C", "E/G", "R/S"].includes(currentUser.serviceBranch))
          fail(403, "La modifica delle intenzioni è riservata ai capi con branca di servizio");
        const date = url.searchParams.get("date") || "";
        if (!validDate(date)) fail(400, "Indica una data valida nel formato AAAAMMGG");
        if (request.method === "GET") {
          const prayer = database.prepare("SELECT text,revision,updated FROM liturgy_prayers WHERE date=?").get(date);
          send(response, 200, {
            date,
            text: prayer?.text || "",
            revision: prayer?.revision || 0,
            updated: prayer?.updated || null,
          });
          return true;
        }

        const value = await body(request, 32 * 1024);
        if (!value || typeof value !== "object" || Array.isArray(value) ||
            Object.keys(value).some(key => !["text", "revision"].includes(key)) ||
            typeof value.text !== "string" || !value.text.trim() || value.text.length > 12000 ||
            !Number.isSafeInteger(value.revision) || value.revision < 0)
          fail(400, "Indica un testo e una revisione validi per le intenzioni");
        const text = value.text.replace(/\r\n?/g, "\n").trim();
        const updated = Date.now();
        if (value.revision === 0) {
          const result = database.prepare(
            "INSERT INTO liturgy_prayers(date,text,revision,updated) VALUES(?,?,1,?) ON CONFLICT(date) DO NOTHING",
          ).run(date, text, updated);
          if (!result.changes) fail(409, "Intenzioni già salvate da un altro capo: ricaricale prima di modificare");
          send(response, 200, { date, text, revision: 1, updated });
          return true;
        }
        const result = database.prepare(
          "UPDATE liturgy_prayers SET text=?,revision=revision+1,updated=? WHERE date=? AND revision=?",
        ).run(text, updated, date, value.revision);
        if (!result.changes) fail(409, "Intenzioni modificate da un altro capo: ricaricale prima di salvare");
        send(response, 200, { date, text, revision: value.revision + 1, updated });
        return true;
      }
      if (pathname !== "/api/liturgy") return false;
      if (request.method !== "GET") return false;
      const date = url.searchParams.get("date") || "";
      if (!validDate(date)) fail(400, "Indica una data valida nel formato AAAAMMGG");
      const cached = cache.get(date);
      if (cached && cached.expiresAt > Date.now()) {
        send(response, 200, cached.data);
        return true;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const upstream = await fetchImpl(CEI_URL + "?data-liturgia=" + date, {
          headers: { Accept: "text/html", "User-Agent": "AgesciCanicattini1/1.0" },
          signal: controller.signal,
        });
        if (!upstream.ok) fail(502, "La CEI ha risposto con HTTP " + upstream.status);
        const length = Number(upstream.headers.get("content-length") || 0);
        if (length > RESPONSE_LIMIT) fail(502, "Risposta della CEI troppo grande");
        const html = await upstream.text();
        if (Buffer.byteLength(html, "utf8") > RESPONSE_LIMIT)
          fail(502, "Risposta della CEI troppo grande");
        const data = parsePage(html, date);
        cache.set(date, { data, expiresAt: Date.now() + CACHE_MS });
        if (cache.size > 14) cache.delete(cache.keys().next().value);
        send(response, 200, data);
      } catch (error) {
        if (error.status) throw error;
        throw Object.assign(new Error("Impossibile recuperare la liturgia CEI: " + error.message), { status: 502 });
      } finally {
        clearTimeout(timer);
      }
      return true;
    },
  };
}

module.exports = { createLiturgy, parsePage, validDate };
