const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { startNasDev } = require("../tools/nas-dev.cjs");

const basePath = "/agesci-canicattini1";

async function session(app) {
  let cookie = "";
  const request = async (route, method = "GET", data, headers = {}) => {
    const raw = Buffer.isBuffer(data);
    const response = await fetch(app.origin + basePath + route, {
      method,
      headers: {
        Origin: app.origin,
        ...(raw ? { "Content-Type": "application/octet-stream" } : { "Content-Type": "application/json" }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: data === undefined ? undefined : raw ? data : JSON.stringify(data),
    });
    if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    return response;
  };
  const login = async (code, first = false) => {
    const response = await request("/api/auth/login", "POST", first
      ? { code, password: app.password, confirmation: app.password, temporary: "Canicattini1" }
      : { code, password: app.password });
    if (response.status !== 200) throw new Error(await response.text());
  };
  return { request, login };
}

test("shared archive is disabled without a configured folder", async () => {
  const app = await startNasDev({ basePath });
  try {
    const { request, login } = await session(app);
    assert.equal((await request("/api/files")).status, 401);
    await login("23816938");
    assert.deepEqual(await (await request("/api/files")).json(), { enabled: false });
    assert.equal((await request("/api/files/content?path=a.pdf")).status, 409);
  } finally {
    await app.stop();
  }
});

test("shared archive lists, serves, uploads and deletes real files inside the synced folder only", async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agesci-files-outside-"));
  const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), "agesci-files-"));
  fs.mkdirSync(path.join(filesDir, "L-C", "Caccia 2026"), { recursive: true });
  fs.mkdirSync(path.join(filesDir, "@eaDir"));
  fs.writeFileSync(path.join(filesDir, "L-C", "Caccia 2026", "Programma è pronto.pdf"), "%PDF-1.7\nLC");
  fs.writeFileSync(path.join(filesDir, "Verbale CoCa.docx"), "docx");
  fs.writeFileSync(path.join(filesDir, "~bozza.tmp"), "temp");
  fs.writeFileSync(path.join(filesDir, "desktop.ini"), "ini");
  fs.writeFileSync(path.join(outside, "segreto.txt"), "outside");
  let linked = true;
  try {
    fs.symlinkSync(outside, path.join(filesDir, "Fuori"), "junction");
  } catch {
    linked = false;
  }
  const app = await startNasDev({ basePath, censusCodes: "7654321", filesDir });
  try {
    const chief = await session(app);
    const admin = await session(app);
    assert.equal((await chief.request("/api/files")).status, 401);
    await admin.login("23816938");
    await chief.login("7654321", true);

    const root = await (await chief.request("/api/files")).json();
    assert.equal(root.enabled, true);
    assert.equal(root.canDelete, false);
    assert.deepEqual(root.entries.map((entry) => [entry.name, entry.type]), [["L-C", "folder"], ["Verbale CoCa.docx", "file"]]);

    const nested = await (await chief.request("/api/files?path=" + encodeURIComponent("L-C/Caccia 2026"))).json();
    assert.deepEqual(nested.entries.map((entry) => entry.name), ["Programma è pronto.pdf"]);
    for (const bad of ["..", "L-C/../..", "L-C/./x", "/L-C", "@eaDir", "L-C\\..\\.."])
      assert.equal((await chief.request("/api/files?path=" + encodeURIComponent(bad))).status, 400, bad);
    if (linked) {
      assert.equal((await chief.request("/api/files?path=Fuori")).status, 404);
      assert.equal((await chief.request("/api/files/content?path=" + encodeURIComponent("Fuori/segreto.txt"))).status, 404);
    }

    let response = await chief.request("/api/files/content?path=" + encodeURIComponent("L-C/Caccia 2026/Programma è pronto.pdf"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.match(response.headers.get("content-disposition"), /^inline; .*filename\*=UTF-8''Programma%20%C3%A8%20pronto\.pdf$/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), "%PDF-1.7\nLC");
    response = await chief.request("/api/files/content?path=" + encodeURIComponent("Verbale CoCa.docx"));
    assert.match(response.headers.get("content-disposition"), /^attachment;/);

    const found = await (await chief.request("/api/files/search?q=" + encodeURIComponent("programma e"))).json();
    assert.deepEqual(found.results.map((item) => item.path), ["L-C/Caccia 2026/Programma è pronto.pdf"]);

    const photo = Buffer.from("foto");
    response = await chief.request("/api/files/upload?path=L-C&name=" + encodeURIComponent("Uscita.heic"), "POST", photo);
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { path: "L-C/Uscita.heic", size: 4 });
    assert.deepEqual(fs.readFileSync(path.join(filesDir, "L-C", "Uscita.heic")), photo);
    assert.deepEqual(fs.readdirSync(path.join(filesDir, "L-C")).sort(), ["Caccia 2026", "Uscita.heic"]);
    response = await chief.request("/api/files/upload?path=L-C&name=" + encodeURIComponent("Uscita.heic"), "POST", Buffer.from("altro"));
    assert.equal(response.status, 409);
    assert.deepEqual(fs.readFileSync(path.join(filesDir, "L-C", "Uscita.heic")), photo);
    for (const name of ["../evil.pdf", "~temp.pdf", "nome.", "con.txt", "a:b.pdf", ""])
      assert.equal((await chief.request("/api/files/upload?path=L-C&name=" + encodeURIComponent(name), "POST", photo)).status, 400, name);
    assert.equal((await chief.request("/api/files/upload?path=L-C&name=x.pdf", "POST", photo, { Origin: "https://evil.example" })).status, 403);

    response = await chief.request("/api/files/folder", "POST", { path: "L-C", name: "Campi" });
    assert.equal(response.status, 200);
    assert.ok(fs.statSync(path.join(filesDir, "L-C", "Campi")).isDirectory());
    assert.equal((await chief.request("/api/files/folder", "POST", { path: "L-C", name: "Campi" })).status, 409);

    assert.equal((await chief.request("/api/files?path=" + encodeURIComponent("L-C/Uscita.heic"), "DELETE")).status, 403);
    assert.ok(fs.existsSync(path.join(filesDir, "L-C", "Uscita.heic")));
    assert.equal((await admin.request("/api/files?path=L-C", "DELETE")).status, 400);
    assert.equal((await admin.request("/api/files?path=" + encodeURIComponent("L-C/Uscita.heic"), "DELETE")).status, 200);
    assert.equal(fs.existsSync(path.join(filesDir, "L-C", "Uscita.heic")), false);
    assert.ok(fs.existsSync(path.join(outside, "segreto.txt")));
  } finally {
    await app.stop();
    fs.rmSync(filesDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
