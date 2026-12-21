const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { renderHtml } = require("../tools/site-layout.cjs");

const root = path.join(__dirname, "..");
const read = (file) => {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  return file.endsWith(".html") ? renderHtml(source, file.replace(/\\/g, "/")) : source;
};
const files = (directory) =>
  fs
    .readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? files(path.join(directory, entry.name)) : [path.join(directory, entry.name)],
    );
const pages = [
  ...fs.readdirSync(root).filter((file) => file.endsWith(".html")),
  ...["area-riservata", "assemblea", "canzoniere", "documenti", "foto", "peg"].flatMap((directory) =>
    files(directory).filter((file) => file.endsWith(".html")),
  ),
];
const aliases = {
  "peg/index.html": "peg/edizioni/2026-2028.html",
};
const retiredPages = [
  "area-riservata.html",
  "gestione-documenti.html",
  "PEG.html",
  "setup.html",
  "PEG/PEG2628.html",
  "assemblea/setup.html",
  "assemblea/regia.html",
  "assemblea/guida.html",
  "Assemblea-di-Gruppo/index.html",
  "Assemblea-di-Gruppo/setup.html",
  "Assemblea-di-Gruppo/regia.html",
  "Assemblea-di-Gruppo/guida.html",
];

test("shared HTML fragments render relative links, escape parameters and reject invalid includes", () => {
  for (const [page, prefix] of [["index.html", ""], ["area-riservata/index.html", "../"], ["peg/edizioni/2026-2028.html", "../../"]]) {
    const html = renderHtml('<!-- include:brand --><!-- include:footer --><!-- include:menu-toggle -->', page);
    assert.ok(html.includes('href="' + (prefix || "./") + '"'));
    assert.ok(html.includes('src="' + prefix + 'assets/img/emblema-2colori-canicattini1.webp"'));
    assert.match(html, /id="menu-toggle"/);
    assert.doesNotMatch(html, /<!-- include:|\{\{/);
  }
  const escaped = renderHtml('<!-- include:footer {"caption":"<img> & \\"x\\"","top":"x\\" onclick=\\"bad"} -->', "index.html");
  assert.match(escaped, /&lt;img&gt; &amp; &quot;x&quot;/);
  assert.match(escaped, /href="#x&quot; onclick=&quot;bad"/);
  for (const source of ['<!-- include:unknown -->', '<!-- include:footer {"unknown":"x"} -->',
    '<!-- include:footer {"caption":null} -->', '<!-- include:brand', '<!-- include:footer {bad} -->'])
    assert.throws(() => renderHtml(source, "index.html"));
  assert.throws(() => renderHtml('<!-- include:brand -->', "../index.html"), /Percorso pagina/);
});

test("shared footer shows the seven-character release commit beneath the footer", () => {
  const revision = "ad6f354" + "0".repeat(33);
  const html = renderHtml("<!-- include:footer -->", "index.html", revision);
  assert.match(
    html,
    /<\/footer>\s*<p class="site-build" aria-label="Versione del sito"><code>ad6f354<\/code><\/p>/,
  );
  assert.throws(() => renderHtml("<!-- include:footer -->", "index.html", "not-a-commit"), /commit/i);
});

test("static build publishes only site files and refuses to overwrite source directories", () => {
  const { buildSite } = require("../tools/build-site.cjs");
  const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "agesci-static-"));
  try {
    buildSite(directory);
    const home = fs.readFileSync(path.join(directory, "index.html"), "utf8");
    assert.match(home, /home-documents\.js\?v=[a-f0-9]{12}/);
    assert.match(home, /home\.css\?v=[a-f0-9]{12}/);
    assert.match(home, /src="config\/site\.js"/);
    for (const file of [
      "404.html",
      "index.html",
      "messa.html",
      "assets/css/messa.css",
      "assets/js/messa.js",
      "assets/data/messa-rito.json",
      "assets/css/404.css",
      "assets/fonts/montserrat-latin.woff2",
      "assets/img/foto-gruppo.avif",
      "area-riservata/statistiche.html",
      "canzoniere/index.html",
      "canzoniere/canzone.html",
      "foto/index.html",
    ])
      assert.ok(fs.existsSync(path.join(directory, file)), file);
    assert.match(home, /<footer class="site-footer">/);
    assert.match(home, /class="brand" href="\.\/"/);
    assert.doesNotMatch(home, /<!-- include:/);
    for (const file of ["server", "tools", ".git", "README.md", "nas.env"])
      assert.equal(fs.existsSync(path.join(directory, file)), false, file);
    assert.throws(() => buildSite(root), /sovrascrivere/);
    assert.throws(() => buildSite(path.join(root, "assets")), /sovrascrivere/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("the root contains the home and direct Messa HTML pages", () => {
  assert.deepEqual(
    fs.readdirSync(root).filter((file) => file.endsWith(".html")),
    ["404.html", "index.html", "messa.html"],
  );
});

test("Messa is a standalone page, not an Attività section", () => {
  const activities = read("area-riservata/attivita.html");
  const messa = read("messa.html");
  assert.doesNotMatch(activities, /messa-today-tab|messa-panel|Messa oggi/i);
  assert.match(messa, /id="messa-content"/);
  assert.match(messa, /assets\/js\/messa\.js/);
  assert.doesNotMatch(messa, /name="robots" content="noindex"/);
  assert.match(messa, /class="messa-access-card"/);
  assert.match(messa, /id="messa-faithful-readonly"/);
  assert.doesNotMatch(messa, /messa-faithful-editor|messa-faithful-save|messa-faithful-text/);
  assert.match(messa, /id="messa-faithful-status"[^>]*aria-live="polite"/);
  assert.match(messa, /class="site-footer"/);
  const home = read("index.html");
  assert.match(home, /id="messa-home-link"[^>]*data-messa-link hidden/);
  assert.match(home, /assets\/js\/messa-home\.js/);
  for (const [file, href] of [
    ["index.html", 'href="messa"'],
    ["documenti/index.html", 'href="../messa"'],
    ["canzoniere/index.html", 'href="../messa"'],
    ["canzoniere/canzone.html", 'href="../messa"'],
    ["foto/index.html", 'href="../messa"'],
    ["peg/edizioni/2026-2028.html", 'href="../../messa"'],
  ])
    assert.ok(read(file).includes(href), file + " includes Messa in the public navigation");
});

test("public assembly contains only its document page, not legacy tools", () => {
  assert.deepEqual(fs.readdirSync(path.join(root, "assemblea")), ["index.html"]);
  for (const page of retiredPages) assert.ok(!fs.existsSync(path.join(root, page)), page);
});

test("public Canzoniere has an index and a slug-based song detail page", () => {
  assert.deepEqual(fs.readdirSync(path.join(root, "canzoniere")).sort(), ["canzone.html", "index.html"]);
  const home = read("index.html");
  assert.match(home, /href="canzoniere\/">Apri il Canzoniere/);
  for (const page of ["canzoniere/index.html", "canzoniere/canzone.html"]) {
    const html = read(page);
    assert.match(html, /class="brand"/);
    assert.match(html, /class="site-footer"/);
    assert.match(html, /id="menu-toggle"/);
    assert.match(html, /<script src="[^"]*canzoniere-model\.js" defer><\/script>/);
    assert.match(html, /<script src="[^"]*canzoniere(?:-song)?\.js" defer><\/script>/);
  }
  assert.match(read("canzoniere/index.html"), /id="song-list"[^>]*aria-busy="true"/);
  const songPage = read("canzoniere/canzone.html");
  assert.match(songPage, /id="song-detail"[^>]*aria-busy="true"/);
  for (const id of ["auto-scroll", "display-mode-toggle", "display-mode-indicator", "scroll-correction",
    "song-settings-panel", "song-settings-toggle",
    "playlist-controls", "playlist-previous", "playlist-next", "print-chords", "print-song", "playlist-print"])
    assert.match(songPage, new RegExp(`id="${id}"`));
  assert.doesNotMatch(songPage, /add-song-to-playlist|Aggiungi alla scaletta/);
  const canzoniereIndex = read("canzoniere/index.html");
  assert.match(canzoniereIndex, /id="song-filter-toggle"/);
  assert.match(canzoniereIndex, /id="published-playlists"/);
  assert.doesNotMatch(canzoniereIndex, /La tua scaletta|Genera una scaletta|personal-playlist|playlist-generator|quick-presets/);
  assert.match(read("assets/css/canzoniere.css"), /prefers-reduced-motion:\s*reduce/);
  assert.match(read("assets/css/canzoniere.css"), /@media print/);
  assert.match(read("assets/css/messa.css"), /@media print/);
  assert.match(read("assets/css/messa.css"), /\.messa-status--loaded\s*\{\s*display:\s*none\s*!important/);
  for (const id of ["messa-date-previous", "messa-date-picker", "messa-date-next"])
    assert.match(read("messa.html"), new RegExp(`id="${id}"`));
  assert.doesNotMatch(read("canzoniere/index.html") + read("canzoniere/canzone.html"), /<script[^>]+(?:src|href)="https?:/);
});

test("Canzoniere exposes manager CRUD, leader playlist tools, import preview and backup", () => {
  const page = read("area-riservata/canzoniere.html");
  const controller = read("assets/js/canzoniere-admin.js");
  assert.match(page, /name="robots" content="noindex"/);
  assert.match(page, /class="reserved-header"/);
  for (const id of ["admin-songs-panel", "admin-tags-panel", "admin-albums-panel",
    "admin-presets-panel", "admin-playlists-panel", "admin-backup-panel",
    "admin-leader-tools-panel", "leader-playlist-add-form", "admin-song-form",
    "admin-chordpro-preview", "admin-import-preview",
    "admin-import-confirm", "admin-backup-json", "admin-backup-chordpro"])
    assert.match(page, new RegExp(`id="${id}"`));
  assert.match(page, /accept="\.txt,\.cho,\.pro,text\/plain,application\/octet-stream"/);
  assert.match(controller, /!window\.ACCESSO\?\.verificata\(\)/);
  assert.match(controller, /user\.serviceBranch/);
  assert.match(controller, /request\("\/manage"\)/);
  assert.match(controller, /window\.confirm\(/);
  assert.match(controller, /state\[kind\] = snapshot/);
  assert.match(controller, /M\.parseChordProDocument/);
  assert.match(controller, /M\.formatChordPro/);
  assert.doesNotMatch(controller, /innerHTML/);
});

test("canonical directories have no obsolete or case-duplicate entries", () => {
  const directories = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.ok(directories.includes("peg"));
  assert.ok(!directories.includes("PEG"));
  assert.ok(!directories.includes("Assemblea-di-Gruppo"));
});

function localTarget(page, reference) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(reference)) return null;
  const base = read(page).match(/<base\s+href=["']([^"']+)["']/i)?.[1];
  const normalizedPage = page.replace(/\\/g, "/");
  if (reference.startsWith("/"))
    assert.ok(reference.startsWith("/agesci-canicattini1/"), `${page}: ${reference} must stay under the site prefix`);
  const url = new URL(reference, new URL(base ?? normalizedPage, "https://example.test/agesci-canicattini1/"));
  assert.ok(url.pathname.startsWith("/agesci-canicattini1/"), `${page}: ${reference} escapes the site`);
  let file = decodeURIComponent(url.pathname.slice("/agesci-canicattini1/".length));
  if (file === "attesa.html") return null; // NAS-only maintenance route, not part of the static build.
  if (file.endsWith("/") || !file) file += "index.html";
  else if (!path.extname(file) && !fs.existsSync(path.join(root, file)) &&
    fs.existsSync(path.join(root, file + ".html"))) file += ".html";
  return file;
}

test("all pages, stylesheets and manifests resolve local references under a Pages project prefix", () => {
  for (const page of pages) {
    for (const [, reference] of read(page).matchAll(/\b(?:href|src|data-documents-url)=["']([^"']+)["']/g)) {
      const file = localTarget(page, reference);
      if (file !== null && !file.startsWith("documents/"))
        assert.ok(fs.existsSync(path.join(root, file)), `${page}: ${reference}`);
    }
  }
  for (const stylesheet of [...files("assets"), ...files("area-riservata/assemblea")].filter((file) =>
    file.endsWith(".css"),
  )) {
    for (const [, reference] of read(stylesheet).matchAll(/url\(["']?([^)"']+)["']?\)/g)) {
      const file = localTarget(stylesheet, reference);
      if (file !== null) assert.ok(fs.existsSync(path.join(root, file)), `${stylesheet}: ${reference}`);
    }
  }
  for (const file of ["manifest.webmanifest", "area-riservata/assemblea/manifest.webmanifest"]) {
    const manifest = JSON.parse(read(file));
    for (const reference of [manifest.start_url, ...manifest.icons.map((icon) => icon.src)]) {
      assert.ok(fs.existsSync(path.join(root, localTarget(file, reference))), `${file}: ${reference}`);
    }
    const base = "https://example.test/agesci-canicattini1/" + file;
    assert.ok(new URL(manifest.start_url, base).pathname.startsWith(new URL(manifest.scope, base).pathname));
  }
});

test("current PEG entry selects its edition preserving query and section hash", () => {
  for (const [page, destination] of Object.entries(aliases)) {
    const html = read(page);
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    for (const search of ["", "?foo=example&vista=schermo", "?embed&solo=limiti"]) {
      let actual;
      vm.runInNewContext(script, {
        location: {
          search,
          hash: "#3.2",
          replace: (value) => {
            actual = value;
          },
        },
      });
      assert.equal(localTarget(page, actual), destination, page);
      const url = new URL(actual, "https://example.test/agesci-canicattini1/" + page);
      assert.equal(url.search, search, page);
      assert.equal(url.hash, "#3.2", page);
    }
    const fallback = html.match(/http-equiv="refresh" content="0;url=([^"]+)"/)[1];
    assert.equal(localTarget(page, fallback), destination, page);
    assert.ok(html.includes('href="' + fallback + '"'), `${page}: fallback link`);
  }
});

test("canonical navigation avoids legacy entry pages and home links point outside their section", () => {
  const legacy = new Set([...retiredPages, ...Object.keys(aliases).filter((page) => page !== "peg/index.html")]);
  for (const page of pages.filter((page) => !legacy.has(page))) {
    for (const [, reference] of read(page).matchAll(/\bhref="([^"]+)"/g)) {
      const target = localTarget(page, reference);
      assert.ok(target === null || !legacy.has(target), `${page}: ${reference} uses a legacy entry`);
    }
  }
  assert.match(read("area-riservata/index.html"), /class="brand" href="\.\.\/"/);
  assert.match(read("peg/edizioni/2026-2028.html"), /class="brand" href="\.\.\/\.\.\/"/);
  assert.match(read("peg/edizioni/2026-2028.html"), /href="\.\.\/\.\.\/#eventi"/);
});

test("shared configuration publishes assembly edits into the migrated data directory", () => {
  const context = {
    window: {},
    location: { search: "", pathname: "/", origin: "https://site.test" },
    URLSearchParams,
    document: { getElementById: () => null },
  };
  vm.runInNewContext(read("config/site.js"), context);
  assert.equal(context.window.LIVE.url, "https://site.test/api/state/");
  context.location.pathname = "/agesci-canicattini1/area-riservata/assemblea/index.html";
  vm.runInNewContext(read("config/site.js"), context);
  assert.equal(context.window.LIVE.basePath, "/agesci-canicattini1");
  assert.equal(context.window.LIVE.url, "https://site.test/agesci-canicattini1/api/state/");
  assert.ok(fs.existsSync(path.join(root, "area-riservata/assemblea/dati.js")));
  context.location.search = "?vista=principale";
  vm.runInNewContext(read("config/site.js"), context);
  assert.equal(context.window.LIVE.ruolo, "regia");
  for (const page of [
    "index.html",
    "area-riservata/index.html",
    "area-riservata/documenti.html",
    "area-riservata/assemblea/index.html",
    "area-riservata/assemblea/regia.html",
    "area-riservata/assemblea/setup.html",
  ]) {
    const scripts = [...read(page).matchAll(/<script src="([^"]+)"/g)].map(([, src]) => localTarget(page, src));
    assert.ok(scripts.includes("config/site.js"), page);
    assert.ok(scripts.indexOf("config/site.js") < scripts.indexOf("assets/js/shared/accesso.js") || !scripts.includes("assets/js/shared/accesso.js"), page);
  }
});

test("public assembly documents and PEG stay independent of restricted tools", () => {
  const html = read("assemblea/index.html");
  assert.match(html, /data-documents-url="\.\.\/documents\/index.json"/);
  assert.match(html, /data-site-root="\.\.\/"/);
  assert.doesNotMatch(html, /(?:config\/site|shared\/accesso|shared\/assemblea)\.js|firebase/i);
  assert.match(read("index.html"), /href="assemblea\/"/);
  assert.match(read("area-riservata/index.html"), /href="assemblea\/setup.html"/);
  assert.match(read("area-riservata/index.html"), /href="assemblea\/regia.html"/);
  assert.match(read("area-riservata/assemblea/setup.html"), /href="\.\.\/"/);
});

test("assembly explainer appears on home and preparatory page with four articles behind Scopri di più", () => {
  for (const [file, pdf] of [
    ["index.html", "documents/pdf/RegolamentoAssembleaCanicattini1.pdf"],
    ["assemblea/index.html", "../documents/pdf/RegolamentoAssembleaCanicattini1.pdf"],
  ]) {
    const card = read(file).match(/<aside class="assembly-explainer"[\s\S]*?<\/aside>/)[0];
    assert.match(card, /class="assembly-explainer-title">Cos’è l’Assemblea di Gruppo\?</);
    assert.match(card, /<details class="assembly-explainer-more">\s*<summary>Scopri di più<\/summary>/);
    assert.deepEqual(
      [...card.matchAll(/class="assembly-explainer-ref">([^<]+)</g)].map((match) => match[1]),
      ["Art. 1", "Art. 3", "Artt. 10–11", "Artt. 14–15"],
    );
    for (const [, cite] of card.matchAll(/class="assembly-explainer-cite">([^<]+)</g)) {
      assert.match(cite, /^\(art\. \d+(, c\. \d+)?\)$/);
    }
    assert.ok(card.includes(`href="${pdf}"`));
  }
});

test("public archive has year and text search and the home limits recent documents to four", () => {
  const archive = read("documenti/index.html");
  assert.match(archive, /id="documents-year"/);
  assert.match(archive, /id="documents-search"/);
  assert.match(archive, /data-order="latest"/);
  assert.doesNotMatch(archive, /(?:config\/site|shared\/accesso|shared\/assemblea)\.js|data-limit=/);
  assert.match(read("index.html"), /data-order="latest"\s+data-limit="4"/);
  assert.match(read("index.html"), /href="documenti\/"/);
});
