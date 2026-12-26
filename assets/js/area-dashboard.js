(function () {
  const $ = (id) => document.getElementById(id);
  const AM = window.ACTIVITIES_MODEL;
  let started = false, agenda = null;
  let pendingTransfers = null, pendingFees = null;
  function dashboardUser() {
    const target = window.NAS?.viewAs?.target;
    return target ? { ...target, admin: false } : window.NAS?.user;
  }
  function updatePendingSummary() {
    const card = $("dashboard-pending-overview"), status = $("dashboard-pending-status");
    if (!card || !status) return;
    card.hidden = !window.NAS?.user?.admin;
    if (pendingTransfers === null || pendingFees === null) {
      status.textContent = "Dati non disponibili per passaggi da confermare e quote da ricevere.";
      return;
    }
    const items = [];
    if (pendingTransfers) items.push(pendingTransfers === 1
      ? "1 passaggio da confermare" : `${pendingTransfers} passaggi da confermare`);
    if (pendingFees) items.push(pendingFees === 1
      ? "1 quota da ricevere" : `${pendingFees} quote da ricevere`);
    status.textContent = items.length ? items.join(" · ") : "Niente in sospeso";
  }
  function loginAccessibility() {
    if (!document.forms?.length) return;
    const form = $("nas-login-form"), status = $("accesso-stato");
    if (!form || !status) return;
    ["census-code", "nas-password", "nas-confirmation"].map($).filter(Boolean).forEach(input => {
      input.addEventListener?.("input", () => {
        input.removeAttribute("aria-invalid");
        if (status.dataset.state === "error") {
          status.dataset.state = "";
          status.textContent = "";
          status.setAttribute("role", "status");
          status.setAttribute("aria-live", "polite");
        }
      });
    });
    form.addEventListener?.("invalid", event => {
      event.target.setAttribute("aria-invalid", "true");
    }, true);
  }
  loginAccessibility();
  function shortcutLabel(link, label, icon, description) {
    link.replaceChildren();
    const artwork = $("dashboard-shortcut-icons")?.content?.querySelector(`[data-icon="${icon}"]`);
    if (artwork) link.prepend(artwork.cloneNode(true));
    const copy = document.createElement("span");
    copy.className = "dashboard-shortcut-copy";
    const title = document.createElement("span");
    title.className = "dashboard-shortcut-label";
    title.textContent = label;
    copy.append(title);
    if (description) {
      const hint = document.createElement("span");
      hint.className = "dashboard-shortcut-description";
      hint.textContent = description;
      copy.append(hint);
    }
    link.append(copy);
    link.setAttribute("aria-label", description ? `${label}: ${description}` : label);
  }
  function dateText(start, compact = false) {
    const [year, month, day] = start.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("it-IT", compact
      ? { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Rome" }
      : { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Rome" });
  }
  function renderBranchAgenda(events, featured, now) {
    const card = $("dashboard-branch-agenda"), user = window.NAS?.user;
    if (!card || user?.admin) {
      if (card) card.hidden = true;
      return;
    }
    const remaining = events.filter(event => event !== featured), items = [];
    while (items.length < 3) {
      const event = AM.nextEvent(remaining, now);
      if (!event) break;
      items.push(event);
      const index = remaining.indexOf(event);
      if (index < 0) break;
      remaining.splice(index, 1);
    }
    const list = $("dashboard-branch-agenda-list");
    list.replaceChildren(...items.map(event => {
      const link = document.createElement("a");
      link.className = "dashboard-branch-agenda-item";
      link.href = `attivita.html?event=${encodeURIComponent(event.id)}&vista=programma`;
      const copy = document.createElement("span");
      copy.className = "dashboard-branch-agenda-copy";
      const title = document.createElement("strong");
      title.textContent = event.title || "Attività";
      const meta = document.createElement("span");
      meta.className = "dashboard-branch-agenda-meta";
      const open = [...(event.materials || []), ...(event.shopping || []), ...(event.tasks || [])]
        .filter(item => !item.done).length;
      const moments = (event.program || []).filter(item => item.title).length;
      const kind = String(event.kind || "Attività");
      const time = event.startTime
        ? event.startTime + (event.endTime ? "–" + event.endTime : "") : "";
      meta.textContent = [kind.charAt(0).toLocaleUpperCase("it") + kind.slice(1), time,
        moments ? `${moments} momenti` : "", open ? `${open} da preparare` : ""]
        .filter(Boolean).join(" · ");
      copy.append(title, meta);
      const date = document.createElement("time");
      date.dateTime = event.date;
      date.textContent = event.endDate && event.endDate !== event.date
        ? `${dateText(event.date, true)} – ${dateText(event.endDate, true)}`
        : dateText(event.date, true);
      link.append(copy, date);
      const item = document.createElement("li");
      item.append(link);
      return item;
    }));
    const heading = $("dashboard-branch-agenda-title");
    const details = $("dashboard-branch-agenda-details");
    const action = $("dashboard-branch-agenda-action");
    if (items.length) {
      card.hidden = false;
      heading.textContent = featured ? "Poi in programma" : "Prossimi appuntamenti";
      const open = items.reduce((total, event) => total +
        [...(event.materials || []), ...(event.shopping || []), ...(event.tasks || [])]
          .filter(task => !task.done).length, 0);
      details.textContent = `${items.length} ${items.length === 1 ? "appuntamento" : "appuntamenti"} in programma` +
        (open ? ` · ${open} cose da preparare` : " · Nessuna preparazione in sospeso");
      action.textContent = "Apri programma completo →";
    } else if (featured) {
      card.hidden = true;
    } else {
      card.hidden = false;
      heading.textContent = "Pianifica la prossima attività";
      details.textContent = "Non ci sono attività programmate per la tua branca. Crea la prossima riunione, uscita o campo.";
      action.textContent = "Crea un’attività →";
    }
    action.href = "attivita.html";
  }
  function personalize() {
    const user = dashboardUser();
    if (!user) return;
    const canManage = !!window.NAS?.user?.admin && !window.NAS?.viewAs?.target;
    $("reserved-content").dataset.view = canManage ? "admin" : "branch";
    const profiles = {
      "L/C": { title: "Area capi L/C",
        tools: [["Attività", "attivita.html", "calendar", "Riunioni, uscite e presenze"],
          ["Torneo sestiglie", "attivita.html#tournament-panel", "trophy", "Classifiche e punteggi"],
          ["Prede e specialità", "attivita.html#paths-panel", "map", "Progressione personale"],
          ["Libro soci L/C", "soci.html", "people", "Censiti, schede e passaggi della branca"],
          ["Documenti", "documenti.html", "file", "Carica e organizza i materiali del gruppo"],
          ["Canzoniere", "canzoniere.html", "music", "Canzoni, album e scalette del gruppo"]] },
      "E/G": { title: "Area capi E/G",
        tools: [["Attività", "attivita.html", "calendar", "Riunioni, uscite e campi"],
          ["Specialità e brevetti", "attivita.html#paths-panel", "map", "Progressione E/G"],
          ["Libro soci E/G", "soci.html", "people", "Censiti, schede e passaggi della branca"],
          ["Documenti", "documenti.html", "file", "Carica e organizza i materiali del gruppo"],
          ["Canzoniere", "canzoniere.html", "music", "Canzoni, album e scalette del gruppo"]] },
      "R/S": { title: "Area capi R/S",
        tools: [["Attività e route", "attivita.html", "calendar", "Route, uscite e servizio"],
          ["Libro soci R/S", "soci.html", "people", "Censiti, schede e passaggi della branca"],
        ["Documenti", "documenti.html", "file", "Carica e organizza i materiali del gruppo"],
        ["Canzoniere", "canzoniere.html", "music", "Canzoni, album e scalette del gruppo"]] },
    };
    const profile = canManage
      ? { title: "La tua area", tools: [
        ["Tutte le attività", "attivita.html", "calendar", "Programmi, presenze e quote del gruppo"],
        ["Libro soci", "soci.html", "people", "Censimenti, schede e passaggi"],
        ["Album foto", "foto.html", "photo", "Gestisci i collegamenti agli album condivisi"],
        ["Documenti", "documenti.html", "file", "Carica e organizza i materiali del gruppo"],
        ["Canzoniere", "canzoniere.html", "music", "Canzoni, album e scalette del gruppo"],
        ["Accessi capi", "persone.html", "settings", "Abilita e gestisci gli accessi riservati"],
      ] }
      : profiles[user?.serviceBranch] || { title: "Area capi", tools: [
        ["Attività", "attivita.html", "calendar", "Programma e presenze"],
        ["Documenti", "documenti.html", "file", "Carica e organizza i materiali del gruppo"],
      ] };
    if (!user.admin && user.serviceBranch) $("reserved-content").setAttribute("data-branch", user.serviceBranch);
    else if (!user.admin) delete $("reserved-content").dataset.branch;
    $("dashboard-title").textContent = profile.title;
    const branchAgenda = $("dashboard-branch-agenda");
    branchAgenda.hidden = canManage || !user.serviceBranch;
    if (!canManage) {
      $("dashboard-branch-agenda-title").textContent = user.serviceBranch
        ? "Programma " + user.serviceBranch : "Programma attività";
      $("dashboard-branch-agenda-details").textContent = user.serviceBranch
        ? "Attività, presenze e preparazione della tua branca in un unico punto."
        : "Attività, programma e presenze.";
      $("dashboard-branch-agenda-action").textContent = "Apri il programma →";
      $("dashboard-shortcuts-heading").textContent = user.serviceBranch
        ? "Strumenti " + user.serviceBranch : "Accesso rapido";
    }
    $("dashboard-title").parentElement?.querySelector?.(".dashboard-greeting")?.remove();
    const who = String(user.name || "").trim().slice(0, 60);
    const greeting = who ? "Bentornato, " + who + "!" : "";
    if (greeting) {
      const welcome = document.createElement("p");
      welcome.className = "dashboard-greeting";
      welcome.textContent = greeting;
      $("dashboard-title").after?.(welcome);
    }
    const tools = $("dashboard-branch-tools");
    tools.setAttribute("aria-label", canManage ? "Accesso rapido per il gruppo" : "Accesso rapido per la branca");
    tools.replaceChildren(...profile.tools.map(([label, href, icon, description]) => {
      const link = document.createElement("a");
      link.className = "button button-secondary dashboard-launch-card";
      link.href = href; shortcutLabel(link, label, icon, description);
      return link;
    }));
    $("dashboard-shortcuts-heading").hidden = false;
    $("dashboard-shortcuts-panel").hidden = false;
    tools.hidden = false;
  }
  window.addEventListener?.("nas:identitychange", () => {
    if (started && window.ACCESSO?.verificata()) personalize();
  });
  function metrics() {
    if (!window.LIVE?.nas || !window.NAS?.user?.admin || !window.NAS_METRICS) return;
    const ids = [
      "dashboard-visits",
      "dashboard-connections",
      "dashboard-streams",
      "dashboard-cpu",
      "dashboard-ram",
      "dashboard-errors",
    ];
    const count = (value) => (Number.isFinite(value) ? value.toLocaleString("it-IT") : "-");
    const percent = (value) =>
      Number.isFinite(value) ? value.toLocaleString("it-IT", { maximumFractionDigits: 1 }) + "%" : "-";
    $("dashboard-metrics").hidden = false;
    window.NAS_METRICS.watch({
      view: "summary",
      render(data) {
        $("dashboard-visits").textContent = count(data.traffic.today.visits);
        $("dashboard-connections").textContent = count(data.traffic.today.people);
        $("dashboard-streams").textContent = count(data.traffic.liveStreams);
        $("dashboard-errors").textContent = count(data.traffic.today.errors);
        $("dashboard-cpu").textContent = percent(data.resources.host?.cpuPercent);
        $("dashboard-ram").textContent = percent(data.resources.host?.memoryPercent);
        $("dashboard-metrics-status").textContent =
          (data.enabled ? "Aggiornato · " : "Raccolta browser disattivata · ") +
          new Date(data.sampledAt).toLocaleTimeString("it-IT", { timeZone: "Europe/Rome" });
        $("dashboard-metrics-status").className = "metrics-status";
      },
      error(message) {
        for (const id of ids) $(id).textContent = "-";
        $("dashboard-metrics-status").textContent = message;
        $("dashboard-metrics-status").className = "metrics-status err";
      },
    });
  }
  async function assembly() {
    $("dashboard-assembly-retry").hidden = true;
    $("dashboard-assembly-title").textContent = "Caricamento…";
    $("dashboard-assembly-details").textContent = "Lettura dei dati pubblicati.";
    try {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "assemblea/dati.js?t=" + Date.now();
        script.onload = () => {
          script.remove();
          resolve();
        };
        script.onerror = () => {
          script.remove();
          reject(new Error("Impossibile caricare dati.js"));
        };
        document.head.append(script);
      });
      const data = window.DATI;
      if (!data?.assemblea || !Number.isSafeInteger(data.anno_esercizio) || !Array.isArray(data.slide)) {
        throw new Error("Dati dell’assemblea incompleti");
      }
      const plain = (value) =>
        String(value || "")
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      $("dashboard-assembly-title").textContent = plain(data.assemblea.titolo);
      const visible = data.slide.filter((slide) => !slide.nascosta && slide.tipo !== "slide_gruppo_invisibile").length;
      $("dashboard-assembly-details").textContent = [
        "Esercizio " + data.anno_esercizio,
        data.anno_scout ? "Anno scout " + data.anno_scout : "",
        plain(data.assemblea.data),
        "Convocazioni: " + data.assemblea.prima_convocazione + " / " + data.assemblea.seconda_convocazione,
        visible + " slide visibili",
      ]
        .filter(Boolean)
        .join(" · ");
    } catch (error) {
      $("dashboard-assembly-title").textContent = "Riepilogo non disponibile";
      $("dashboard-assembly-details").textContent = error.message;
      $("dashboard-assembly-retry").hidden = false;
    }
  }
  async function documents() {
    $("dashboard-documents-retry").hidden = true;
    $("dashboard-documents-status").textContent = "Caricamento dell’indice PDF…";
    $("dashboard-document-links").replaceChildren();
    try {
      const response = await fetch("../documents/index.json", { cache: "no-store" });
      if (!response.ok) throw new Error("Caricamento PDF non riuscito (HTTP " + response.status + ")");
      const items = await response.json();
      if (
        !Array.isArray(items) ||
        items.some(
          (item) =>
            typeof item?.file !== "string" ||
            !/^[^/\\]+\.pdf$/i.test(item.file) ||
            item.file.startsWith(".") ||
            typeof item.title !== "string",
        )
      ) {
        throw new Error("Indice PDF non valido");
      }
      $("dashboard-documents-status").textContent = items.length
        ? items.length + " documenti disponibili sul sito."
        : "Nessun PDF pubblicato. Aggiungi il primo dalla gestione documenti.";
      items.slice(0, 3).forEach((item) => {
        const li = document.createElement("li"),
          link = document.createElement("a");
        link.textContent = item.title;
        link.href = "../documents/pdf/" + encodeURIComponent(item.file);
        link.target = "_blank";
        link.rel = "noopener";
        link.setAttribute("aria-label", item.title + " (PDF, nuova scheda)");
        li.append(link);
        $("dashboard-document-links").append(li);
      });
    } catch (error) {
      $("dashboard-documents-status").textContent = error.message;
      $("dashboard-documents-retry").hidden = false;
    }
  }
  async function groupOverview() {
    if (!window.NAS?.user?.admin || !window.ACCESSO?.request) return;
    const panel = $("dashboard-group-overview"), retry = $("dashboard-group-retry");
    panel.hidden = false;
    retry.hidden = true;
    $("dashboard-group-status").textContent = "Caricamento dei censimenti…";
    $("dashboard-group-counts").replaceChildren();
    $("dashboard-group-bar").replaceChildren();
    try {
      const data = await window.ACCESSO.request("members/overview");
      if (!data || !Array.isArray(data.branches) || !Number.isSafeInteger(data.total) || data.total < 0 ||
          data.branches.some(item => !Number.isSafeInteger(item.count) || item.count < 0)) {
        throw new Error("Riepilogo censimenti non valido");
      }
      const makeCount = (label, count, className, branch) => {
        const item = document.createElement("div");
        if (className) item.className = className;
        if (branch && window.SOCI_MODEL.branchColors[branch]) {
          item.style.setProperty("--census-color", window.SOCI_MODEL.branchColors[branch]);
        }
        const term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = label;
        value.textContent = count.toLocaleString("it-IT");
        item.append(term, value);
        return item;
      };
      $("dashboard-group-counts").append(
        makeCount("Totale censiti", data.total, "group-census-total"),
        ...data.branches.map(item => makeCount(window.SOCI_MODEL.branchLabel(item.branch), item.count, "group-census-branch", item.branch)),
      );
      const segments = data.branches.filter(item => item.count > 0).map(item => {
        const segment = document.createElement("div");
        segment.className = "group-census-segment";
        segment.style.setProperty("flex-grow", String(item.count));
        if (window.SOCI_MODEL.branchColors[item.branch]) {
          segment.style.setProperty("--census-color", window.SOCI_MODEL.branchColors[item.branch]);
        }
        segment.setAttribute("aria-hidden", "true");
        return segment;
      });
      $("dashboard-group-bar").replaceChildren(...segments);
      $("dashboard-group-bar").setAttribute("aria-label",
        data.total ? `Distribuzione dei ${data.total} censiti per branca` : "Nessun censito");
      $("dashboard-group-status").textContent = data.year
        ? `Censimenti AGESCI · anno ${data.year} · esclusi i sospesi da oltre un anno.`
        : "Nessun censimento AGESCI importato.";
    } catch (error) {
      $("dashboard-group-status").textContent = error.message;
      retry.hidden = false;
    }
  }
  function renderEvent() {
      const panel = $("dashboard-event-panel");
      const branchAgenda = $("dashboard-branch-agenda");
      const user = window.NAS?.user;
      const events = user?.admin ? agenda : agenda.filter(event => event.branch === user?.serviceBranch);
      const now = new Date();
      const event = AM.nextEvent(events, now);
      const action = $("dashboard-event-action");
      const fees = $("dashboard-fees-action");
      const programShortcut = !user?.admin && $("dashboard-branch-tools").children[0];
      if (programShortcut) {
        programShortcut.href = "attivita.html";
        shortcutLabel(programShortcut, "Attività", "calendar");
      }
      $("dashboard-event-now").hidden = true;
      $("dashboard-attendance-action").hidden = true;
      $("dashboard-fees-action").hidden = true;
      $("dashboard-event-preparation").textContent = "";
      $("dashboard-event-presence").textContent = "";
      $("dashboard-event-finances").textContent = "";
      panel.setAttribute("data-active", "false");
      $("dashboard-event-heading").textContent = "La prossima attività";
      if (!event) {
        pendingFees = 0;
        fees.dataset.pendingCount = "0";
        updatePendingSummary();
        panel.hidden = !user?.admin;
        panel.removeAttribute("data-event-branch");
        branchAgenda.hidden = !!user?.admin;
        if (!user?.admin) {
          renderBranchAgenda(events, null, now);
        }
        $("dashboard-event-title").textContent = "Nessuna attività in programma";
        $("dashboard-event-details").textContent = user?.admin
          ? "Crea la prossima attività di gruppo o di branca."
          : "Crea la prossima riunione, uscita o campo.";
        $("dashboard-event-preparation").textContent = "";
        $("dashboard-event-presence").textContent = "";
        $("dashboard-event-finances").textContent = "";
        action.href = "attivita.html";
        action.textContent = "Crea un’attività →";
        return;
      }
      panel.dataset.eventBranch = event.branch;
      const endDate = event.endDate || event.date;
      const missing = (event.attendance || []).filter(person =>
        Math.max(0, (event.feeCents || 0) - (person.paidCents || 0)) > 0).length;
      const hasFees = event.feeCents > 0 || (event.attendance || []).some(person => person.paidCents > 0);
      pendingFees = missing;
      fees.dataset.pendingCount = String(missing);
      updatePendingSummary();
      const live = AM.liveProgram(event, now), active = live.active;
      const minuteOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
      const dayNumber = date => {
        const [year, month, day] = date.split("-").map(Number);
        return Date.UTC(year, month - 1, day) / 86400000;
      };
      const meeting = event.kind === "riunione" && event.startTime && event.endTime;
      const meetingMinutesUntil = meeting
        ? (dayNumber(event.date) - dayNumber(live.date)) * 1440 + minuteOf(event.startTime) - minuteOf(live.time)
        : Infinity;
      const meetingSoon = meetingMinutesUntil >= 0 && meetingMinutesUntil <= 15;
      const meetingInProgress = meeting && active && live.date === event.date &&
        live.time >= event.startTime && live.time < event.endTime;
      const upcoming = (event.program || [])
        .filter(moment => moment.date && moment.time)
        .map(moment => ({
          ...moment,
          minutesUntil: (dayNumber(moment.date) - dayNumber(live.date)) * 1440 +
            minuteOf(moment.time) - minuteOf(live.time),
        }))
        .filter(moment => moment.minutesUntil >= 0)
        .sort((a, b) => a.minutesUntil - b.minutesUntil)[0] || null;
      const upcomingMoment = live.next || upcoming;
      const minutesUntilNext = live.next
        ? minuteOf(live.next.time) - minuteOf(live.time)
        : upcoming?.minutesUntil ?? meetingMinutesUntil;
      const imminent = !!live.current || (!!upcomingMoment && minutesUntilNext >= 0 && minutesUntilNext <= 15) ||
        meetingSoon || meetingInProgress;
      if (!imminent) {
        if (!user?.admin) {
          panel.hidden = true;
          panel.removeAttribute("data-event-branch");
          renderBranchAgenda(events, null, now);
          return;
        }
        branchAgenda.hidden = true;
        panel.hidden = false;
        panel.dataset.eventBranch = event.branch;
        $("dashboard-event-heading").textContent = "Prossima attività";
        $("dashboard-event-title").textContent = event.title;
        $("dashboard-event-details").textContent =
          (event.date === endDate ? dateText(event.date) : dateText(event.date) + " – " + dateText(endDate)) +
          (meeting ? ` · ${event.startTime}–${event.endTime}` : "") + " · " + event.branch + " · " + event.kind;
        const preparation = (event.program || []).filter(moment => moment.title).length;
        const outstanding = [...(event.materials || []), ...(event.shopping || []), ...(event.tasks || [])]
          .filter(item => !item.done).length;
        $("dashboard-event-preparation").textContent =
          `${preparation} momenti · ${outstanding} da preparare`;
        action.href = `attivita.html?event=${encodeURIComponent(event.id)}&vista=programma`;
        action.textContent = "Apri attività →";
        return;
      }
      if (user?.admin) branchAgenda.hidden = true;
      else renderBranchAgenda(events, event, now);
      panel.hidden = false;
      panel.setAttribute("data-active", String(active));
      $("dashboard-event-heading").textContent = active && (live.current || meetingInProgress)
        ? "Oggi · " + event.branch : "Tra poco · " + event.branch;
      $("dashboard-event-title").textContent = event.title;
      $("dashboard-event-details").textContent = (active ? "Oggi · " : "") +
        (event.date === endDate ? dateText(event.date) : dateText(event.date) + " – " + dateText(endDate)) +
        (meeting ? ` · ${event.startTime}–${event.endTime}` : "") + " · " + event.branch + " · " + event.kind;
      const preparation = (event.program || []).filter(item => item.title).length;
      const outstanding = [...(event.materials || []), ...(event.shopping || []), ...(event.tasks || [])]
        .filter(item => !item.done).length;
      $("dashboard-event-preparation").textContent =
        `${preparation} momenti · ${outstanding} da preparare`;
      const marks = event.attendance || [];
      const here = marks.filter(person => person.status === "presente").length;
      const away = marks.filter(person => person.status === "assente" || person.status === "giustificato").length;
      $("dashboard-event-presence").textContent = marks.length
        ? `Presenze: ${here} presenti · ${away} assenti · ${marks.length - here - away} da segnare` : "";
      const money = cents => new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(cents / 100);
      $("dashboard-event-finances").textContent = hasFees
        ? `${money(event.totals?.paid || 0)} incassati · ${money(event.totals?.remaining || 0)} da ricevere`
        : "";
      const eventUrl = `attivita.html?event=${encodeURIComponent(event.id)}`;
      if (programShortcut) {
        programShortcut.href = eventUrl + "&vista=programma";
        shortcutLabel(programShortcut, "Programma", "calendar");
      }
      fees.hidden = !hasFees;
      fees.href = eventUrl + "&vista=quote&filtro=unpaid";
      fees.textContent = missing ? `Quote · Da ricevere (${missing}) →` : "Quote · Da ricevere →";
      action.href = eventUrl + "&vista=programma";
      action.textContent = "Programma →";
      const attendance = $("dashboard-attendance-action");
      attendance.hidden = false;
      attendance.href = eventUrl + "&vista=presenze";
      attendance.textContent = "Presenze";
      if (active || imminent) {
        $("dashboard-event-now").hidden = false;
        $("dashboard-event-clock").textContent = live.current
          ? "Adesso · " + live.time + " · ora di Roma"
          : meetingInProgress ? "Riunione in corso · " + live.time + " · ora di Roma"
            : `Inizia tra ${minutesUntilNext} min · ora di Roma`;
        const moment = live.current || upcomingMoment;
        const endLabel = moment?.endTime
          ? `${moment.endTime}${moment.endDate && moment.endDate !== moment.date
            ? " · " + dateText(moment.endDate) : ""}` : "";
        const timeRange = moment ? `${moment.time}${endLabel ? "–" + endLabel : ""}` : "";
        const nextEndLabel = upcomingMoment?.endTime
          ? `${upcomingMoment.endTime}${upcomingMoment.endDate && upcomingMoment.endDate !== upcomingMoment.date
            ? " · " + dateText(upcomingMoment.endDate) : ""}` : "";
        $("dashboard-event-moment").textContent = live.current
          ? `${timeRange} · ${moment.title}`
          : upcomingMoment ? `Si comincia alle ${timeRange} · ${moment.title}`
            : meeting ? `${event.startTime}–${event.endTime} · ${event.title}` : "Programma di oggi da definire";
        $("dashboard-event-place").textContent = moment?.place ? "Dove: " + moment.place : "";
        $("dashboard-event-description").textContent = moment?.description ||
          (!moment ? "Aggiungi i momenti con giorno e ora per vedere qui cosa fare adesso." : "");
        $("dashboard-event-materials").textContent = moment?.materials ? "Materiali: " + moment.materials : "";
        $("dashboard-event-next").textContent = live.current && upcomingMoment
          ? `A seguire · ${upcomingMoment.time}${nextEndLabel ? "–" + nextEndLabel : ""} · ${upcomingMoment.title}`
          : live.current ? "Ultimo momento con orario previsto per oggi." : "";
      }
      if (active && live.current) {
        action.href = eventUrl + "&vista=programma&ora=1";
        action.textContent = "Attività in corso";
      }
  }
  async function transfersAlert() {
    const alert = $("dashboard-transfers-alert");
    try {
      const data = await window.ACCESSO.request("members");
      const waiting = (data?.transfers || []).filter(transfer => transfer.canConfirm).length;
      pendingTransfers = waiting;
      alert.dataset.pendingCount = String(waiting);
      alert.hidden = !waiting;
      alert.textContent = waiting === 1 ? "1 passaggio da confermare →" : `${waiting} passaggi da confermare →`;
    } catch {
      pendingTransfers = null;
      alert.hidden = true;
      alert.removeAttribute?.("data-pending-count");
    }
    updatePendingSummary();
  }
  async function upcomingEvent() {
    const panel = $("dashboard-event-panel"), retry = $("dashboard-event-retry");
    if (!window.NAS?.user?.admin && !window.NAS?.user?.serviceBranch) return;
    pendingFees = null;
    updatePendingSummary();
    panel.hidden = true;
    retry.hidden = true;
    agenda = null;
    panel.setAttribute("data-active", "false");
    $("dashboard-event-now").hidden = true;
    $("dashboard-attendance-action").hidden = true;
    $("dashboard-fees-action").hidden = true;
    $("dashboard-event-action").hidden = true;
    panel.removeAttribute("data-event-branch");
    $("dashboard-event-heading").textContent = "Agenda";
    $("dashboard-event-title").textContent = "Caricamento…";
    $("dashboard-event-details").textContent = "Lettura del programma e delle quote.";
    $("dashboard-event-preparation").textContent = "";
    $("dashboard-event-finances").textContent = "";
    try {
      const data = await window.ACCESSO.request("activities");
      if (!data || !Array.isArray(data.events)) throw new Error("Agenda delle attività non valida");
      agenda = data.events;
      renderEvent();
      $("dashboard-event-action").hidden = false;
    } catch (error) {
      pendingFees = null;
      updatePendingSummary();
      panel.hidden = false;
      $("dashboard-branch-agenda").hidden = true;
      $("dashboard-event-title").textContent = "Agenda non disponibile";
      $("dashboard-event-details").textContent = error.message;
      retry.hidden = false;
    }
  }
  window.AREA_DASHBOARD = {
    load() {
      if (started || !window.ACCESSO.verificata()) return;
      started = true;
      personalize();
      $("dashboard-assembly-retry").onclick = assembly;
      $("dashboard-documents-retry").onclick = documents;
      $("dashboard-group-retry").onclick = groupOverview;
      $("dashboard-event-retry").onclick = upcomingEvent;
      assembly();
      documents();
      groupOverview();
      upcomingEvent();
      transfersAlert();
      metrics();
      window.setInterval?.(() => { if (agenda) renderEvent(); }, 30000);
      window.addEventListener?.("focus", () => { if (agenda) renderEvent(); });
    },
  };
})();
