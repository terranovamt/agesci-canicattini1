(function () {
  const $ = (id) => document.getElementById(id);
  const main = $("foto-admin");
  const accessStatus = $("foto-admin-access-status");
  if (!window.ACCESSO?.verificata()) {
    location.replace("./");
    return;
  }
  if (!window.NAS?.user?.admin) {
    accessStatus.textContent = "Gestione riservata all’amministratore.";
    accessStatus.dataset.state = "error";
    location.replace("./");
    return;
  }
  accessStatus.hidden = true;
  main.hidden = false;

  const M = window.FOTO_MODEL;
  const list = $("photo-admin-list");
  const form = $("photo-admin-form");
  const fields = {
    title: $("photo-admin-name"),
    url: $("photo-admin-url"),
    branch: $("photo-admin-branch"),
    photos: $("photo-admin-photos"),
    start: $("photo-admin-start"),
    end: $("photo-admin-end"),
    published: $("photo-admin-published"),
  };
  const BADGES = { published: "Pubblicato", hidden: "Nascosto", missing: "Manca il link" };
  const number = new Intl.NumberFormat("it-IT");
  let albums = [];
  let loading = false;
  let writing = false;
  let linked = false;
  let lastLoadError = "";

  function node(tagName, text, className) {
    const element = document.createElement(tagName);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function setStatus(message, stateName = "") {
    const status = $("foto-admin-status");
    status.textContent = message;
    status.dataset.state = stateName;
  }

  function setFormStatus(message, stateName = "") {
    const status = $("photo-admin-form-status");
    status.textContent = message;
    status.dataset.state = stateName;
  }

  function setBusy() {
    main.setAttribute("aria-busy", String(loading || writing));
    $("photo-admin-save").disabled = writing;
    $("photo-admin-new").disabled = writing;
    list.querySelectorAll("button").forEach((button) => { button.disabled = writing; });
  }

  const request = (path, method = "GET", data) => window.ACCESSO.request("foto/" + path, method, data);

  function stateOf(album) {
    if (!album.url) return "missing";
    return album.published ? "published" : "hidden";
  }

  function actionButton(label, album, action, handler, kind = "secondary") {
    const button = node("button", label, "button button-" + kind);
    button.type = "button";
    button.disabled = writing;
    button.dataset.action = action;
    button.setAttribute("aria-label", label + " «" + album.title + "»");
    button.addEventListener("click", handler);
    return button;
  }

  function openLink(album) {
    const link = node("a", "Apri link ", "button button-secondary");
    link.href = M.normalizeUrl(album.url) || "#";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", "Apri il link di «" + album.title + "» in una nuova scheda");
    link.append(node("span", "↗"));
    return link;
  }

  function row(album) {
    const state = stateOf(album);
    const article = node("article", "", "photo-admin-record");
    article.dataset.id = String(album.id);
    article.dataset.state = state;
    const content = node("div", "", "photo-admin-record-main");
    const details = [album.branch, M.formatRange(album.start, album.end),
      album.photos === null ? "" : number.format(album.photos) + " foto"].filter(Boolean).join(" · ");
    const badge = node("span", BADGES[state], "photo-admin-badge");
    badge.dataset.state = state;
    content.append(node("strong", album.title), node("span", details || "Nessun dettaglio"), badge);
    const actions = node("div", "", "photo-admin-actions");
    if (state === "missing") actions.append(actionButton("Aggiungi link", album, "url", () => openForm(album, "url"), "primary"));
    else {
      actions.append(
        openLink(album),
        actionButton(album.published ? "Nascondi" : "Pubblica", album, "toggle", () => toggle(album)),
      );
    }
    actions.append(
      actionButton("Modifica", album, "edit", () => openForm(album)),
      actionButton("Elimina", album, "delete", () => remove(album), "danger"),
    );
    article.append(content, actions);
    return article;
  }

  function render() {
    list.replaceChildren();
    list.setAttribute("aria-busy", "false");
    const published = albums.filter((album) => stateOf(album) === "published").length;
    const missing = albums.filter((album) => stateOf(album) === "missing").length;
    const parts = [albums.length + " album", published === 1 ? "1 pubblicato" : published + " pubblicati"];
    if (missing) parts.push(missing + " senza link");
    $("photo-admin-summary").textContent = albums.length ? parts.join(" · ") : "";
    if (!albums.length) {
      list.append(node("p", "Nessun album. Premi «Nuovo album» per aggiungere il primo link.", "photo-admin-empty"));
      return;
    }
    M.sort(albums).forEach((album) => list.append(row(album)));
  }

  function focusRow(id, action) {
    const target = id === undefined ? null : list.querySelector('[data-id="' + id + '"] [data-action="' + action + '"]');
    (target || $("photo-admin-new")).focus();
  }

  function syncPublish() {
    const hasLink = fields.url.value.trim() !== "";
    if (hasLink && !linked) fields.published.checked = true;
    if (!hasLink) fields.published.checked = false;
    fields.published.disabled = !hasLink;
    linked = hasLink;
  }

  function syncDates() {
    fields.end.min = fields.start.value;
    fields.start.required = fields.end.value !== "";
  }

  function openForm(album, focus = "title") {
    form.reset();
    delete form.dataset.id;
    $("photo-admin-form-title").textContent = album ? "Modifica album" : "Nuovo album";
    fields.branch.value = album ? album.branch : "Altro";
    if (album) {
      form.dataset.id = String(album.id);
      fields.title.value = album.title;
      fields.url.value = album.url;
      fields.photos.value = album.photos === null ? "" : String(album.photos);
      fields.start.value = album.start;
      fields.end.value = album.end && album.end !== album.start ? album.end : "";
    }
    linked = !!album?.url;
    syncPublish();
    fields.published.checked = linked && !!album?.published;
    syncDates();
    setFormStatus("");
    form.hidden = false;
    form.scrollIntoView({ block: "start", behavior: "instant" });
    fields[focus].focus({ preventScroll: true });
  }

  function closeForm() {
    form.reset();
    form.hidden = true;
    delete form.dataset.id;
    setFormStatus("");
  }

  function readForm() {
    return {
      title: fields.title.value.trim(),
      url: fields.url.value.trim(),
      branch: fields.branch.value,
      start: fields.start.value,
      end: fields.end.value,
      photos: fields.photos.value === "" ? null : Number(fields.photos.value),
      published: fields.published.checked,
    };
  }

  async function mutate(method, path, payload, { progress, done, inForm = false }) {
    if (writing || loading) return null;
    writing = true;
    setBusy();
    setStatus(progress);
    if (inForm) setFormStatus(progress);
    let saved;
    try {
      saved = await request(path, method, payload);
    } catch (error) {
      writing = false;
      setBusy();
      setStatus("Non salvato: " + error.message, "error");
      if (inForm) setFormStatus(error.message, "error");
      console.error("Salvataggio album foto non riuscito", error);
      return null;
    }
    writing = false;
    setBusy();
    if (await loadData(true)) setStatus(done, "success");
    else setStatus("Salvato, ma l’elenco non è stato aggiornato: " + lastLoadError, "error");
    return saved;
  }

  async function save(event) {
    event.preventDefault();
    if (writing || loading || !form.reportValidity()) return;
    const id = form.dataset.id;
    const current = id ? albums.find((album) => String(album.id) === id) : null;
    if (id && !current) {
      setFormStatus("L’album non esiste più: ricarica l’elenco.", "error");
      return;
    }
    const data = readForm();
    const saved = current
      ? await mutate("PATCH", "albums/" + current.id, { revision: current.revision, ...data },
        { progress: "Salvataggio in corso…", done: "Album salvato.", inForm: true })
      : await mutate("POST", "albums", data, { progress: "Salvataggio in corso…", done: "Album aggiunto.", inForm: true });
    if (!saved) return;
    closeForm();
    focusRow(saved.id, "edit");
  }

  async function toggle(album) {
    const saved = await mutate("PATCH", "albums/" + album.id, { revision: album.revision, published: !album.published },
      { progress: "Aggiornamento in corso…", done: album.published ? "Album nascosto dalla pagina pubblica." : "Album pubblicato." });
    if (saved) focusRow(album.id, "toggle");
  }

  async function remove(album) {
    if (!window.confirm("Eliminare «" + album.title + "» dalla pagina Foto? L’album su Synology Photos non viene toccato.")) return;
    const saved = await mutate("DELETE", "albums/" + album.id, { revision: album.revision },
      { progress: "Eliminazione in corso…", done: "Album eliminato." });
    if (!saved) return;
    if (form.dataset.id === String(album.id)) closeForm();
    focusRow();
  }

  async function loadData(quiet = false) {
    if (loading || writing) return false;
    loading = true;
    setBusy();
    if (!quiet) setStatus("Caricamento degli album…");
    try {
      const data = await request("manage");
      if (!Array.isArray(data?.albums)) throw new Error("Elenco degli album non valido.");
      albums = data.albums;
      render();
      lastLoadError = "";
      if (!quiet) setStatus("Elenco aggiornato.");
      return true;
    } catch (error) {
      lastLoadError = error.message;
      if (!albums.length) {
        list.replaceChildren(node("p", "Elenco non disponibile. Premi «Ricarica» per riprovare.", "photo-admin-empty"));
        list.setAttribute("aria-busy", "false");
      }
      if (!quiet) setStatus("Caricamento non riuscito: " + error.message, "error");
      console.error("Caricamento gestione Foto non riuscito", error);
      return false;
    } finally {
      loading = false;
      setBusy();
    }
  }

  fields.branch.replaceChildren(...M.BRANCHES.map((branch) => new Option(branch.label, branch.id)));
  $("photo-admin-new").addEventListener("click", () => openForm(null));
  $("photo-admin-cancel").addEventListener("click", closeForm);
  $("foto-admin-reload").addEventListener("click", () => loadData());
  form.addEventListener("submit", save);
  fields.url.addEventListener("input", syncPublish);
  fields.start.addEventListener("input", syncDates);
  fields.end.addEventListener("input", syncDates);
  loadData();
})();
