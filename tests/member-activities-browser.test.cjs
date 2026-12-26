const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const chrome = require("./helpers/chrome.cjs");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("member activity grid shows event days, states and multi-day history accessibly",
  { skip: !chrome, timeout: 60000 }, () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "member-activities-grid-"));
    try {
      const events = [
        { id: 1, title: "Uscita confermata", date: "2026-10-10", endDate: "2026-10-12",
          branch: "E/G", kind: "uscita", status: "presente", due: true, feeCents: 1000, paidCents: 400 },
        { id: 2, title: "Uscita assente", date: "2026-10-10", endDate: "2026-10-10",
          branch: "E/G", kind: "uscita", status: "assente", due: false, feeCents: 1000, paidCents: 0 },
        { id: 3, title: "Messa senza quota", date: "2026-08-10", endDate: "2026-08-10",
          branch: "E/G", kind: "messa", status: "presente", due: false, feeCents: 0, paidCents: 0 },
        { id: 4, title: "Caccia storica", date: "2026-07-10", endDate: "2026-07-10",
          branch: "L/C", kind: "caccia", status: "", due: false, feeCents: 0, paidCents: 0 },
        { id: 5, title: "Route storica", date: "2026-06-10", endDate: "2026-06-10",
          branch: "R/S", kind: "route", status: "giustificato", due: false, feeCents: 0, paidCents: 0 },
      ];
      const html = `<!doctype html>
        <html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <style>${read("assets/css/theme.css")}\n${read("assets/css/soci.css")}</style></head>
        <body><div id="member-dialog" class="members-dialog">
          <ul id="member-glance">
            <li><button class="member-chip" type="button">Censimento attivo</button></li>
            <li><button class="member-chip" data-warn="yes" type="button">Contatto mancante</button></li>
          </ul>
          <p id="member-outstanding"></p>
          <button id="member-dues" hidden><strong id="member-dues-amount"></strong></button>
          <section id="member-attendance" class="member-content-card member-attendance-card">
            <div class="member-attendance-heading">
              <h3 id="member-attendance-heading">Attività recenti</h3>
              <details class="member-activities-legend-disclosure">
                <summary aria-label="Legenda attività e presenze"><span aria-hidden="true">i</span></summary>
                <div class="member-activities-legends">
                  <div class="member-activities-legend-group"><h4>Attività</h4>
                    <ul id="member-activities-kind-legend" class="member-activities-legend"></ul>
                  </div>
                  <div class="member-activities-legend-group"><h4>Presenza</h4>
                    <div class="member-activities-status-legend">
                      <span><i class="member-activities-state member-activities-state-present"></i>Presente</span>
                      <span><i class="member-activities-state member-activities-state-absent"></i>Assente</span>
                      <span><i class="member-activities-state member-activities-state-pending"></i>Da registrare</span>
                    </div>
                  </div>
                </div>
              </details>
            </div>
            <ul id="member-attendance-summary" class="member-attendance-summary"></ul>
            <p id="member-activities-grid-empty" hidden></p>
            <div id="member-attendance-grid" class="member-activities-grid"></div>
            <div id="member-attendance-detail" class="member-activities-detail" aria-live="polite">
              Tocca per i dettagli.
            </div>
          </section>
          <section id="member-activities" class="member-activities member-content-card">
            <h3 id="member-activities-summary">Storico attività</h3>
            <p id="member-activities-status"></p><button id="member-activities-retry" hidden></button>
            <div id="member-history-toolbar" hidden>
              <p id="member-history-count"></p>
              <div class="member-activity-filters">
                <label class="members-check"><input id="member-activities-all" type="checkbox">Anche attività da registrare</label>
                <label class="members-check member-history-dues"><input id="member-activities-dues" type="checkbox">Solo quote da ricevere</label>
              </div>
            </div>
            <ol id="member-activities-list"></ol>
          </section></div>
          <script>
            window.SOCI_MODEL = { isAdult: () => false };
            window.ACTIVITIES_MODEL = { money: cents => (cents / 100).toFixed(2),
              clock: () => ({ date: "2026-10-13", time: "12:00" }) };
            window.ACCESSO = { request: async () => ({ events: ${JSON.stringify(events)} }) };
          </script>
          <script>${read("assets/js/member-activities.js")}</script>
          <script>
            window.result = (async () => {
              const $ = id => document.getElementById(id);
              const check = (condition, message) => { if (!condition) throw new Error(message); };
              await window.MEMBER_ACTIVITIES.load({ id: 7, branch: "E/G" });
              document.documentElement.dataset.theme = "dark";
              const dialogStyle = getComputedStyle($("member-dialog"));
              const attendanceStyle = getComputedStyle($("member-attendance"));
              const summaryColors = [...$("member-attendance-summary").children]
                .map(item => getComputedStyle(item).backgroundColor);
              const infoButton = $("member-attendance").querySelector(".member-activities-legend-disclosure > summary");
              const infoButtonStyle = getComputedStyle(infoButton);
              const infoMark = infoButton.querySelector("span");
              const infoMarkStyle = getComputedStyle(infoMark);
              const glance = $("member-glance"), glanceStyle = getComputedStyle(glance);
              const glanceBoxes = [...glance.children].map(item => item.getBoundingClientRect());
              const filters = document.querySelector(".member-activity-filters");
              const filterBoxes = [...filters.children].map(item => item.getBoundingClientRect());
              const regularChipStyle = getComputedStyle(document.querySelector(".member-chip:not([data-warn])"));
              const warningChipStyle = getComputedStyle(document.querySelector(".member-chip[data-warn]"));
              check(dialogStyle.colorScheme === "light" && dialogStyle.color === "rgb(33, 22, 56)" &&
                attendanceStyle.backgroundColor === "rgb(246, 243, 249)" &&
                attendanceStyle.color === "rgb(33, 22, 56)" &&
                summaryColors.length === 3 && summaryColors.every(color => color === "rgb(241, 234, 250)") &&
                regularChipStyle.backgroundColor === "rgb(247, 243, 250)" &&
                warningChipStyle.backgroundColor === "rgb(251, 238, 243)",
                "member dialog stays light, counts share one muted color, and profile chips stay understated");
              check(glanceStyle.display === "grid" && glanceBoxes.length === 2 &&
                Math.abs(glanceBoxes[0].top - glanceBoxes[1].top) < 0.5 &&
                !$("member-attendance").querySelector(".member-activities-legend-disclosure").open,
                "profile chips share one compact row and the legend starts collapsed");
              check(getComputedStyle(filters).display === "grid" && filterBoxes.length === 2 &&
                Math.abs(filterBoxes[0].top - filterBoxes[1].top) < 0.5 &&
                Math.max(...filterBoxes.map(box => box.height)) <= 56,
                "history filters stay side by side in a compact, touch-friendly row");
              check(infoButtonStyle.width === "44px" && infoButtonStyle.height === "44px" &&
                infoMarkStyle.width === "28px" && infoMarkStyle.height === "28px" &&
                infoMarkStyle.backgroundColor === "rgb(241, 234, 250)" &&
                infoMarkStyle.color === "rgb(70, 38, 120)",
                "the legend info mark is subtle while its touch target stays accessible");
              const infoDetails = $("member-attendance").querySelector(".member-activities-legend-disclosure");
              const beforeInfo = $("member-attendance-grid").getBoundingClientRect().top;
              infoDetails.querySelector("summary").click();
              check(infoDetails.open &&
                $("member-attendance-grid").getBoundingClientRect().top === beforeInfo,
                "the title info opens its legend without moving the grid");
              infoDetails.querySelector("summary").click();
              document.documentElement.dataset.theme = "light";
              const days = [...$("member-attendance-grid").children];
              check(days.length === 7, "each event day renders separately");
              check(days.every(day => day.tagName === "BUTTON" && day.type === "button" &&
                day.textContent.trim() === (day.classList.contains("has-outstanding-fee") ? "€" : "")),
                "only days with an outstanding fee show the euro marker");
              const dueDays = days.filter(day => day.classList.contains("has-outstanding-fee"));
              check(dueDays.length === 3 && dueDays.every(day =>
                day.getAttribute("aria-label").endsWith(", quota da ricevere")),
                "each day of an event with an unpaid fee is marked and announced accessibly");
              check(days.filter(day => day.getAttribute("aria-label").startsWith("sabato 10 ottobre 2026:")).length === 2,
                "overlapping events remain separate");
              check(days[0].getAttribute("aria-label") ===
                "lunedì 12 ottobre 2026: Uscita, presente, quota da ricevere",
                "newest day has a complete accessible label, branch type and outstanding fee");
              check(days.some(day => day.getAttribute("aria-label").includes(": Caccia, da registrare")) &&
                days.some(day => day.getAttribute("aria-label").includes(": Route, giustificato")),
                "legacy activity kinds map to branch-specific labels");
              check($("member-attendance-summary").textContent === "2Presenze2Assenze1Da registrare",
                "summary counts events rather than expanded days");
              const gridStyle = getComputedStyle($("member-attendance-grid"));
              const dayStyle = getComputedStyle(days[0]);
              const feeMarkerStyle = getComputedStyle(dueDays[0].querySelector(".member-activities-day-fee"));
              const absentStyle = getComputedStyle(days.find(day => day.dataset.status === "assente"));
              const pendingStyle = getComputedStyle(days.find(day => day.dataset.status === "da registrare"));
              const absentRule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
                .find(rule => rule.selectorText === '.member-activities-day[data-status="assente"]');
              const kindColors = Object.fromEntries(["riunione", "messa", "uscita"].map(kind => {
                const dot = document.createElement("i");
                dot.className = "member-activities-kind-dot";
                dot.dataset.kind = kind;
                $("member-attendance").append(dot);
                const color = getComputedStyle(dot).backgroundColor;
                dot.remove();
                return [kind, color];
              }));
              const markerStyles = { presentColor: dayStyle.backgroundColor,
                absentBorder: absentRule?.style.border, absentFill: absentStyle.backgroundColor,
                pendingBorder: pendingStyle.borderWidth, pendingStyle: pendingStyle.borderStyle, kindColors };
              check(gridStyle.display === "flex" && gridStyle.flexWrap === "wrap" &&
                gridStyle.columnGap === "4px" && gridStyle.rowGap === "4px",
                "grid has compact, clearly separated markers");
              check(dayStyle.width === "24px" && dayStyle.height === "24px" &&
                dayStyle.width === dayStyle.height && dayStyle.borderRadius === "5px",
                "day markers are compact rounded squares");
              check(feeMarkerStyle.width === "15px" && feeMarkerStyle.height === "15px" &&
                feeMarkerStyle.borderRadius === "50%" &&
                feeMarkerStyle.backgroundColor === "rgb(255, 255, 255)" &&
                feeMarkerStyle.color === "rgb(70, 38, 120)",
                "the unpaid-fee euro remains legible inside each day square");
              check(kindColors.riunione === "rgb(23, 107, 70)" &&
                kindColors.messa === "rgb(253, 197, 0)" &&
                kindColors.uscita === "rgb(176, 42, 31)" &&
                dayStyle.backgroundColor === "rgb(176, 42, 31)" &&
                absentRule?.style.border.startsWith("2px") && absentStyle.backgroundColor === "rgb(255, 255, 255)" &&
                pendingStyle.borderWidth === "2px" && pendingStyle.borderStyle === "dashed",
                "AGESCI event colors and attendance states remain distinct: " + JSON.stringify(markerStyles));
              const gridPosition = () =>
                $("member-attendance-grid").getBoundingClientRect().top + document.documentElement.scrollTop;
              const beforeSelectPosition = gridPosition();
              days[0].click();
              check(gridPosition() === beforeSelectPosition,
                "selecting an activity does not move the marker grid");
              check(days[0].getAttribute("aria-pressed") === "true" &&
                $("member-attendance-detail").textContent.includes("giorno 3 di 3") &&
                $("member-attendance-detail").textContent.includes("Quota 10.00") &&
                $("member-attendance-detail").textContent.includes("Versato 4.00"),
                "selected multi-day marker announces date, day number and amounts");
              days[0].click();
              check(days[0].getAttribute("aria-pressed") === "false" &&
                $("member-attendance-detail").textContent.trim() ===
                  "Tocca per i dettagli.",
                "second click deselects the marker");
              check([...$("member-activities-list").children].some(row =>
                row.textContent.includes("10/10 – 12/10 · 3 giorni")),
                "multi-day event remains one history row");
              $("member-activities-all").click();
              check($("member-activities-list").children.length === 5, "history filter includes absences and pending");
              $("member-activities-dues").click();
              check($("member-activities-list").children.length === 1 &&
                $("member-activities-list").textContent.includes("Da ricevere"),
                "dues filter excludes unpaid absences");
              return true;
            })().then(value => ({ value }), error => ({ failure: error.stack || error.message }));
            window.result.then(result => {
              const output = document.createElement("pre");
              output.id = "member-activities-result";
              output.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(result))));
              document.body.append(output);
            });
          </script>
        </body></html>`;
      const file = path.join(directory, "fixture.html");
      fs.writeFileSync(file, html);
      for (const width of [1366, 390]) {
        const browser = spawnSync(chrome, ["--headless", "--no-sandbox", "--disable-gpu",
          "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check",
          "--user-data-dir=" + path.join(directory, "profile-" + width), "--window-size=" + width + ",844",
          "--virtual-time-budget=3000", "--dump-dom", "file://" + file],
        { encoding: "utf8", timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
        assert.equal(browser.status, 0, browser.stderr);
        const match = /<pre id="member-activities-result">([^<]+)<\/pre>/.exec(browser.stdout);
        assert.ok(match, browser.stdout.slice(-2000));
        const result = JSON.parse(Buffer.from(match[1], "base64").toString());
        assert.equal(result.failure, undefined, JSON.stringify(result));
        assert.equal(result.value, true);
      }
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
