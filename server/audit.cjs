"use strict";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function createAudit(database, people) {
  database.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY, actor_person_id INTEGER NOT NULL, effective_person_id INTEGER NOT NULL,
    action TEXT NOT NULL, target TEXT NOT NULL, details TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
  )`);
  database.exec("CREATE INDEX IF NOT EXISTS audit_log_created_at ON audit_log(created_at)");
  const insert = database.prepare(`INSERT INTO audit_log
    (actor_person_id,effective_person_id,action,target,details,created_at) VALUES(?,?,?,?,?,?)`);
  const record = (user, action, target, details = {}) => {
    if (!user?.actorId || !user.id) return;
    let safeDetails = { ...details };
    let serialized = JSON.stringify(safeDetails);
    if (serialized.length > 12000 && Array.isArray(safeDetails.changes)) {
      safeDetails = { ...safeDetails, changes: safeDetails.changes.slice(0, 10), truncated: true };
      serialized = JSON.stringify(safeDetails);
      while (serialized.length > 12000 && safeDetails.changes.length) {
        safeDetails.changes.pop();
        serialized = JSON.stringify(safeDetails);
      }
    }
    if (serialized.length > 12000) serialized = JSON.stringify({ truncated: true });
    insert.run(user.actorId, user.id, action, target, serialized, Date.now());
  };
  const page = (user, pathname) => {
    if (typeof pathname !== "string" || !/^\/[^?#\u0000-\u001f]{1,180}$/.test(pathname)) return false;
    if (user) record(user, "page.view", pathname);
    return true;
  };
  const cleanup = (now = Date.now()) => {
    database.prepare("DELETE FROM audit_log WHERE created_at < ?").run(now - RETENTION_MS);
  };
  return {
    record,
    page,
    cleanup,
    async handle(route, request, response, { body, send, sessionId }) {
      if (route === "/api/audit/page" && request.method === "POST") {
        const value = await body(request, 1024);
        const current = people.user(sessionId(request));
        if (!page(current, value?.path)) throw Object.assign(new Error("Percorso pagina non valido"), { status: 400 });
        send(response, 200, { ok: true });
        return true;
      }
      if (route !== "/api/audit" || request.method !== "GET") return false;
      const current = people.user(sessionId(request));
      if (!current) throw Object.assign(new Error("Sessione scaduta: accedi di nuovo"), { status: 401 });
      if (!current.admin) throw Object.assign(new Error("Registro riservato all'amministratore"), { status: 403 });
      cleanup();
      const entries = database.prepare(`SELECT a.id,a.action,a.target,a.details,a.created_at,
        actor.name AS actor_name,effective.name AS effective_name
        FROM audit_log a JOIN people actor ON actor.id=a.actor_person_id
        JOIN people effective ON effective.id=a.effective_person_id
        WHERE a.created_at>=? ORDER BY a.id DESC LIMIT 1500`).all(Date.now() - RETENTION_MS).map(row => ({
          id: row.id, action: row.action, target: row.target, details: JSON.parse(row.details),
          createdAt: row.created_at, actorName: row.actor_name, effectiveName: row.effective_name,
        }));
      send(response, 200, { entries });
      return true;
    },
  };
}

module.exports = { createAudit };
