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
    assert.equal((await request("/api/files?path=a.txt", "DELETE")).status, 401);
    assert.equal((await request("/api/files/rename", "POST", { path: "a.txt", name: "b.txt" })).status, 401);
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
    assert.equal(root.canDelete, true);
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
    for (const method of ["GET", "HEAD"]) {
      response = await chief.request("/api/files/content?download=1&path=" + encodeURIComponent("L-C/Caccia 2026/Programma è pronto.pdf"), method);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-disposition"), /^attachment; .*filename\*=UTF-8''Programma%20%C3%A8%20pronto\.pdf$/);
      assert.equal(await response.text(), method === "HEAD" ? "" : "%PDF-1.7\nLC");
    }
    const quotedName = "Verbale d'assemblea (copia).pdf";
    fs.writeFileSync(path.join(filesDir, quotedName), "%PDF-1.7\nverbale");
    response = await chief.request("/api/files/content?download=1&path=" + encodeURIComponent(quotedName));
    assert.match(response.headers.get("content-disposition"),
      /^attachment; .*filename\*=UTF-8''Verbale%20d%27assemblea%20%28copia%29\.pdf$/);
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

    assert.equal((await chief.request("/api/files?path=" + encodeURIComponent("L-C/Uscita.heic"), "DELETE")).status, 200);
    assert.equal(fs.existsSync(path.join(filesDir, "L-C", "Uscita.heic")), false);
    assert.equal((await chief.request("/api/files/upload?path=L-C&name=Uscita.heic", "POST", photo)).status, 200);
    assert.equal((await admin.request("/api/files?path=L-C", "DELETE")).status, 409);
    assert.equal((await admin.request("/api/files?path=" + encodeURIComponent("L-C/Uscita.heic"), "DELETE")).status, 200);
    assert.equal(fs.existsSync(path.join(filesDir, "L-C", "Uscita.heic")), false);
    assert.ok(fs.existsSync(path.join(outside, "segreto.txt")));
  } finally {
    await app.stop();
    fs.rmSync(filesDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

async function archive(t) {
  const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), "agesci-files-edit-"));
  const app = await startNasDev({ basePath, censusCodes: "7654321", filesDir });
  t.after(async () => {
    await app.stop();
    fs.rmSync(filesDir, { recursive: true, force: true });
  });
  const chief = await session(app);
  await chief.login("7654321", true);
  return { filesDir, ...chief };
}

test("chiefs explicitly replace or keep both uploads, including concurrent duplicate names", async t => {
  const { filesDir, request } = await archive(t);
  fs.writeFileSync(path.join(filesDir, "Verbale.pdf"), "originale");
  fs.writeFileSync(path.join(filesDir, "Verbale_1.pdf"), "prima copia");
  const upload = (name, text, conflict = "") => request(
    "/api/files/upload?name=" + encodeURIComponent(name) + "&conflict=" + conflict, "POST", Buffer.from(text));
  let response = await upload("Verbale.pdf", "nuovo");
  assert.equal(response.status, 409);
  assert.deepEqual((await response.json()).conflict, { name: "Verbale.pdf", canReplace: true });
  assert.equal(fs.readFileSync(path.join(filesDir, "Verbale.pdf"), "utf8"), "originale");
  const responses = await Promise.all([upload("Verbale.pdf", "A", "keep-both"), upload("Verbale.pdf", "B", "keep-both")]);
  const paths = [];
  for (const result of responses) {
    assert.equal(result.status, 200, await result.clone().text());
    paths.push((await result.json()).path);
  }
  assert.deepEqual(paths.sort(), ["Verbale_2.pdf", "Verbale_3.pdf"]);
  assert.deepEqual(paths.map(file => fs.readFileSync(path.join(filesDir, file), "utf8")).sort(), ["A", "B"]);
  response = await upload("Verbale.pdf", "sostituito", "replace");
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).path, "Verbale.pdf");
  assert.equal(fs.readFileSync(path.join(filesDir, "Verbale.pdf"), "utf8"), "sostituito");
  assert.equal((await upload("Verbale.pdf", "", "replace")).status, 400);
  assert.equal(fs.readFileSync(path.join(filesDir, "Verbale.pdf"), "utf8"), "sostituito");
  assert.equal((await upload("Verbale.pdf", "bad", "overwrite")).status, 400);
  fs.mkdirSync(path.join(filesDir, "Cartella.pdf"));
  response = await upload("Cartella.pdf", "bad", "replace");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict.canReplace, false);
  assert.ok(fs.statSync(path.join(filesDir, "Cartella.pdf")).isDirectory());
  const longName = "a".repeat(124) + ".pdf";
  assert.equal((await upload(longName, "first")).status, 200);
  response = await upload(longName, "second", "keep-both");
  assert.equal(response.status, 200);
  const numbered = (await response.json()).path;
  assert.equal(numbered.length, 128);
  assert.match(numbered, /_1\.pdf$/);
  assert.equal(fs.readdirSync(filesDir).some(name => name.startsWith("~agesci-")), false);
});

test("chiefs move files and entire folders, resolving conflicts without merging or losing contents", async t => {
  const { filesDir, request } = await archive(t);
  fs.mkdirSync(path.join(filesDir, "Partenza", "Campo", "Foto"), { recursive: true });
  fs.mkdirSync(path.join(filesDir, "Arrivo", "Campo"), { recursive: true });
  fs.writeFileSync(path.join(filesDir, "Partenza", "Verbale.pdf"), "nuovo");
  fs.writeFileSync(path.join(filesDir, "Arrivo", "Verbale.pdf"), "precedente");
  fs.writeFileSync(path.join(filesDir, "Partenza", "Campo", "Foto", "a.jpg"), "foto");
  fs.writeFileSync(path.join(filesDir, "Arrivo", "Campo", "note.txt"), "note");
  const move = (source, destination, conflict) => request("/api/files/move", "POST", { path: source, destination, conflict });
  let response = await move("Partenza/Verbale.pdf", "Arrivo");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict.canReplace, true);
  assert.equal(fs.readFileSync(path.join(filesDir, "Partenza", "Verbale.pdf"), "utf8"), "nuovo");
  response = await move("Partenza/Verbale.pdf", "Arrivo", "keep-both");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).path, "Arrivo/Verbale_1.pdf");
  assert.equal(fs.existsSync(path.join(filesDir, "Partenza", "Verbale.pdf")), false);
  assert.equal(fs.readFileSync(path.join(filesDir, "Arrivo", "Verbale.pdf"), "utf8"), "precedente");
  response = await move("Arrivo/Verbale_1.pdf", "Partenza");
  assert.equal(response.status, 200);
  fs.writeFileSync(path.join(filesDir, "Partenza", "Verbale.pdf"), "sostituzione");
  response = await move("Partenza/Verbale.pdf", "Arrivo", "replace");
  assert.equal(response.status, 200);
  assert.equal(fs.readFileSync(path.join(filesDir, "Arrivo", "Verbale.pdf"), "utf8"), "sostituzione");
  assert.equal(fs.existsSync(path.join(filesDir, "Partenza", "Verbale.pdf")), false);
  response = await move("Partenza/Campo", "Arrivo", "replace");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict.canReplace, false);
  response = await move("Partenza/Campo", "Arrivo", "keep-both");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).path, "Arrivo/Campo_1");
  assert.equal(fs.readFileSync(path.join(filesDir, "Arrivo", "Campo_1", "Foto", "a.jpg"), "utf8"), "foto");
  assert.equal(fs.readFileSync(path.join(filesDir, "Arrivo", "Campo", "note.txt"), "utf8"), "note");
  assert.equal(fs.existsSync(path.join(filesDir, "Partenza", "Campo")), false);
  response = await move("Arrivo/Campo_1", "");
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(fs.readFileSync(path.join(filesDir, "Campo_1", "Foto", "a.jpg"), "utf8"), "foto");
});

test("moves reject root, traversal, self descendants, invalid destinations and external links", async t => {
  const { filesDir, request } = await archive(t);
  fs.mkdirSync(path.join(filesDir, "Campo", "Foto"), { recursive: true });
  fs.writeFileSync(path.join(filesDir, "Campo", "note.txt"), "note");
  for (const [source, destination, expected] of [
    ["", "Campo", 400], ["Campo", "Campo", 400], ["Campo", "Campo/Foto", 400],
    ["Campo", "", 400], ["Campo/note.txt", "Campo", 400],
    ["../altro", "", 400], ["Campo/note.txt", "../altro", 400],
    ["Campo/note.txt", "Campo/note.txt", 400], ["Campo/note.txt", "Assente", 404],
    ["Campo/note.txt", "@eaDir", 400],
  ]) {
    const response = await request("/api/files/move", "POST", { path: source, destination });
    assert.equal(response.status, expected, source + " -> " + destination);
    assert.equal(fs.readFileSync(path.join(filesDir, "Campo", "note.txt"), "utf8"), "note");
  }
  assert.equal((await request("/api/files/move", "POST", { path: "Campo" })).status, 400);
  const deep = ["d".repeat(100), "e".repeat(100)];
  await fs.promises.mkdir(path.join(filesDir, ...deep), { recursive: true });
  fs.writeFileSync(path.join(filesDir, "Campo", "n".repeat(100) + ".txt"), "percorso lungo");
  const tooLong = await request("/api/files/move", "POST", { path: "Campo", destination: deep.join("/") });
  assert.equal(tooLong.status, 400);
  assert.match(await tooLong.text(), /percorso troppo lungo/);
  assert.equal(fs.existsSync(path.join(filesDir, ...deep, "Campo")), false);
  assert.equal(fs.readFileSync(path.join(filesDir, "Campo", "note.txt"), "utf8"), "note");
  assert.equal((await request("/api/files/move", "POST", { path: "Campo", destination: "" },
    { Origin: "https://evil.example" })).status, 403);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agesci-files-move-outside-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "note.txt"), "esterno");
  fs.symlinkSync(outside, path.join(filesDir, "Esterno"), "junction");
  assert.equal((await request("/api/files/move", "POST", { path: "Campo/note.txt", destination: "Esterno" })).status, 404);
  assert.equal((await request("/api/files/move", "POST", { path: "Esterno/note.txt", destination: "" })).status, 404);
  const response = await request("/api/files/upload?name=Esterno&conflict=replace", "POST", Buffer.from("bad"));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict.canReplace, false);
  assert.equal(fs.readFileSync(path.join(outside, "note.txt"), "utf8"), "esterno");
});

test("chiefs rename files and folders with the same explicit duplicate choices as moves", async t => {
  const { filesDir, request } = await archive(t);
  fs.mkdirSync(path.join(filesDir, "Campo"));
  fs.writeFileSync(path.join(filesDir, "Campo", "Note.txt"), "note");
  fs.writeFileSync(path.join(filesDir, "Altro.txt"), "altro");
  fs.writeFileSync(path.join(filesDir, "Prova.txt"), "prova");
  const rename = (source, name, conflict) => request("/api/files/rename", "POST", { path: source, name, conflict });
  let response = await rename("Campo", "Campo rinominato");
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).path, "Campo rinominato");
  assert.equal(fs.existsSync(path.join(filesDir, "Campo")), false);
  assert.equal(fs.readFileSync(path.join(filesDir, "Campo rinominato", "Note.txt"), "utf8"), "note");
  response = await rename("Campo rinominato", "campo rinominato");
  assert.equal(response.status, 200, await response.clone().text());
  assert.ok(fs.readdirSync(filesDir).includes("campo rinominato"), "case-only folder rename is not a conflict with itself");
  response = await rename("campo rinominato/Note.txt", "note.txt");
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(fs.readdirSync(path.join(filesDir, "campo rinominato")), ["note.txt"]);
  response = await rename("Prova.txt", "Altro.txt");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict.canReplace, true);
  assert.equal(fs.readFileSync(path.join(filesDir, "Prova.txt"), "utf8"), "prova");
  response = await rename("Prova.txt", "Altro.txt", "keep-both");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).path, "Altro_1.txt");
  assert.equal(fs.existsSync(path.join(filesDir, "Prova.txt")), false);
  assert.equal(fs.readFileSync(path.join(filesDir, "Altro.txt"), "utf8"), "altro");
  response = await rename("Altro_1.txt", "Altro.txt", "replace");
  assert.equal(response.status, 200);
  assert.equal(fs.readFileSync(path.join(filesDir, "Altro.txt"), "utf8"), "prova");
  assert.equal(fs.existsSync(path.join(filesDir, "Altro_1.txt")), false);
  fs.mkdirSync(path.join(filesDir, "Esistente"));
  response = await rename("campo rinominato", "Esistente", "replace");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).conflict.canReplace, false);
  response = await rename("campo rinominato", "Esistente", "keep-both");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).path, "Esistente_1");
  assert.equal(fs.readFileSync(path.join(filesDir, "Esistente_1", "note.txt"), "utf8"), "note");
  for (const name of ["", "../fuori", "sotto/nome", "~nascosto", "con.txt", "Altro.txt"])
    assert.equal((await rename("Altro.txt", name)).status, 400, name);
  assert.equal((await rename("", "Nuova radice")).status, 400);
  assert.equal((await rename("../fuori", "Nuovo")).status, 400);
  assert.equal(fs.readFileSync(path.join(filesDir, "Altro.txt"), "utf8"), "prova");
});

test("chiefs delete files and empty folders but never roots, nonempty folders or link targets", async t => {
  const { filesDir, request } = await archive(t);
  fs.mkdirSync(path.join(filesDir, "Vuota"));
  fs.mkdirSync(path.join(filesDir, "Piena"));
  fs.mkdirSync(path.join(filesDir, "Nascosti"));
  fs.writeFileSync(path.join(filesDir, "Piena", "note.txt"), "da conservare");
  fs.writeFileSync(path.join(filesDir, "Nascosti", "~temporaneo"), "nascosto");
  fs.writeFileSync(path.join(filesDir, "File.txt"), "da eliminare");
  const remove = source => request("/api/files?path=" + encodeURIComponent(source), "DELETE");
  assert.equal((await remove("File.txt")).status, 200);
  assert.equal(fs.existsSync(path.join(filesDir, "File.txt")), false);
  assert.equal((await remove("Vuota")).status, 200);
  assert.equal(fs.existsSync(path.join(filesDir, "Vuota")), false);
  for (const folder of ["Piena", "Nascosti"]) {
    const response = await remove(folder);
    assert.equal(response.status, 409);
    assert.match(await response.text(), /non è vuota/);
  }
  assert.equal((await remove("")).status, 400);
  assert.equal((await remove("../fuori")).status, 400);
  fs.symlinkSync(path.join(filesDir, "Piena"), path.join(filesDir, "Collegamento"), "junction");
  assert.equal((await remove("Collegamento")).status, 400);
  assert.equal((await request("/api/files/rename", "POST", { path: "Collegamento", name: "Link" })).status, 400);
  assert.equal(fs.readFileSync(path.join(filesDir, "Piena", "note.txt"), "utf8"), "da conservare");
  assert.equal(fs.readFileSync(path.join(filesDir, "Nascosti", "~temporaneo"), "utf8"), "nascosto");
});
