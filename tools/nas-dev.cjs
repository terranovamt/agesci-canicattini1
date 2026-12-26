"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { once } = require("node:events");
const { createNasServer } = require("../server/nas.cjs");
const { renderHtml } = require("./site-layout.cjs");

const root = path.resolve(__dirname, "..");
const password = "Nas-local-test-password1-only!";
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
};

async function startNasDev({
  basePath = "",
  censusCodes = "",
  filesDir = "",
  liturgyFetch,
  prayerFetch,
  host = "127.0.0.1",
  dataDir: requestedDataDir,
} = {}) {
  const removeDataDir = !requestedDataDir;
  const dataDir = requestedDataDir
    ? path.resolve(requestedDataDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), "agesci-nas-dev-"));
  let backend;
  const gateway = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (!backend) {
        response.writeHead(503);
        response.end();
        return;
      }
      if (basePath && url.pathname === basePath) {
        response.writeHead(308, { Location: basePath + "/" + url.search });
        response.end();
        return;
      }
      if (basePath) {
        if (!url.pathname.startsWith(basePath + "/")) {
          response.writeHead(404);
          response.end();
          return;
        }
        url.pathname = url.pathname.slice(basePath.length);
      }
      if (/\/index\.html$/.test(url.pathname)) {
        response.writeHead(308, { Location: basePath + url.pathname.replace(/index\.html$/, "") + url.search });
        response.end();
        return;
      }
      if (
        url.pathname.startsWith("/api/") ||
        url.pathname.startsWith("/documents/") ||
        ["/healthz", "/config/site.js", "/calendars/events.json", "/area-riservata/assemblea/dati.js"].includes(
          url.pathname,
        )
      ) {
        const upstream = http.request(
          {
            hostname: "127.0.0.1",
            port: backend.address().port,
            path: request.url,
            method: request.method,
            headers: request.headers,
          },
          (reply) => {
            response.writeHead(reply.statusCode, reply.headers);
            reply.pipe(response);
          },
        );
        upstream.on("error", () => {
          if (!response.headersSent) response.writeHead(502);
          response.end();
        });
        response.on("close", () => upstream.destroy());
        request.pipe(upstream);
        return;
      }
      if (!["GET", "HEAD"].includes(request.method)) {
        response.writeHead(405);
        response.end();
        return;
      }
      if (url.pathname === "/attesa.html") {
        const page = await fs.promises.readFile(path.join(root, "deploy/synology/maintenance.html"));
        response.writeHead(200, { "Content-Type": mime[".html"], "Cache-Control": "no-store" });
        response.end(request.method === "HEAD" ? undefined : page);
        return;
      }
      const requestedPathname = decodeURIComponent(url.pathname);
      const pathname = requestedPathname === "/messa" ? "/messa.html" : requestedPathname;
      const allowed =
        pathname === "/" ||
        ["/index.html", "/messa.html", "/manifest.webmanifest"].includes(pathname) ||
        pathname === "/design-system/area-riservata-responsive.html" ||
        /^\/(?:assets|area-riservata|assemblea|canzoniere|foto|documenti|peg|calendars)\//.test(pathname);
      let file = path.resolve(root, "." + pathname);
      if (!allowed || (!file.startsWith(root + path.sep) && file !== root)) {
        response.writeHead(404);
        response.end();
        return;
      }
      const top = path.relative(root, file).split(path.sep)[0];
      if (
        file !== root &&
        ![
          "index.html",
          "messa.html",
          "manifest.webmanifest",
          "assets",
          "area-riservata",
          "assemblea",
          "canzoniere",
          "foto",
          "documenti",
          "peg",
          "calendars",
        ].includes(top) &&
        pathname !== "/design-system/area-riservata-responsive.html"
      ) {
        response.writeHead(404);
        response.end();
        return;
      }
      const stats = await fs.promises.stat(file);
      if (stats.isDirectory()) {
        if (!pathname.endsWith("/")) {
          response.writeHead(308, { Location: basePath + pathname + "/" + url.search });
          response.end();
          return;
        }
        file = path.join(file, "index.html");
      }
      const source = await fs.promises.readFile(file);
      const content = path.extname(file) === ".html"
        ? Buffer.from(renderHtml(source.toString("utf8"), path.relative(root, file).split(path.sep).join("/")))
        : source;
      response.writeHead(200, {
        "Content-Type": mime[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch {
      if (!response.headersSent) response.writeHead(404);
      response.end();
    }
  });
  gateway.listen(0, host);
  await once(gateway, "listening");
  const origin = `http://${host}:${gateway.address().port}`;
  try {
    backend = await createNasServer({
      dataDir,
      filesDir,
      siteRoot: root,
      password,
      censusCodes,
      publicOrigin: origin,
      basePath,
      secureCookie: false,
      release: "sviluppo-locale",
      liturgyFetch,
      prayerFetch,
    });
    backend.listen(0, "127.0.0.1");
    await once(backend, "listening");
  } catch (error) {
    gateway.close();
    if (removeDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    throw error;
  }
  return {
    origin,
    password,
    async stop() {
      backend.stop();
      gateway.close();
      gateway.closeAllConnections();
      await once(backend, "close");
      if (removeDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

module.exports = { startNasDev };
if (require.main === module) {
  const { startNasDemo } = require("./nas-demo.cjs");
  const dataDir = path.resolve(process.env.NAS_DEV_DATA_DIR || path.join(root, ".local", "nas-dev"));
  const marker = path.join(dataDir, ".demo-seeded");
  const database = path.join(dataDir, "site.sqlite");
  const options = {
    basePath: "/agesci-canicattini1",
    censusCodes: "7654321,7654322,7654323",
    dataDir,
    filesDir: process.env.NAS_FILES_DIR || "",
    host: process.env.NAS_DEV_HOST || "127.0.0.1",
  };
  const start = () => {
    const databaseExists = fs.existsSync(database);
    const isSeeded = fs.existsSync(marker);
    if (databaseExists !== isSeeded)
      throw new Error(
        `Database locale incompleto o senza marker in ${dataDir}. Verifica e fai il backup prima di ripristinare la cartella.`,
      );
    return isSeeded ? startNasDev(options) : startNasDemo(options);
  };
  start()
    .then((app) => {
      if (!fs.existsSync(marker)) fs.writeFileSync(marker, "Database demo inizializzato\n");
      console.log("Anteprima NAS locale: " + app.origin + "/agesci-canicattini1/");
      console.log("Password demo (solo locale): " + app.password);
      console.log("Database demo persistente: " + dataDir);
      console.log("82 soci fittizi, 3 capi, attivita, percorsi e contenuti demo. Nessun dato del NAS.");
      const stop = () => app.stop().then(() => process.exit(0));
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
