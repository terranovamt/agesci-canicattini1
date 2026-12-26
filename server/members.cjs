"use strict";

const crypto = require("node:crypto");
const M = require("../assets/js/soci-model.js");
const { ADMIN_CODE } = require("./people.cjs");
const { createMemberUnits } = require("./member-units.cjs");
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const MANUAL_MEMBER_CODE_PREFIX = "manual-";
const object = value => value && typeof value === "object" && !Array.isArray(value);
const text = (value, max = 500) => {
  if (typeof value !== "string" || value.length > max || value.includes("\0")) fail(400, "Testo non valido o troppo lungo");
  return value.trim();
};
const optionalCode = value => value === undefined || value === null || value === "" ? "" : text(value, 9);
const censusYear = value => {
  if (typeof value !== "string" || !/^\d{4}$/.test(value)) fail(400, "Anno censimento non valido");
  return value;
};
const feeCents = value => {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1000000)
    fail(400, "Importo quota non valido");
  return value;
};
const branchValue = value => {
  if (!M.branches.includes(value)) fail(400, "Branca non valida");
  return value;
};
const dateValue = value => {
  try { return M.date(value); } catch { fail(400, "Data non valida"); }
};
function createMembers(db, people) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS member_profiles (
      person_id INTEGER PRIMARY KEY REFERENCES people(id), branch TEXT NOT NULL,
      data TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS member_censuses (
      person_id INTEGER NOT NULL REFERENCES people(id), year TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(person_id,year)
    );
    CREATE TABLE IF NOT EXISTS member_census_fee_rates (
      year TEXT PRIMARY KEY, census_cents INTEGER NOT NULL DEFAULT 0,
      integrative_cents INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS member_census_fee_payments (
      person_id INTEGER NOT NULL, year TEXT NOT NULL,
      census_paid_cents INTEGER NOT NULL DEFAULT 0, integrative_paid_cents INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(person_id,year),
      FOREIGN KEY(person_id,year) REFERENCES member_censuses(person_id,year) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS member_fields (
      branch TEXT NOT NULL, key TEXT NOT NULL, definition TEXT NOT NULL, PRIMARY KEY(branch,key)
    );
    CREATE TABLE IF NOT EXISTS member_values (
      person_id INTEGER NOT NULL REFERENCES people(id), branch TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(person_id,branch)
    );
    CREATE TABLE IF NOT EXISTS member_group (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL, year TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS member_templates (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS member_transfers (
      id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES people(id),
      source TEXT NOT NULL, target TEXT NOT NULL, proposer_id INTEGER NOT NULL REFERENCES people(id),
      member_revision INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      revision INTEGER NOT NULL DEFAULT 1, reviewer_id INTEGER REFERENCES people(id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS member_transfer_pending ON member_transfers(person_id) WHERE status='pending';
  `);
  for (const field of M.defaultFields)
    db.prepare("INSERT OR IGNORE INTO member_fields VALUES(?,?,?)").run(field.branch, field.key, JSON.stringify(field));
  const rsCommunity = M.defaultFields.find(field => field.branch === "R/S" && field.key === "comunita");
  const oldRsCommunity = { branch: "R/S", key: "comunita", label: "Noviziato / clan", type: "text", options: [] };
  const storedRsCommunity = db.prepare("SELECT definition FROM member_fields WHERE branch='R/S' AND key='comunita'").get();
  if (storedRsCommunity) {
    const definition = JSON.parse(storedRsCommunity.definition);
    if (definition.label === "Comunità R/S · Noviziato per i novizi") {
      definition.label = rsCommunity.label;
      db.prepare("UPDATE member_fields SET definition=? WHERE branch='R/S' AND key='comunita'").run(JSON.stringify(definition));
    }
  }
  if (storedRsCommunity?.definition === JSON.stringify(oldRsCommunity)) {
    const definition = structuredClone(rsCommunity);
    for (const row of db.prepare("SELECT data FROM member_values WHERE branch='R/S'").all()) {
      const value = JSON.parse(row.data).comunita;
      if (value && !definition.options.includes(value)) definition.options.push(value);
    }
    db.prepare("UPDATE member_fields SET definition=? WHERE branch='R/S' AND key='comunita'").run(JSON.stringify(definition));
  }
  db.prepare("UPDATE member_fields SET definition=? WHERE branch='E/G' AND key='brevetti' AND definition=?")
    .run(JSON.stringify(M.defaultFields.find(field => field.branch === "E/G" && field.key === "brevetti")),
      JSON.stringify({ branch: "E/G", key: "brevetti", label: "Brevetti", type: "text", options: [] }));
  const oldRole = db.prepare("SELECT definition FROM member_fields WHERE branch='E/G' AND key='ruolo'").get();
  if (oldRole && oldRole.definition === JSON.stringify({ branch: "E/G", key: "ruolo", label: "Ruolo in squadriglia", type: "text", options: [] })) {
    const definition = structuredClone(M.defaultFields.find(field => field.branch === "E/G" && field.key === "ruolo"));
    for (const row of db.prepare("SELECT data FROM member_values WHERE branch='E/G'").all()) {
      const value = JSON.parse(row.data).ruolo;
      if (value && !definition.options.includes(value)) definition.options.push(value);
    }
    db.prepare("UPDATE member_fields SET definition=? WHERE branch='E/G' AND key='ruolo'").run(JSON.stringify(definition));
  }
  for (const field of M.defaultFields.filter(field =>
    ["specialita", "brevetti", "tappa", "progressione"].includes(field.key))) {
    const row = db.prepare("SELECT definition FROM member_fields WHERE branch=? AND key=?").get(field.branch, field.key);
    const old = JSON.parse(row.definition);
    const expected = field.key === "progressione"
      ? { ...field, label: "Progressione" }
      : { ...field, type: "text", options: [] };
    if (JSON.stringify(old) === JSON.stringify(expected)) {
      db.prepare("UPDATE member_fields SET definition=? WHERE branch=? AND key=?")
        .run(JSON.stringify(field), field.branch, field.key);
    }
  }
  const flagRow = db.prepare("SELECT definition FROM member_fields WHERE branch='E/G' AND key='progressione'").get();
  const oldFlags = [
    { branch: "E/G", key: "progressione", label: "Piede tenero", type: "select", options: ["Si", "No"] },
    { branch: "E/G", key: "progressione", label: "Ingresso in reparto", type: "select", options: ["Piede tenero"] },
  ];
  const removeFlag = flagRow && oldFlags.some(field => flagRow.definition === JSON.stringify(field));
  db.exec("BEGIN IMMEDIATE");
  try {
    let migrateNovizio = false;
    for (const [branch, oldOptions] of [
      ["E/G", ["Capo squadriglia", "Vice capo squadriglia", "Squadrigliere"]],
      ["L/C", ["Capo sestiglia", "Vice capo sestiglia", "Sestigliere", "Novizio"]],
    ]) {
      const field = M.defaultFields.find(field => field.branch === branch && field.key === "ruolo");
      const old = JSON.parse(db.prepare("SELECT definition FROM member_fields WHERE branch=? AND key='ruolo'").get(branch).definition);
      const standard = JSON.stringify({ ...old, options: field.options }) === JSON.stringify(field);
      if (!standard || !oldOptions.every((option, index) => old.options[index] === option)) continue;
      if (branch === "L/C") migrateNovizio = true;
      const options = [...field.options, ...old.options.filter(option => !oldOptions.includes(option) && !field.options.includes(option))];
      db.prepare("UPDATE member_fields SET definition=? WHERE branch=? AND key='ruolo'")
        .run(JSON.stringify({ ...field, options }), branch);
    }
    if (removeFlag) db.prepare("DELETE FROM member_fields WHERE branch='E/G' AND key='progressione'").run();
    for (const row of db.prepare("SELECT person_id,branch,data FROM member_values WHERE branch IN ('L/C','E/G')").all()) {
      const values = JSON.parse(row.data);
      let changed = false;
      if (row.branch === "L/C" && migrateNovizio && values.ruolo === "Novizio") { values.ruolo = "Cucciolo"; changed = true; }
      if (row.branch === "E/G" && removeFlag && Object.hasOwn(values, "progressione")) {
        if (["Si", "Piede tenero"].includes(values.progressione) && (!values.ruolo || values.ruolo === "Squadrigliere"))
          values.ruolo = "Piede tenero";
        delete values.progressione;
        changed = true;
      }
      if (!changed) continue;
      db.prepare("UPDATE member_values SET data=? WHERE person_id=? AND branch=?").run(JSON.stringify(values), row.person_id, row.branch);
      db.prepare("UPDATE member_profiles SET revision=revision+1 WHERE person_id=?").run(row.person_id);
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  const units = createMemberUnits(db);
  if (!db.prepare("SELECT id FROM member_templates LIMIT 1").get())
    db.prepare("INSERT INTO member_templates(title,body) VALUES(?,?)").run("Scheda interna socio",
      "Scheda interna - non sostituisce documenti ufficiali AGESCI\n\n{{nome}} {{cognome}}\nCodice socio: {{codice}}\nBranca: {{branca}}\nAnno scout: {{anno}}\nEmail: {{email}}\nTelefono: {{cellulare}}\n\nPercorso educativo:\n{{percorso}}\n\nData: {{data}}");
  const transaction = action => {
    db.exec("BEGIN IMMEDIATE");
    try { const result = action(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  };
  const fields = () => units.definitions(db.prepare("SELECT definition FROM member_fields ORDER BY branch,key").all().map(row => JSON.parse(row.definition)));
  const templates = () => db.prepare("SELECT * FROM member_templates ORDER BY title").all();
  const cleanProfile = profile => Object.fromEntries(Object.entries(profile).filter(([key]) => !M.ignoredProfileFields.includes(key)));
  const withGuardians = profile => {
    profile = cleanProfile(profile);
    return Object.hasOwn(profile, "guardianContacts") ? profile
      : { ...profile, guardianContacts: M.parseGuardians(profile.guardians).contacts };
  };
  const get = (id, includeAdmin = false) => {
    const row = db.prepare("SELECT id,census_code,name,kind FROM people WHERE id=?").get(id);
    if (!row || (!includeAdmin && row.census_code === ADMIN_CODE)) fail(404, "Socio non trovato");
    const profile = db.prepare("SELECT * FROM member_profiles WHERE person_id=?").get(id);
    return {
      id: row.id, code: row.census_code.startsWith(MANUAL_MEMBER_CODE_PREFIX) ? "" : row.census_code,
      name: row.name, kind: row.kind,
      branch: profile?.branch || (row.kind === "capo" ? "Adulti" : ""),
      revision: profile?.revision || 0, profile: profile ? withGuardians(JSON.parse(profile.data)) : {},
      censuses: db.prepare("SELECT year,data FROM member_censuses WHERE person_id=? ORDER BY year DESC").all(id)
        .map(row => ({ year: row.year, ...JSON.parse(row.data) })),
      values: Object.fromEntries(db.prepare("SELECT branch,data FROM member_values WHERE person_id=?").all(id)
        .map(row => [row.branch, JSON.parse(row.data)])),
      assignmentHistory: units.history(row.id),
    };
  };
  const requireRevision = (member, revision) => {
    if (revision !== member.revision) fail(409, "Scheda modificata da un'altra operazione: ricarica prima di salvare");
  };
  const writeProfile = (member, branch, profile) => {
    db.prepare(`INSERT INTO member_profiles VALUES(?,?,?,1) ON CONFLICT(person_id)
      DO UPDATE SET branch=excluded.branch,data=excluded.data,revision=member_profiles.revision+1`)
      .run(member.id, branch, JSON.stringify(cleanProfile(profile)));
  };
  const validateProfile = value => {
    if (!object(value) || Object.keys(value).some(key =>
      key !== "guardianContacts" && key !== "medicalNotes" && !Object.hasOwn(M.profileFields, key)))
      fail(400, "Campi anagrafici non validi");
    const profile = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "guardianContacts" && !M.ignoredProfileFields.includes(key))
      .map(([key, value]) => {
        if (key === "nonFrequentante") {
          if (typeof value !== "boolean") fail(400, "Stato di frequenza non valido");
          return [key, value];
        }
        return [key, text(value, key === "guardians" ? 12000 : key === "medicalNotes" ? 4000 : 500)];
      }));
    if (Object.hasOwn(value, "guardianContacts")) {
      if (!Array.isArray(value.guardianContacts) || value.guardianContacts.length > 20)
        fail(400, "Responsabili genitoriali non validi (massimo 20)");
      profile.guardianContacts = value.guardianContacts.map(contact => {
        if (!object(contact) || Object.keys(contact).some(key => !Object.hasOwn(M.guardianFields, key)))
          fail(400, "Campi del responsabile genitoriale non validi");
        const result = Object.fromEntries(Object.entries(contact).map(([key, value]) => [key, text(value)]));
        if (!(result.fullName || result.givenName || result.surname)) fail(400, "Inserire il nome del responsabile genitoriale");
        if (result.taxCode) {
          result.taxCode = result.taxCode.toUpperCase();
          if (!/^[A-Z0-9]{16}$/.test(result.taxCode)) fail(400, "Codice fiscale del responsabile non valido");
        }
        if (Object.hasOwn(result, "birthDate")) result.birthDate = dateValue(result.birthDate);
        return result;
      });
    }
    if (Object.hasOwn(profile, "birthDate")) profile.birthDate = dateValue(profile.birthDate);
    if (!(profile.givenName || profile.surname)) fail(400, "Inserire nome o cognome");
    if ([profile.givenName, profile.surname].filter(Boolean).join(" ").length > 120) fail(400, "Nome e cognome troppo lunghi");
    if (profile.sex && !["M", "F"].includes(profile.sex)) fail(400, "Sesso non valido");
    return profile;
  };
  const writeValues = (member, branch, value) => {
    const definitions = fields().filter(field => field.branch === branch);
    if (!object(value) || Object.keys(value).some(key => !definitions.some(field => field.key === key))) fail(400, "Campi di branca non validi");
    const validated = {};
    for (const [key, valueText] of Object.entries(value)) {
      const definition = definitions.find(field => field.key === key);
      const previous = member.values[branch]?.[key];
      if (definition.type === "multiselect") {
        const selected = typeof valueText === "string" && valueText === previous ? M.selectedChoices(valueText) : valueText;
        if (!Array.isArray(selected) || selected.length > 100) fail(400, "Selezione di branca non valida");
        validated[key] = selected.map(value => text(value, 2000));
        const legacy = M.selectedChoices(previous);
        if (new Set(validated[key]).size !== validated[key].length ||
            validated[key].some(value => !definition.options.includes(value) && !legacy.includes(value)))
          fail(400, "Opzione di branca non valida");
        continue;
      }
      validated[key] = text(valueText, 2000);
      if (definition.type === "date") validated[key] = dateValue(validated[key]);
      if (definition.type === "select" && validated[key] && !definition.options.includes(validated[key]) && validated[key] !== previous) fail(400, "Opzione di branca non valida");
    }
    units.validateAssignment(member, branch, validated);
    units.recordAssignment(member.id, branch, member.values[branch] || {});
    units.recordAssignment(member.id, branch, validated);
    db.prepare("INSERT INTO member_values VALUES(?,?,?) ON CONFLICT(person_id,branch) DO UPDATE SET data=excluded.data")
      .run(member.id, branch, JSON.stringify(validated));
  };
  const snapshot = (includeCensusFees = false) => {
    const members = db.prepare("SELECT id FROM people WHERE census_code!=? ORDER BY name,census_code")
      .all(ADMIN_CODE).map(row => get(row.id));
    let rates;
    if (includeCensusFees) {
      rates = db.prepare(`SELECT year,census_cents AS censusCents,integrative_cents AS integrativeCents
        FROM member_census_fee_rates ORDER BY year DESC`).all();
      const ratesByYear = new Map(rates.map(rate => [rate.year, rate]));
      const paymentsByMemberYear = new Map(db.prepare(`SELECT person_id,year,
        census_paid_cents AS censusPaidCents,integrative_paid_cents AS integrativePaidCents
        FROM member_census_fee_payments`).all()
        .map(payment => [`${payment.person_id}:${payment.year}`, payment]));
      for (const member of members) member.censuses = member.censuses.map(census => {
        const rate = ratesByYear.get(census.year) || {};
        const payment = paymentsByMemberYear.get(`${member.id}:${census.year}`) || {};
        return { ...census, fees: {
          censusCents: rate.censusCents || 0,
          integrativeCents: rate.integrativeCents || 0,
          censusPaidCents: payment.censusPaidCents || 0,
          integrativePaidCents: payment.integrativePaidCents || 0,
        } };
      });
    }
    return {
      members, fields: fields(), templates: templates(),
      group: JSON.parse(db.prepare("SELECT data FROM member_group WHERE id=1").get()?.data || "{}"),
      units: units.all(), lc: units.configuration(),
      ...(includeCensusFees ? { censusFeeRates: rates } : {}),
    };
  };
  const importPlan = csv => {
    let result;
    try { result = M.parseImport(csv); } catch (error) { fail(400, error.message); }
    for (const member of result.members) member.profile = validateProfile(member.profile);
    const existing = new Set(db.prepare("SELECT census_code FROM people").all().map(row => row.census_code));
    const unique = [...new Set(result.members.map(member => member.code))];
    return { ...result, newCount: unique.filter(code => !existing.has(code)).length,
      updatedCount: unique.filter(code => existing.has(code)).length };
  };
  const importVersion = csv => crypto.createHash("sha256").update(csv)
    .update(JSON.stringify(snapshot())).digest("hex");
  return {
    async handle(route, request, response, { body, send, sessionId }) {
      if (!route.startsWith("/api/members")) return false;
      const user = () => {
        const current = people.user(sessionId(request));
        if (!current) fail(401, "Sessione scaduta: accedi di nuovo");
        if (!current.admin && !["L/C", "E/G", "R/S"].includes(current.serviceBranch))
          fail(403, "Nessuna branca di servizio assegnata: contatta l'amministratore");
        return current;
      };
      const admin = () => { if (!user().admin) fail(403, "Operazione riservata all'amministratore"); };
      const access = branch => {
        const current = user();
        if (!current.admin && branch !== current.serviceBranch) fail(403, "Socio o campo fuori dalla tua branca di servizio");
      };
      const canReview = (transfer, current) => current.admin ||
        (transfer.target === current.serviceBranch && (!!current.viewAs || transfer.proposer_id !== current.actorId));
      user();
      const method = request.method;
      if (route === "/api/members/overview" && method === "GET") {
        admin();
        const year = db.prepare(`SELECT max(c.year) AS year FROM member_censuses c
          JOIN people p ON p.id=c.person_id WHERE p.census_code!=?`).get(ADMIN_CODE).year || null;
        const counts = Object.fromEntries(M.branches.map(branch => [branch, 0]));
        if (year) {
          for (const row of db.prepare(`SELECT c.data FROM member_censuses c
            JOIN people p ON p.id=c.person_id WHERE c.year=? AND p.census_code!=?`).all(year, ADMIN_CODE)) {
            const census = JSON.parse(row.data), branch = census.branch;
            if (M.longSuspended({ censuses: [{ ...census, year }] }, year)) continue;
            if (Object.hasOwn(counts, branch)) counts[branch]++;
          }
        }
        send(response, 200, { year, total: Object.values(counts).reduce((sum, count) => sum + count, 0),
          branches: M.branches.map(branch => ({ branch, count: counts[branch] })) });
        return true;
      }
      if (route === "/api/members/census-fees" && method === "PUT") {
        admin();
        const value = await body(request, 4096);
        admin();
        if (!object(value)) fail(400, "Importi delle quote non validi");
        const year = censusYear(value?.year);
        const censusCents = feeCents(value.censusCents);
        const integrativeCents = feeCents(value.integrativeCents);
        db.prepare(`INSERT INTO member_census_fee_rates(year,census_cents,integrative_cents) VALUES(?,?,?)
          ON CONFLICT(year) DO UPDATE SET census_cents=excluded.census_cents,
          integrative_cents=excluded.integrative_cents`)
          .run(year, censusCents, integrativeCents);
        send(response, 200, { rate: { year, censusCents, integrativeCents } }); return true;
      }
      const censusPaymentMatch = /^\/api\/members\/(\d+)\/census-fees\/(\d{4})$/.exec(route);
      if (censusPaymentMatch && method === "PUT") {
        admin();
        const value = await body(request, 4096);
        admin();
        if (!object(value)) fail(400, "Pagamenti delle quote non validi");
        const member = get(Number(censusPaymentMatch[1]));
        const year = censusYear(censusPaymentMatch[2]);
        if (!member.censuses.some(census => census.year === year)) fail(404, "Censimento non trovato per questo socio");
        const censusPaidCents = feeCents(value?.censusPaidCents);
        const integrativePaidCents = feeCents(value.integrativePaidCents);
        const rate = db.prepare("SELECT census_cents,integrative_cents FROM member_census_fee_rates WHERE year=?").get(year)
          || { census_cents: 0, integrative_cents: 0 };
        if (censusPaidCents > rate.census_cents || integrativePaidCents > rate.integrative_cents)
          fail(400, "Il pagato non puo' superare l'importo della quota");
        db.prepare(`INSERT INTO member_census_fee_payments(person_id,year,census_paid_cents,integrative_paid_cents)
          VALUES(?,?,?,?) ON CONFLICT(person_id,year) DO UPDATE SET
          census_paid_cents=excluded.census_paid_cents,integrative_paid_cents=excluded.integrative_paid_cents`)
          .run(member.id, year, censusPaidCents, integrativePaidCents);
        send(response, 200, { fees: { year, censusCents: rate.census_cents,
          integrativeCents: rate.integrative_cents, censusPaidCents, integrativePaidCents } });
        return true;
      }
      if (route === "/api/members" && method === "GET") {
        const current = user(), result = snapshot(current.admin);
        result.currentYear = db.prepare(`SELECT max(c.year) AS year FROM member_censuses c
          JOIN people p ON p.id=c.person_id WHERE p.census_code!=?`).get(ADMIN_CODE).year || String(new Date().getFullYear());
        if (!current.admin) {
          const scoped = result.members.filter(member => member.branch === current.serviceBranch);
          const visible = scoped.filter(member => member.kind === "ragazzo" || !M.pendingCoca(member.profile));
          result.visibility = { branch: current.serviceBranch, total: scoped.length,
            excludedPendingCoca: scoped.length - visible.length,
            excludedLongSuspended: visible.filter(member => M.longSuspended(member, result.currentYear)).length };
          result.members = visible
            .map(member => ({ ...member, values: { [member.branch]: member.values[member.branch] || {} },
              assignmentHistory: member.assignmentHistory.filter(item => item.branch === member.branch) }));
          result.fields = result.fields.filter(field => field.branch === current.serviceBranch);
          result.units = result.units.filter(unit => unit.branch === current.serviceBranch);
        }
        result.transfers = db.prepare(`SELECT t.* FROM member_transfers t JOIN people p ON p.id=t.person_id
          WHERE t.status='pending' AND p.census_code!=? ORDER BY t.id`).all(ADMIN_CODE)
          .filter(transfer => current.admin || transfer.source === current.serviceBranch || transfer.target === current.serviceBranch)
          .map(transfer => {
            const member = get(transfer.person_id);
            return { id: transfer.id, personId: member.id, name: member.name, code: member.code,
              birthYear: member.profile.birthDate?.slice(0, 4) || "", source: transfer.source, target: transfer.target,
              revision: transfer.revision, canConfirm: canReview(transfer, current),
              canCancel: current.admin || transfer.source === current.serviceBranch };
          });
        send(response, 200, result); return true;
      }
      if (await units.handle(route, request, response,
        { body, send, access, transaction, get, requireRevision, writeValues, writeProfile })) return true;
      if (route === "/api/members" && method === "POST") {
        user();
        const value = await body(request, 64000);
        const current = user();
        if (!object(value)) fail(400, "Nuovo socio non valido");
        const branch = branchValue(value.branch);
        if (!current.admin) {
          access(branch);
          if (Object.hasOwn(value, "code"))
            fail(403, "Solo l'amministratore puo' assegnare il codice censimento");
        }
        const profile = validateProfile(value.profile);
        if (!profile.givenName || !profile.surname) fail(400, "Nome e cognome sono obbligatori");
        const requestedCode = optionalCode(value.code);
        if (requestedCode && !/^\d{5,9}$/.test(requestedCode)) fail(400, "Codice socio non valido");
        const censusCode = requestedCode || MANUAL_MEMBER_CODE_PREFIX + crypto.randomUUID();
        if (db.prepare("SELECT id FROM people WHERE census_code=?").get(censusCode)) fail(409, "Codice socio gia' presente");
        const id = transaction(() => {
          const result = db.prepare("INSERT INTO people(census_code,name,kind) VALUES(?,?,?)")
            .run(censusCode, [profile.givenName, profile.surname].join(" "), branch === "Adulti" ? "capo" : "ragazzo");
          const member = get(Number(result.lastInsertRowid));
          writeValues(member, branch, value.values || {});
          writeProfile(member, branch, profile);
          return member.id;
        });
        send(response, 201, { member: get(id) }); return true;
      }
      if (route === "/api/members/import" && method === "POST") {
        admin();
        // JSON escaping can expand the 4 MiB CSV by up to six times.
        const value = await body(request, 25 * 1024 * 1024);
        admin();
        const result = importPlan(value?.csv);
        if (value.confirm !== true) {
          send(response, 200, { newCount: result.newCount, updatedCount: result.updatedCount,
            rows: result.members.length, warnings: result.warnings, ignoredColumns: result.ignoredColumns,
            version: importVersion(value.csv) }); return true;
        }
        if (value.version !== importVersion(value.csv)) fail(409, "Dati cambiati dopo l'anteprima: analizza di nuovo il CSV");
        transaction(() => {
          units.checkpoint();
          // The newest census supplies the anagraphic snapshot; local branch and education stay untouched.
          result.members.sort((a, b) => a.year.localeCompare(b.year));
          for (const imported of result.members) {
            let row = db.prepare("SELECT * FROM people WHERE census_code=?").get(imported.code);
            if (!row) {
              const inserted = db.prepare("INSERT INTO people(census_code,name,kind) VALUES(?,?,?)")
                .run(imported.code, [imported.profile.givenName, imported.profile.surname].filter(Boolean).join(" "),
                  imported.branch === "Adulti" ? "capo" : "ragazzo");
              row = { id: Number(inserted.lastInsertRowid) };
            }
            const member = get(row.id, true);
            const previousCensus = member.censuses.find(census => census.year === imported.year);
            const previousData = { ...previousCensus };
            delete previousData.year;
            db.prepare(`INSERT INTO member_censuses VALUES(?,?,?) ON CONFLICT(person_id,year) DO UPDATE SET data=excluded.data`)
              .run(row.id, imported.year, JSON.stringify({ ...previousData, ...imported.census }));
            if (!member.censuses.length || imported.year >= member.censuses[0].year) {
              const profile = { ...member.profile, ...imported.profile };
              if (imported.profile.guardianContacts) {
                const matched = new Set();
                profile.guardianContacts = imported.profile.guardianContacts.map(contact => {
                  const index = member.profile.guardianContacts?.findIndex((item, index) =>
                    !matched.has(index) && item.taxCode && item.taxCode === contact.taxCode) ?? -1;
                  const previous = member.profile.guardianContacts?.[index];
                  if (previous) matched.add(index);
                  return previous ? { ...contact, fullName: previous.fullName || contact.fullName,
                    givenName: previous.givenName || "", surname: previous.surname || "" } : contact;
                });
              }
              writeProfile(member, member.revision ? member.branch : imported.branch, profile);
              db.prepare("UPDATE people SET name=? WHERE id=?")
                .run([imported.profile.givenName, imported.profile.surname].filter(Boolean).join(" "), row.id);
            }
          }
          const year = result.members.at(-1).year;
          const previousGroup = JSON.parse(db.prepare("SELECT data FROM member_group WHERE id=1").get()?.data || "{}");
          db.prepare(`INSERT INTO member_group VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET
            data=excluded.data,year=excluded.year WHERE excluded.year>=member_group.year`)
            .run(JSON.stringify({ ...previousGroup, ...result.group }), year);
          units.checkpoint();
        });
        send(response, 200, { ok: true, newCount: result.newCount, updatedCount: result.updatedCount }); return true;
      }
      if (route === "/api/members/fields" && method === "POST") {
        const value = await body(request, 8192);
        const branch = branchValue(value?.branch), key = text(value.key, 40), label = text(value.label, 100);
        access(branch);
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(key) || !label || !["text", "date", "select"].includes(value.type)) fail(400, "Definizione campo non valida");
        const options = value.type === "select" && Array.isArray(value.options) ? value.options.map(v => text(v, 100)) : [];
        if (value.type === "select" && (!options.length || options.length > 30 || options.some(v => !v) || new Set(options).size !== options.length))
          fail(400, "Inserire da 1 a 30 opzioni diverse");
        if (fields().some(field => field.branch === branch && field.key === key)) fail(409, "Campo gia' esistente");
        db.prepare("INSERT INTO member_fields VALUES(?,?,?)").run(branch, key, JSON.stringify({ branch, key, label, type: value.type, options }));
        send(response, 201, { ok: true }); return true;
      }
      if (route === "/api/members/templates" && method === "POST") {
        admin();
        const value = await body(request, 20000);
        admin();
        const title = text(value?.title, 120), templateBody = text(value.body, 12000);
        if (!title || !templateBody) fail(400, "Titolo e testo del modello obbligatori");
        const allowed = ["nome", "cognome", "codice", "branca", "anno", "email", "cellulare", "data", "percorso"];
        for (const match of templateBody.matchAll(/\{\{([^{}]+)\}\}/g))
          if (!allowed.includes(match[1])) fail(400, "Segnaposto sconosciuto: " + match[1]);
        db.prepare("INSERT INTO member_templates(title,body) VALUES(?,?)").run(title, templateBody);
        send(response, 201, { ok: true }); return true;
      }
      if (route === "/api/members/macro" && method === "POST") {
        const value = await body(request, 256 * 1024);
        if (!Array.isArray(value?.members) || !value.members.length || value.members.length > 5000 ||
            new Set(value.members.map(row => row?.id)).size !== value.members.length) fail(400, "Selezione soci non valida");
        if (!["branch", "passage", "field"].includes(value.action)) fail(400, "Macro non valida");
        let targetBranch = value.action === "passage" && !Object.hasOwn(value, "branch") ? null : branchValue(value.branch);
        transaction(() => {
          for (const selected of value.members) {
            if (!Number.isSafeInteger(selected?.id)) fail(400, "Socio non valido");
            const member = get(selected.id);
            access(member.branch);
            requireRevision(member, selected.revision);
            if (!member.revision) fail(400, "Completare prima la scheda anagrafica del socio");
            if (value.action === "field") {
              if (member.branch !== targetBranch) fail(400, "Selezionare solo soci della stessa branca");
              writeValues(member, targetBranch, { ...(member.values[targetBranch] || {}), [text(value.key, 40)]: value.value });
              writeProfile(member, member.branch, member.profile);
            } else {
              const next = M.nextBranch(member.branch);
              if (!next || (targetBranch !== null && next !== targetBranch))
                fail(400, "Passaggi consentiti: L/C → E/G → R/S; selezionare soci della stessa branca");
              targetBranch = next;
              if (db.prepare("SELECT id FROM member_transfers WHERE person_id=? AND status='pending'").get(member.id))
                fail(409, "Passaggio gia' in attesa di conferma");
              db.prepare("INSERT INTO member_transfers(person_id,source,target,proposer_id,member_revision) VALUES(?,?,?,?,?)")
                .run(member.id, member.branch, targetBranch, user().actorId, member.revision);
            }
          }
        });
        send(response, 200, { ok: true }); return true;
      }
      const transferMatch = /^\/api\/members\/transfers\/(\d+)$/.exec(route);
      if (transferMatch && method === "PATCH") {
        const value = await body(request, 4096), current = user();
        const transfer = db.prepare("SELECT * FROM member_transfers WHERE id=?").get(Number(transferMatch[1]));
        if (!transfer) fail(404, "Passaggio non trovato");
        if (transfer.status !== "pending" || transfer.revision !== value?.revision) fail(409, "Passaggio gia' modificato: ricarica");
        if (!["confirm", "reject", "cancel"].includes(value.action)) fail(400, "Azione passaggio non valida");
        if (value.action === "cancel") access(transfer.source);
        else if (!canReview(transfer, current))
          fail(403, "Serve la conferma di un altro capo della branca di destinazione");
        transaction(() => {
          if (value.action === "confirm") {
            const member = get(transfer.person_id);
            requireRevision(member, transfer.member_revision);
            if (member.branch !== transfer.source) fail(409, "Branca del socio cambiata: riproporre il passaggio");
            const values = { ...(member.values[transfer.target] || {}) };
            const key = transfer.target === "E/G" ? "ruolo" : "comunita";
            if (!values[key]) values[key] = transfer.target === "E/G" ? "Piede tenero" : "Noviziato";
            units.validateAssignment(member, transfer.target, values);
            writeValues(member, transfer.target, values);
            writeProfile(member, transfer.target, member.profile);
          }
          db.prepare("UPDATE member_transfers SET status=?,revision=revision+1,reviewer_id=? WHERE id=?")
            .run({ confirm: "confirmed", reject: "rejected", cancel: "cancelled" }[value.action], current.actorId, transfer.id);
        });
        send(response, 200, { ok: true }); return true;
      }
      const match = /^\/api\/members\/(\d+)$/.exec(route);
      if (match && method === "PATCH") {
        const value = await body(request, 64 * 1024), member = get(Number(match[1]));
        access(member.branch);
        requireRevision(member, value?.revision);
        const branch = branchValue(value.branch), profile = validateProfile(value.profile);
        const storedCode = db.prepare("SELECT census_code FROM people WHERE id=?").get(member.id)?.census_code;
        const submittedCode = value.code === undefined ? member.code : optionalCode(value.code);
        let censusCode = storedCode;
        if (storedCode.startsWith(MANUAL_MEMBER_CODE_PREFIX)) {
          if (submittedCode) {
            admin();
            if (!/^\d{5,9}$/.test(submittedCode)) fail(400, "Codice socio non valido");
            if (db.prepare("SELECT id FROM people WHERE census_code=? AND id!=?").get(submittedCode, member.id))
              fail(409, "Codice socio gia' presente");
            censusCode = submittedCode;
          }
        } else if (submittedCode !== member.code) {
          fail(400, "Il codice socio non e' modificabile");
        }
        if (branch !== member.branch) {
          if (!user().admin) fail(403, "Usa il passaggio con conferma della branca di destinazione");
          if (member.revision)
            fail(400, "Usa il passaggio con conferma della branca di destinazione");
        }
        transaction(() => {
          writeValues(member, branch, value.values);
          writeProfile(member, branch, profile);
          db.prepare("UPDATE people SET census_code=?,name=? WHERE id=?")
            .run(censusCode, [profile.givenName, profile.surname].filter(Boolean).join(" "), member.id);
        });
        send(response, 200, { member: get(member.id) }); return true;
      }
      fail(404, "Operazione soci non trovata");
    },
  };
}
module.exports = { createMembers };
