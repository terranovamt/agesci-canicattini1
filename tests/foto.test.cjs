const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { test } = require("node:test");
const { createNasServer } = require("../server/nas.cjs");
const { renderHtml } = require("../tools/site-layout.cjs");
const M = require("../assets/js/foto-model.js");
const AUDIT_MODEL = require("../assets/js/audit-model.js");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const password = "Foto-test-password1!";
const basePath = "/agesci-canicattini1";
const share = (name) => "https://photos.example.com/share/" + name;

async function openServer(directory) {
  const server = await createNasServer({
    dataDir: directory,
    password,
    censusCodes: "7654321",
    basePath,
    publicOrigin: "http://localhost",
    secureCookie: false,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (route, method = "GET", value, session = "", headers = {}) =>
    fetch(origin + basePath + route, {
      method,
      headers: {
        Origin: "http://localhost",
        "Content-Type": "application/json",
        ...(session ? { Cookie: session } : {}),
        ...headers,
      },
      body: value === undefined ? undefined : typeof value === "string" ? value : JSON.stringify(value),
    });
  return {
    request,
    api: (route = "", method = "GET", value, session = "", headers = {}) =>
      request("/api/foto" + route, method, value, session, headers),
    async login(code = "23816938") {
      const response = await request("/api/auth/login", "POST", {
        code, password, confirmation: password, temporary: "Canicattini1",
      });
      assert.equal(response.status, 200, await response.clone().text());
      return response.headers.get("set-cookie").split(";")[0];
    },
    async close() {
      server.stop();
      await once(server, "close");
    },
  };
}

async function withServer(prefix, run) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  let app;
  try {
    app = await openServer(directory);
    await run(app, directory);
  } finally {
    await app?.close();
    await fsp.rm(directory, { recursive: true, force: true });
  }
}

const catalog = [
  { id: 1, title: "Campo estivo 2025", branch: "E/G", start: "2025-07-27", end: "2025-08-03", photos: 2252 },
  { id: 2, title: "VDB 2025", branch: "L/C", start: "2025-07-16", end: "2025-07-20", photos: 1472 },
  { id: 3, title: "Accettazione 2025", branch: "L/C", start: "2025-12-07", end: "2025-12-07", photos: null },
  { id: 4, title: "Veglia 2026", branch: "R/S", start: "2026-06-30", end: "2026-06-30", photos: 219 },
  { id: 5, title: "Gita sociale", branch: "Gruppo", start: "", end: "", photos: null },
];
const ids = (list) => list.map((album) => album.id);

test("album search understands titles, branches and dates written in different ways", () => {
  const find = (query, more = {}) => ids(M.filter(catalog, { query, ...more }));
  assert.deepEqual(find(""), [1, 2, 3, 4, 5]);
  assert.deepEqual(find("campo estivo"), [1]);
  assert.deepEqual(find("  CAMPO   Èstivo "), [1]);
  assert.deepEqual(find("luglio 2025"), [1, 2]);
  assert.deepEqual(find("agosto"), [1]);
  assert.deepEqual(find("27 luglio"), [1]);
  assert.deepEqual(find("20 luglio"), [2]);
  assert.deepEqual(find("21 luglio"), []);
  assert.deepEqual(find("27/07/2025"), [1]);
  assert.deepEqual(find("2025-12"), [3]);
  assert.deepEqual(find("12/2025"), [3]);
  assert.deepEqual(find("dic 2025"), [3]);
  assert.deepEqual(find("2026"), [4]);
  assert.deepEqual(find("lupetti"), [2, 3]);
  assert.deepEqual(find("lupetti dicembre"), [3]);
  assert.deepEqual(find("esploratori 2025"), [1]);
  assert.deepEqual(find("gruppo"), [5]);
  assert.deepEqual(find("gita"), [5]);
  assert.deepEqual(find("campo 2024"), []);
  // Two different years or months can never describe the same album.
  assert.deepEqual(find("2025 2026"), []);
  assert.deepEqual(find("luglio dicembre"), []);
});

test("search filters combine with the branch, year and month selects", () => {
  const find = (filters) => ids(M.filter(catalog, filters));
  assert.deepEqual(find({ branch: "R/S" }), [4]);
  assert.deepEqual(find({ year: "2025" }), [1, 2, 3]);
  assert.deepEqual(find({ year: 2025, month: 8 }), [1]);
  assert.deepEqual(find({ month: "7" }), [1, 2]);
  assert.deepEqual(find({ query: "2026", year: "2025" }), []);
  assert.deepEqual(find({ query: "luglio", month: "12" }), []);
  assert.deepEqual(find({ query: "luglio", month: "7", year: "2025", branch: "L/C" }), [2]);
  // Albums without dates are only listed while no date is requested.
  assert.deepEqual(find({ year: "2025", branch: "Gruppo" }), []);
  assert.deepEqual(find({ branch: "Gruppo" }), [5]);
});

test("albums are grouped by branch folder or by month, newest first", () => {
  const folders = M.group(catalog, "folder");
  assert.deepEqual(folders.map((entry) => [entry.key, ids(entry.albums)]), [
    ["L/C", [3, 2]], ["E/G", [1]], ["R/S", [4]], ["Gruppo", [5]],
  ]);
  assert.equal(folders[0].title, "L/C · Lupetti e Coccinelle");
  const months = M.group(catalog, "date");
  assert.deepEqual(months.map((entry) => [entry.title, ids(entry.albums)]), [
    ["Giugno 2026", [4]], ["Dicembre 2025", [3]], ["Luglio 2025", [1, 2]], ["Senza data", [5]],
  ]);
  assert.deepEqual(M.group([], "folder"), []);
  assert.deepEqual(M.years(catalog), [2026, 2025]);
  assert.deepEqual(M.years([{ start: "2025-12-30", end: "2026-01-02" }]), [2026, 2025]);
});

test("date ranges are written the Italian way", () => {
  assert.equal(M.formatRange("2025-07-27", "2025-07-27"), "27 luglio 2025");
  assert.equal(M.formatRange("2025-07-16", "2025-07-20"), "16–20 luglio 2025");
  assert.equal(M.formatRange("2025-07-27", "2025-08-03"), "27 luglio – 3 agosto 2025");
  assert.equal(M.formatRange("2025-12-30", "2026-01-02"), "30 dicembre 2025 – 2 gennaio 2026");
  assert.equal(M.formatRange("2025-07-27"), "27 luglio 2025");
  assert.equal(M.formatRange(""), "");
});

test("only plain web links and real calendar dates are accepted", () => {
  assert.equal(M.normalizeUrl("  https://photos.example.com/share/AbC#/albums  "),
    "https://photos.example.com/share/AbC#/albums");
  assert.equal(M.normalizeUrl("http://nas.example.com:5000/mo/sharing/Xyz"), "http://nas.example.com:5000/mo/sharing/Xyz");
  for (const unsafe of ["javascript:alert(1)", "data:text/html,<b>x</b>", "ftp://nas.example.com/a",
    "https://user:secret@photos.example.com/", "//photos.example.com/a", "photos.example.com", "", "   ", null,
    "https://photos.example.com/" + "a".repeat(1000)])
    assert.equal(M.normalizeUrl(unsafe), "", String(unsafe).slice(0, 40));
  assert.equal(M.isoDate("2025-02-28"), true);
  for (const wrong of ["2025-02-30", "2025-7-1", "25-07-01", "2025-13-01", "", null, 20250701])
    assert.equal(M.isoDate(wrong), false, String(wrong));
});

test("the admin creates, hides, republishes and deletes albums and the public list follows at once", async () => {
  await withServer("agesci-foto-api-", async (app) => {
    const anonymous = await app.api();
    assert.equal(anonymous.status, 200);
    assert.equal(anonymous.headers.get("cache-control"), "no-store");
    assert.deepEqual(await anonymous.json(), { albums: [] }, "albums without a link stay out of the public page");

    const admin = await app.login();
    const manage = await (await app.api("/manage", "GET", undefined, admin)).json();
    assert.equal(manage.albums.length, 11);
    assert.ok(manage.albums.every((album) => album.published === false && album.url === "" && album.revision === 1));
    const summer = manage.albums.find((album) => album.title === "Campo estivo 2025");
    assert.deepEqual({ ...summer, id: 0 }, {
      id: 0, title: "Campo estivo 2025", url: "", branch: "E/G", start: "2025-07-27", end: "2025-08-03",
      photos: 2252, published: false, revision: 1,
    });

    const created = await app.api("/albums", "POST", {
      title: "  Uscita di prova  ", url: " " + share("abc") + " ", branch: "L/C", start: "2026-10-04", photos: 12,
    }, admin);
    assert.equal(created.status, 201);
    const album = await created.json();
    assert.deepEqual({ ...album, id: 0 }, {
      id: 0, title: "Uscita di prova", url: share("abc"), branch: "L/C", start: "2026-10-04", end: "2026-10-04",
      photos: 12, published: true, revision: 1,
    });

    const shown = await (await app.api()).json();
    assert.deepEqual(shown.albums, [{
      id: album.id, title: "Uscita di prova", url: share("abc"), branch: "L/C", start: "2026-10-04",
      end: "2026-10-04", photos: 12,
    }]);

    const hidden = await (await app.api("/albums/" + album.id, "PATCH", { revision: 1, published: false }, admin)).json();
    assert.equal(hidden.revision, 2);
    assert.equal(hidden.url, share("abc"), "hiding keeps the link");
    assert.deepEqual((await (await app.api()).json()).albums, []);
    assert.equal((await app.api("/albums/" + album.id, "PATCH", { revision: 1, title: "Vecchia" }, admin)).status, 409);

    const draft = manage.albums.find((entry) => entry.title === "VDB 2025");
    const linked = await app.api("/albums/" + draft.id, "PATCH", {
      revision: draft.revision, url: share("vdb-2025"), published: true,
    }, admin);
    assert.equal(linked.status, 200);
    const publicAlbums = (await (await app.api()).json()).albums;
    assert.deepEqual(publicAlbums.map((entry) => entry.title), ["VDB 2025"]);
    assert.equal(publicAlbums[0].photos, 1472);

    const clash = await app.api("/albums/" + album.id, "PATCH", { revision: 2, url: share("vdb-2025") }, admin);
    assert.equal(clash.status, 409);
    assert.match(await clash.text(), /già usato dall'album «VDB 2025»/);

    const gone = await app.api("/albums/" + album.id, "DELETE", { revision: 2 }, admin);
    assert.equal(gone.status, 200);
    assert.deepEqual(await gone.json(), { ok: true });
    assert.equal((await app.api("/albums/" + album.id, "DELETE", { revision: 2 }, admin)).status, 404);
    assert.equal((await app.api("/albums/" + draft.id, "DELETE", { revision: 1 }, admin)).status, 409);
    const rest = await (await app.api("/manage", "GET", undefined, admin)).json();
    assert.equal(rest.albums.length, 11);
    assert.equal(rest.albums.some((entry) => entry.id === album.id), false);
  });
});

test("the seeded drafts are created once and never come back after a deletion", async () => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "agesci-foto-seed-"));
  try {
    let app = await openServer(directory);
    let admin = await app.login();
    let manage = await (await app.api("/manage", "GET", undefined, admin)).json();
    assert.equal(manage.albums.length, 11);
    const first = manage.albums[0];
    assert.equal((await app.api("/albums/" + first.id, "DELETE", { revision: first.revision }, admin)).status, 200);
    await app.close();

    app = await openServer(directory);
    admin = await app.login();
    manage = await (await app.api("/manage", "GET", undefined, admin)).json();
    assert.equal(manage.albums.length, 10);
    assert.equal(manage.albums.some((album) => album.title === first.title), false);
    await app.close();
  } finally {
    await fsp.rm(directory, { recursive: true, force: true });
  }
});

test("only the administrator can read the draft list or change albums", async () => {
  await withServer("agesci-foto-access-", async (app) => {
    const admin = await app.login();
    const [seed] = (await (await app.api("/manage", "GET", undefined, admin)).json()).albums;
    const chief = await app.login("7654321");
    const body = { title: "Intruso", url: share("x") };
    for (const [session, expected] of [["", 401], [chief, 403]]) {
      assert.equal((await app.api("/manage", "GET", undefined, session)).status, expected);
      assert.equal((await app.api("/albums", "POST", body, session)).status, expected);
      assert.equal((await app.api("/albums/" + seed.id, "PATCH", { revision: 1, title: "X" }, session)).status, expected);
      assert.equal((await app.api("/albums/" + seed.id, "DELETE", { revision: 1 }, session)).status, expected);
    }
    assert.equal((await app.api("", "GET", undefined, chief)).status, 200, "chiefs read the public list");
    const forged = await app.api("/albums", "POST", body, admin, { Origin: "https://evil.example" });
    assert.equal(forged.status, 403);
    const untouched = (await (await app.api("/manage", "GET", undefined, admin)).json()).albums;
    assert.equal(untouched.length, 11);
  });
});

test("album data is validated on the server", async () => {
  await withServer("agesci-foto-validation-", async (app) => {
    const admin = await app.login();
    const post = (value) => app.api("/albums", "POST", value, admin);
    const ok = { title: "Valido", url: share("valido"), branch: "E/G", start: "2026-05-01", end: "2026-05-02" };
    for (const [label, value] of [
      ["missing title", { ...ok, title: "   " }],
      ["long title", { ...ok, title: "T".repeat(121) }],
      ["script link", { ...ok, url: "javascript:alert(1)" }],
      ["credentials in link", { ...ok, url: "https://admin:secret@photos.example.com/x" }],
      ["unknown branch", { ...ok, branch: "Z/Z" }],
      ["impossible date", { ...ok, start: "2026-02-30" }],
      ["end before start", { ...ok, start: "2026-05-03" }],
      ["end without start", { title: "Valido", end: "2026-05-02" }],
      ["negative photos", { ...ok, photos: -1 }],
      ["fractional photos", { ...ok, photos: 1.5 }],
      ["textual photos", { ...ok, photos: "12" }],
      ["published without link", { title: "Bozza", published: true }],
      ["unknown field", { ...ok, owner: "x" }],
      ["array body", [ok]],
    ]) assert.equal((await post(value)).status, 400, label);
    assert.equal((await post("{not json")).status, 400);
    assert.equal((await post({ ...ok, title: "T".repeat(20000) })).status, 413);

    const draft = await post({ title: "Bozza senza link" });
    assert.equal(draft.status, 201);
    const saved = await draft.json();
    assert.deepEqual({ ...saved, id: 0 }, {
      id: 0, title: "Bozza senza link", url: "", branch: "Altro", start: "", end: "", photos: null,
      published: false, revision: 1,
    });
    const patch = (value) => app.api("/albums/" + saved.id, "PATCH", { revision: 1, ...value }, admin);
    assert.equal((await patch({ published: true })).status, 400, "a draft cannot go public without a link");
    assert.equal((await patch({ end: "2026-05-02" })).status, 400);
    assert.equal((await patch({ start: "2026-05-04", end: "2026-05-02" })).status, 400);
    assert.equal((await patch({ revision: "1" })).status, 400);
    const dated = await (await patch({ start: "2026-05-04" })).json();
    assert.deepEqual([dated.start, dated.end, dated.revision], ["2026-05-04", "2026-05-04", 2]);

    for (const [method, route] of [["PUT", "/albums/1"], ["POST", "/albums/1"], ["PATCH", "/albums"],
      ["DELETE", "/albums"], ["GET", "/albums"]])
      assert.equal((await app.api(route, method, method === "GET" ? undefined : {}, admin)).status, 405, method + route);
    assert.equal((await app.api("/albums/abc", "DELETE", { revision: 1 }, admin)).status, 404);
    assert.equal((await app.api("/altro", "GET", undefined, admin)).status, 404);
    assert.equal((await app.api("/albums/999999", "PATCH", { revision: 1 }, admin)).status, 404);
  });
});

test("album changes are written to the administrator audit log under the Foto area", async () => {
  await withServer("agesci-foto-audit-", async (app) => {
    const admin = await app.login();
    const created = await (await app.api("/albums", "POST", { title: "Album tracciato", url: share("log") }, admin)).json();
    await app.api("/albums/" + created.id, "PATCH", { revision: 1, title: "Album tracciato bis" }, admin);
    await app.api("/albums/" + created.id, "DELETE", { revision: 2 }, admin);
    const { entries } = await (await app.request("/api/audit", "GET", undefined, admin)).json();
    const changes = entries.filter((entry) => entry.target === "foto");
    assert.deepEqual(changes.map((entry) => entry.details.operation).sort(), ["create", "delete", "update"]);
    assert.equal(entries.some((entry) => entry.action === "data.change" && String(entry.target).startsWith("/api/foto")),
      false, "no duplicate generic entry");
    const items = AUDIT_MODEL.normalize(changes);
    assert.ok(items.every((item) => item.area === "foto"));
    assert.deepEqual(items.map((item) => [item.type, item.subject]).sort(), [
      ["create", "Album tracciato"], ["delete", "Album tracciato bis"], ["update", "Album tracciato bis"],
    ]);
  });
  assert.equal(AUDIT_MODEL.area({ action: "page.view", target: "/agesci-canicattini1/foto/" }), "foto");
  assert.equal(AUDIT_MODEL.area({ action: "page.view", target: "/area-riservata/foto.html" }), "foto");
  assert.equal(AUDIT_MODEL.AREAS.foto, "Foto");
});

test("public Foto page offers search, branch/year/month filters and the two views", () => {
  const html = renderHtml(read("foto/index.html"), "foto/index.html");
  assert.match(html, /<body class="docs-page foto-page">/);
  for (const id of ["photo-filters", "photo-search", "photo-branch", "photo-year", "photo-month", "photo-clear",
    "photo-view-folder", "photo-view-date", "photo-status", "photo-results", "photo-retry"])
    assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<a href="\.\/" aria-current="page">Foto<\/a>/);
  assert.match(html, /src="\.\.\/assets\/js\/foto-model\.js"[^>]*>\s*<\/script>\s*<script[^>]*src="\.\.\/assets\/js\/foto\.js"/);
  assert.doesNotMatch(html, /<!-- include:/);
  const script = read("assets/js/foto.js");
  assert.match(script, /link\.target = "_blank";\s*link\.rel = "noopener noreferrer";/);
  assert.doesNotMatch(script, /innerHTML/);
});

test("every public page links the Foto page and the reserved area has an admin manager", () => {
  const pages = {
    "index.html": 'href="foto/"',
    "messa.html": 'href="foto/"',
    "documenti/index.html": 'href="../foto/"',
    "assemblea/index.html": 'href="../foto/"',
    "canzoniere/index.html": 'href="../foto/"',
    "canzoniere/canzone.html": 'href="../foto/"',
    "peg/edizioni/2026-2028.html": 'href="../../foto/"',
  };
  for (const [page, link] of Object.entries(pages))
    assert.ok(read(page).includes(`<a ${link}>Foto</a>`), page);
  const admin = renderHtml(read("area-riservata/foto.html"), "area-riservata/foto.html");
  for (const id of ["foto-admin", "photo-admin-new", "photo-admin-list", "photo-admin-form", "photo-admin-name",
    "photo-admin-url", "photo-admin-branch", "photo-admin-start", "photo-admin-end", "photo-admin-photos",
    "photo-admin-published", "photo-admin-save"])
    assert.match(admin, new RegExp(`id="${id}"`), id);
  assert.match(admin, /<meta name="robots" content="noindex"/);
  assert.match(read("assets/js/area-dashboard.js"), /\["Album foto", "foto\.html", "photo"\]/);
  assert.match(read("area-riservata/index.html"), /data-icon="photo"/);
  assert.match(read("assets/img/area-icons.svg"), /<symbol id="photo"/);
  assert.match(read("deploy/synology/nginx.conf"), /area-riservata\/\(\?:attivita\|documenti\|foto\|/);
});
