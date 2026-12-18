"use strict";

const M = require("../assets/js/soci-model.js");
const AM = require("../assets/js/activities-model.js");
const TM = require("../assets/js/tournament-model.js");
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const hiddenAttendance = Symbol("hiddenAttendance");
const branches = ["L/C", "E/G", "R/S"];
const kinds = { "L/C": ["riunione", "messa", "caccia"], "E/G": ["riunione", "messa", "uscita"], "R/S": ["riunione", "messa", "route"] };
const object = value => value && typeof value === "object" && !Array.isArray(value);
function text(value, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0"))
    fail(400, "Testo mancante o troppo lungo");
  return value.trim();
}
function steps(value) {
  if (!Array.isArray(value) || value.length > 100) fail(400, "Massimo 100 tappe o cose da fare");
  return value.map(item => {
    if (!object(item) || typeof item.done !== "boolean") fail(400, "Tappa non valida");
    return { title: text(item.title, 500), done: item.done };
  });
}
function amount(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > AM.maxCents)
    fail(400, "Importo non valido: usa centesimi interi positivi o zero");
  return value;
}
function optionalText(value, max = 1000) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > max || value.includes("\0")) fail(400, "Testo non valido");
  return value.trim();
}
function checklist(value, shopping = false) {
  if (!Array.isArray(value) || value.length > 200) fail(400, "Riepilogo materiali non valido");
  return value.map(item => {
    if (!object(item) || typeof item.done !== "boolean") fail(400, "Voce del riepilogo non valida");
    const result = { title: text(item.title, 500), done: item.done };
    if (typeof item.reused === "boolean") result.reused = item.reused;
    if (typeof item.shopping === "boolean") result.shopping = item.shopping;
    if (item.unit !== undefined) result.unit = optionalText(item.unit, 32);
    if (item.quantity !== undefined) {
      if (typeof item.quantity === "number") {
        if (!Number.isFinite(item.quantity) || item.quantity < 0 || item.quantity > 1000000)
          fail(400, "Quantità materiale non valida");
        result.quantity = item.quantity;
      } else if (item.quantity === null) result.quantity = null;
      else if (shopping) result.quantity = optionalText(item.quantity, 100);
      else fail(400, "Quantità materiale non valida");
    }
    return result;
  });
}
function tournament(value, eligible, attendance, existing) {
  if (!object(value) || !Array.isArray(value.members) || value.members.length > 1000 ||
      !Array.isArray(value.presentations) || value.presentations.length > 200)
    fail(400, "Punteggi del torneo non validi");
  const allowed = new Set(attendance.map(person => person.personId));
  const prior = new Map((existing?.members || []).map(person => [person.personId, person]));
  const seen = new Set();
  const members = value.members.map(item => {
    if (!object(item) || !Number.isSafeInteger(item.personId) || !allowed.has(item.personId) || seen.has(item.personId))
      fail(400, "Partecipante del torneo non valido o duplicato");
    seen.add(item.personId);
    const member = eligible.find(person => person.id === item.personId);
    const unit = prior.get(item.personId)?.unit ?? member?.unit ?? "";
    if (item.unit !== undefined && item.unit !== unit) fail(400, "Sestiglia del torneo non valida");
    const result = { personId: item.personId, unit };
    for (const key of ["punctuality", "loyalty", "balooRules", "huntNotebook", "style", "behavior", "eye"]) {
      const score = item[key] ?? null;
      if (key === "punctuality" ? score !== null && typeof score !== "boolean" :
          score !== null && (!Number.isInteger(score) || score < 0 || score > 5))
        fail(400, "Punteggio del torneo non valido");
      result[key] = score;
    }
    return result;
  });
  if (members.length !== attendance.length) fail(400, "Il torneo deve includere tutti i soci dell'attività");
  const units = new Set(members.map(person => person.unit || "Senza sestiglia"));
  const seenUnits = new Set();
  const presentations = value.presentations.map(item => {
    if (!object(item) || typeof item.unit !== "string" || item.unit.length > 80 ||
        !units.has(item.unit || "Senza sestiglia") || seenUnits.has(item.unit) ||
        item.score !== null && (!Number.isInteger(item.score) || item.score < 0 || item.score > 5))
      fail(400, "Punteggio di presentazione non valido");
    seenUnits.add(item.unit);
    return { unit: item.unit, score: item.score };
  });
  return { members, presentations };
}
function createActivities(db, people, audit) {
  db.exec(`CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL, branch TEXT NOT NULL,
    data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS activity_locks (
    category TEXT NOT NULL, activity_id INTEGER NOT NULL, session_id TEXT NOT NULL,
    person_id INTEGER NOT NULL, expires_at INTEGER NOT NULL,
    PRIMARY KEY(category,activity_id)
  )`);
  const lockDuration = 45000;
  const liveDrafts = new Map();
  const liveWatchers = new Map();
  const keyOf = (category, id) => `${category}/${id}`;
  const publish = (category, id, type, value) => {
    const key = keyOf(category, id);
    for (const watcher of liveWatchers.get(key) || [])
      watcher.write(`event: ${type}\ndata: ${JSON.stringify(value)}\n\n`);
  };
  const finishLock = (category, id, reason, finalDraft) => {
    const key = keyOf(category, id);
    if (finalDraft) publish(category, id, "snapshot", finalDraft);
    publish(category, id, "ended", { reason });
    for (const watcher of liveWatchers.get(key) || []) watcher.end();
    liveWatchers.delete(key);
    liveDrafts.delete(key);
  };
  const migrateMass = db.prepare("UPDATE activities SET data=?,revision=revision+1 WHERE id=? AND revision=?");
  for (const row of db.prepare("SELECT id,data,revision FROM activities WHERE category='events'").all()) {
    const data = JSON.parse(row.data);
    if (data.kind !== "riunione" || String(data.title || "").trim().toLocaleLowerCase("it") !== "messa") continue;
    data.kind = "messa";
    data.title = "Messa";
    migrateMass.run(JSON.stringify(data), row.id, row.revision);
  }
  const nonFrequentMemberIds = () => new Set(db.prepare("SELECT person_id,data FROM member_profiles").all()
    .filter(row => M.isNonFrequentante({ profile: JSON.parse(row.data) })).map(row => row.person_id));
  const record = (row, excludedMemberIds = null) => {
    const data = JSON.parse(row.data);
    let excludedAttendance = [];
    if (row.category === "events") {
      data.feeCents ??= 0;
      data.endDate ??= data.date;
      data.program ??= [];
      if (data.kind === "riunione") {
        const timed = data.program.filter(moment => moment.time).slice().sort((a, b) => a.time.localeCompare(b.time));
        data.endDate = data.date;
        data.startTime ||= timed[0]?.time || "";
        data.endTime ||= timed.at(-1)?.endTime || "";
        data.program = data.program.map(moment => {
          const item = { ...moment };
          delete item.endTime;
          return { ...item, date: data.date };
        });
      } else if (data.kind === "messa") {
        data.endDate = data.date;
      } else {
        delete data.startTime;
        delete data.endTime;
        data.program = data.program.map(moment => {
          const item = { ...moment };
          delete item.endTime;
          return item;
        });
      }
      data.materials ??= [];
      data.shopping ??= [];
      const excluded = excludedMemberIds || nonFrequentMemberIds();
      const attendance = Array.isArray(data.attendance) ? data.attendance : [];
      excludedAttendance = attendance.filter(person => excluded.has(person.personId));
      data.attendance = attendance.filter(person => !excluded.has(person.personId)).map(person => {
        const paidCents = person.paidCents ?? 0;
        const status = paidCents > 0 ? "presente" : person.status;
        return { ...person, status, due: data.feeCents > 0 && status === "presente" && paidCents < data.feeCents,
          paidCents };
      });
      data.totals = AM.totals(data);
    }
    const result = { ...data, id: row.id, branch: row.branch, revision: row.revision };
    if (excludedAttendance.length) Object.defineProperty(result, hiddenAttendance, { value: excludedAttendance });
    return result;
  };
  const all = category => {
    const excluded = category === "events" ? nonFrequentMemberIds() : null;
    return db.prepare("SELECT * FROM activities WHERE category=? ORDER BY id DESC").all(category)
      .map(row => record(row, excluded));
  };
  const roster = () => {
    const year = db.prepare("SELECT max(year) AS year FROM member_censuses").get().year || String(new Date().getFullYear());
    return db.prepare(`SELECT p.id,p.name,p.kind,m.branch,m.data AS profileData,v.data AS valuesData FROM people p
      JOIN member_profiles m ON p.id=m.person_id
      LEFT JOIN member_values v ON v.person_id=p.id AND v.branch=m.branch
      WHERE p.kind='ragazzo' ORDER BY p.name,p.id`).all()
      .filter(person => !M.isNonFrequentante({ profile: JSON.parse(person.profileData) }) &&
        !M.longSuspended({ censuses: db.prepare(
          "SELECT year,data FROM member_censuses WHERE person_id=? ORDER BY year DESC"
        ).all(person.id).map(row => ({ ...JSON.parse(row.data), year: row.year })) }, year))
      .map(person => {
        const values = JSON.parse(person.valuesData || "{}");
        return { id: person.id, name: person.name, kind: person.kind, branch: person.branch,
          unit: ["L/C", "E/G"].includes(person.branch) ? values[M.unitField(person.branch)] || "" : "",
          role: values.ruolo || "" };
      });
  };
  return {
    async handle(route, request, response, { body, send, sessionId }) {
      if (!/^\/api\/activities(?:\/|$)/.test(route)) return false;
      const user = () => {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        if (!current.admin && !branches.includes(current.serviceBranch))
          fail(403, "Nessuna branca di servizio assegnata");
        return current;
      };
      const access = branch => {
        const current = user();
        if (!branches.includes(branch)) fail(400, "Branca non valida");
        if (!current.admin && branch !== current.serviceBranch) fail(403, "Attivita fuori dalla tua branca");
      };
      const current = user();
      const liveMatch = /^\/api\/activities\/(live|watch)\/(events|paths)\/([1-9]\d*)$/.exec(route);
      if (liveMatch) {
        const [, mode, category, rawId] = liveMatch, id = Number(rawId), session = sessionId(request), now = Date.now();
        const row = db.prepare("SELECT * FROM activities WHERE id=? AND category=?").get(id, category);
        if (!row) fail(404, "Attivita non trovata");
        access(row.branch);
        const lock = db.prepare(`SELECT l.*,p.name AS editor_name FROM activity_locks l
          JOIN people p ON p.id=l.person_id WHERE l.category=? AND l.activity_id=?`).get(category, id);
        if (!lock || lock.expires_at <= now) {
          if (lock) {
            finishLock(category, id, "Il blocco di modifica e' scaduto.");
            db.prepare("DELETE FROM activity_locks WHERE category=? AND activity_id=? AND expires_at<=?")
              .run(category, id, now);
          }
          fail(404, "Nessuna modifica live disponibile");
        }
        if (mode === "live" && request.method === "GET") {
          send(response, 200, {
            editorName: lock.editor_name,
            draft: liveDrafts.get(keyOf(category, id)) || record(row),
          });
          return true;
        }
        if (mode === "live" && request.method === "POST") {
          if (lock.session_id !== session) fail(403, "Solo chi possiede il blocco puo' pubblicare la bozza");
          const value = await body(request, 128000);
          if (!object(value) || !object(value.draft) || Buffer.byteLength(JSON.stringify(value.draft)) > 120000)
            fail(400, "Bozza live non valida");
          const draft = { ...value.draft, id, branch: row.branch };
          liveDrafts.set(keyOf(category, id), draft);
          publish(category, id, "snapshot", draft);
          send(response, 200, { ok: true });
          return true;
        }
        if (mode === "watch" && request.method === "GET") {
          if (liveWatchers.get(keyOf(category, id))?.size >= 100) fail(503, "Troppi osservatori per questa modifica");
          response.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store, no-transform",
            "X-Accel-Buffering": "no",
          });
          response.write(`retry: 3000\nevent: snapshot\ndata: ${JSON.stringify(
            liveDrafts.get(keyOf(category, id)) || record(row),
          )}\n\n`);
          const key = keyOf(category, id);
          if (!liveWatchers.has(key)) liveWatchers.set(key, new Set());
          liveWatchers.get(key).add(response);
          response.on("close", () => {
            const watchers = liveWatchers.get(key);
            watchers?.delete(response);
            if (!watchers?.size) liveWatchers.delete(key);
          });
          return true;
        }
        fail(405, "Metodo non consentito");
      }
      const lockMatch = /^\/api\/activities\/locks\/(events|paths)\/([1-9]\d*)$/.exec(route);
      if (lockMatch) {
        const category = lockMatch[1], id = Number(lockMatch[2]), session = sessionId(request), now = Date.now();
        const row = db.prepare("SELECT * FROM activities WHERE id=? AND category=?").get(id, category);
        if (!row) fail(404, "Attivita non trovata");
        access(row.branch);
        const lock = db.prepare("SELECT * FROM activity_locks WHERE category=? AND activity_id=?").get(category, id);
        if (request.method === "POST") {
          if (lock && lock.expires_at > now && lock.session_id !== session) {
            const holder = db.prepare("SELECT name FROM people WHERE id=?").get(lock.person_id)?.name || "Un altro utente";
            fail(409, `${holder} sta modificando questo elemento. Riprova quando ha terminato.`);
          }
          if (lock && lock.expires_at <= now) finishLock(category, id, "Il blocco di modifica e' scaduto.");
          const expiresAt = now + lockDuration;
          db.prepare(`INSERT INTO activity_locks(category,activity_id,session_id,person_id,expires_at)
            VALUES(?,?,?,?,?) ON CONFLICT(category,activity_id) DO UPDATE SET
            session_id=excluded.session_id,person_id=excluded.person_id,expires_at=excluded.expires_at`)
            .run(category, id, session, current.actorId || current.id, expiresAt);
          send(response, 200, { expiresAt });
          return true;
        }
        if (request.method === "PUT") {
          const result = db.prepare(`UPDATE activity_locks SET expires_at=?
            WHERE category=? AND activity_id=? AND session_id=? AND expires_at>?`)
            .run(now + lockDuration, category, id, session, now);
          if (!result.changes) fail(409, "Il blocco di modifica e' scaduto. Ricarica prima di salvare.");
          send(response, 200, { expiresAt: now + lockDuration });
          return true;
        }
        if (request.method === "DELETE") {
          const result = db.prepare("DELETE FROM activity_locks WHERE category=? AND activity_id=? AND session_id=?")
            .run(category, id, session);
          if (result.changes) finishLock(category, id, "La modifica e' stata chiusa.");
          send(response, 200, { released: true });
          return true;
        }
        fail(405, "Metodo non consentito");
      }
      const history = /^\/api\/activities\/members\/([1-9]\d*)$/.exec(route);
      if (history && request.method === "GET") {
        const personId = Number(history[1]);
        const member = db.prepare(`SELECT p.kind,m.branch FROM people p JOIN member_profiles m
          ON p.id=m.person_id WHERE p.id=?`).get(personId);
        if (!member || member.kind !== "ragazzo") fail(404, "Socio non trovato");
        if (!current.admin && member.branch !== current.serviceBranch) fail(403, "Socio fuori dalla tua branca");
        const events = all("events")
          .filter(event => current.admin || event.branch === current.serviceBranch)
          .flatMap(event => {
            const person = event.attendance.find(person => person.personId === personId);
            return person ? [{ id: event.id, title: event.title, kind: event.kind, date: event.date, endDate: event.endDate,
              startTime: event.startTime, branch: event.branch, status: person.status, feeCents: event.feeCents,
              due: person.due, paidCents: person.paidCents }] : [];
          }).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
        send(response, 200, { events });
        return true;
      }
      if (route === "/api/activities" && request.method === "GET") {
        const allowed = current.admin ? branches : [current.serviceBranch];
        const visibleMembers = roster().filter(person => allowed.includes(person.branch));
        const visibleMemberIds = new Set(visibleMembers.map(person => person.id));
        send(response, 200, {
          branches: allowed,
          members: visibleMembers,
          events: all("events").filter(item => allowed.includes(item.branch)),
          paths: all("paths").filter(item => allowed.includes(item.branch) && visibleMemberIds.has(item.personId)),
        });
        return true;
      }
      const match = /^\/api\/activities\/(events|paths)(?:\/([1-9]\d*))?$/.exec(route);
      if (match?.[1] === "paths" && match[2] && request.method === "DELETE") {
        const id = Number(match[2]);
        const value = await body(request, 4000);
        const row = db.prepare("SELECT * FROM activities WHERE id=? AND category='paths'").get(id);
        if (!row) fail(404, "Percorso non trovato");
        access(row.branch);
        const lock = db.prepare("SELECT session_id,expires_at FROM activity_locks WHERE category='paths' AND activity_id=?").get(id);
        if (!lock || lock.session_id !== sessionId(request) || lock.expires_at <= Date.now())
          fail(409, "Blocca il percorso prima di eliminarlo");
        if (!object(value) || value.revision !== row.revision) fail(409, "Dati modificati: ricarica prima di eliminare");
        const result = db.prepare("DELETE FROM activities WHERE id=? AND category='paths' AND revision=?").run(id, row.revision);
        if (!result.changes) fail(409, "Dati modificati: ricarica prima di eliminare");
        finishLock("paths", id, "Il percorso e' stato eliminato.");
        db.prepare("DELETE FROM activity_locks WHERE category='paths' AND activity_id=?").run(id);
        const deleted = JSON.parse(row.data);
        audit?.record(current, "activity.delete", `paths/${id}`, {
          branch: row.branch, title: deleted.title, changedFields: Object.keys(deleted),
        });
        send(response, 200, { id });
        return true;
      }
      if (!match || request.method !== (match[2] ? "PATCH" : "POST")) fail(404, "Operazione attivita non disponibile");
      const category = match[1], id = Number(match[2]);
      const value = await body(request, 128000);
      if (!object(value)) fail(400, "Dati attivita non validi");
      let existing;
      let previousData;
      if (id) {
        const row = db.prepare("SELECT * FROM activities WHERE id=? AND category=?").get(id, category);
        if (!row) fail(404, "Attivita non trovata");
        previousData = JSON.parse(row.data);
        existing = record(row);
      }
      if (category === "events" && existing?.kind === "messa" && value.kind !== "messa")
        fail(400, "Un'attivita Messa non puo cambiare tipo");
      const branch = existing?.branch || value.branch;
      access(branch);
      if (existing && (value.revision !== existing.revision || value.branch !== branch))
        fail(409, "Dati modificati: ricarica prima di salvare");
      if (existing) {
        const lock = db.prepare("SELECT session_id,expires_at FROM activity_locks WHERE category=? AND activity_id=?")
          .get(category, id);
        if (!lock || lock.session_id !== sessionId(request) || lock.expires_at <= Date.now())
          fail(409, "Blocca l'attivita prima di salvarla");
      }
      let data;
      if (category === "events") {
        if (!kinds[branch].includes(value.kind)) fail(400, "Tipo di attivita non previsto per la branca");
        let date;
        try { date = M.date(value.date); } catch { fail(400, "Data non valida"); }
        if (!date) fail(400, "Indica la data dell'attivita");
        const messa = value.kind === "messa";
        const meeting = value.kind === "riunione" || messa;
        let endDate;
        if (meeting) {
          if (value.endDate && value.endDate !== date) fail(400, "Una riunione deve svolgersi in un solo giorno");
          endDate = date;
        } else {
          try { endDate = M.date(value.endDate || existing?.endDate || date); } catch { fail(400, "Data finale non valida"); }
          if (!endDate || endDate < date) fail(400, "La data finale deve essere uguale o successiva alla data iniziale");
        }
        const startTime = meeting ? optionalText(value.startTime, 5) : "";
        const meetingEndTime = meeting ? optionalText(value.endTime, 5) : "";
        const validTime = time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
        if (meeting && (!validTime(startTime) || !validTime(meetingEndTime) || meetingEndTime <= startTime))
          fail(400, "Indica un orario di inizio e fine valido per la riunione");
        const program = value.program ?? existing?.program ?? [];
        if (!Array.isArray(program) || program.length > 300) fail(400, "Programma non valido");
        const emptyList = list => list === undefined || Array.isArray(list) && list.length === 0;
        const eligible = roster().filter(person => person.branch === branch);
        if (messa && !existing && (!emptyList(program) || !emptyList(value.tasks) ||
            !emptyList(value.materials) || !emptyList(value.shopping) ||
            value.feeCents !== undefined && value.feeCents !== 0 || value.tournament))
          fail(400, "Una Messa non prevede quote, programma, materiali o cose da fare");
        const olympiadUnits = new Set([
          ...eligible.map(person => person.unit),
          ...(existing?.program || []).flatMap(moment =>
            (moment.olympiad?.scores || []).map(score => score.unit)),
        ].filter(Boolean));
        const schedule = program.map(item => {
          if (!object(item)) fail(400, "Momento del programma non valido");
          let day;
          if (meeting) day = date;
          else {
            try { day = M.date(item.date); } catch { fail(400, "Data del programma non valida"); }
            if (!day || day < date || day > endDate) fail(400, "La data del programma deve rientrare nell'attività");
          }
          const time = optionalText(item.time, 5);
          if (time && !validTime(time)) fail(400, "Orario del programma non valido");
          if (meeting && time && (time < startTime || time >= meetingEndTime))
            fail(400, "L’orario del momento deve rientrare nella riunione");
          if (item.materials !== undefined && item.materials !== null &&
              typeof item.materials !== "string" && !Array.isArray(item.materials))
            fail(400, "Materiali del momento non validi");
          let materials = Array.isArray(item.materials) ? [] : optionalText(item.materials, 1000);
          if (Array.isArray(item.materials)) {
            if (item.materials.length > 100) fail(400, "Troppi materiali per un momento");
            materials = item.materials.map(material => {
              if (!object(material)) fail(400, "Materiale del momento non valido");
              const quantity = material.quantity ?? null;
              if (quantity !== null && (typeof quantity !== "number" || !Number.isFinite(quantity) ||
                  quantity < 0 || quantity > 1000000)) fail(400, "Quantità materiale non valida");
              return { title: text(material.title, 200), quantity,
                unit: optionalText(material.unit, 32) };
            });
          }
          let olympiad;
          if (item.olympiad !== undefined) {
            if (branch !== "E/G") fail(400, "Le classifiche delle Olimpiadi sono disponibili solo per E/G");
            if (!object(item.olympiad) || !Array.isArray(item.olympiad.scores) || item.olympiad.scores.length > 200)
              fail(400, "Classifica Olimpiadi non valida");
            const seenUnits = new Set();
            const scores = item.olympiad.scores.map(score => {
              if (!object(score) || !olympiadUnits.has(score.unit) || seenUnits.has(score.unit))
                fail(400, "Squadriglia non valida o duplicata nella classifica Olimpiadi");
              if (!Number.isSafeInteger(score.points) || score.points < 0 || score.points > 1000000)
                fail(400, "I punti Olimpiadi devono essere un intero tra 0 e 1000000");
              seenUnits.add(score.unit);
              return { unit: score.unit, points: score.points };
            });
            olympiad = { scores };
          }
          return { date: day, time, title: text(item.title, 200),
            place: optionalText(item.place, 200), description: optionalText(item.description, 2000),
            materials, materialNote: optionalText(item.materialNote, 1000),
            ...(olympiad ? { olympiad } : {}) };
        }).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
        if (!Array.isArray(value.attendance) || value.attendance.length > 1000)
          fail(400, "Presenze non valide");
        const legacyMessa = messa && !!existing;
        const feeCents = messa
          ? legacyMessa ? existing.feeCents || 0 : 0
          : amount(Object.hasOwn(value, "feeCents") ? value.feeCents : existing?.feeCents ?? 0);
        const seen = new Set();
        const attendance = value.attendance.map(item => {
          if (!object(item) || !["", "presente", "assente", "giustificato"].includes(item.status) || seen.has(item.personId))
            fail(400, "Presenza non valida o duplicata");
          const member = eligible.find(person => person.id === item.personId) ||
            existing?.attendance.find(person => person.personId === item.personId);
          if (!member) fail(400, "Socio non appartenente alla branca");
          seen.add(item.personId);
          const previous = existing?.attendance.find(person => person.personId === item.personId);
          if (Object.hasOwn(item, "due") && typeof item.due !== "boolean") fail(400, "Quota dovuta non valida");
          const paidCents = amount(Object.hasOwn(item, "paidCents") ? item.paidCents : previous?.paidCents ?? 0);
          if (feeCents === 0 && paidCents > (previous?.paidCents ?? 0))
            fail(400, "Questa attività non prevede una quota");
          if (paidCents > 0 && ["assente", "giustificato"].includes(item.status))
            fail(400, "Non puoi registrare una quota per un socio assente o giustificato");
          const status = paidCents > 0 ? "presente" : item.status;
          return { personId: item.personId, name: member.name, status,
            due: feeCents > 0 && status === "presente" && paidCents < feeCents, paidCents,
            unit: member.unit ?? previous?.unit ?? "" };
        });
        if (existing?.attendance.some(person => person.paidCents > 0 && !seen.has(person.personId)))
          fail(400, "Non puoi rimuovere un socio con versamenti registrati: correggi prima il versamento");
        const eligibleById = new Map(eligible.map(person => [person.id, person]));
        const savedTournament = Object.hasOwn(value, "tournament") ? value.tournament : existing?.tournament;
        const tournamentAllowed = branch === "L/C" && ["riunione", "caccia"].includes(value.kind);
        if (savedTournament && !tournamentAllowed && !legacyMessa)
          fail(400, "Il torneo delle sestiglie è disponibile solo per le riunioni e le cacce L/C");
        data = { kind: value.kind, title: messa ? "Messa" : text(value.title), date, endDate, feeCents,
          ...(meeting ? { startTime, endTime: meetingEndTime } : {}),
          attendance: [...attendance, ...(existing?.[hiddenAttendance] || [])],
          tasks: legacyMessa ? existing.tasks || [] : messa ? [] : steps(value.tasks),
          program: legacyMessa ? existing.program || [] : messa ? [] : schedule,
          materials: legacyMessa ? existing.materials || [] : messa ? [] : checklist(value.materials ?? existing?.materials ?? []),
          shopping: legacyMessa ? existing.shopping || [] : messa ? [] : checklist(value.shopping ?? existing?.shopping ?? [], true) };
        if (savedTournament) data.tournament = legacyMessa
          ? existing.tournament
          : tournament(savedTournament, eligible, attendance, existing?.tournament);
        else if (tournamentAllowed) {
          const previous = existing?.tournament;
          if (previous) data.tournament = tournament(previous, eligible, attendance, previous);
        }
      } else {
        const allowed = branch === "L/C" ? ["hunt", "specialty"] : branch === "E/G" ? ["specialty", "badge"] : [];
        if (!allowed.includes(value.kind)) fail(400, "Percorso non previsto per la branca");
        if (existing && (existing.kind !== value.kind || existing.personId !== value.personId))
          fail(400, "Il percorso non puo cambiare tipo o socio");
        const member = roster().find(person => person.id === value.personId && person.branch === branch);
        if (!existing && !member) fail(400, "Socio non appartenente alla branca");
        const stages = steps(value.steps);
        if (typeof value.closed !== "boolean" || (value.kind !== "hunt" && value.closed))
          fail(400, "Conclusione non valida");
        if (value.closed && (!stages.length || stages.some(step => !step.done)))
          fail(400, "Conquista tutte le prede prima di concludere la stagione");
        const paths = all("paths").filter(item => item.branch === branch && item.personId === value.personId);
        if (value.kind === "hunt" && !value.closed && paths.some(item => item.id !== existing?.id && item.kind === "hunt" && !item.closed))
          fail(409, "Questo lupetto ha gia una stagione di caccia aperta");
        data = { kind: value.kind, personId: value.personId, memberName: existing?.memberName || member.name,
          title: text(value.title), steps: stages, closed: value.closed };
      }
      if (existing) {
        const result = db.prepare("UPDATE activities SET data=?,revision=revision+1 WHERE id=? AND revision=?")
          .run(JSON.stringify(data), id, value.revision);
        if (!result.changes) fail(409, "Dati modificati: ricarica prima di salvare");
      } else {
        const result = db.prepare("INSERT INTO activities(category,branch,data) VALUES(?,?,?)").run(category, branch, JSON.stringify(data));
        existing = { id: Number(result.lastInsertRowid) };
      }
      const changedFields = previousData
        ? Object.keys({ ...previousData, ...data })
          .filter(key => JSON.stringify(previousData[key]) !== JSON.stringify(data[key]))
        : Object.keys(data);
      const describeValue = (key, value) => {
        if (value === undefined || value === null || value === "") return "—";
        if (key === "feeCents" && Number.isInteger(value)) return `${(value / 100).toFixed(2)} €`;
        if (typeof value === "boolean") return value ? "si" : "no";
        if (typeof value === "string" || typeof value === "number") return String(value).slice(0, 180);
        if (Array.isArray(value)) {
          const label = { attendance: "presenze", program: "momenti", tasks: "voci",
            materials: "voci", shopping: "voci", steps: "tappe" }[key] || "elementi";
          return `${value.length} ${label}`;
        }
        return "aggiornato";
      };
      const itemValue = (field, item) => {
        if (item === undefined) return "rimosso";
        if (field === "tasks" || field === "steps")
          return `${item.done ? "Completata" : "Da fare"} · ${item.title}`;
        if (field === "program")
          return `${item.date || ""}${item.time ? " " + item.time : ""} · ${item.title}`;
        if (field === "materials")
          return `${item.title}${item.quantity != null ? ` · ${item.quantity} ${item.unit || ""}` : ""}${item.shopping ? " · da comprare" : ""}`;
        if (field === "shopping") return `${item.title}${item.quantity ? " · " + item.quantity : ""}`;
        return describeValue(field, item);
      };
      const attendanceValue = person => {
        if (!person) return "rimosso";
        const name = roster().find(member => member.id === person.personId)?.name || `Socio ${person.personId}`;
        return `${name}: ${person.status || "assente"} · versato ${describeValue("feeCents", person.paidCents || 0)}`;
      };
      const changes = [];
      for (const field of changedFields) {
        const before = previousData?.[field], after = data[field];
        if (field === "attendance") {
          const previousById = new Map((before || []).map(person => [person.personId, person]));
          const nextById = new Map((after || []).map(person => [person.personId, person]));
          for (const personId of new Set([...previousById.keys(), ...nextById.keys()])) {
            const previous = previousById.get(personId), next = nextById.get(personId);
            if (JSON.stringify(previous) !== JSON.stringify(next))
              changes.push({ field, before: attendanceValue(previous), after: attendanceValue(next) });
            if (changes.length >= 50) break;
          }
        } else if (Array.isArray(before) || Array.isArray(after)) {
          const oldItems = before || [], newItems = after || [];
          for (let index = 0; index < Math.max(oldItems.length, newItems.length); index++) {
            if (JSON.stringify(oldItems[index]) !== JSON.stringify(newItems[index]))
              changes.push({ field, before: itemValue(field, oldItems[index]), after: itemValue(field, newItems[index]) });
            if (changes.length >= 50) break;
          }
        } else {
          changes.push({ field, before: describeValue(field, before), after: describeValue(field, after) });
        }
        if (changes.length >= 50) break;
      }
      audit?.record(current, existing?.id && id ? "activity.update" : "activity.create",
        `${category}/${existing.id}`, { branch, title: data.title || data.memberName || "", changedFields, changes });
      const saved = record(db.prepare("SELECT * FROM activities WHERE id=?").get(existing.id));
      if (id) {
        finishLock(category, id, "Le modifiche sono state salvate.", saved);
        db.prepare("DELETE FROM activity_locks WHERE category=? AND activity_id=? AND session_id=?")
          .run(category, id, sessionId(request));
      }
      send(response, 200, saved);
      return true;
    },
    cleanup(now = Date.now()) {
      const expired = db.prepare("SELECT category,activity_id FROM activity_locks WHERE expires_at<=?").all(now);
      for (const lock of expired) {
        finishLock(lock.category, lock.activity_id, "Il blocco di modifica e' scaduto.");
        db.prepare("DELETE FROM activity_locks WHERE category=? AND activity_id=? AND expires_at<=?")
          .run(lock.category, lock.activity_id, now);
      }
      for (const watchers of liveWatchers.values())
        for (const response of watchers) response.write(": heartbeat\n\n");
    },
  };
}
module.exports = { createActivities };
