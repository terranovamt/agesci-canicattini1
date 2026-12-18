const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { createNasServer } = require("../server/nas.cjs");

const password = "Activities-test-password1!";
async function start(dataDir) {
  const server = await createNasServer({ dataDir, password, censusCodes: "7654321",
    publicOrigin: "http://localhost", secureCookie: false });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  let cookie = "";
  const rawRequest = async (route, method = "GET", data, cookieValue = cookie) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
      method, headers: { Cookie: cookieValue, Origin: "http://localhost", "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const content = await response.text();
    return { status: response.status, content, setCookie: response.headers.get("set-cookie") };
  };
  const request = async (route, method = "GET", data, expected = 200) => {
    const mutation = /^activities\/(events|paths)\/([1-9]\d*)$/.exec(route);
    if (mutation && ["PATCH", "DELETE"].includes(method)) {
      const lock = await rawRequest(`activities/locks/${mutation[1]}/${mutation[2]}`, "POST");
      if (![403, 404].includes(lock.status)) assert.equal(lock.status, 200, lock.content);
    }
    const result = await rawRequest(route, method, data);
    assert.equal(result.status, expected, route + ": " + result.content);
    if (result.setCookie) cookie = result.setCookie.split(";")[0];
    return expected < 300 ? JSON.parse(result.content) : result.content;
  };
  return { request, rawRequest, server, get cookie() { return cookie; },
    close: async () => { server.stop(); await once(server, "close"); } };
}

test("nonfrequentanti stay in the member register but are excluded from future activity rosters", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-nonfrequentanti-"));
  const app = await start(directory);
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const r = (...args) => app.request(...args);
  await r("auth/login", "POST", { code: "23816938", password });
  const inactive = (await r("members", "POST", { code: "91001", branch: "E/G",
    profile: { givenName: "Ragazzo", surname: "Non frequentante", nonFrequentante: true } }, 201)).member;
  const active = (await r("members", "POST", { code: "91002", branch: "E/G",
    profile: { givenName: "Ragazzo", surname: "Attivo" } }, 201)).member;
  assert.equal((await r("members")).members.some(member => member.id === inactive.id), true);
  assert.equal((await r("activities")).members.some(member => member.id === inactive.id), false);
  assert.equal((await r("activities")).members.some(member => member.id === active.id), true);
  await r("activities/events", "POST", { branch: "E/G", kind: "riunione", title: "Prova",
    date: "2026-11-15", startTime: "15:00", endTime: "17:00",
    attendance: [{ personId: inactive.id, status: "" }] }, 400);
  const pastEvent = await r("activities/events", "POST", {
    branch: "E/G", kind: "riunione", title: "Presenza prima della sospensione", date: "2026-11-15",
    startTime: "15:00", endTime: "17:00",
    feeCents: 1000, attendance: [{ personId: active.id, status: "presente", paidCents: 400 }], tasks: [],
  });
  const pastPath = await r("activities/paths", "POST", {
    branch: "E/G", kind: "badge", personId: active.id, title: "Percorso prima della sospensione",
    steps: [], closed: false,
  });
  const inactiveProfile = { ...active.profile, nonFrequentante: true };
  await r("members/" + active.id, "PATCH", {
    code: active.code, branch: active.branch, profile: inactiveProfile,
    values: active.values[active.branch] || {}, revision: active.revision,
  });
  const activityData = await r("activities");
  const hiddenEvent = activityData.events.find(event => event.id === pastEvent.id);
  assert.equal(activityData.paths.some(path => path.id === pastPath.id), false);
  assert.deepEqual(hiddenEvent.attendance, []);
  assert.deepEqual(hiddenEvent.totals, { expected: 0, paid: 0, remaining: 0, excess: 0, advance: 0 });
  await r("activities/events/" + pastEvent.id, "PATCH", {
    ...hiddenEvent, title: "Aggiornata senza esporre il socio", attendance: [],
  });
  const db = new DatabaseSync(path.join(directory, "site.sqlite"));
  const saved = JSON.parse(db.prepare("SELECT data FROM activities WHERE id=?").get(pastEvent.id).data);
  assert.deepEqual(saved.attendance.map(person => [person.personId, person.paidCents]), [[active.id, 400]]);
  db.close();
});

test("activity edit locks exclude a different session and the admin audit records page and activity changes", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-audit-locks-"));
  const app = await start(directory);
  try {
    const r = (...args) => app.request(...args);
    const anonymousPage = await app.rawRequest("audit/page", "POST", { path: "/area-riservata/attivita.html" }, "");
    assert.equal(anonymousPage.status, 200);
    await r("auth/login", "POST", { code: "23816938", password });
    const event = await r("activities/events", "POST", {
      branch: "E/G", kind: "riunione", title: "Attivita iniziale", date: "2026-12-10",
      startTime: "15:00", endTime: "17:00", attendance: [], tasks: [],
    });
    const lockRoute = `activities/locks/events/${event.id}`;
    assert.ok((await r(lockRoute, "POST")).expiresAt > Date.now());

    const competitor = await app.rawRequest("auth/login", "POST", { code: "23816938", password });
    assert.equal(competitor.status, 200);
    const competitorCookie = competitor.setCookie.split(";")[0];
    const blocked = await app.rawRequest(lockRoute, "POST", undefined, competitorCookie);
    assert.equal(blocked.status, 409);
    assert.match(blocked.content, /sta modificando/);
    const rejectedSave = await app.rawRequest(`activities/events/${event.id}`, "PATCH", {
      ...event, title: "Modifica concorrente",
    }, competitorCookie);
    assert.equal(rejectedSave.status, 409);
    await r(`activities/events/${event.id}`, "PATCH", { ...event, title: "Titolo aggiornato" });

    await r("audit/page", "POST", { path: "/area-riservata/attivita.html" });
    const audit = await r("audit");
    assert.ok(audit.entries.some(entry => entry.action === "page.view" &&
      entry.target === "/area-riservata/attivita.html"));
    assert.equal(audit.entries.some(entry => entry.action === "data.change" &&
      entry.target === "/api/audit/page"), false);
    assert.ok(audit.entries.some(entry => entry.action === "activity.create" &&
      entry.target === `events/${event.id}` && entry.details.changedFields.includes("title")));
    assert.ok(audit.entries.some(entry => entry.action === "activity.update" &&
      entry.details.changes.some(change => change.field === "title" &&
        change.before === "Attivita iniziale" && change.after === "Titolo aggiornato")));
    const database = new DatabaseSync(path.join(directory, "site.sqlite"));
    database.prepare("UPDATE audit_log SET created_at=?").run(Date.now() - 31 * 24 * 60 * 60 * 1000);
    database.close();
    await r("audit/page", "POST", { path: "/area-riservata/registro.html" });
    const retained = await r("audit");
    assert.deepEqual(retained.entries.map(entry => entry.target), ["/area-riservata/registro.html"]);
    const verify = new DatabaseSync(path.join(directory, "site.sqlite"));
    assert.equal(verify.prepare("SELECT count(*) AS count FROM audit_log").get().count, 1);
    verify.close();
  } finally {
    await app.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("activity and path drafts stream live to an authorized read-only watcher and expire with their lock", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-live-watch-"));
  const app = await start(directory);
  let reader;
  try {
    const r = (...args) => app.request(...args);
    await r("auth/login", "POST", { code: "23816938", password });
    const event = await r("activities/events", "POST", {
      branch: "E/G", kind: "riunione", title: "Uscita Bosco", date: "2026-12-10",
      startTime: "15:00", endTime: "17:00", attendance: [], tasks: [],
    });
    const lockRoute = `activities/locks/events/${event.id}`;
    await r(lockRoute, "POST");
    const other = await app.rawRequest("auth/login", "POST", { code: "23816938", password });
    const otherCookie = other.setCookie.split(";")[0];
    const liveRoute = `activities/live/events/${event.id}`;
    const sse = await fetch(`http://127.0.0.1:${app.server.address().port}/api/activities/watch/events/${event.id}`, {
      headers: { Cookie: otherCookie, Accept: "text/event-stream" },
    });
    assert.equal(sse.status, 200);
    reader = sse.body.getReader();
    const decoder = new TextDecoder();
    const initial = decoder.decode((await reader.read()).value);
    assert.match(initial, /event: snapshot/);
    assert.match(initial, /Uscita Bosco/);

    const draftResponse = await app.rawRequest(liveRoute, "POST", {
      draft: { title: "Uscita Bosco · bozza live", date: "2026-12-10", attendance: [
        { name: "Luca Bianchi", status: "presente", paid: "12.00" },
      ], tasks: [{ title: "Comprare corde", done: true }] },
    });
    assert.equal(draftResponse.status, 200);
    const update = decoder.decode((await reader.read()).value);
    assert.match(update, /Uscita Bosco · bozza live/);
    assert.match(update, /Luca Bianchi/);
    assert.equal((await app.rawRequest(liveRoute, "POST", { draft: {} }, otherCookie)).status, 403);

    const closed = await r(lockRoute, "DELETE");
    assert.deepEqual(closed, { released: true });
    const ended = decoder.decode((await reader.read()).value);
    assert.match(ended, /event: ended/);
    await reader.cancel();
    reader = null;

    const { member } = await r("members", "POST", {
      code: "9100042", branch: "E/G", profile: { givenName: "Giulia", surname: "Verdi" },
    }, 201);
    const path = await r("activities/paths", "POST", {
      branch: "E/G", kind: "badge", personId: member.id, title: "Pioniere",
      steps: [{ title: "Orientamento", done: false }], closed: false,
    });
    const pathLock = `activities/locks/paths/${path.id}`;
    await r(pathLock, "POST");
    const pathSse = await fetch(`http://127.0.0.1:${app.server.address().port}/api/activities/watch/paths/${path.id}`, {
      headers: { Cookie: otherCookie, Accept: "text/event-stream" },
    });
    assert.equal(pathSse.status, 200);
    reader = pathSse.body.getReader();
    const initialPath = decoder.decode((await reader.read()).value);
    assert.match(initialPath, /event: snapshot/);
    assert.match(initialPath, /Orientamento/);
    const pathDraftResponse = await app.rawRequest(`activities/live/paths/${path.id}`, "POST", {
      draft: { title: "Pioniere", memberName: "Giulia Verdi", steps: [
        { title: "Orientamento", done: true }, { title: "Cartografia", done: false },
      ] },
    });
    assert.equal(pathDraftResponse.status, 200);
    const pathUpdate = decoder.decode((await reader.read()).value);
    assert.match(pathUpdate, /Cartografia/);
    assert.match(pathUpdate, /"done":true/);
    await r(pathLock, "DELETE");
  } finally {
    if (reader) await reader.cancel();
    await app.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("payments require presence and a payment added without presence records attendance", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-fees-"));
  const app = await start(directory);
  try {
    const r = (...args) => app.request(...args);
    await r("auth/login", "POST", { code: "23816938", password });
    const attendance = [];
    for (const [index, status] of ["presente", "assente", "giustificato", ""].entries()) {
      const { member } = await r("members", "POST", { code: "91000" + index, branch: "L/C",
        profile: { givenName: "Socio", surname: "Quota " + index } }, 201);
      attendance.push({ personId: member.id, status, due: false, paidCents: index === 0 ? 500 : 0 });
    }
    let event = await r("activities/events", "POST", { branch: "L/C", kind: "riunione",
      title: "Quota per tutti", date: "2026-11-10", startTime: "15:00", endTime: "17:00",
      feeCents: 1000, attendance, tasks: [] });
    assert.deepEqual(event.attendance.map(person => person.due), [true, false, false, false]);
    assert.deepEqual(event.totals, { expected: 1000, paid: 500, remaining: 500, excess: 0, advance: 0 });
    await r("activities/events", "POST", { branch: "L/C", kind: "riunione",
      title: "Senza quota", date: "2026-11-11", startTime: "15:00", endTime: "17:00", feeCents: 0,
      attendance: [{ personId: attendance[0].personId, status: "presente", paidCents: 1 }] }, 400);
    await r("activities/events/" + event.id, "PATCH", { ...event, attendance: [
      ...event.attendance.slice(0, 1),
      { ...event.attendance[1], paidCents: 1500 },
      ...event.attendance.slice(2),
    ] }, 400);
    const absent = (await r("activities/members/" + attendance[1].personId)).events[0];
    assert.equal(absent.status, "assente");
    assert.equal(absent.due, false);
    assert.equal(absent.paidCents, 0);
    event = await r("activities/events/" + event.id, "PATCH", { ...event, attendance: [
      ...event.attendance.slice(0, 3),
      { ...event.attendance[3], paidCents: 100 },
    ] });
    assert.equal(event.attendance[3].status, "presente");
    assert.equal(event.attendance[3].due, true);
    assert.deepEqual(event.totals, { expected: 2000, paid: 600, remaining: 1400, excess: 0, advance: 0 });
    event = await r("activities/events/" + event.id, "PATCH", { ...event, feeCents: 0 });
    assert.ok(event.attendance.every(person => !person.due));
    assert.deepEqual(event.totals, { expected: 0, paid: 600, remaining: 0, excess: 600, advance: 0 });
    await r("activities/events/" + event.id, "PATCH", { ...event, attendance: [
      { ...event.attendance[0], paidCents: 501 },
      ...event.attendance.slice(1),
    ] }, 400);
    event = await r("activities/events/" + event.id, "PATCH", { ...event, feeCents: 2000,
      attendance: event.attendance.map(person => ({ ...person, due: false, status: "" })) });
    assert.deepEqual(event.attendance.map(person => person.status), ["presente", "", "", "presente"]);
    assert.deepEqual(event.attendance.map(person => person.paidCents), [500, 0, 0, 100]);
    assert.deepEqual(event.totals, { expected: 4000, paid: 600, remaining: 3400, excess: 0, advance: 0 });
    assert.deepEqual((await r("activities")).events.find(item => item.id === event.id).totals, event.totals);
  } finally {
    await app.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("branch activities persist dates, attendance and tasks; scoped paths enforce prey completion and revisions", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-activities-"));
  let app = await start(directory);
  try {
    const r = (...args) => app.request(...args);
    await r("activities", "GET", undefined, 401);
    await r("auth/login", "POST", { code: "23816938", password });
    const ids = {};
    for (const [index, branch] of ["L/C", "E/G", "R/S"].entries()) {
      await r("members", "POST", { code: "12345" + index, branch,
        profile: { givenName: "Socio", surname: branch } }, 201);
      ids[branch] = (await r("members")).members.find(member => member.branch === branch).id;
    }
    const chief = (await r("people")).people.find(person => person.code === "7654321");
    await r("people/" + chief.id, "PATCH", { serviceBranch: "L/C" });
    const item = (branch, kind) => ({ branch, kind, title: "Incontro di prova", date: "2026-11-15",
      ...(kind === "riunione" ? { startTime: "15:00", endTime: "17:00" } : {}),
      attendance: [{ personId: ids[branch], status: "" }], tasks: [{ title: "Preparare il materiale", done: false }] });
    const events = [];
    for (const [branch, kind] of [["L/C", "caccia"], ["E/G", "uscita"], ["R/S", "route"]])
      events.push(await r("activities/events", "POST", item(branch, kind)));
    await r("activities/events", "POST", item("L/C", "route"), 400);
    await r("activities/events", "POST", { ...item("E/G", "riunione"), date: "2026-02-30" }, 400);
    await r("activities/events", "POST", { ...item("E/G", "riunione"), attendance: [{ personId: ids["L/C"], status: "presente" }] }, 400);
    await r("activities/events", "POST", { ...item("E/G", "riunione"), attendance: [
      { personId: ids["E/G"], status: "presente" }, { personId: ids["E/G"], status: "assente" },
    ] }, 400);
    let event = await r("activities/events/" + events[0].id, "PATCH", {
      ...events[0], attendance: [{ personId: ids["L/C"], status: "presente" }], tasks: [{ title: "Preparare il materiale", done: true }],
    });

    test("multi-day events preserve a day-by-day program, preparation lists and LC tournament snapshots", async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-camp-"));
      const app = await start(directory);
      try {
        const r = (...args) => app.request(...args);
        await r("auth/login", "POST", { code: "23816938", password });
        const members = [];
        for (let index = 0; index < 11; index++) {
          const unit = index < 7 ? "Bianchi" : "Rossi";
          const result = await r("members", "POST", { code: "5900" + String(index).padStart(2, "0"), branch: "L/C",
            profile: { givenName: "Ragazzo " + String(index).padStart(2, "0"), surname: unit },
            values: { sestiglia: unit } }, 201);
          members.push(result.member);
        }
        for (const [index, unit] of ["Aquile", "Lupi", "Leoni"].entries()) {
          await r("members", "POST", { code: "5910" + String(index).padStart(2, "0"), branch: "E/G",
            profile: { givenName: "Ragazzo " + unit, surname: "Olimpiadi" },
            values: { squadriglia: unit } }, 201);
        }
        let data = await r("activities");
        const roster = data.members.filter(person => person.branch === "L/C");
        assert.equal(roster.filter(person => person.unit === "Bianchi").length, 7);
        assert.equal(roster.filter(person => person.unit === "Rossi").length, 4);

        let camp = await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Campo invernale", date: "2027-01-02", endDate: "2027-01-05",
          feeCents: 2500, attendance: [], tasks: [{ title: "Ritirare le chiavi", done: false }],
          program: [
            { date: "2027-01-02", time: "08:00", title: "Lancio", place: "Sede scout", description: "Cerchio e lancio del campo", materials: "Cartellone e pennarelli" },
            { date: "2027-01-02", time: "10:00", title: "Spostamento", place: "Fermata del pullman", description: "Partenza verso la base",
              materials: [{ title: "Cerchi", quantity: 6, unit: "pezzi" }], materialNote: "Da riportare" },
          ],
          materials: [
            { title: "Kit pronto soccorso", done: false, reused: true, shopping: false, quantity: 1, unit: "kit" },
            { title: "Nastro", done: false, reused: true, shopping: false, quantity: null, unit: "rotolo" },
          ],
          shopping: [{ title: "Pasta", quantity: "4 kg", done: false }],
        });
        assert.equal(camp.endDate, "2027-01-05");
        assert.equal(camp.program[0].time, "08:00");
        assert.equal(Object.hasOwn(camp.program[0], "endTime"), false);
        assert.equal(camp.program[1].place, "Fermata del pullman");
        assert.equal(Object.hasOwn(camp.program[1], "endTime"), false, "legacy moments keep their missing end time");
        assert.deepEqual(camp.program[1].materials, [{ title: "Cerchi", quantity: 6, unit: "pezzi" }]);
        assert.equal(camp.program[1].materialNote, "Da riportare");
        assert.equal(camp.materials[0].done, false);
        assert.equal(camp.materials[0].quantity, 1);
        assert.equal(camp.materials[0].reused, true);
        assert.equal(camp.materials[1].quantity, null);
        assert.equal(camp.shopping[0].quantity, "4 kg");
        camp = await r("activities/events/" + camp.id, "PATCH", { ...camp, revision: camp.revision,
          title: "Campo invernale EG" });
        assert.equal(camp.endDate, "2027-01-05");
        assert.equal(camp.program.length, 2);
        assert.equal(camp.shopping[0].title, "Pasta");
        await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Date invertite", date: "2027-01-05", endDate: "2027-01-02",
          attendance: [], tasks: [], program: [],
        }, 400);
        await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Programma fuori date", date: "2027-01-02", endDate: "2027-01-05",
          attendance: [], tasks: [], program: [{ date: "2027-01-06", title: "Ritorno", time: "18:00" }],
        }, 400);
        await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Orario errato", date: "2027-01-02",
          attendance: [], tasks: [], program: [{ date: "2027-01-02", title: "Lancio", time: "25:90" }],
        }, 400);
        const derivedProgram = await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Intervallo errato", date: "2027-01-02",
          attendance: [], tasks: [], program: [
            { date: "2027-01-02", title: "Lancio", time: "08:00", endTime: "08:00" },
          ],
        });
        assert.equal(Object.hasOwn(derivedProgram.program[0], "endTime"), false,
          "moment end times are ignored and derived from the next start");
        const olympiadEvent = await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Giochi delle Olimpiadi", date: "2027-01-02",
          endDate: "2027-01-05", attendance: [], tasks: [], program: [
            { date: "2027-01-02", time: "12:00", title: "Staffetta", olympiad: { scores: [
              { unit: "Aquile", points: 10 }, { unit: "Lupi", points: 4 }, { unit: "Leoni", points: 0 },
            ] } },
            { date: "2027-01-03", time: "12:00", title: "Percorso", olympiad: { scores: [
              { unit: "Aquile", points: 0 }, { unit: "Lupi", points: 4 }, { unit: "Leoni", points: 10 },
            ] } },
          ],
        });
        assert.deepEqual(olympiadEvent.program.map(moment => moment.olympiad.scores.map(score => score.points)),
          [[10, 4, 0], [0, 4, 10]], "E/G game rankings preserve all points, including zero");
        const savedOlympiadEvent = await r("activities/events/" + olympiadEvent.id, "PATCH", {
          ...olympiadEvent, title: "Giochi delle Olimpiadi aggiornati",
        });
        assert.deepEqual(savedOlympiadEvent.program[0].olympiad, olympiadEvent.program[0].olympiad);
        for (const [branch, kind] of [["L/C", "caccia"], ["R/S", "route"]])
          await r("activities/events", "POST", {
            branch, kind, title: "Classifica non consentita", date: "2027-01-02",
            attendance: [], tasks: [], program: [
              { date: "2027-01-02", title: "Gioco", olympiad: { scores: [] } },
            ],
          }, 400);
        await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Punteggio frazionario", date: "2027-01-02",
          attendance: [], tasks: [], program: [
            { date: "2027-01-02", title: "Gioco", olympiad: { scores: [
              { unit: "Aquile", points: 1.5 }, { unit: "Lupi", points: 0 },
            ] } },
          ],
        }, 400);
        await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Squadriglia duplicata", date: "2027-01-02",
          attendance: [], tasks: [], program: [
            { date: "2027-01-02", title: "Gioco", olympiad: { scores: [
              { unit: "Aquile", points: 1 }, { unit: "Aquile", points: 0 },
            ] } },
          ],
        }, 400);
        await r("activities/events", "POST", {
          branch: "E/G", kind: "uscita", title: "Torneo non consentito", date: "2027-01-02",
          attendance: [], tasks: [], tournament: { members: [], presentations: [] },
        }, 400);

        const active = { Bianchi: 0, Rossi: 0 };
        const attendance = roster.map(person => {
          const count = active[person.unit] || 0;
          const present = count < (person.unit === "Bianchi" ? 5 : 2);
          if (present) active[person.unit]++;
          return { personId: person.id, status: present ? "presente" : "assente", due: false, paidCents: 0 };
        });
        const tournament = {
          members: roster.map(person => {
            const present = attendance.find(item => item.personId === person.id).status === "presente";
            return { personId: person.id, unit: person.unit,
              punctuality: present, loyalty: present ? 5 : null, balooRules: present ? 5 : null,
              huntNotebook: present ? 5 : null, style: present ? 5 : null,
              behavior: present ? 4 : null, eye: present ? 5 : null };
          }),
          presentations: [{ unit: "Bianchi", score: 5 }, { unit: "Rossi", score: 5 }],
        };
        const meeting = await r("activities/events", "POST", { branch: "L/C", kind: "riunione",
          title: "Riunione e torneo", date: "2026-11-14", endDate: "2026-11-14",
          startTime: "15:00", endTime: "17:30",
          program: [{ date: "2026-11-14", time: "15:30", endTime: "16:00", title: "Lancio" }],
          attendance, tasks: [], tournament });
        assert.equal(meeting.endDate, meeting.date);
        assert.equal(meeting.startTime, "15:00");
        assert.equal(meeting.endTime, "17:30");
        assert.equal(Object.hasOwn(meeting.program[0], "endTime"), false);
        const hunt = await r("activities/events", "POST", { branch: "L/C", kind: "caccia",
          title: "Caccia e torneo", date: "2026-11-15", endDate: "2026-11-16",
          attendance, tasks: [], tournament });
        assert.equal(hunt.tournament.members.length, roster.length);
        await r("activities/events", "POST", { branch: "L/C", kind: "riunione",
          title: "Riunione su più giorni", date: "2026-11-14", endDate: "2026-11-15",
          startTime: "15:00", endTime: "17:30", attendance, tasks: [], program: [] }, 400);
        await r("activities/events", "POST", { branch: "L/C", kind: "riunione",
          title: "Orari riunione invertiti", date: "2026-11-14",
          startTime: "17:00", endTime: "15:00", attendance, tasks: [], program: [] }, 400);
        await r("activities/events", "POST", { branch: "L/C", kind: "riunione",
          title: "Momento fuori riunione", date: "2026-11-14",
          startTime: "15:00", endTime: "17:30", attendance, tasks: [],
          program: [{ date: "2026-11-14", time: "14:59", title: "Lancio" }] }, 400);
        data = await r("activities");
        const { standings } = require("../assets/js/tournament-model.js");
        const results = standings(meeting.tournament.members, meeting.attendance, meeting.tournament.presentations);
        const bianchi = results.find(item => item.unit === "Bianchi");
        assert.equal(bianchi.members, 7);
        assert.equal(bianchi.present, 5);
        assert.equal(bianchi.values.presence, 5 / 7 * 100);
        assert.equal(bianchi.values.punctuality, 100);
        assert.equal(data.events.find(item => item.id === meeting.id).tournament.members[0].unit, "Bianchi");
        assert.equal(meeting.tournament.members[0].behavior, 4);
        await r("activities/events/" + meeting.id, "PATCH", {
          ...meeting, tournament: { ...tournament,
            members: tournament.members.map((person, index) => index ? person : { ...person, behavior: "4" }) },
        }, 400);
        await r("activities/events/" + meeting.id, "PATCH", {
          ...meeting, tournament: { ...tournament, members: tournament.members.map((person, index) =>
            index ? person : { ...person, unit: "Rossi" }) },
        }, 400);
        await r("activities/events/" + meeting.id, "PATCH", {
          ...meeting, tournament: { ...tournament, members: tournament.members.slice(1) },
        }, 400);
      } finally { await app.close(); await fs.rm(directory, { recursive: true, force: true }); }
    });
    assert.equal(event.attendance[0].status, "presente");
    assert.equal(event.attendance[0].name, "Socio L/C");
    assert.equal(event.tasks[0].done, true);
    await r("activities/events/" + event.id, "PATCH", events[0], 409);
    event = await r("activities/events/" + event.id, "PATCH", { ...event, feeCents: 1025,
      attendance: [{ personId: ids["L/C"], status: "presente", due: true, paidCents: 500 }] });
    assert.deepEqual(event.totals, { expected: 1025, paid: 500, remaining: 525, excess: 0, advance: 0 });
    for (const invalid of [-1, 0.1, "100", 100000001, null]) {
      await r("activities/events/" + event.id, "PATCH", { ...event, feeCents: invalid }, 400);
      await r("activities/events/" + event.id, "PATCH", { ...event,
        attendance: [{ ...event.attendance[0], paidCents: invalid }] }, 400);
    }
    await r("activities/events/" + event.id, "PATCH", { ...event,
      attendance: [{ ...event.attendance[0], due: "true" }] }, 400);
    await r("activities/events/" + event.id, "PATCH", { ...event, attendance: [] }, 400);
    // Older clients may omit the amount, but cannot leave a paid participant absent.
    const { feeCents, ...legacy } = event;
    await r("activities/events/" + event.id, "PATCH", { ...legacy,
      attendance: [{ personId: ids["L/C"], status: "assente" }] }, 400);
    event = await r("activities/events/" + event.id, "PATCH", { ...legacy,
      attendance: [{ personId: ids["L/C"], status: "presente" }] });
    assert.equal(event.feeCents, 1025);
    assert.equal(event.attendance[0].paidCents, 500);
    assert.equal(event.attendance[0].due, true);
    let history = await r("activities/members/" + ids["L/C"]);
    assert.equal(history.events.length, 1);
    assert.equal(history.events[0].status, "presente");
    assert.equal(history.events[0].endDate, event.endDate);
    assert.equal(history.events[0].startTime, event.startTime);
    assert.equal(history.events[0].paidCents, 500);
    assert.equal(Object.hasOwn(history.events[0], "attendance"), false, "member history must not expose other participants");
    event = await r("activities/events/" + event.id, "PATCH", { ...event,
      attendance: [{ ...event.attendance[0], status: "presente", paidCents: 1500 }] });
    assert.deepEqual(event.totals, { expected: 1025, paid: 1500, remaining: 0, excess: 475, advance: 0 });
    history = await r("activities/members/" + ids["L/C"]);
    assert.equal(history.events[0].status, "presente");
    await r("activities/members/999999", "GET", undefined, 404);

    const pathValue = { branch: "L/C", kind: "hunt", personId: ids["L/C"],
      title: "Stagione di caccia", steps: [], closed: false };
    const specialtyBeforeHunt = await r("activities/paths", "POST", {
      ...pathValue, kind: "specialty", title: "Specialita senza caccia conclusa",
    });
    await r("activities/paths", "POST", { ...pathValue, closed: true }, 400);
    let hunt = await r("activities/paths", "POST", pathValue);
    await r("activities/paths", "POST", pathValue, 409);
    hunt = await r("activities/paths/" + hunt.id, "PATCH", {
      ...hunt, steps: [{ title: "Prima preda", done: true }, { title: "Seconda preda", done: false }],
    });
    await r("activities/paths/" + hunt.id, "PATCH", { ...hunt, closed: true }, 400);
    hunt = await r("activities/paths/" + hunt.id, "PATCH", { ...hunt, steps: hunt.steps.map(step => ({ ...step, done: true })) });
    assert.equal(hunt.closed, false, "all prey completed still needs explicit closure");
    const specialtyDuringHunt = await r("activities/paths", "POST", {
      ...pathValue, kind: "specialty", title: "Specialita con caccia aperta",
    });
    hunt = await r("activities/paths/" + hunt.id, "PATCH", { ...hunt, closed: true });
    await r("activities/paths/" + hunt.id, "PATCH", { ...hunt, steps: [{ title: "Preda incompleta", done: false }] }, 400);
    const specialty = await r("activities/paths", "POST", { ...pathValue, kind: "specialty", title: "Amico della natura" });
    const nextHunt = await r("activities/paths", "POST", pathValue);
    await r("activities/paths/" + hunt.id, "PATCH", { ...hunt, closed: false }, 409);
    let badge = await r("activities/paths", "POST", { ...pathValue, branch: "E/G", personId: ids["E/G"], kind: "badge", title: "Animazione" });
    badge = await r("activities/paths/" + badge.id, "PATCH", { ...badge,
      steps: [{ title: "Concordare il progetto", done: true }] });
    await r("activities/paths/" + badge.id, "PATCH", { ...badge, personId: ids["L/C"] }, 400);
    await r("activities/paths", "POST", { ...pathValue, kind: "badge" }, 400);
    await r("activities/paths", "POST", { ...pathValue, branch: "R/S", personId: ids["R/S"], kind: "specialty" }, 400);
    await r("activities/paths/" + specialty.id, "PATCH", { ...specialty, revision: 0 }, 409);
    const discarded = await r("activities/paths", "POST", { ...pathValue, kind: "specialty", title: "Artigiano" });
    await r("activities/paths/" + discarded.id, "DELETE", { revision: 0 }, 409);
    await r("activities/paths/999999", "DELETE", { revision: 1 }, 404);
    assert.deepEqual(await r("activities/paths/" + discarded.id, "DELETE", { revision: discarded.revision }), { id: discarded.id });
    assert.equal((await r("activities")).paths.some(item => item.id === discarded.id), false);
    await r("activities/paths/" + discarded.id, "DELETE", { revision: discarded.revision }, 404);

    await r("auth/view-as", "POST", { personId: chief.id });
    const scoped = await r("activities");
    assert.deepEqual(scoped.branches, ["L/C"]);
    assert.ok(scoped.members.every(member => member.branch === "L/C"));
    assert.ok(scoped.events.every(item => item.branch === "L/C"));
    assert.ok(scoped.paths.every(item => item.branch === "L/C"));
    assert.equal((await r("activities/members/" + ids["L/C"])).events[0].paidCents, 1500);
    assert.equal(scoped.events[0].totals.paid, 1500);
    await r("activities/members/" + ids["E/G"], "GET", undefined, 403);
    await r("activities/events", "POST", item("E/G", "riunione"), 403);
    await r("activities/events/" + badge.id, "PATCH", badge, 404);
    await r("activities/paths/" + badge.id, "PATCH", badge, 403);
    await r("activities/paths/" + badge.id, "DELETE", { revision: badge.revision }, 403);
    await r("auth/view-as", "DELETE");
    await r("people/" + chief.id, "PATCH", { serviceBranch: "" });
    await r("auth/login", "POST", { code: "7654321", password, confirmation: password, temporary: "Canicattini1" });
    await r("activities", "GET", undefined, 403);
    await app.close();
    app = await start(directory);
    await r("auth/login", "POST", { code: "23816938", password });
    const restored = await r("activities");
    assert.equal(restored.events.length, 3);
    assert.equal(restored.events.find(item => item.id === event.id).tasks[0].done, true);
    assert.deepEqual(restored.events.find(item => item.id === event.id).totals,
      { expected: 1025, paid: 1500, remaining: 0, excess: 475, advance: 0 });
    assert.equal((await r("activities/members/" + ids["L/C"])).events[0].paidCents, 1500);
    assert.equal(restored.paths.find(item => item.id === hunt.id).closed, true);
    assert.equal(restored.paths.find(item => item.id === nextHunt.id).closed, false);
    assert.ok(restored.paths.some(item => item.id === specialtyBeforeHunt.id));
    assert.ok(restored.paths.some(item => item.id === specialtyDuringHunt.id));
    const member = (await r("members")).members.find(member => member.id === ids["L/C"]);
    await r("members/macro", "POST", { action: "passage", members: [{ id: member.id, revision: member.revision }] });
    const transfer = (await r("members")).transfers.find(transfer => transfer.personId === member.id);
    await r("members/transfers/" + transfer.id, "PATCH", { action: "confirm", revision: transfer.revision });
    assert.equal((await r("activities/members/" + member.id)).events[0].paidCents, 1500);
    await r("people/" + chief.id, "PATCH", { serviceBranch: "E/G" });
    await r("auth/view-as", "POST", { personId: chief.id });
    assert.deepEqual((await r("activities/members/" + member.id)).events, [],
      "the new branch must not receive the previous branch's financial history");
    await r("auth/view-as", "DELETE");
    await r("people/" + chief.id, "PATCH", { serviceBranch: "L/C" });
    await r("auth/view-as", "POST", { personId: chief.id });
    await r("activities/members/" + member.id, "GET", undefined, 403);
    event = await r("activities/events/" + event.id, "PATCH", { ...event, title: "Attivita storica" });
    assert.equal(event.attendance[0].paidCents, 1500, "past participants keep their payments after transfer");
  } finally { await app.close(); await fs.rm(directory, { recursive: true, force: true }); }
});

test("Messa events use fixed title, dates and times, and legacy Messa meetings migrate without data loss", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-messa-"));
  let app = await start(directory);
  try {
    let r = (...args) => app.request(...args);
    await r("auth/login", "POST", { code: "23816938", password });
    const member = (await r("members", "POST", { code: "49201", branch: "L/C",
      profile: { givenName: "Socio", surname: "Messa" } }, 201)).member;
    const legacy = await r("activities/events", "POST", {
      branch: "L/C", kind: "riunione", title: "Messa", date: "2026-11-15",
      startTime: "15:00", endTime: "17:00", feeCents: 0,
      attendance: [{ personId: member.id, status: "presente" }],
      program: [{ date: "2026-11-15", time: "15:30", title: "Dettaglio storico" }],
      tasks: [{ title: "Attività storica", done: true }],
      materials: [{ title: "Materiale storico", done: true }],
    });
    await app.close();
    app = await start(directory);
    r = (...args) => app.request(...args);
    await r("auth/login", "POST", { code: "23816938", password });
    let events = (await r("activities")).events;
    let migrated = events.find(event => event.id === legacy.id);
    assert.equal(migrated.kind, "messa");
    assert.equal(migrated.title, "Messa");
    assert.equal(migrated.revision, legacy.revision + 1);
    assert.deepEqual(migrated.attendance.map(person => person.personId), [member.id]);
    assert.equal(migrated.startTime, "15:00");
    assert.equal(migrated.endTime, "17:00");
    assert.equal(migrated.program[0].title, "Dettaglio storico");

    const created = await r("activities/events", "POST", {
      branch: "L/C", kind: "messa", title: "Altro titolo", date: "2026-11-22",
      startTime: "18:00", endTime: "19:00", feeCents: 0,
      attendance: [{ personId: member.id, status: "presente" }],
      program: [], tasks: [], materials: [], shopping: [],
    });
    assert.equal(created.title, "Messa");
    assert.equal(created.endDate, created.date);
    assert.equal(created.feeCents, 0);
    assert.deepEqual(created.program, []);
    assert.deepEqual(created.tasks, []);
    await r("activities/events", "POST", {
      branch: "L/C", kind: "messa", title: "Messa", date: "2026-11-22",
      startTime: "18:00", endTime: "19:00",
      attendance: [], tasks: [{ title: "Non ammessa", done: false }],
    }, 400);
    migrated = await r("activities/events/" + migrated.id, "PATCH", {
      ...migrated, title: "Messa", feeCents: 0, program: [], tasks: [], materials: [], shopping: [],
    });
    assert.equal(migrated.program[0].title, "Dettaglio storico");
    assert.equal(migrated.tasks[0].title, "Attività storica");
    assert.equal(migrated.materials[0].title, "Materiale storico");
    events = (await r("activities")).events;
    assert.equal(events.find(event => event.id === created.id).kind, "messa");
  } finally {
    await app.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("event rows summarise attendance and fees, with dense desktop layout", () => {
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "../assets/js/attivita.js"), "utf8");
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "../assets/css/attivita.css"), "utf8");
  assert.match(js, /activity-event-summary/);
  assert.match(js, /activity-event-money/);
  assert.match(css, /\.activity-event-money \{ display: none; \}/);
  assert.match(css, /@media \(min-width: 900px\)[\s\S]*#event-people-view > \.event-people-totals \{ position: sticky/);
});
