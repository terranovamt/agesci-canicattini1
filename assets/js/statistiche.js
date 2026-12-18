(function () {
  if (!window.ACCESSO.verificata()) {
    location.replace("./");
    return;
  }
  const $ = (id) => document.getElementById(id);
  if (!window.LIVE?.nas) {
    $("statistics-status").textContent = "Statistiche disponibili sul NAS";
    return;
  }
  if (!window.NAS?.user?.admin) {
    $("statistics-status").textContent = "Statistiche riservate all’amministratore.";
    return;
  }
  const labels = {
    home: "Home",
    assemblea: "Presentazione",
    "assemblea-documenti": "Documenti assemblea",
    documenti: "Archivio documenti",
    "gestione-documenti": "Gestione PDF",
    peg: "PEG",
    area: "Area riservata",
    regia: "Regia",
    setup: "Setup",
    guida: "Guida",
    statistiche: "Statistiche",
    server: "Server",
  };
  const kinds = {
    offline: "Browser offline",
    "network-error": "Richiesta non riuscita",
    "http-error": "Errore HTTP",
    "resource-error": "Risorsa non caricata",
    "js-error": "Errore JavaScript",
    "stream-reconnect": "Diretta in riconnessione",
    "server-error": "Errore server",
  };
  // Live values describe "now" and are cleared on failure; daily aggregates stay visible but marked stale.
  const liveCounters = [
    "stats-online",
    "stats-site-tabs",
    "stats-site-visible",
    "stats-presentation",
    "stats-streams",
    "stats-latency",
    "stats-api-errors",
    "stats-limited",
  ];
  const dayCounters = ["stats-visits", "stats-views", "stats-people", "stats-live-unique", "stats-errors"];
  const NBSP = "\u00a0";
  const MISSING = "n.d.";
  const FAILED = "—";
  const formats = {
    count: (value) => Math.round(value).toLocaleString("it-IT"),
    ms: (value) => Math.round(value).toLocaleString("it-IT") + NBSP + "ms",
    percent: (value) => value.toLocaleString("it-IT", { maximumFractionDigits: 1 }) + "%",
  };
  const format = (value, kind = "count") => (Number.isFinite(value) ? formats[kind](value) : MISSING);
  const romeTime = { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Rome" };
  const time = (value) => new Date(value).toLocaleTimeString("it-IT", romeTime);
  const date = (value) =>
    new Date(value).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" });
  const dateTime = (value) => date(value) + " " + time(value);
  const isoDay = (day, year = false) =>
    typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
      ? day.slice(8, 10) + "/" + day.slice(5, 7) + (year ? "/" + day.slice(0, 4) : "")
      : "n.d.";
  const plural = (value, one, many) => format(value) + " " + (value === 1 ? one : many);
  function setValue(id, value, kind = "count") {
    const element = $(id);
    element.textContent = format(value, kind);
    element.dataset.state = Number.isFinite(value) ? "measured" : "missing";
    if (Number.isFinite(value)) element.removeAttribute?.("title");
    else element.setAttribute("title", "Dato non disponibile per questo periodo");
  }
  function setFailed(id) {
    const element = $(id);
    element.textContent = FAILED;
    element.dataset.state = "error";
    element.setAttribute("title", "Dato non aggiornato: lettura delle statistiche non riuscita");
  }
  function setStale(id) {
    const element = $(id);
    if (element.dataset.state !== "measured" && element.dataset.state !== "stale") return setFailed(id);
    element.dataset.state = "stale";
    element.setAttribute("title", "Ultimo valore ricevuto, non aggiornato");
  }
  const chartNamespace = "http://www.w3.org/2000/svg";
  const performanceSeries = [
    { key: "online", id: "online", name: "Persone collegate al sito", color: "online", kind: "count" },
    { key: "p95Ms", id: "latency", name: "Tempo di risposta API p95", color: "latency", kind: "ms" },
    { key: "cpuPercent", id: "cpu", name: "Utilizzo CPU del NAS", color: "cpu", kind: "percent" },
    { key: "memoryPercent", id: "ram", name: "Utilizzo RAM del NAS", color: "ram", kind: "percent" },
  ];
  const historySeries = [
    { key: "visits", name: "Visite sito", color: "visits", kind: "count", fill: true },
    { key: "views", name: "Pagine viste", color: "views", kind: "count", axis: "right" },
    { key: "people", name: "Persone uniche", color: "connections", kind: "count" },
  ];
  const DEFAULT_HISTORY_SPAN = 30;
  const MIN_HISTORY_SPAN = 3;
  // span = days shown, end = newest days skipped; both change freely with wheel, pinch, drag and keys.
  let historyView = { span: DEFAULT_HISTORY_SPAN, end: 0 };
  let historyPlot = null;
  let checkedRelease = "";
  let checkingRelease = false;
  let dailySignature = null;
  let dailyHistory = [];
  let performanceSignature = null;
  let performanceHistory = [];
  let lastSuccess = null;
  let failed = false;
  const unavailable = () => (failed ? "Dati non disponibili" : "In attesa dei dati");
  const chart = $("stats-history-chart");
  const chartElement = (name, attributes = {}) => {
    const element = document.createElementNS(chartNamespace, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  };
  // Integer-only steps for counts and ms keep tick labels unique; percentages use divisors of 100.
  function axis(maximum, kind, maxTicks) {
    const target = Math.max(kind === "percent" ? 10 : 1, maximum);
    const steps =
      kind === "percent"
        ? [1, 2, 5, 10, 20, 25, 50, 100]
        : Array.from({ length: 30 }, (_, index) => [1, 2, 5][index % 3] * 10 ** Math.floor(index / 3));
    const step = steps.find((value) => Math.ceil(target / value - 1e-9) <= maxTicks) || steps.at(-1);
    const top = Math.min(kind === "percent" ? 100 : Infinity, Math.ceil(target / step - 1e-9) * step);
    const ticks = [];
    for (let value = top; value >= 0; value -= step) ticks.push(Math.round(value * 10) / 10);
    return { top, ticks };
  }
  function chartWidth(target, fallback) {
    const measured = Math.round(target.getBoundingClientRect?.().width || target.clientWidth || 0);
    return measured >= 200 ? measured : fallback;
  }
  function drawChart(target, rows, seriesList, options) {
    const width = chartWidth(target, options.width);
    const height = options.height(width);
    target.setAttribute("viewBox", "0 0 " + width + " " + height);
    target.replaceChildren();
    for (const key of ["latest", "peak", "points", "lastX", "lastY"]) delete target.dataset[key];
    const title = chartElement("title");
    title.textContent = options.title;
    target.append(title);
    const description = chartElement("desc");
    description.textContent = options.description + (options.axes
      ? " Asse sinistro: visite e persone uniche. Asse destro: pagine viste. Scale indipendenti, entrambe da zero; le altezze delle serie su assi diversi non sono confrontabili direttamente."
      : "");
    target.append(description);
    const values = seriesList.flatMap((series) => rows.map((row) => row?.[series.key]).filter(Number.isFinite));
    if (!values.length) {
      const empty = chartElement("text", {
        x: width / 2,
        y: height / 2,
        "text-anchor": "middle",
        class: "statistics-chart-empty",
      });
      empty.textContent = options.empty;
      target.append(empty);
      // Long messages would be cut by narrow charts: fall back to a shorter wording that fits.
      const measured = empty.getComputedTextLength?.() || options.empty.length * 7.5;
      if (measured > width - 24 && options.emptyShort) empty.textContent = options.emptyShort;
      return null;
    }
    const kind = seriesList[0].kind;
    const valuesFor = (side) => seriesList
      .filter((series) => (series.axis || "left") === side)
      .flatMap((series) => rows.map((row) => row?.[series.key]).filter(Number.isFinite));
    const scale = axis(Math.max(0, ...valuesFor("left")), kind, options.ticks);
    const rightScale = options.axes ? axis(Math.max(0, ...valuesFor("right")), kind, options.ticks) : null;
    const tickLabels = scale.ticks.map((value) => format(value, kind));
    const rightLabels = rightScale?.ticks.map((value) => format(value, kind));
    const xStart = 14 + Math.max(...tickLabels.map((label) => label.length)) * 7;
    const xEnd = width - 14 - (rightLabels ? Math.max(...rightLabels.map((label) => label.length)) * 7 : 0);
    const yStart = options.axes ? 40 : 14;
    const yEnd = height - 32;
    const x = (index) => (rows.length > 1 ? xStart + ((xEnd - xStart) * index) / (rows.length - 1) : (xStart + xEnd) / 2);
    const y = (value, selectedScale = scale) => yEnd - ((yEnd - yStart) * value) / selectedScale.top;
    scale.ticks.forEach((value, index) => {
      const position = y(value);
      target.append(chartElement("line", { x1: xStart, y1: position, x2: xEnd, y2: position, class: "chart-grid" }));
      const label = chartElement("text", { x: xStart - 7, y: position + 4, "text-anchor": "end", class: "chart-axis-label", "data-axis": "left" });
      label.textContent = tickLabels[index];
      target.append(label);
    });
    if (rightScale) {
      rightScale.ticks.forEach((value, index) => {
        const label = chartElement("text", {
          x: xEnd + 7, y: y(value, rightScale) + 4, "text-anchor": "start",
          class: "chart-axis-label", "data-axis": "right",
        });
        label.textContent = rightLabels[index];
        target.append(label);
      });
      for (const [side, text] of Object.entries(options.axes)) {
        const label = chartElement("text", {
          x: side === "left" ? 7 : width - 7, y: 16,
          "text-anchor": side === "left" ? "start" : "end", class: "chart-axis-title",
        });
        label.textContent = text;
        target.append(label);
      }
    }
    options.onLayout?.({ xStart, xEnd, width });
    let positions = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])];
    if (options.xTicks === "auto" && rows.length > 2) {
      const count = Math.max(2, Math.floor((xEnd - xStart) / 80) + 1);
      const step = Math.max(1, Math.ceil((rows.length - 1) / (count - 1)));
      positions = [];
      for (let index = 0; index < rows.length - 1; index += step) positions.push(index);
      if (positions.length > 1 && rows.length - 1 - positions.at(-1) < step * 0.85) positions.pop();
      positions.push(rows.length - 1);
    }
    let previous = "";
    for (const position of positions) {
      const text = options.xLabel(rows[position]);
      if (!text || text === previous) continue;
      previous = text;
      const label = chartElement("text", {
        x: x(position),
        y: height - 10,
        "text-anchor": position === 0 ? "start" : position === rows.length - 1 ? "end" : "middle",
        class: "chart-axis-label",
      });
      label.textContent = text;
      target.append(label);
    }
    const showValues = Boolean(options.valueLabel) && rows.length <= 21 &&
      (xEnd - xStart) / Math.max(1, rows.length - 1) >= 34;
    const summaries = [];
    for (const series of seriesList) {
      const seriesY = (value) => y(value, series.axis === "right" && rightScale ? rightScale : scale);
      const segments = [];
      let segment = [];
      rows.forEach((row, index) => {
        const value = row?.[series.key];
        if (Number.isFinite(value)) segment.push({ index, value, row });
        else if (segment.length) segments.push(segment), (segment = []);
      });
      if (segment.length) segments.push(segment);
      for (const points of segments) {
        const path = points
          .map((point, index) => (index ? "L" : "M") + x(point.index).toFixed(1) + "," + seriesY(point.value).toFixed(1))
          .join(" ");
        if (series.fill && points.length > 1) {
          const area =
            path + " L" + x(points.at(-1).index).toFixed(1) + "," + yEnd + " L" + x(points[0].index).toFixed(1) + "," + yEnd + " Z";
          target.append(chartElement("path", { d: area, class: "chart-area chart-" + series.color + "-area" }));
        }
        target.append(chartElement("path", { d: path, class: "chart-series chart-" + series.color }));
        for (const point of points) {
          const text = options.pointLabel(point.row) + ": " + series.name + " " + format(point.value, series.kind);
          const circle = chartElement("circle", {
            cx: x(point.index),
            cy: seriesY(point.value),
            r: rows.length < 32 ? 3.5 : options.interactive ? 4 : 2,
            class: "chart-point chart-" + series.color,
            tabindex: options.interactive && rows.length <= options.maxPoints ? 0 : -1,
            "aria-label": text,
          });
          if (options.interactive) {
            circle.setAttribute("role", "button");
            circle.dataset.day = point.row.day;
            circle.dataset.series = series.key;
            circle.dataset.value = String(point.value);
          }
          const tooltip = chartElement("title");
          tooltip.textContent = text;
          circle.append(tooltip);
          target.append(circle);
          if (showValues && series.key === options.valueLabel) {
            const value = chartElement("text", {
              x: x(point.index), y: seriesY(point.value) - 9, "text-anchor": "middle", class: "chart-value-label",
            });
            value.textContent = format(point.value, series.kind);
            target.append(value);
          }
        }
      }
      const available = segments.flat();
      if (!available.length) continue;
      const last = available.at(-1);
      const peak = Math.max(...available.map((point) => point.value));
      summaries.push({ series, last, peak, count: available.length, lastX: x(last.index), lastY: seriesY(last.value) });
    }
    description.textContent +=
      " " +
      summaries
        .map(
          (summary) =>
            summary.series.name +
            ": " +
            summary.count +
            " valori su " +
            rows.length +
            ", ultimo " +
            format(summary.last.value, summary.series.kind) +
            " (" +
            options.pointLabel(summary.last.row) +
            "), massimo " +
            format(summary.peak, summary.series.kind) +
            ".",
        )
        .join(" ");
    const single = summaries.length === 1 ? summaries[0] : null;
    if (single) {
      target.dataset.latest = String(single.last.value);
      target.dataset.peak = String(single.peak);
      target.dataset.points = String(single.count);
      target.dataset.lastX = String(single.lastX);
      target.dataset.lastY = String(single.lastY);
    }
    return single;
  }
  const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
  const historySpan = (length = dailyHistory.length) =>
    length ? clamp(historyView.span, Math.min(MIN_HISTORY_SPAN, length), length) : 0;
  function renderHistory(data) {
    const span = historySpan(data.length);
    historyView.end = clamp(historyView.end, 0, Math.max(0, data.length - span));
    const selected = data.slice(historyView.end, historyView.end + span).reverse();
    $("stats-history-description").textContent =
      "Persone uniche, visite e pagine viste sull’intero sito · " +
      (selected.length ? plural(selected.length, "giorno visualizzato", "giorni visualizzati") : "nessun giorno") +
      ", un valore al giorno (ora italiana). Asse sinistro: visite e persone uniche; asse destro: pagine viste (scala separata).";
    drawChart(chart, selected, historySeries, {
      width: 720,
      height: (width) => (width < 520 ? 230 : 280),
      ticks: 4,
      axes: { left: "Visite / persone uniche", right: "Pagine viste" },
      maxPoints: 31,
      interactive: true,
      xTicks: "auto",
      valueLabel: "visits",
      onLayout: (layout) => (historyPlot = layout),
      title: "Andamento giornaliero: visite, pagine viste e persone uniche sull’intero sito",
      empty: lastSuccess !== null ? "Nessun dato giornaliero" : unavailable(),
      xLabel: (day) => isoDay(day?.day),
      pointLabel: (day) => isoDay(day?.day, true),
      description: "Intervallo di " + selected.length + " giorni; i giorni non raccolti restano vuoti e non valgono zero.",
    });
    $("stats-history-note").textContent = selected.some((day) => day.people === null)
      ? "Il conteggio delle persone uniche parte dall’attivazione; i giorni precedenti sono indicati come non raccolti."
      : "Ogni browser conta una volta al giorno: più schede o pagine dello stesso browser non aumentano le persone uniche.";
    $("stats-history-window").textContent = selected.length
      ? `Dal ${isoDay(selected[0].day, true)} al ${isoDay(selected.at(-1).day, true)} · ${plural(selected.length, "giorno", "giorni")}` +
        (historyView.end ? ` · ${plural(historyView.end, "giorno più recente", "giorni più recenti")} fuori vista` : "")
      : "Nessun giorno disponibile.";
    const thumb = $("stats-history-thumb");
    thumb.style.left = data.length ? ((data.length - historyView.end - span) / data.length) * 100 + "%" : "0%";
    thumb.style.width = data.length ? Math.max(2, (span / data.length) * 100) + "%" : "100%";
    const body = $("stats-days");
    body.replaceChildren();
    for (const day of selected.slice().reverse()) {
      const row = document.createElement("tr");
      for (const value of [
        isoDay(day.day, true),
        Number.isFinite(day.people) ? format(day.people) : "Non raccolto",
        Number.isFinite(day.visits) ? format(day.visits) : "Non raccolto",
        Number.isFinite(day.views) ? format(day.views) : "Non raccolto",
        Number.isFinite(day.liveUnique) ? format(day.liveUnique) : "Non raccolto",
      ]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      body.append(row);
    }
  }
  function renderActions(actions) {
    const body = $("stats-actions");
    body.replaceChildren();
    if (!actions.length) {
      $("stats-actions-note").textContent = "Nessuna azione registrata finora: i conteggi compaiono man mano che si usa l’area riservata.";
      return;
    }
    $("stats-actions-note").textContent = "Solo conteggi anonimi per giorno, senza nomi, dati dei soci o contenuti. Tra parentesi gli ultimi 7 giorni.";
    for (const action of actions.slice(0, 12)) {
      const item = document.createElement("div");
      item.className = "statistics-page-bar";
      const heading = document.createElement("div");
      heading.className = "statistics-page-bar-heading";
      const name = document.createElement("span");
      name.textContent = action.action.replace(".", " · ").replace(/-/g, " ");
      const value = document.createElement("strong");
      value.textContent = format(action.month) + " (" + format(action.week) + ")";
      heading.append(name, value);
      const track = document.createElement("div");
      track.className = "statistics-page-bar-track";
      const bar = document.createElement("span");
      bar.style.width = Math.max(2, Math.min(100, (action.month / Math.max(1, actions[0].month)) * 100)) + "%";
      track.append(bar);
      item.append(heading, track);
      body.append(item);
    }
  }
  function renderDistribution(pages, pageViews) {
    const body = $("stats-pages");
    body.replaceChildren();
    const total = pages.reduce((sum, page) => sum + (Number.isFinite(page.views) ? page.views : 0), 0);
    const lead = pages.slice(0, 2).reduce((sum, page) => sum + page.views, 0);
    $("stats-distribution-title").textContent = total
      ? labels[pages[0]?.page] && pages[1]
        ? labels[pages[0].page] + " e " + labels[pages[1].page] + " raccolgono il " + Math.round((lead / total) * 100) + "% delle pagine viste."
        : "Le pagine più viste oggi."
      : Number.isFinite(pageViews)
        ? "Nessuna pagina vista oggi."
        : "Distribuzione non disponibile.";
    $("stats-distribution-total").textContent = Number.isFinite(pageViews)
      ? plural(pageViews, "pagina vista", "pagine viste") + " oggi · le visite contano browser, non pagine."
      : "Totale pagine viste non disponibile.";
    for (const page of pages.slice(0, 5)) {
      const item = document.createElement("div");
      item.className = "statistics-page-bar";
      const heading = document.createElement("div");
      heading.className = "statistics-page-bar-heading";
      const name = document.createElement("span");
      name.textContent = labels[page.page] || page.page;
      const value = document.createElement("strong");
      value.textContent = format(page.views);
      heading.append(name, value);
      const track = document.createElement("div");
      track.className = "statistics-page-bar-track";
      const bar = document.createElement("span");
      bar.style.width = Math.max(0, Math.min(100, (page.views / Math.max(1, pages[0].views)) * 100)) + "%";
      track.append(bar);
      item.append(heading, track);
      body.append(item);
    }
  }
  function renderPerformance(history) {
    const data = Array.isArray(history) ? history : [];
    performanceHistory = data;
    const signature = data
      .map((sample) => (sample ? [sample.sampledAt, ...performanceSeries.map((series) => sample[series.key])].join(":") : ""))
      .join("|");
    if (signature === performanceSignature) return;
    performanceSignature = signature;
    const windowSize = data.length || 60;
    const counts = [];
    for (const series of performanceSeries) {
      const summary = drawChart($("stats-hour-" + series.id), data, [series], {
        width: 340,
        height: () => 180,
        ticks: 3,
        maxPoints: 60,
        title: series.name + " nell’ultima ora",
        empty: data.length ? "Nessun campione in questa finestra" : unavailable(),
        emptyShort: data.length ? "Nessun campione" : unavailable(),
        xLabel: (sample) => (Number.isFinite(sample?.sampledAt) ? time(sample.sampledAt) : ""),
        pointLabel: (sample) => (Number.isFinite(sample?.sampledAt) ? dateTime(sample.sampledAt) : "orario non disponibile"),
        description: "Un campione al minuto; i minuti senza campione restano vuoti e non valgono zero.",
      });
      const current = $("stats-hour-" + series.id + "-current");
      const sample = $("stats-hour-" + series.id + "-sample");
      counts.push(summary ? summary.count : 0);
      if (summary) {
        current.textContent = format(summary.last.value, series.kind);
        current.dataset.state = "measured";
        $("stats-hour-" + series.id + "-peak").textContent = "Picco 60 min: " + format(summary.peak, series.kind);
        sample.textContent =
          "Ultimo campione " +
          (Number.isFinite(summary.last.row.sampledAt) ? time(summary.last.row.sampledAt) : "n.d.") +
          " · " +
          summary.count +
          "/" +
          windowSize +
          " minuti con dati";
      } else {
        current.textContent = data.length ? MISSING : failed ? FAILED : "-";
        current.dataset.state = data.length ? "missing" : failed ? "error" : "pending";
        $("stats-hour-" + series.id + "-peak").textContent = data.length || failed ? "Nessun campione" : "-";
        sample.textContent = data.length
          ? "0/" + windowSize + " minuti con dati: misura non rilevata in questa finestra"
          : unavailable();
      }
    }
    $("stats-hour-note").textContent = data.length
      ? "Campioni per serie su " +
        windowSize +
        " minuti: " +
        performanceSeries.map((series, index) => series.name.replace(/ del NAS| al sito/, "") + " " + counts[index]).join(", ") +
        ". I minuti senza campione restano vuoti; uno zero nel grafico è un valore misurato."
      : failed
        ? "Campioni dell’ultima ora non disponibili."
        : "";
  }
  function rows(id, values, empty = "Nessun dato registrato") {
    const body = $(id);
    body.replaceChildren();
    for (const cells of values.length ? values : [[empty]]) {
      const row = document.createElement("tr");
      for (const value of cells) {
        const cell = document.createElement("td");
        cell.textContent = String(value);
        row.append(cell);
      }
      body.append(row);
    }
  }
  function renderEvents(values) {
    const list = $("stats-events");
    list.replaceChildren();
    for (const event of values) {
      const item = document.createElement("li");
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      const badge = document.createElement("span");
      badge.className = "metrics-event-badge" + (event.status >= 500 ? " is-error" : "");
      badge.textContent = event.status >= 500 ? "Server" : event.status ? "HTTP " + event.status : "Avviso";
      const label = document.createElement("span");
      label.className = "metrics-event-title";
      label.textContent = kinds[event.kind] || event.kind;
      const timestamp = document.createElement("time");
      timestamp.dateTime = new Date(event.time).toISOString();
      timestamp.textContent = dateTime(event.time);
      summary.append(badge, label, timestamp);
      const description = document.createElement("p");
      description.className = "metrics-event-detail";
      description.textContent =
        "Pagina: " +
        (labels[event.page] || event.page) +
        (event.status ? " · risposta HTTP " + event.status : "") +
        ". Per tutela della privacy non vengono registrati URL completi, messaggi browser o contenuti personali.";
      details.append(summary, description);
      item.append(details);
      list.append(item);
    }
  }
  const audit = window.AUDIT_MODEL;
  const auditFilter = { query: "", person: "", area: "", day: "", types: [], hideViews: false };
  const AUDIT_PAGE = 60;
  const auditIcons = { create: "+", update: "✎", delete: "−", view: "◉" };
  let auditItems = [];
  let auditLimit = AUDIT_PAGE;
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const without = (key) => auditItems.filter((item) => audit.matches(item, { ...auditFilter, [key]: key === "types" ? [] : "" }));
  function weekdayLabel(day) {
    const today = audit.romeDay(Date.now());
    if (day === today) return "Oggi";
    if (day === audit.romeDay(Date.now() - 86400000)) return "Ieri";
    const [year, month, number] = day.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, number, 12)).toLocaleDateString("it-IT", {
      weekday: "long", day: "numeric", month: "long", timeZone: "UTC",
    });
  }
  function stackedBar(counts, total, maximum) {
    const track = node("div", "audit-stack");
    track.style.width = Math.max(4, (total / Math.max(1, maximum)) * 100) + "%";
    for (const type of audit.TYPE_ORDER) {
      if (!counts[type]) continue;
      const segment = node("span");
      segment.dataset.tone = type;
      segment.style.flexGrow = String(counts[type]);
      segment.setAttribute("title", `${audit.TYPES[type].label}: ${counts[type]}`);
      track.append(segment);
    }
    return track;
  }
  function countsText(counts) {
    return audit.TYPE_ORDER.filter((type) => counts[type])
      .map((type) => `${format(counts[type])} ${audit.TYPES[type].label.toLocaleLowerCase("it-IT")}`).join(" · ");
  }
  function renderGroups(id, groups, key) {
    const maximum = Math.max(1, ...groups.map((group) => group.total));
    const rows = groups.slice(0, 8).map((group) => {
      const button = node("button", "audit-group");
      button.type = "button";
      const selected = auditFilter[key] === group.key;
      button.setAttribute("aria-pressed", String(selected));
      const heading = node("span", "audit-group-heading");
      const name = node("strong", "", key === "area" ? audit.AREAS[group.key] || group.key : group.key);
      heading.append(name, node("span", "audit-group-total", format(group.total)));
      const meta = node("span", "audit-group-meta", countsText(group.counts));
      button.append(heading, stackedBar(group.counts, group.total, maximum), meta);
      if (key === "person" && group.areas.size) {
        const chips = node("span", "audit-chips");
        [...group.areas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
          .forEach(([area, count]) => chips.append(node("span", "audit-chip", `${audit.AREAS[area]} ${count}`)));
        button.append(chips);
      }
      button.addEventListener("click", () => {
        auditFilter[key] = selected ? "" : group.key;
        auditLimit = AUDIT_PAGE;
        renderAudit();
      });
      return button;
    });
    $(id).replaceChildren(...(rows.length ? rows : [node("p", "metrics-status", "Nessuna operazione con questi filtri.")]));
  }
  function renderTimeline() {
    const target = $("stats-audit-timeline");
    const width = chartWidth(target, 720);
    const height = 120;
    const days = audit.timeline(without("day"), 30);
    const maximum = Math.max(1, ...days.map((day) => day.total));
    target.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const elements = [];
    const left = 4, right = width - 4, top = 8, bottom = height - 24;
    const slot = (right - left) / days.length;
    days.forEach((day, index) => {
      const x = left + index * slot;
      const barWidth = Math.max(2, slot * 0.72);
      let y = bottom;
      for (const type of audit.TYPE_ORDER.slice().reverse()) {
        if (!day.counts[type]) continue;
        const h = ((bottom - top) * day.counts[type]) / maximum;
        y -= h;
        elements.push(chartElement("rect", {
          x: x + (slot - barWidth) / 2, y, width: barWidth, height: Math.max(1, h), rx: 2,
          class: "audit-bar", "data-tone": type,
        }));
      }
      const description = `${isoDay(day.day, true)}: ${plural(day.total, "operazione", "operazioni")}` +
        (day.total ? " · " + countsText(day.counts) : "");
      const hit = chartElement("rect", {
        x, y: top, width: slot, height: bottom - top + 4, class: "audit-bar-hit", tabindex: 0, role: "button",
        "aria-pressed": String(auditFilter.day === day.day), "aria-label": description,
      });
      if (auditFilter.day === day.day) hit.setAttribute("data-selected", "true");
      const tooltip = chartElement("title");
      tooltip.textContent = description;
      hit.append(tooltip);
      const toggle = () => {
        auditFilter.day = auditFilter.day === day.day ? "" : day.day;
        auditLimit = AUDIT_PAGE;
        renderAudit();
      };
      hit.addEventListener("click", toggle);
      hit.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        toggle();
      });
      elements.push(hit);
    });
    for (const index of [...new Set([0, Math.floor(days.length / 2), days.length - 1])]) {
      const label = chartElement("text", {
        x: left + index * slot + slot / 2, y: height - 6,
        "text-anchor": index === 0 ? "start" : index === days.length - 1 ? "end" : "middle", class: "audit-axis",
      });
      if (index === 0) label.setAttribute("x", left);
      if (index === days.length - 1) label.setAttribute("x", right);
      label.textContent = isoDay(days[index].day);
      elements.push(label);
    }
    target.replaceChildren(...elements);
    $("stats-audit-day").textContent = auditFilter.day
      ? `Solo ${weekdayLabel(auditFilter.day).toLocaleLowerCase("it-IT")} · clicca di nuovo la barra per tornare ai 30 giorni.`
      : "Clicca una barra per vedere un solo giorno.";
  }
  function changeList(entry) {
    const details = entry.details || {};
    const changes = Array.isArray(details.changes) ? details.changes : [];
    const fields = Array.isArray(details.changedFields) ? details.changedFields : [];
    if (!changes.length && !fields.length) return null;
    const box = node("details", "audit-changes");
    box.append(node("summary", "", changes.length ? `${plural(changes.length, "modifica", "modifiche")} nel dettaglio` :
      "Campi: " + fields.map((field) => audit.FIELDS[field] || field).join(", ")));
    if (changes.length) {
      const list = node("ul");
      for (const change of changes) {
        const item = node("li");
        item.append(node("strong", "", (audit.FIELDS[change.field] || change.field) + ": "),
          node("span", "audit-before", String(change.before ?? "—")), node("span", "audit-arrow", " → "),
          node("span", "audit-after", String(change.after ?? "—")));
        list.append(item);
      }
      if (details.truncated) list.append(node("li", "metrics-status", "Altre modifiche non mostrate."));
      box.append(list);
    }
    return box;
  }
  function feedRow(row) {
    const first = row.items[0];
    const item = node("li", "audit-entry");
    item.dataset.tone = row.type;
    item.append(node("span", "audit-icon", auditIcons[row.type]));
    const body = node("div", "audit-entry-body");
    const line = node("p", "audit-entry-line");
    const verb = audit.TYPES[row.type].verb.toLocaleLowerCase("it-IT");
    const what = row.items.length > 1
      ? `${row.items.length} pagine: ` + [...new Set(row.items.map((entry) => entry.subject))].slice(0, 5).join(", ")
      : first.subject;
    line.append(node("strong", "", first.actor), document.createTextNode?.(` ${verb} `) || node("span", "", ` ${verb} `),
      node("span", "audit-subject", what));
    const meta = node("p", "audit-entry-meta");
    const area = node("span", "audit-chip", audit.AREAS[first.area]);
    area.dataset.area = first.area;
    const stamp = node("time", "", row.items.length > 1 ? `${time(row.items.at(-1).time)}–${time(first.time)}` : time(first.time));
    stamp.dateTime = new Date(first.time).toISOString();
    meta.append(area, stamp);
    body.append(line, meta);
    const changes = changeList(first.entry);
    if (changes) body.append(changes);
    item.append(body);
    return item;
  }
  function renderAudit() {
    const filtered = auditItems.filter((item) => audit.matches(item, auditFilter));
    const summary = audit.summary(filtered);
    $("stats-audit-total").textContent = format(summary.total);
    $("stats-audit-changes").textContent = format(summary.changes);
    $("stats-audit-people").textContent = format(summary.people);
    $("stats-audit-top-area").textContent = summary.topArea ? audit.AREAS[summary.topArea.key] : "—";
    const active = Boolean(auditFilter.query || auditFilter.person || auditFilter.area || auditFilter.day ||
      auditFilter.types.length || auditFilter.hideViews);
    $("stats-audit-status").textContent = !auditItems.length
      ? "Nessuna operazione registrata negli ultimi 30 giorni."
      : active
        ? `${format(filtered.length)} operazioni su ${format(auditItems.length)} corrispondono ai filtri.`
        : `${format(auditItems.length)} operazioni degli ultimi 30 giorni · più recenti in alto.`;
    $("stats-audit-clear").hidden = !active;
    $("stats-audit-person").value = auditFilter.person;
    $("stats-audit-area").value = auditFilter.area;
    const typeBase = without("types");
    $("stats-audit-types").replaceChildren(...audit.TYPE_ORDER.map((type) => {
      const button = node("button", "audit-type");
      button.type = "button";
      button.dataset.tone = type;
      button.setAttribute("aria-pressed", String(auditFilter.types.includes(type)));
      button.append(node("span", "audit-icon", auditIcons[type]), node("span", "", audit.TYPES[type].label),
        node("strong", "", format(typeBase.filter((item) => item.type === type).length)));
      button.addEventListener("click", () => {
        auditFilter.types = auditFilter.types.includes(type)
          ? auditFilter.types.filter((value) => value !== type) : [...auditFilter.types, type];
        auditLimit = AUDIT_PAGE;
        renderAudit();
      });
      return button;
    }));
    renderTimeline();
    renderGroups("stats-audit-by-person", audit.countBy(without("person"), "person"), "person");
    renderGroups("stats-audit-by-area", audit.countBy(without("area"), "area"), "area");
    const rows = audit.feed(filtered);
    const elements = [];
    let day = "";
    for (const row of rows.slice(0, auditLimit)) {
      if (row.day !== day) {
        day = row.day;
        elements.push(node("li", "audit-day", weekdayLabel(day)));
      }
      elements.push(feedRow(row));
    }
    if (!elements.length && auditItems.length) elements.push(node("li", "audit-empty", "Nessuna operazione con questi filtri."));
    $("stats-audit-list").replaceChildren(...elements);
    $("stats-audit-more").hidden = rows.length <= auditLimit;
  }
  function fillSelect(id, values, label, labels = {}) {
    const select = $(id);
    const current = select.value || "";
    const options = [Object.assign(node("option", "", label), { value: "" }),
      ...values.map((value) => Object.assign(node("option", "", labels[value] || value), { value }))];
    select.replaceChildren(...options);
    select.value = values.includes(current) ? current : "";
  }
  async function loadAudit() {
    const status = $("stats-audit-status");
    const button = $("stats-audit-reload");
    button.disabled = true;
    status.textContent = "Caricamento delle operazioni…";
    try {
      if (!audit) throw new Error("modello del registro non caricato");
      const result = await window.ACCESSO.request("audit");
      if (!Array.isArray(result?.entries)) throw new Error("Risposta del registro non valida.");
      auditItems = audit.normalize(result.entries).sort((a, b) => b.time - a.time);
      const people = [...new Set(auditItems.map((item) => item.person))].sort((a, b) => a.localeCompare(b, "it"));
      const areas = Object.keys(audit.AREAS).filter((key) => auditItems.some((item) => item.area === key));
      fillSelect("stats-audit-person", people, "Tutte le persone");
      fillSelect("stats-audit-area", areas, "Tutte le aree", audit.AREAS);
      if (!people.includes(auditFilter.person)) auditFilter.person = "";
      if (!areas.includes(auditFilter.area)) auditFilter.area = "";
      auditLimit = AUDIT_PAGE;
      renderAudit();
    } catch (error) {
      status.textContent = "Registro non disponibile: " + error.message;
    } finally {
      button.disabled = false;
    }
  }
  $("stats-audit-search").addEventListener("input", (event) => {
    auditFilter.query = String(event.target?.value || "").trim();
    auditLimit = AUDIT_PAGE;
    renderAudit();
  });
  $("stats-audit-person").addEventListener("change", (event) => {
    auditFilter.person = event.target?.value || "";
    renderAudit();
  });
  $("stats-audit-area").addEventListener("change", (event) => {
    auditFilter.area = event.target?.value || "";
    renderAudit();
  });
  $("stats-audit-views").addEventListener("change", (event) => {
    auditFilter.hideViews = !event.target?.checked;
    renderAudit();
  });
  $("stats-audit-more").addEventListener("click", () => {
    auditLimit += AUDIT_PAGE;
    renderAudit();
  });
  $("stats-audit-clear").addEventListener("click", () => {
    Object.assign(auditFilter, { query: "", person: "", area: "", day: "", types: [], hideViews: false });
    $("stats-audit-search").value = "";
    $("stats-audit-person").value = "";
    $("stats-audit-area").value = "";
    $("stats-audit-views").checked = true;
    renderAudit();
  });
  function setReleaseCheck(enabled, reason) {
    const button = $("stats-release-check");
    const note = $("stats-release-check-reason");
    button.disabled = !enabled;
    note.hidden = enabled;
    note.textContent = enabled ? "" : reason;
  }
  async function checkRelease(revision) {
    if (checkingRelease) return;
    checkingRelease = true;
    const status = $("stats-release-status");
    const latestVersion = $("stats-release-latest");
    const latestLink = $("stats-release-latest-commit");
    const latestMessage = $("stats-release-latest-message");
    $("stats-release-check").disabled = true;
    latestVersion.hidden = true;
    status.textContent = "Confronto con l’ultimo commit del branch NAS…";
    try {
      const response = await fetch("https://api.github.com/repos/terranovamt/agesci-canicattini1/commits/NAS", {
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!response.ok) throw new Error("GitHub ha risposto con HTTP " + response.status);
      const latest = await response.json();
      if (typeof latest.sha !== "string" || !/^[a-f0-9]{40}$/i.test(latest.sha))
        throw new Error("Versione del branch NAS non valida");
      latestLink.textContent = latest.sha.slice(0, 12);
      latestLink.href = "https://github.com/terranovamt/agesci-canicattini1/commit/" + latest.sha;
      latestLink.title = latest.sha;
      const message = latest.commit?.message;
      latestMessage.textContent = " · " +
        (typeof message === "string" && message.trim() ? message.trim() : "Messaggio non disponibile.");
      latestVersion.hidden = false;
      status.textContent =
        revision.toLowerCase() === latest.sha.toLowerCase()
          ? "Il NAS è all’ultimo commit del branch NAS."
          : "È disponibile un aggiornamento rispetto al branch NAS.";
      status.textContent += " Verificato alle " + time(Date.now()) + ".";
    } catch (error) {
      status.textContent = "Confronto con GitHub non riuscito: " + error.message + ". La versione del NAS resta quella indicata sopra.";
      latestVersion.hidden = true;
    } finally {
      checkingRelease = false;
      $("stats-release-check").disabled = !checkedRelease;
    }
  }
  function renderRelease(release) {
    const releaseLink = $("stats-release-commit");
    const revision = $("stats-release-revision");
    if (typeof release === "string" && /^[a-f0-9]{40}$/i.test(release)) {
      releaseLink.hidden = false;
      revision.hidden = true;
      releaseLink.textContent = release.slice(0, 12);
      releaseLink.title = release;
      releaseLink.href = "https://github.com/terranovamt/agesci-canicattini1/commit/" + release;
      releaseLink.target = "_blank";
      releaseLink.rel = "noopener";
      $("stats-release-branch").textContent = "Branch NAS · revisione completa " + release;
      setReleaseCheck(!checkingRelease, "");
      if (checkedRelease !== release) {
        checkedRelease = release;
        checkRelease(release);
      }
      return;
    }
    checkedRelease = "";
    releaseLink.hidden = true;
    revision.hidden = false;
    $("stats-release-branch").textContent = "Branch NAS";
    $("stats-release-latest").hidden = true;
    if (typeof release === "string" && release) {
      revision.textContent = "«" + release + "» · versione locale";
      $("stats-release-status").textContent =
        "Versione locale non confrontabile con il branch NAS: la revisione non è un commit Git completo.";
    } else {
      revision.textContent = "non comunicato dal server";
      $("stats-release-status").textContent = "Il server non ha indicato la versione deployata.";
    }
    setReleaseCheck(false, "Verifica disattivata: serve l’hash completo (40 caratteri) del commit deployato.");
  }
  $("stats-release-check").addEventListener("click", () => {
    if (checkedRelease) checkRelease(checkedRelease);
  });
  let historyFrame = false;
  function scheduleHistory() {
    if (historyFrame) return;
    historyFrame = true;
    const run = () => {
      historyFrame = false;
      renderHistory(dailyHistory);
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(run);
    else run();
  }
  function setHistoryWindow(span, start) {
    const length = dailyHistory.length;
    if (!length) return;
    const nextSpan = clamp(Math.round(span), Math.min(MIN_HISTORY_SPAN, length), length);
    const nextStart = clamp(Math.round(start), 0, length - nextSpan);
    const end = length - nextSpan - nextStart;
    if (nextSpan === historySpan() && end === historyView.end && historyView.span <= length) return;
    historyView = { span: nextSpan, end };
    scheduleHistory();
  }
  const historyStart = () => dailyHistory.length - historyView.end - historySpan();
  // Keeps the day under the pointer (fraction of the plot width) still while the window grows or shrinks.
  function zoomHistory(factor, fraction = 0.5, from = { span: historySpan(), start: historyStart() }) {
    const length = dailyHistory.length;
    if (length < 2) return;
    let next = clamp(Math.round(from.span * factor), Math.min(MIN_HISTORY_SPAN, length), length);
    if (next === from.span && factor !== 1) next = clamp(from.span + (factor > 1 ? 1 : -1), Math.min(MIN_HISTORY_SPAN, length), length);
    const anchor = from.start + fraction * (from.span - 1);
    setHistoryWindow(next, anchor - fraction * (next - 1));
  }
  const panHistory = (days) => setHistoryWindow(historySpan(), historyStart() + days);
  const resetHistory = () => {
    historyView = { span: DEFAULT_HISTORY_SPAN, end: 0 };
    scheduleHistory();
  };
  const pointWidth = (span = historySpan()) =>
    historyPlot ? (historyPlot.xEnd - historyPlot.xStart) / Math.max(1, span - 1) : 0;
  function plotFraction(clientX) {
    const box = chart.getBoundingClientRect?.();
    if (!historyPlot || !box?.width) return 0.5;
    const x = ((clientX - (box.left || 0)) * historyPlot.width) / box.width;
    return clamp((x - historyPlot.xStart) / Math.max(1, historyPlot.xEnd - historyPlot.xStart), 0, 1);
  }
  let wheelPan = 0;
  chart.addEventListener("wheel", (event) => {
    if (!dailyHistory.length) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      wheelPan += (event.deltaX * unit) / Math.max(4, pointWidth());
      const days = Math.trunc(wheelPan);
      wheelPan -= days;
      if (days) panHistory(days);
      return;
    }
    zoomHistory(Math.exp(event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0015)), plotFraction(event.clientX));
  }, { passive: false });
  const pointers = new Map();
  let gesture = null;
  let suppressClick = false;
  function beginGesture() {
    const points = [...pointers.values()];
    if (!points.length) return (gesture = null);
    const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    gesture = {
      x, span: historySpan(), start: historyStart(), fraction: plotFraction(x), moved: gesture?.moved || false,
      distance: points.length > 1 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0,
    };
  }
  chart.addEventListener("pointerdown", (event) => {
    if (event.button > 0 || !dailyHistory.length) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    beginGesture();
  });
  chart.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId) || !gesture) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.values()];
    const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    if (points.length > 1 && gesture.distance > 10) {
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      gesture.moved = true;
      const length = dailyHistory.length;
      const next = clamp(Math.round((gesture.span * gesture.distance) / Math.max(1, distance)), Math.min(MIN_HISTORY_SPAN, length), length);
      const anchor = gesture.start + gesture.fraction * (gesture.span - 1);
      setHistoryWindow(next, anchor - plotFraction(x) * (next - 1));
      return;
    }
    const dx = x - gesture.x;
    if (!gesture.moved && Math.abs(dx) < 5) return;
    if (!gesture.moved) chart.setPointerCapture?.(event.pointerId);
    gesture.moved = true;
    chart.dataset.dragging = "true";
    setHistoryWindow(gesture.span, gesture.start - dx / Math.max(4, pointWidth(gesture.span)));
  });
  const endPointer = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (gesture?.moved) suppressClick = true;
    delete chart.dataset.dragging;
    if (pointers.size) beginGesture();
    else gesture = null;
  };
  chart.addEventListener("pointerup", endPointer);
  chart.addEventListener("pointercancel", endPointer);
  chart.addEventListener("dblclick", (event) => {
    event.preventDefault?.();
    resetHistory();
  });
  chart.addEventListener("click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const point = event.target.closest?.(".chart-point[data-day]");
    if (!point || !chart.contains(point)) return;
    const day = dailyHistory.find(item => item.day === point.dataset.day);
    if (!day) return;
    $("stats-history-point").textContent = `${isoDay(day.day, true)} · ` +
      historySeries.map(series => `${series.name}: ${format(day[series.key])}`).join(" · ");
  });
  chart.addEventListener("keydown", (event) => {
    const step = Math.max(1, Math.round(historySpan() / 10));
    const actions = {
      "+": () => zoomHistory(0.8), "=": () => zoomHistory(0.8), "-": () => zoomHistory(1.25), "_": () => zoomHistory(1.25),
      ArrowLeft: () => panHistory(-step), ArrowRight: () => panHistory(step), "0": resetHistory, Home: resetHistory,
    };
    if (actions[event.key]) {
      event.preventDefault();
      return actions[event.key]();
    }
    if (!["Enter", " "].includes(event.key) || !event.target.matches?.(".chart-point[data-day]")) return;
    event.preventDefault();
    event.target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const navigator = $("stats-history-navigator");
  let navigating = false;
  const navigateTo = (event) => {
    const box = navigator.getBoundingClientRect?.();
    if (!box?.width || !dailyHistory.length) return;
    const span = historySpan();
    setHistoryWindow(span, ((event.clientX - (box.left || 0)) / box.width) * dailyHistory.length - span / 2);
  };
  navigator.addEventListener("pointerdown", (event) => {
    navigating = true;
    navigator.setPointerCapture?.(event.pointerId);
    navigateTo(event);
  });
  navigator.addEventListener("pointermove", (event) => navigating && navigateTo(event));
  navigator.addEventListener("pointerup", () => (navigating = false));
  navigator.addEventListener("pointercancel", () => (navigating = false));
  $("stats-audit-reload").addEventListener("click", loadAudit);
  $("statistics-data").hidden = false;
  loadAudit();
  let layoutKey = "";
  const relayout = () => {
    const key = [chart, $("stats-audit-timeline"), ...performanceSeries.map((series) => $("stats-hour-" + series.id))]
      .map((target) => chartWidth(target, 0))
      .join(",");
    if (key === layoutKey) return;
    layoutKey = key;
    renderHistory(dailyHistory);
    if (auditItems.length) renderTimeline();
    performanceSignature = null;
    renderPerformance(performanceHistory);
  };
  if (typeof ResizeObserver === "function") new ResizeObserver(relayout).observe($("statistics-data"));
  else window.addEventListener?.("resize", relayout);
  window.NAS_METRICS.watch({
    render(data) {
      const traffic = data.traffic || {};
      const today = traffic.today || {};
      const api = data.api || {};
      const sampledAt = Number.isFinite(data.sampledAt) ? data.sampledAt : Date.now();
      lastSuccess = sampledAt;
      failed = false;
      $("statistics-data").dataset.state = "fresh";
      $("statistics-status").textContent =
        (data.enabled
          ? "Dati attuali delle " + time(sampledAt) + " (ora italiana) · aggiornamento automatico ogni 5 secondi."
          : "Raccolta dal browser disattivata: presenze e schede non vengono rilevate · dati server delle " +
            time(sampledAt) +
            " (ora italiana).");
      $("statistics-status").className = "metrics-status";
      renderRelease(data.service?.release);
      for (const [id, value] of Object.entries({
        "stats-visits": today.visits,
        "stats-views": today.views,
        "stats-people": today.people,
        "stats-live-unique": today.liveUnique,
        "stats-online": data.enabled ? traffic.people : null,
        "stats-errors": today.errors,
        "stats-site-tabs": data.enabled ? traffic.online : null,
        "stats-site-visible": data.enabled ? traffic.visible : null,
        "stats-presentation": traffic.presentationDevices,
        "stats-api-errors": api.errors5xx,
        "stats-limited": api.limited,
      }))
        setValue(id, value);
      setValue("stats-latency", api.p95Ms, "ms");
      setValue("stats-streams", traffic.liveStreams);
      if (Number.isFinite(traffic.liveStreams) && Number.isFinite(traffic.liveLimit))
        $("stats-streams").textContent = format(traffic.liveStreams) + NBSP + "/" + NBSP + format(traffic.liveLimit);
      if (!Number.isFinite(api.p95Ms) && Number.isFinite(api.sampleCount) && api.sampleCount === 0)
        $("stats-latency").setAttribute("title", "Nessuna richiesta API negli ultimi 5 minuti");
      const totals = traffic.totals || {};
      $("stats-totals").textContent =
        "Dal " +
        isoDay(totals.started, true) +
        " · " +
        plural(totals.visits, "visita", "visite") +
        " al sito · " +
        plural(totals.views, "pagina vista", "pagine viste") +
        ".";
      const nextDaily = Array.isArray(traffic.daily) ? traffic.daily : [];
      const nextSignature = nextDaily.map((day) => [day.day, day.visits, day.views, day.people, day.liveUnique].join(":")).join("|");
      dailyHistory = nextDaily;
      if (nextSignature !== dailySignature) {
        dailySignature = nextSignature;
        renderHistory(nextDaily);
      }
      renderDistribution(Array.isArray(traffic.pages) ? traffic.pages : [], today.views);
      renderActions(Array.isArray(data.actions) ? data.actions : []);
      renderPerformance(data.performance?.hourly);
      const sessions = (Array.isArray(traffic.sessions) ? traffic.sessions : []).map((session) => [
        labels[session.page] || session.page,
        session.visible ? "In primo piano" : "In background",
        Number.isFinite(session.latencyMs) ? formats.ms(session.latencyMs) : MISSING,
        time(session.lastSeen),
      ]);
      rows("stats-sessions", sessions, "Nessuna scheda aperta adesso");
      const eventsList = Array.isArray(data.events) ? data.events : [];
      const events = $("stats-events");
      if (!events.dataset.signature || events.dataset.signature !== JSON.stringify(eventsList)) {
        events.dataset.signature = JSON.stringify(eventsList);
        renderEvents(eventsList);
      }
      $("stats-no-events").hidden = false;
      $("stats-no-events").textContent = eventsList.length
        ? plural(eventsList.length, "segnalazione recente", "segnalazioni recenti") + " (più recenti in alto) · apri ogni riga per i dettagli."
        : "Nessuna segnalazione recente.";
    },
    error(message) {
      const failure = message + ". Il problema riguarda la lettura delle statistiche e non indica di per sé un guasto del NAS.";
      failed = true;
      $("statistics-status").className = "metrics-status err";
      for (const id of liveCounters) setFailed(id);
      rows("stats-sessions", [], "Dati non disponibili");
      if (lastSuccess !== null) {
        $("statistics-data").dataset.state = "stale";
        $("statistics-status").textContent =
          failure + " Grafici e totali del giorno restano quelli delle " + time(lastSuccess) + ", non aggiornati.";
        for (const id of dayCounters) setStale(id);
        return;
      }
      $("statistics-data").dataset.state = "error";
      $("statistics-status").textContent = failure + " Nessun dato ricevuto finora.";
      for (const id of dayCounters) setFailed(id);
      $("stats-totals").textContent = "Totali non disponibili.";
      dailySignature = null;
      dailyHistory = [];
      renderHistory([]);
      renderDistribution([], null);
      renderActions([]);
      renderPerformance([]);
      renderEvents([]);
      $("stats-no-events").hidden = false;
      $("stats-no-events").textContent = "Segnalazioni non disponibili.";
    },
  });
})();
