"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const UPLOAD_LIMIT = 100 * 1024 * 1024;
const SEARCH_LIMIT = 200;
const SEARCH_VISIT_LIMIT = 50000;
const HIDDEN_NAMES = new Set(["desktop.ini", "thumbs.db", "icon\r"]);
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const TYPES = {
  ".pdf": ["application/pdf", true],
  ".png": ["image/png", true],
  ".jpg": ["image/jpeg", true],
  ".jpeg": ["image/jpeg", true],
  ".gif": ["image/gif", true],
  ".webp": ["image/webp", true],
  ".txt": ["text/plain; charset=utf-8", true],
  ".heic": ["image/heic", false],
  ".doc": ["application/msword", false],
  ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", false],
  ".xls": ["application/vnd.ms-excel", false],
  ".xlsx": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", false],
  ".ppt": ["application/vnd.ms-powerpoint", false],
  ".pptx": ["application/vnd.openxmlformats-officedocument.presentationml.presentation", false],
  ".mp3": ["audio/mpeg", false],
  ".mp4": ["video/mp4", false],
  ".zip": ["application/zip", false],
};

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const hidden = (name) => /^[.~@#]/.test(name) || HIDDEN_NAMES.has(name.toLowerCase());

function validName(name) {
  return typeof name === "string" && name.length > 0 && name.length <= 128 && name === name.trim() &&
    !/[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) && !/[. ]$/.test(name) && !hidden(name) &&
    !RESERVED_NAMES.test(name) && !/_vti_/i.test(name);
}

function segments(relative) {
  if (relative === undefined || relative === null || relative === "") return [];
  if (typeof relative !== "string" || relative.length > 1024) fail(400, "Percorso non valido");
  const parts = relative.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\\\x00]/.test(part) || hidden(part)))
    fail(400, "Percorso non valido");
  return parts;
}

const normalize = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("it");

function disposition(kind, name) {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function createSharedFiles(directory, people) {
  const enabled = !!directory;
  let rootCache = "";

  function root() {
    if (!enabled) fail(409, "Archivio condiviso non configurato");
    try {
      rootCache = fs.realpathSync(directory);
      if (!fs.statSync(rootCache).isDirectory()) throw new Error();
    } catch {
      fail(409, "Cartella dell'archivio condiviso non disponibile");
    }
    return rootCache;
  }

  function inside(base, candidate) {
    return candidate === base || candidate.startsWith(base + path.sep);
  }

  function resolve(relative) {
    const base = root();
    const parts = segments(relative);
    let real;
    try {
      real = fs.realpathSync(path.join(base, ...parts));
    } catch {
      fail(404, "File o cartella non trovati");
    }
    if (!inside(base, real)) fail(404, "File o cartella non trovati");
    return { base, real, parts, stats: fs.statSync(real) };
  }

  function entry(base, real, name) {
    let stats;
    try {
      const target = fs.realpathSync(path.join(real, name));
      if (!inside(base, target)) return null;
      stats = fs.statSync(target);
    } catch {
      return null;
    }
    if (!stats.isDirectory() && !stats.isFile()) return null;
    return {
      name,
      type: stats.isDirectory() ? "folder" : "file",
      size: stats.isFile() ? stats.size : undefined,
      modified: stats.mtime.toISOString(),
    };
  }

  const compare = (a, b) =>
    (a.type === b.type ? 0 : a.type === "folder" ? -1 : 1) ||
    a.name.localeCompare(b.name, "it", { numeric: true, sensitivity: "base" });

  function list(relative) {
    const { base, real, parts, stats } = resolve(relative);
    if (!stats.isDirectory()) fail(400, "Il percorso indicato non è una cartella");
    const entries = fs.readdirSync(real)
      .filter((name) => !hidden(name))
      .map((name) => entry(base, real, name))
      .filter(Boolean)
      .sort(compare);
    return { enabled: true, path: parts.join("/"), entries, canDelete: true };
  }

  function search(query) {
    const terms = normalize(String(query || "")).split(/\s+/).filter(Boolean);
    if (!terms.length || terms.join(" ").length > 100) fail(400, "Ricerca non valida");
    const base = root();
    const results = [];
    const queue = [[base, []]];
    let visited = 0;
    let truncated = false;
    while (queue.length && results.length < SEARCH_LIMIT) {
      const [real, parts] = queue.shift();
      let names;
      try {
        names = fs.readdirSync(real).filter((name) => !hidden(name)).sort((a, b) => a.localeCompare(b, "it"));
      } catch {
        continue;
      }
      for (const name of names) {
        if (++visited > SEARCH_VISIT_LIMIT) {
          truncated = true;
          queue.length = 0;
          break;
        }
        const item = entry(base, real, name);
        if (!item) continue;
        if (item.type === "folder") queue.push([path.join(real, name), [...parts, name]]);
        const haystack = normalize(name);
        if (terms.every((term) => haystack.includes(term))) {
          results.push({ ...item, path: [...parts, name].join("/") });
          if (results.length >= SEARCH_LIMIT) {
            truncated = true;
            break;
          }
        }
      }
    }
    return { enabled: true, query: String(query), results: results.sort(compare), truncated, canDelete: true };
  }

  function sendFile(request, response, relative, download) {
    const { real, stats } = resolve(relative);
    if (!stats.isFile()) fail(400, "Il percorso indicato non è un file");
    const name = path.basename(real);
    const [type, inline] = TYPES[path.extname(name).toLowerCase()] || ["application/octet-stream", false];
    response.writeHead(200, {
      "Content-Type": type,
      "Content-Length": stats.size,
      "Content-Disposition": disposition(inline && !download ? "inline" : "attachment", name),
      "Last-Modified": stats.mtime.toUTCString(),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (request.method === "HEAD") return response.end();
    const stream = fs.createReadStream(real);
    stream.on("error", () => response.destroy());
    response.on("close", () => stream.destroy());
    stream.pipe(response);
  }

  function parent(relative, name) {
    if (!validName(name)) fail(400, "Nome non valido: evita caratteri speciali, punti o spazi finali");
    const { real, stats, parts } = resolve(relative);
    if (!stats.isDirectory()) fail(400, "La destinazione non è una cartella");
    if ([...parts, name].join("/").length > 300) fail(400, "Percorso troppo lungo per OneDrive");
    return { directory: real, target: path.join(real, name), relative: [...parts, name].join("/") };
  }

  function conflictMode(mode = "") {
    if (!["", "replace", "keep-both"].includes(mode)) fail(400, "Scelta per i duplicati non valida");
    return mode;
  }

  function existing(target) {
    try {
      return fs.lstatSync(target);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  function conflict(name, stats, file) {
    throw Object.assign(new Error("Esiste già un elemento con questo nome nella cartella"), {
      status: 409,
      conflict: { name, canReplace: file && stats.isFile() && !stats.isSymbolicLink() },
    });
  }

  function numberedName(name, number, file, relative) {
    const extension = file ? path.extname(name) : "";
    const suffix = "_" + number + extension;
    const maxLength = Math.min(128, 300 - (relative ? relative.length + 1 : 0));
    const stem = name.slice(0, name.length - extension.length).slice(0, maxLength - suffix.length);
    if (maxLength <= suffix.length || !stem) fail(400, "Nome troppo lungo per mantenere entrambe le copie");
    return stem + suffix;
  }

  function install(relative, name, mode, file, write) {
    conflictMode(mode);
    let number = 0;
    for (;;) {
      const candidate = number ? numberedName(name, number, file, relative) : name;
      const destination = parent(relative, candidate);
      const stats = existing(destination.target);
      if (stats) {
        if (mode === "keep-both") { number++; continue; }
        if (mode !== "replace" || !file || !stats.isFile() || stats.isSymbolicLink())
          conflict(candidate, stats, file);
      }
      try {
        write(destination.target, mode === "replace", destination.relative);
        return destination.relative;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const appeared = existing(destination.target);
        if (!appeared) continue;
        if (mode === "keep-both") { number++; continue; }
        conflict(candidate, appeared, file);
      }
    }
  }

  function copyExclusive(source, target) {
    try {
      fs.linkSync(source, target);
    } catch (error) {
      if (!["EXDEV", "ENOTSUP", "EPERM"].includes(error.code)) throw error;
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    }
  }

  async function upload(request, relative, name, mode = "") {
    conflictMode(mode);
    const declared = Number(request.headers["content-length"]);
    if (declared > UPLOAD_LIMIT) fail(413, "File oltre il limite di 100 MiB");
    const { target } = parent(relative, name);
    const stats = existing(target);
    if (stats && mode !== "keep-both" && (mode !== "replace" || !stats.isFile() || stats.isSymbolicLink()))
      conflict(name, stats, true);
    // Keep the staging file outside folders that another chief could move during the upload.
    const temporary = path.join(root(), "~agesci-upload-" + crypto.randomUUID() + ".tmp");
    const handle = await fs.promises.open(temporary, "wx");
    let size = 0;
    let saved;
    try {
      for await (const chunk of request) {
        size += chunk.length;
        if (size > UPLOAD_LIMIT) fail(413, "File oltre il limite di 100 MiB");
        await handle.writeFile(chunk);
      }
      if (!size) fail(400, "Il file è vuoto");
      await handle.close();
      saved = install(relative, name, mode, true, (target, replace) => {
        if (replace) fs.renameSync(temporary, target);
        else copyExclusive(temporary, target);
      });
    } finally {
      await handle.close();
      fs.rmSync(temporary, { force: true });
    }
    return { path: saved, size };
  }

  function editable(relative) {
    if (!segments(relative).length) fail(400, "La cartella principale non può essere modificata");
    const source = resolve(relative);
    if (fs.lstatSync(path.join(source.base, ...source.parts)).isSymbolicLink())
      fail(400, "Non si possono modificare collegamenti simbolici");
    if (!source.stats.isDirectory() && !source.stats.isFile()) fail(400, "Elemento non modificabile");
    return source;
  }

  function relocate(relative, destination, mode = "", newName) {
    conflictMode(mode);
    const source = editable(relative);
    const name = newName === undefined ? source.parts.at(-1) : newName;
    const target = parent(destination, name);
    const sameFolder = target.directory === path.dirname(source.real);
    if (sameFolder && (newName === undefined || name === source.parts.at(-1)))
      fail(400, "L'elemento ha già questo nome in questa cartella");
    const targetStats = sameFolder && existing(target.target);
    // A case-only rename on a case-insensitive filesystem points to the source itself.
    if (targetStats && !targetStats.isSymbolicLink() &&
        targetStats.dev === source.stats.dev && targetStats.ino === source.stats.ino &&
        !fs.readdirSync(target.directory).includes(name)) {
      fs.renameSync(source.real, target.target);
      return { path: target.relative };
    }
    if (source.stats.isDirectory() && inside(source.real, target.directory))
      fail(400, "Non si può spostare una cartella dentro se stessa");
    const saved = install(destination, name, mode, source.stats.isFile(), (target, replace, saved) => {
      if (source.stats.isDirectory()) {
        const pending = [[source.real, saved]];
        while (pending.length) {
          const [directory, relative] = pending.pop();
          for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const next = relative + "/" + entry.name;
            if (next.length > 300) fail(400, "Lo spostamento creerebbe un percorso troppo lungo per OneDrive");
            if (entry.isDirectory()) pending.push([path.join(directory, entry.name), next]);
          }
        }
        fs.renameSync(source.real, target);
      } else if (replace) fs.renameSync(source.real, target);
      else {
        copyExclusive(source.real, target);
        try {
          fs.unlinkSync(source.real);
        } catch (error) {
          fs.unlinkSync(target);
          throw error;
        }
      }
    });
    return { path: saved };
  }

  function createFolder(relative, name) {
    const { target, relative: saved } = parent(relative, name);
    try {
      fs.mkdirSync(target);
    } catch (error) {
      if (error.code === "EEXIST") fail(409, "Esiste già un elemento con questo nome");
      throw error;
    }
    return { path: saved };
  }

  function remove(relative) {
    const { real, stats } = editable(relative);
    if (stats.isDirectory()) {
      try {
        fs.rmdirSync(real);
      } catch (error) {
        if (["ENOTEMPTY", "EEXIST"].includes(error.code))
          fail(409, "La cartella non è vuota: sposta o elimina prima i contenuti, inclusi quelli nascosti");
        throw error;
      }
    } else fs.unlinkSync(real);
    return { ok: true };
  }

  async function handle(pathname, request, response, { body, send, sessionId, url }) {
    if (pathname !== "/api/files" && !pathname.startsWith("/api/files/")) return false;
    const user = people.user(sessionId(request));
    if (!user) fail(401, "Sessione scaduta: accedi di nuovo");
    const method = request.method;
    const relative = url.searchParams.get("path") || "";
    try {
      if (pathname === "/api/files" && method === "GET") {
        if (!enabled) return send(response, 200, { enabled: false }), true;
        send(response, 200, list(relative));
      } else if (pathname === "/api/files" && method === "DELETE") send(response, 200, remove(relative));
      else if (pathname === "/api/files/search" && method === "GET")
        send(response, 200, search(url.searchParams.get("q")));
      else if (pathname === "/api/files/content" && ["GET", "HEAD"].includes(method))
        sendFile(request, response, relative, url.searchParams.get("download") === "1");
      else if (pathname === "/api/files/upload" && method === "POST")
        send(response, 200, await upload(request, relative, url.searchParams.get("name"), url.searchParams.get("conflict") || ""));
      else if (pathname === "/api/files/move" && method === "POST") {
        const change = await body(request, 8192);
        if (typeof change?.path !== "string" || typeof change?.destination !== "string")
          fail(400, "Indica elemento e cartella di destinazione");
        send(response, 200, relocate(change.path, change.destination, change.conflict));
      } else if (pathname === "/api/files/rename" && method === "POST") {
        const change = await body(request, 8192);
        if (typeof change?.path !== "string" || typeof change?.name !== "string")
          fail(400, "Indica elemento e nuovo nome");
        const directory = segments(change.path).slice(0, -1).join("/");
        send(response, 200, relocate(change.path, directory, change.conflict, change.name));
      } else if (pathname === "/api/files/folder" && method === "POST") {
        const change = await body(request, 8192);
        send(response, 200, createFolder(change?.path || "", change?.name));
      } else fail(405, "Metodo non consentito");
    } catch (error) {
      if (!error.conflict) throw error;
      send(response, 409, { message: error.message, conflict: error.conflict });
    }
    return true;
  }

  return { enabled, handle };
}

module.exports = { createSharedFiles, validName, UPLOAD_LIMIT };
