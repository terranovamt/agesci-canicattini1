(function () {
  if (!window.ACCESSO?.verificata()) return;
  const $ = (id) => document.getElementById(id);
  const actionsUI = window.DOCUMENT_ACTIONS;
  const panel = $("shared-archive-panel");
  const navButton = document.querySelector('[data-section-target="shared-archive-panel"]');
  const api = (route) => (window.NAS.basePath || "") + "/api/files" + route;
  const branchFolders = { "L/C": "L-C", "E/G": "E-G", "R/S": "R-S" };
  const publishLimit = 20 * 1024 * 1024;
  let current = "",
    canDelete = false,
    searching = "",
    busy = false,
    published = new Map(),
    publishedReady = false,
    publishedKey = "",
    shown = null;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function button(text, className, label, onclick) {
    const element = node("button", className, text);
    element.type = "button";
    if (label) element.setAttribute("aria-label", label);
    element.onclick = onclick;
    return element;
  }
  function status(text, error = false) {
    $("archive-status").textContent = text;
    $("archive-status").className = error ? "error" : "";
  }
  function lock(value) {
    busy = value;
    if (value) actionsUI.close();
    panel.querySelectorAll("input,button").forEach((element) => {
      element.disabled = value;
    });
    $("archive-list").setAttribute("aria-busy", String(value));
  }
  async function request(route, options) {
    const response = await fetch(api(route), { credentials: "same-origin", cache: "no-store", ...options });
    if (!response.ok) {
      if (response.status === 401) window.NAS.user = null;
      const details = response.headers.get("content-type")?.includes("application/json")
        ? await response.json() : { message: await response.text() };
      throw Object.assign(new Error(details.message || "Errore " + response.status), {
        status: response.status, conflict: details.conflict,
      });
    }
    return response;
  }
  const join = (...parts) => parts.filter(Boolean).join("/");
  const count = (n, one, many) => n + " " + (n === 1 ? one : many);
  const href = (path, download) =>
    api("/content?path=" + encodeURIComponent(path) + (download ? "&download=1" : ""));
  const formatSize = (size) =>
    size < 1024 ? size + " B" : size < 1048576 ? Math.round(size / 1024) + " KB" : (size / 1048576).toFixed(1).replace(".", ",") + " MB";
  const formatDate = (iso) =>
    new Date(iso).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" });

  function breadcrumb() {
    const nav = $("archive-breadcrumb");
    const parts = current ? current.split("/") : [];
    const items = [button("Archivio", "", "Cartella principale dell’archivio", () => { if (!busy) open(""); })];
    parts.forEach((part, index) => {
      items.push(node("span", "", "›"));
      const path = parts.slice(0, index + 1).join("/");
      items.push(index === parts.length - 1 && !searching ? node("strong", "", part) : button(part, "", "", () => { if (!busy) open(path); }));
    });
    if (searching) items.push(node("span", "", "› Risultati per “" + searching + "”"));
    nav.replaceChildren(...items);
  }

  function row(item, path) {
    const li = node("li", "archive-item" + (item.type === "folder" ? " is-folder" : ""));
    const main = item.type === "folder"
      ? button(item.name, "archive-name", "Apri cartella " + item.name, () => { if (!busy) open(path); })
      : Object.assign(node("a", "archive-name", item.name), { href: href(path), target: "_blank", rel: "noopener" });
    const meta = [];
    if (searching && path.includes("/")) meta.push(path.slice(0, path.lastIndexOf("/")));
    if (item.type === "file") meta.push(formatSize(item.size));
    if (item.modified) meta.push(formatDate(item.modified));
    const info = node("div", "archive-info");
    info.append(main, node("span", "archive-meta", meta.join(" · ")));
    li.append(info);
    const actions = [];
    if (item.type === "file") {
      const download = Object.assign(node("a", "", "Scarica"), { href: href(path, true), download: item.name });
      download.setAttribute("aria-label", "Scarica " + item.name);
      actions.push(actionsUI.icon(download, "download"));
    }
    actions.push(actionsUI.icon(button("Rinomina", "", "Rinomina " + item.name, () => rename(item, path)), "edit"));
    actions.push(actionsUI.icon(button("Sposta", "", "Sposta " + item.name, () => move(item, path)), "move"));
    if (item.type === "file") {
      if (publishedReady && /\.pdf$/i.test(item.name) && document.getElementById("document-form")) {
        if (published.has(item.name)) {
          if (published.get(item.name))
            actions.push(actionsUI.icon(button("Rimuovi pubblicato", "", "Rimuovi dal sito la copia pubblicata di " + item.name, () =>
              document.dispatchEvent(new CustomEvent("documents:unpublish-file", { detail: { file: item.name } }))), "unpublish"));
        } else if (item.size < publishLimit)
          actions.push(actionsUI.icon(button("Pubblica copia", "", "Pubblica una copia di " + item.name + " nei documenti del sito", () => publishCopy(item, path)), "publish"));
      }
    }
    if (canDelete)
      actions.push(actionsUI.icon(button("Elimina", "danger", "Elimina " + item.name, () => remove(item, path)), "delete"));
    li.append(actionsUI.menu(item.name, actions));
    return li;
  }

  function render(entries, base) {
    actionsUI.close();
    shown = [entries, base];
    breadcrumb();
    $("archive-list").replaceChildren(...entries.map((item) => row(item, item.path || join(base, item.name))));
  }
  document.addEventListener("documents:published", (event) => {
    const key = JSON.stringify([event.detail.ready, event.detail.files]);
    if (key === publishedKey) return;
    publishedKey = key;
    publishedReady = event.detail.ready;
    published = new Map(event.detail.files.map(({ file, removable }) => [file, removable]));
    if (shown && !busy && panel.isConnected) render(...shown);
  });

  async function open(path, fallback) {
    searching = "";
    $("archive-query").value = "";
    lock(true);
    status("Caricamento archivio…");
    try {
      const data = await (await request("?path=" + encodeURIComponent(path))).json();
      if (!data.enabled) return disable();
      if (navButton) navButton.hidden = false;
      current = data.path;
      canDelete = !!data.canDelete;
      render(data.entries, current);
      status(data.entries.length ? count(data.entries.length, "elemento", "elementi") : "Cartella vuota");
      return true;
    } catch (error) {
      if (fallback !== undefined && error.status === 404) return open(fallback);
      status("Archivio non disponibile: " + error.message, true);
      return false;
    } finally {
      if (panel.isConnected) lock(false);
    }
  }

  function disable() {
    navButton?.remove();
    panel.remove();
  }

  async function search(query) {
    if (busy) return false;
    if (!query) return open(current);
    lock(true);
    status("Ricerca in corso…");
    try {
      const data = await (await request("/search?q=" + encodeURIComponent(query))).json();
      searching = query;
      canDelete = !!data.canDelete;
      render(data.results, "");
      status(data.results.length
        ? count(data.results.length, "risultato", "risultati") + (data.truncated ? " (elenco parziale: affina la ricerca)" : "")
        : "Nessun file o cartella trovato");
      return true;
    } catch (error) {
      status("Ricerca non riuscita: " + error.message, true);
      return false;
    } finally {
      lock(false);
    }
  }

  function chooseConflict(conflict, skipping) {
    const dialog = $("archive-conflict-dialog");
    $("archive-conflict-message").textContent = "“" + conflict.name + "” esiste già nella destinazione. " +
      (conflict.canReplace ? "Sostituisci cambia il file anche su OneDrive. " : "Le cartelle e i collegamenti esistenti non vengono sostituiti. ") +
      "Mantieni entrambi aggiunge _1, _2… al nome, prima dell’eventuale estensione.";
    $("archive-conflict-replace").hidden = !conflict.canReplace;
    $("archive-conflict-cancel").textContent = skipping ? "Salta questo file" : "Annulla";
    dialog.returnValue = "";
    return new Promise((resolve) => {
      dialog.onclose = () => resolve(dialog.returnValue);
      dialog.showModal();
    });
  }

  async function withConflict(operation, skipping = false) {
    let mode = "";
    for (;;) {
      try {
        return await (await operation(mode)).json();
      } catch (error) {
        if (error.status !== 409 || !error.conflict) throw error;
        mode = await chooseConflict(error.conflict, skipping);
        if (!mode) return null;
      }
    }
  }

  function chooseDestination(item, source) {
    const dialog = $("archive-move-dialog");
    const sourceParent = source.includes("/") ? source.slice(0, source.lastIndexOf("/")) : "";
    let destination = sourceParent, pendingPath = sourceParent, active = true;
    $("archive-move-name").textContent = "Sposta “" + item.name + "”. La modifica arriverà anche su OneDrive.";
    dialog.returnValue = "";
    return new Promise((resolve) => {
      dialog.onclose = () => {
        active = false;
        resolve(dialog.returnValue === "move" ? destination : null);
      };
      async function loadFolder(folder) {
        pendingPath = folder;
        $("archive-move-status").textContent = "Caricamento cartelle…";
        $("archive-move-retry").hidden = true;
        $("archive-move-folders").replaceChildren();
        dialog.querySelectorAll("button").forEach((control) => { control.disabled = control.id !== "archive-move-cancel"; });
        let ready = false;
        try {
          const data = await (await request("?path=" + encodeURIComponent(folder))).json();
          if (!active) return;
          if (!data.enabled) throw new Error("Archivio non disponibile");
          destination = data.path;
          const parts = destination ? destination.split("/") : [];
          const crumbs = [button("Archivio", "", "Cartella principale", () => loadFolder(""))];
          parts.forEach((part, index) => {
            crumbs.push(node("span", "", "›"), button(part, "", "", () => loadFolder(parts.slice(0, index + 1).join("/"))));
          });
          $("archive-move-breadcrumb").replaceChildren(...crumbs);
          const folders = data.entries.filter((entry) => entry.type === "folder" &&
            (item.type !== "folder" || (join(destination, entry.name) !== source && !join(destination, entry.name).startsWith(source + "/"))));
          $("archive-move-folders").replaceChildren(...folders.map((entry) => {
            const li = node("li", "archive-item is-folder");
            li.append(button(entry.name, "archive-name", "Apri cartella " + entry.name, () => loadFolder(join(destination, entry.name))));
            return li;
          }));
          $("archive-move-current").textContent = "Destinazione: Archivio" + (destination ? " / " + destination : "");
          $("archive-move-status").textContent = destination === sourceParent
            ? "Scegli una cartella diversa da quella attuale."
            : folders.length ? "Apri una sottocartella oppure premi Sposta qui." : "Nessuna sottocartella: puoi spostare qui.";
          ready = true;
        } catch (error) {
          if (!active) return;
          $("archive-move-status").textContent = "Cartelle non disponibili: " + error.message;
          $("archive-move-retry").hidden = false;
        } finally {
          if (active) {
            dialog.querySelectorAll("button").forEach((control) => { control.disabled = false; });
            $("archive-move-submit").disabled = !ready || destination === sourceParent;
          }
        }
      }
      $("archive-move-retry").onclick = () => loadFolder(pendingPath);
      $("archive-move-breadcrumb").replaceChildren(button("Archivio", "", "Cartella principale", () => loadFolder("")));
      $("archive-move-current").textContent = "";
      dialog.showModal();
      loadFolder(sourceParent);
    });
  }

  const refresh = () => searching ? search(searching) : open(current);

  function chooseName(item) {
    const dialog = $("archive-rename-dialog"), input = $("archive-rename-name");
    input.value = item.name;
    input.setCustomValidity("");
    input.oninput = () => input.setCustomValidity("");
    dialog.returnValue = "";
    dialog.querySelector("form").onsubmit = (event) => {
      if (event.submitter?.value !== "rename" || input.value.trim()) return;
      event.preventDefault();
      input.setCustomValidity("Inserisci un nome.");
      input.reportValidity();
    };
    return new Promise((resolve) => {
      dialog.onclose = () => resolve(dialog.returnValue === "rename" ? input.value.trim() : null);
      dialog.showModal();
      const dot = item.type === "file" ? item.name.lastIndexOf(".") : -1;
      input.setSelectionRange(0, dot > 0 ? dot : item.name.length);
    });
  }

  async function rename(item, path) {
    if (busy) return;
    lock(true);
    try {
      const name = await chooseName(item);
      if (name === null) return;
      if (name === item.name) { status("Nome invariato."); return; }
      status("Rinomina di " + item.name + "…");
      const result = await withConflict((conflict) => request("/rename", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, name, conflict }),
      }));
      if (!result) { status("Rinomina annullata."); return; }
      lock(false);
      if (await refresh()) status("Rinominato: " + result.path.split("/").at(-1));
    } catch (error) {
      status("Non rinominato: " + error.message, true);
    } finally {
      lock(false);
    }
  }

  async function move(item, path) {
    if (busy) return;
    lock(true);
    try {
      const destination = await chooseDestination(item, path);
      if (destination === null) return;
      status("Spostamento di " + item.name + "…");
      const result = await withConflict((conflict) => request("/move", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, destination, conflict }),
      }));
      if (!result) { status("Spostamento annullato."); return; }
      lock(false);
      if (await refresh()) status("Spostato in Archivio / " + result.path);
    } catch (error) {
      status("Non spostato: " + error.message, true);
    } finally {
      lock(false);
    }
  }

  async function upload(files) {
    if (busy || !files.length) return;
    lock(true);
    let done = 0, skipped = 0, saved = "";
    try {
      for (const [index, file] of files.entries()) {
        status("Caricamento " + (index + 1) + " di " + files.length + ": " + file.name + "…");
        const result = await withConflict((conflict) => request("/upload?path=" + encodeURIComponent(current) +
          "&name=" + encodeURIComponent(file.name) + "&conflict=" + encodeURIComponent(conflict), {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        }), true);
        if (!result) { skipped++; continue; }
        saved = result.path.split("/").at(-1);
        done++;
      }
    } catch (error) {
      lock(false);
      await open(current);
      status("Caricati " + done + " di " + files.length + ". Errore: " + error.message, true);
      return;
    }
    lock(false);
    if (await open(current))
      status((done === 1 ? "File caricato: " + saved + "." : done + " file caricati.") +
        (skipped ? " " + count(skipped, "file saltato.", "file saltati.") : ""));
  }

  async function newFolder() {
    if (busy) return;
    const name = prompt("Nome della nuova cartella");
    if (!name?.trim()) return;
    lock(true);
    try {
      await request("/folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: current, name: name.trim() }),
      });
      lock(false);
      await open(join(current, name.trim()));
    } catch (error) {
      lock(false);
      status("Cartella non creata: " + error.message, true);
    }
  }

  async function remove(item, path) {
    if (busy || !confirm("Eliminare definitivamente “" + item.name + "”? " +
      (item.type === "folder" ? "La cartella deve essere vuota, anche da elementi nascosti. " : "") +
      "La rimozione avverrà anche su OneDrive.")) return;
    lock(true);
    try {
      await request("?path=" + encodeURIComponent(path), { method: "DELETE" });
      lock(false);
      if (await refresh()) status("Eliminato: " + item.name);
    } catch (error) {
      lock(false);
      status("Non eliminato: " + error.message, true);
    }
  }

  async function publishCopy(item, path) {
    if (busy) return;
    lock(true);
    status("Preparazione di " + item.name + "…");
    try {
      const blob = await (await request("/content?path=" + encodeURIComponent(path) + "&download=1")).blob();
      const file = new File([blob], item.name, { type: "application/pdf" });
      document.dispatchEvent(new CustomEvent("documents:publish-file", { detail: { file } }));
      status("Completa i dati nel modulo per pubblicare la copia.");
    } catch (error) {
      status("Copia non preparata: " + error.message, true);
    } finally {
      lock(false);
    }
  }

  $("archive-upload").onchange = (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    upload(files);
  };
  $("archive-upload-button").onclick = () => $("archive-upload").click();
  $("archive-new-folder").onclick = newFolder;
  $("archive-search").onsubmit = (event) => {
    event.preventDefault();
    search($("archive-query").value.trim());
  };
  const branch = branchFolders[window.NAS.user?.serviceBranch];
  open(branch || "", branch ? "" : undefined);
})();
