(function () {
  if (!window.ACCESSO?.verificata()) return;
  const $ = (id) => document.getElementById(id);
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
    panel.querySelectorAll("input,button").forEach((element) => {
      element.disabled = value;
    });
    panel.querySelector('label[for="archive-upload"]').setAttribute("aria-disabled", String(value));
    $("archive-list").setAttribute("aria-busy", String(value));
  }
  async function request(route, options) {
    const response = await fetch(api(route), { credentials: "same-origin", cache: "no-store", ...options });
    if (!response.ok) {
      if (response.status === 401) window.NAS.user = null;
      throw Object.assign(new Error((await response.text()) || "Errore " + response.status), { status: response.status });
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
    const items = [button("Archivio", "", "Cartella principale dell’archivio", () => open(""))];
    parts.forEach((part, index) => {
      items.push(node("span", "", "›"));
      const path = parts.slice(0, index + 1).join("/");
      items.push(index === parts.length - 1 && !searching ? node("strong", "", part) : button(part, "", "", () => open(path)));
    });
    if (searching) items.push(node("span", "", "› Risultati per “" + searching + "”"));
    nav.replaceChildren(...items);
  }

  function row(item, path) {
    const li = node("li", "archive-item" + (item.type === "folder" ? " is-folder" : ""));
    const main = item.type === "folder"
      ? button(item.name, "archive-name", "Apri cartella " + item.name, () => open(path))
      : Object.assign(node("a", "archive-name", item.name), { href: href(path), target: "_blank", rel: "noopener" });
    const meta = [];
    if (searching && path.includes("/")) meta.push(path.slice(0, path.lastIndexOf("/")));
    if (item.type === "file") meta.push(formatSize(item.size));
    if (item.modified) meta.push(formatDate(item.modified));
    li.append(main, node("span", "archive-meta", meta.join(" · ")));
    if (item.type === "file") {
      const actions = node("div", "doc-actions");
      const download = Object.assign(node("a", "doc-open", "Scarica"), { href: href(path, true) });
      download.setAttribute("aria-label", "Scarica " + item.name);
      actions.append(download);
      if (publishedReady && /\.pdf$/i.test(item.name) && document.getElementById("document-form")) {
        if (published.has(item.name)) {
          if (published.get(item.name))
            actions.append(button("Rimuovi pubblicato", "secondary", "Rimuovi dal sito la copia pubblicata di " + item.name, () =>
              document.dispatchEvent(new CustomEvent("documents:unpublish-file", { detail: { file: item.name } }))));
        } else if (item.size < publishLimit)
          actions.append(button("Pubblica copia", "secondary", "Pubblica una copia di " + item.name + " nei documenti del sito", () => publishCopy(item, path)));
      }
      if (canDelete) actions.append(button("Elimina", "danger", "Elimina " + item.name, () => remove(item, path)));
      li.append(actions);
    }
    return li;
  }

  function render(entries, base) {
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
    } catch (error) {
      if (fallback !== undefined && error.status === 404) return open(fallback);
      status("Archivio non disponibile: " + error.message, true);
    } finally {
      if (panel.isConnected) lock(false);
    }
  }

  function disable() {
    navButton?.remove();
    panel.remove();
  }

  async function search(query) {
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
    } catch (error) {
      status("Ricerca non riuscita: " + error.message, true);
    } finally {
      lock(false);
    }
  }

  async function upload(files) {
    if (!files.length) return;
    lock(true);
    let done = 0;
    try {
      for (const file of files) {
        status("Caricamento " + (done + 1) + " di " + files.length + ": " + file.name + "…");
        await request("/upload?path=" + encodeURIComponent(current) + "&name=" + encodeURIComponent(file.name), {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        });
        done++;
      }
    } catch (error) {
      lock(false);
      await open(current);
      status("Caricati " + done + " di " + files.length + ". Errore: " + error.message, true);
      return;
    }
    lock(false);
    await open(current);
    status(done === 1 ? "File caricato." : done + " file caricati.");
  }

  async function newFolder() {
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
    if (busy || !confirm("Eliminare definitivamente “" + item.name + "”? Verrà eliminato anche da OneDrive.")) return;
    lock(true);
    try {
      await request("?path=" + encodeURIComponent(path), { method: "DELETE" });
      lock(false);
      if (searching) await search(searching);
      else await open(current);
      status("Eliminato: " + item.name);
    } catch (error) {
      lock(false);
      status("Non eliminato: " + error.message, true);
    }
  }

  async function publishCopy(item, path) {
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
  $("archive-new-folder").onclick = newFolder;
  $("archive-search").onsubmit = (event) => {
    event.preventDefault();
    search($("archive-query").value.trim());
  };
  const branch = branchFolders[window.NAS.user?.serviceBranch];
  open(branch || "", branch ? "" : undefined);
})();
