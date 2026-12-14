(function () {
  if (!window.ACCESSO.verificata()) {
    location.replace("./");
    return;
  }
  const $ = (id) => document.getElementById(id);
  const D = window.DOCUMENTS;
  const M = window.DOCUMENTS_MODEL;
  const actionsUI = window.DOCUMENT_ACTIONS;
  const limitMiB = 20;
  const currentYear = new Date().getFullYear();
  const currentUser = window.NAS?.user || {};
  const typeLabel = (type) => (M.assemblyTypes.find(([value]) => value === type) || [])[1] || "";
  let items = [],
    loadState = "loading",
    loadError = "",
    editing = null,
    pending = null,
    busy = false,
    formDirty = false;
  const pdfHref = (file) => "../documents/pdf/" + encodeURIComponent(file);
  const canManage = (item) => {
    const category = M.categoryOf(item);
    return currentUser.admin || !M.branchCategories.includes(category) || category === currentUser.serviceBranch;
  };
  const sorted = (list) =>
    [...list].sort(
      (a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || "") || a.title.localeCompare(b.title, "it"),
    );
  const formatDate = (iso) =>
    new Date(iso + "T00:00:00Z").toLocaleDateString("it-IT", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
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
  function renderCategoryFilter() {
    const filter = $("documents-category-filter");
    const all = node("option", "", "Tutte le categorie");
    all.value = "all";
    filter.replaceChildren(all, ...M.documentCategories.map(([value, label]) => {
      const option = node("option", "", label);
      option.value = value;
      return option;
    }));
    filter.value = M.defaultCategory(currentUser);
    $("documents-category-hint").textContent = currentUser.admin
      ? "Scegli una categoria oppure visualizzale tutte."
      : ["L/C", "E/G", "R/S"].includes(currentUser.serviceBranch)
        ? "Sono mostrati prima i documenti della tua branca; scegli “Tutte le categorie” per ampliare la ricerca."
        : "Scegli una categoria oppure visualizzale tutte.";
    filter.onchange = render;
  }
  function selectedCategory() {
    return $("documents-category-filter").value || "all";
  }
  function configureCategoryChoices() {
    const editable = new Set(M.editableCategories(currentUser).map(([value]) => value));
    [...$("document-category").options].forEach((option) => {
      if (M.branchCategories.includes(option.value) || option.value === "group")
        option.disabled = !editable.has(option.value);
    });
  }

  $("documents-app").hidden = false;
  renderCategoryFilter();
  configureCategoryChoices();
  $("preparatory-year").textContent = currentYear;
  $("documents-source").textContent = "Sorgente: NAS del gruppo";
  $("upload-hint").textContent = "PDF inferiore a " + limitMiB + " MiB (limite NAS).";
  $("publish-timing").textContent = "Il PDF sarà disponibile nell’archivio pubblico.";

  function message(text, kind = "") {
    $("documents-message").textContent = text;
    $("documents-message").className = kind;
  }
  function syncDisabled() {
    $("documents-app")
      .querySelectorAll("input,textarea,select,button")
      .forEach((element) => {
        if (!element.closest("[data-section-nav]")) element.disabled = busy;
      });
    $("document-category").disabled = busy;
    $("save-document").disabled = busy || loadState !== "ready";
    $("managed-documents").setAttribute("aria-busy", String(busy || loadState === "loading"));
    $("preparatory-slots").setAttribute("aria-busy", String(loadState === "loading"));
  }
  function lock(value) {
    busy = value;
    if (value) actionsUI.close();
    syncDisabled();
  }
  function showPanel(id) {
    $("documents-section-nav")?.dispatchEvent(new CustomEvent("section-select", { detail: id }));
    if (id === "documents-edit-panel") $(id).scrollTop = 0;
  }
  function discardDraft(text = "Scartare le modifiche al documento aperto?") {
    return !formDirty || confirm(text);
  }

  function setCategory(category) {
    $("document-category").value = category;
    const preparatory = category === "preparatory";
    $("assembly-fields").hidden = !preparatory;
    $("document-assembly-year").required = preparatory;
    $("document-assembly-type").required = preparatory;
    let warning = "";
    if (!preparatory && editing && M.categoryOf(editing) === "preparatory")
      warning = "Salvando in un'altra categoria, il documento non comparirà più tra i documenti dell’assemblea.";
    else if (preparatory && editing && editing.assemblyYear === undefined && editing.assemblyType !== undefined)
      warning = "Questo documento ha un tipo assemblea ma nessun anno: indica l’anno dell’assemblea.";
    if (!preparatory) {
      $("document-assembly-year").value = "";
      $("document-assembly-type").value = "";
    }
    $("kind-warning").textContent = warning;
    $("kind-warning").hidden = !warning;
    $("save-document").textContent = editing ? "Salva modifiche" : "Pubblica documento";
    syncDisabled();
  }
  function reset() {
    editing = null;
    formDirty = false;
    $("document-file").value = "";
    $("document-file").required = true;
    $("file-label").firstChild.textContent = "File PDF ";
    $("file-hint").textContent = "(obbligatorio)";
    $("current-file").hidden = true;
    $("document-title").value = "";
    delete $("document-title").dataset.auto;
    $("document-description").value = "";
    $("document-year").value = currentYear;
    $("document-published-at").value = new Date().toLocaleDateString("sv-SE");
    $("document-assembly-year").value = "";
    $("document-assembly-type").value = "";
    setCategory("public");
    $("edit-heading").textContent = "Nuovo documento";
    $("cancel-document").hidden = true;
  }
  function startEdit(item) {
    if (busy || !discardDraft()) return;
    reset();
    editing = { ...item };
    setCategory(M.categoryOf(item));
    $("document-file").value = "";
    $("document-file").required = false;
    $("file-label").firstChild.textContent = "Sostituisci PDF ";
    $("file-hint").textContent = "(facoltativo, mantiene il nome " + item.file + ")";
    $("current-file").hidden = false;
    $("current-file-link").href = pdfHref(item.file);
    $("current-file-link").textContent = item.file;
    $("document-title").value = item.title;
    $("document-description").value = item.description;
    $("document-year").value = item.year ?? "";
    $("document-published-at").value = item.publishedAt || "";
    $("document-assembly-year").value = item.assemblyYear ?? "";
    $("document-assembly-type").value =
      item.assemblyType || (item.assemblyYear !== undefined ? M.assemblyType(item) : "");
    $("edit-heading").textContent = "Modifica documento";
    $("save-document").textContent = "Salva modifiche";
    $("cancel-document").hidden = false;
    formDirty = false;
    showPanel("documents-edit-panel");
    $("document-title").focus();
    $("document-form").scrollIntoView({ block: "start", behavior: "instant" });
    syncDisabled();
  }
  function startNew(type) {
    if (busy || !discardDraft()) return;
    reset();
    if (type) {
      setCategory("preparatory");
      $("document-assembly-year").value = currentYear;
      $("document-assembly-type").value = type;
      $("edit-heading").textContent = "Nuovo documento assemblea: " + typeLabel(type) + " " + currentYear;
    }
    showPanel("documents-edit-panel");
    $("document-file").focus();
    syncDisabled();
  }

  function renderSlots() {
    const list = $("preparatory-slots");
    const category = selectedCategory();
    $("preparatory-section").hidden = category !== "all" && category !== "preparatory";
    list.replaceChildren();
    const ready = loadState === "ready";
    const slots = ready
      ? M.preparatorySlots(items, currentYear)
      : M.assemblyTypes.map(([type, label]) => ({ type, label, document: null }));
    const available = ready ? M.preparatory(items, currentYear) : [];
    slots.forEach(({ type, label, document: item }, index) => {
      const repeatable = M.repeatableAssemblyTypes.includes(type);
      const slot = node("li", "slot");
      slot.dataset.type = type;
      slot.append(node("span", "slot-type", label));
      if (!ready) {
        slot.classList.add("is-unknown");
        slot.append(node("span", "slot-state", loadState === "error" ? "Non verificato" : "Verifica in corso…"));
      } else if (item) {
        const link = node("a", "slot-document", item.title);
        link.href = pdfHref(item.file);
        link.target = "_blank";
        link.rel = "noopener";
        slot.append(link);
        const versions = repeatable ? 0 : available.filter((other) => M.assemblyType(other) === type).length - 1;
        if (versions > 0)
          slot.append(node("span", "slot-state", "+" + versions + (versions === 1 ? " versione" : " versioni") + " nell’elenco"));
        slot.append(actionsUI.icon(button("Modifica", "",
          "Modifica " + label + (repeatable ? ": " + item.title : " " + currentYear), () => startEdit(item)), "edit"));
      } else {
        slot.classList.add("is-missing");
        slot.append(node("span", "slot-state", "Mancante"));
        slot.append(actionsUI.icon(button("Carica", "", "Carica " + label + " " + currentYear, () => startNew(type)), "upload"));
      }
      list.append(slot);
      if (ready && repeatable && item && slots[index + 1]?.type !== type) {
        const add = node("li", "slot-add");
        add.append(actionsUI.icon(button("Aggiungi " + label.toLocaleLowerCase("it"), "",
          "Aggiungi un’altra " + label.toLocaleLowerCase("it") + " " + currentYear, () => startNew(type)), "add"));
        list.append(add);
      }
    });
    const untyped = available.filter((item) => !M.assemblyType(item)).length;
    $("preparatory-untyped")?.remove();
    if (untyped) {
      const note = node("p", "hint warning", untyped + " documenti dell’assemblea " + currentYear + " senza tipo: correggili dall’elenco.");
      note.id = "preparatory-untyped";
      list.after(note);
    }
  }
  function renderItem(item) {
    const article = node("article", "managed-document");
    article.dataset.file = item.file;
    const main = node("div", "doc-main");
    const title = node("h3");
    const titleLink = node("a", "doc-title-link", item.title);
    titleLink.href = pdfHref(item.file);
    titleLink.target = "_blank";
    titleLink.rel = "noopener";
    title.append(titleLink);
    main.append(title);
    const meta = node("p", "doc-meta");
    const category = M.categoryOf(item);
    meta.append(node("span", category === "preparatory" ? "chip chip-prep" : "chip chip-category",
      M.categoryLabel(category)));
    if (item.year !== undefined) meta.append(node("span", "chip", "Anno " + item.year));
    if (item.publishedAt) meta.append(node("span", "chip", "Pubblicato " + formatDate(item.publishedAt)));
    if (item.assemblyYear !== undefined) {
      const type = typeLabel(M.assemblyType(item));
      meta.append(
        node("span", "chip chip-prep", "Assemblea " + item.assemblyYear + " · " + (type || "tipo mancante")),
      );
    } else if (item.assemblyType !== undefined) {
      meta.append(node("span", "chip chip-warn", typeLabel(item.assemblyType) + " senza anno assemblea"));
    }
    if (pending?.file === item.file) {
      article.classList.add("is-pending");
      article.setAttribute("aria-busy", "true");
      meta.append(
        node(
          "span",
          "chip chip-pending",
          pending.operation === "delete" ? "Eliminazione in attesa di conferma…" : "Modifica in attesa di conferma…",
        ),
      );
    }
    main.append(meta, node("p", "doc-description", item.description));
    const tech = node("details", "doc-tech");
    tech.append(node("summary", "", "Dettagli tecnici"));
    const facts = node("dl");
    [
      ["File", item.file],
      ["Percorso", "documents/pdf/" + item.file],
    ].forEach(([term, value]) => facts.append(node("dt", "", term), node("dd", "", value)));
    tech.append(facts);
    main.append(tech);
    const open = node("a", "", "Apri PDF");
    open.href = pdfHref(item.file);
    open.target = "_blank";
    open.rel = "noopener";
    open.setAttribute("aria-label", "Apri PDF " + item.title);
    const actions = [actionsUI.icon(open, "open")];
    if (canManage(item))
      actions.push(
        actionsUI.icon(button("Modifica", "", "Modifica " + item.title, () => startEdit(item)), "edit"),
        actionsUI.icon(button("Elimina", "danger", "Elimina " + item.title, () => remove(item)), "delete"),
      );
    article.append(main, actionsUI.menu(item.title, actions));
    return article;
  }
  function render() {
    actionsUI.close();
    const list = $("managed-documents");
    const category = selectedCategory();
    const visibleItems = M.filterCategory(items, category);
    list.replaceChildren();
    $("documents-list-heading").childNodes[0].textContent =
      (category === "all" ? "Tutte le categorie" : M.categoryLabel(category)) + " ";
    $("documents-count").textContent = loadState === "ready" ? "(" + visibleItems.length + ")" : "";
    if (loadState === "loading") {
      for (let index = 0; index < 3; index++) {
        const placeholder = node("article", "loading-skeleton");
        placeholder.setAttribute("aria-hidden", "true");
        list.append(placeholder);
      }
    } else if (loadState === "error") {
      const box = node("div", "state-error");
      box.setAttribute("role", "alert");
      box.append(
        node("p", "", "Impossibile caricare i documenti: " + loadError),
        button("Riprova", "secondary", "", reload),
      );
      list.append(box);
    } else if (!visibleItems.length) {
      list.append(node("p", "state-empty", "Nessun PDF pubblicato. Scegli «Nuovo PDF» per caricare il primo."));
    } else visibleItems.forEach((item) => list.append(renderItem(item)));
    renderSlots();
    const files = loadState === "ready" ? items.map((item) => ({ file: item.file, removable: canManage(item) })) : [];
    document.dispatchEvent(new CustomEvent("documents:published", { detail: { files, ready: loadState === "ready" } }));
    syncDisabled();
  }

  async function reload() {
    if (busy || !discardDraft("Scartare le modifiche al modulo e ricaricare?")) return;
    loadState = "loading";
    lock(true);
    render();
    message("Caricamento dei documenti…", "pending");
    try {
      items = sorted(await D.load());
      loadState = "ready";
      loadError = "";
      reset();
      message("Documenti aggiornati dal NAS.");
    } catch (error) {
      loadState = "error";
      loadError = error.message;
      message(loadError, "error");
    }
    busy = false;
    render();
  }
  async function publish(change) {
    const deleting = change.operation === "delete";
    pending = { operation: change.operation, file: (change.previous || change.document).file };
    lock(true);
    render();
    message(
      "Invio al NAS in corso: non ancora pubblicato.",
      "pending",
    );
    try {
      D.apply(items, change);
      const next = await D.save(change);
      items = sorted(next);
      if (!deleting) $("documents-category-filter").value = M.categoryOf(change.document);
      pending = null;
      if (!deleting || editing?.file === change.previous.file) reset();
      message(deleting ? "Eliminato dal sito." : "Pubblicato sul sito.", "success");
    } catch (error) {
      pending = null;
      message((deleting ? "Non eliminato: " : "Non salvato: ") + error.message, "error");
    } finally {
      busy = false;
      render();
    }
  }
  async function remove(item, question = 'Eliminare definitivamente "' + item.title + '"? Il PDF sparirà dall’archivio pubblico.') {
    if (busy || !confirm(question)) return;
    if (editing?.file === item.file && !discardDraft("Il modulo aperto su questo documento verrà chiuso. Continuare?"))
      return;
    await publish({ operation: "delete", previous: item });
  }
  async function readPdf(file) {
    if (!D.safeName(file.name)) throw new Error("Seleziona un file con estensione .pdf e un nome valido");
    if (file.size >= limitMiB * 1024 * 1024)
      throw new Error("Il PDF supera il limite NAS di 20 MiB");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("Il file selezionato non è un PDF valido");
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  $("document-form").oninput = () => {
    formDirty = true;
  };
  $("document-form").onchange = (event) => {
    formDirty = true;
    if (event.target.id === "document-category") setCategory(event.target.value);
    if (event.target.id === "document-file" && !editing) {
      const title = $("document-title");
      const name = (event.target.files[0]?.name || "").replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
      if (name && (!title.value.trim() || title.dataset.auto === title.value)) {
        title.value = name.charAt(0).toUpperCase() + name.slice(1);
        title.dataset.auto = title.value;
      }
    }
  };
  $("document-form").onsubmit = async (event) => {
    event.preventDefault();
    const category = $("document-category").value;
    if (busy || loadState !== "ready") return;
    const file = $("document-file").files[0];
    const title = $("document-title").value.trim();
    const description = $("document-description").value.trim() || title;
    if (!title) {
      message("Inserisci un titolo.", "error");
      return;
    }
    lock(true);
    let change;
    try {
      const content = file ? await readPdf(file) : undefined;
      const preparatory = category === "preparatory";
      const assemblyYear = $("document-assembly-year").value.trim();
      const assemblyType = $("document-assembly-type").value;
      if (preparatory && !assemblyYear) throw new Error("Indica l’anno dell’assemblea.");
      if (preparatory && !assemblyType) throw new Error("Scegli il tipo di documento dell’assemblea.");
      if (!file && !editing) throw new Error("Seleziona un PDF da caricare");
      const metadata = {
        ...editing,
        file: editing?.file || file.name,
        title,
        description,
        year: Number($("document-year").value),
        publishedAt: $("document-published-at").value,
        category,
      };
      delete metadata.assemblyYear;
      delete metadata.assemblyType;
      if (preparatory) {
        metadata.assemblyYear = Number(assemblyYear);
        metadata.assemblyType = assemblyType;
      }
      change = { operation: "save", previous: editing || undefined, document: metadata, content };
      D.apply(items, change);
    } catch (error) {
      message("Non salvato: " + error.message, "error");
      lock(false);
      return;
    }
    await publish(change);
  };
  $("cancel-document").onclick = () => {
    if (discardDraft("Scartare le modifiche?")) {
      reset();
      showPanel("documents-library-panel");
    }
  };
  $("new-document").onclick = () => startNew();
  document.addEventListener("documents:publish-file", (event) => {
    if (busy || !discardDraft()) return;
    formDirty = false;
    startNew();
    const transfer = new DataTransfer();
    transfer.items.add(event.detail.file);
    $("document-file").files = transfer.files;
    $("document-file").dispatchEvent(new Event("change", { bubbles: true }));
  });
  document.addEventListener("documents:unpublish-file", (event) => {
    const item = items.find((entry) => entry.file === event.detail.file);
    if (item && canManage(item))
      remove(item, 'Rimuovere dal sito "' + item.title + '"? Il file resta nell’archivio condiviso e su OneDrive.');
  });
  $("reload-documents").onclick = reload;
  addEventListener("beforeunload", (event) => {
    if (formDirty || busy) event.preventDefault();
  });
  reload();
})();
