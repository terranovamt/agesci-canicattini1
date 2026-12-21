"use strict";

const CEI_URL = "https://www.chiesacattolica.it/liturgia-del-giorno/";
const LA_DOMENICA_URL = "https://www.la-domenica.it/";
const RESPONSE_LIMIT = 4 * 1024 * 1024;
const CACHE_MS = 6 * 60 * 60 * 1000;
const PRAYER_CACHE_MS = 60 * 60 * 1000;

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
  const named = {
    agrave: "à", amp: "&", apos: "'", eacute: "é", egrave: "è", gt: ">", hellip: "…",
    igrave: "ì", ldquo: "“", lsquo: "‘", lt: "<", nbsp: " ", ograve: "ò", quot: '"',
    raquo: "»", rdquo: "”", rsquo: "’", ugrave: "ù",
  };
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

function htmlAttribute(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]) : "";
}

function findLaDomenicaPrayerLink(html) {
  const anchors = html.match(/<a\b[^>]*>/gi) || [];
  const anchor = anchors.find(tag => htmlAttribute(tag, "title").trim().toLowerCase() === "preghiera dei fedeli");
  if (!anchor) fail(502, "La Domenica non espone il link alla Preghiera dei fedeli");
  const href = htmlAttribute(anchor, "href");
  let url;
  try {
    url = new URL(href, LA_DOMENICA_URL);
  } catch {
    fail(502, "Il link alla Preghiera dei fedeli di La Domenica non è valido");
  }
  if (url.protocol !== "https:" || url.origin !== new URL(LA_DOMENICA_URL).origin)
    fail(502, "Il link alla Preghiera dei fedeli non appartiene a La Domenica");
  return url;
}

function parseLaDomenicaPrayer(html, pageUrl) {
  const targetId = new URL(pageUrl).hash.slice(1);
  const sections = [...html.matchAll(/<section\b[^>]*>[\s\S]*?<\/section>/gi)];
  let section = targetId
    ? sections.find(match => htmlAttribute(match[0].match(/<section\b[^>]*>/i)[0], "id") === targetId)?.[0]
    : "";
  const isPrayerSection = value => {
    const heading = value.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    return heading && textContent(heading[1]).replace(/\s+/g, " ").trim().toLowerCase() === "preghiera dei fedeli";
  };
  if (!section || !isPrayerSection(section))
    section = sections.find(match => isPrayerSection(match[0]))?.[0] || "";
  if (!section) fail(502, "La pagina di La Domenica non contiene la Preghiera dei fedeli");
  const paragraph = section.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  const text = paragraph ? textContent(paragraph[1]) : "";
  if (!text) fail(502, "La Preghiera dei fedeli di La Domenica è vuota");
  return text;
}

function parsePage(html, date) {
  const documentStart = html.indexOf('id="cci_documenti_main_content"');
  const sidebarClass = html.indexOf('class="col-md-4 cci-sidebar-container"', documentStart);
  const sidebarStart = sidebarClass < 0 ? -1 : html.lastIndexOf("<", sidebarClass);
  if (documentStart < 0 || sidebarStart < 0) fail(502, "Pagina liturgica CEI non riconosciuta");
  const main = html.slice(documentStart, sidebarStart);
  const titles = [...main.matchAll(/<h3\b[^>]*class="[^"]*\bcci_content_single_title\b[^"]*"[^>]*>([\s\S]*?)<\/h3>/gi)];
  const firstSection = /<h2\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-title\b[^"]*"/i.exec(main);
  const titlesBeforeSections = firstSection
    ? titles.filter(title => title.index < firstSection.index)
    : titles;
  const titleMatch = titles.find(title => /\bMESSA DEL GIORNO\b/i.test(textContent(title[1]))) ||
    titlesBeforeSections.at(-1) || titles[0];
  const dateMatch = main.match(/<span\b[^>]*class="[^"]*\bcci-data-estesa-liturgia\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  if (!titleMatch) fail(502, "Testi liturgici CEI non disponibili per questa data");
  const titleEnd = titles.find(title => title.index > titleMatch.index)?.index ?? main.length;
  const celebration = main.slice(titleMatch.index, titleEnd);
  const headings = [...celebration.matchAll(/<h2\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-title\b[^"]*"[^>]*>([\s\S]*?)<\/h2>/gi)];
  if (!headings.length) fail(502, "Testi liturgici CEI non disponibili per questa data");
  const sections = headings.map((heading, index) => {
    const end = headings[index + 1]?.index ?? celebration.length;
    const block = celebration.slice(heading.index + heading[0].length, end);
    const subtitle = block.match(/<h3\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-subtitle\b[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
    const content = block.match(/<div\b[^>]*class="[^"]*\bcci-liturgia-giorno-section-content\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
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

function createLiturgy(fetchImpl = globalThis.fetch, database, prayerFetch = globalThis.fetch) {
  const cache = new Map();
  const prayerCache = new Map();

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
          if (prayer?.revision) {
            send(response, 200, {
              date, text: prayer.text, revision: prayer.revision, updated: prayer.updated,
            });
            return true;
          }
          const dateValue = date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6, 8);
          if (new Date(dateValue + "T00:00:00Z").getUTCDay() !== 0) {
            send(response, 200, { date, text: "", revision: 0, updated: null });
            return true;
          }
          const cachedPrayer = prayerCache.get(date);
          if (cachedPrayer?.expiresAt > Date.now()) {
            send(response, 200, {
              date, text: cachedPrayer.text, revision: 0, updated: null, source: cachedPrayer.source,
            });
            return true;
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          try {
            const readPage = async pageUrl => {
              const upstream = await prayerFetch(pageUrl, {
                headers: { Accept: "text/html", "User-Agent": "AgesciCanicattini1/1.0" },
                signal: controller.signal,
              });
              if (!upstream.ok) fail(502, "La Domenica ha risposto con HTTP " + upstream.status);
              const length = Number(upstream.headers.get("content-length") || 0);
              if (length > RESPONSE_LIMIT) fail(502, "Risposta di La Domenica troppo grande");
              const html = await upstream.text();
              if (Buffer.byteLength(html, "utf8") > RESPONSE_LIMIT)
                fail(502, "Risposta di La Domenica troppo grande");
              return html;
            };
            const home = await readPage(LA_DOMENICA_URL);
            const source = findLaDomenicaPrayerLink(home);
            const page = await readPage(source.href);
            const text = parseLaDomenicaPrayer(page, source.href);
            prayerCache.set(date, { text, source: source.href, expiresAt: Date.now() + PRAYER_CACHE_MS });
            if (prayerCache.size > 14) prayerCache.delete(prayerCache.keys().next().value);
            send(response, 200, { date, text, revision: 0, updated: null, source: source.href });
          } catch (error) {
            if (error.status) throw error;
            throw Object.assign(
              new Error("Impossibile recuperare la Preghiera dei fedeli da La Domenica: " + error.message),
              { status: 502 },
            );
          } finally {
            clearTimeout(timer);
          }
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

module.exports = {
  createLiturgy,
  findLaDomenicaPrayerLink,
  parseLaDomenicaPrayer,
  parsePage,
  validDate,
};
