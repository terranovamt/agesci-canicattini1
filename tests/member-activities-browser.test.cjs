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
          <p id="member-outstanding"></p>
          <button id="member-dues" hidden><strong id="member-dues-amount"></strong></button>
          <section id="member-attendance" class="member-content-card member-attendance-card">
            <h3>Attività recenti</h3>
            <ul id="member-attendance-summary" class="member-attendance-summary"></ul>
            <ul id="member-activities-kind-legend" class="member-activities-legend"></ul>
            <div class="member-activities-status-legend">
              <span><i class="member-activities-state member-activities-state-present"></i>Presente</span>
              <span><i class="member-activities-state member-activities-state-absent"></i>Assente</span>
              <span><i class="member-activities-state member-activities-state-pending"></i>Da registrare</span>
            </div>
            <div id="member-attendance-detail" class="member-activities-detail" aria-live="polite">
              Tocca un quadratino per vedere data e dettagli.
            </div>
            <p id="member-activities-grid-empty" hidden></p>
            <div id="member-attendance-grid" class="member-activities-grid"></div>
          </section>
          <section id="member-activities" class="member-content-card">
            <h3 id="member-activities-summary">Storico attività</h3>
            <p id="member-activities-status"></p><button id="member-activities-retry" hidden></button>
            <div id="member-history-toolbar" hidden>
              <p id="member-history-count"></p>
              <label><input id="member-activities-all" type="checkbox">Anche attività da registrare</label>
              <label><input id="member-activities-dues" type="checkbox">Solo quote da ricevere</label>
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
              document.documentElement.dataset.theme = "light";
              const days = [...$("member-attendance-grid").children];
              check(days.length === 7, "each event day renders separately");
              check(days.every(day => day.tagName === "BUTTON" && day.type === "button" && !day.textContent.trim()),
                "grid buttons have no visible text");
              check(days.filter(day => day.getAttribute("aria-label").startsWith("sabato 10 ottobre 2026:")).length === 2,
                "overlapping events remain separate");
              check(days[0].getAttribute("aria-label") === "lunedì 12 ottobre 2026: Uscita, presente",
                "newest day has a complete accessible label and branch type");
              check(days.some(day => day.getAttribute("aria-label").includes(": Caccia, da registrare")) &&
                days.some(day => day.getAttribute("aria-label").includes(": Route, giustificato")),
                "legacy activity kinds map to branch-specific labels");
              check($("member-attendance-summary").textContent === "2Presenze2Assenze1Da registrare",
                "summary counts events rather than expanded days");
              const gridStyle = getComputedStyle($("member-attendance-grid"));
              const dayStyle = getComputedStyle(days[0]);
              const absentStyle = getComputedStyle(days.find(day => day.dataset.status === "assente"));
              const pendingStyle = getComputedStyle(days.find(day => day.dataset.status === "da registrare"));
              const absentRule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
                .find(rule => rule.selectorText === '.member-activities-day[data-status="assente"]');
              const markerStyles = { presentColor: dayStyle.backgroundColor,
                absentBorder: absentRule?.style.border, absentFill: absentStyle.backgroundColor,
                pendingBorder: pendingStyle.borderWidth, pendingStyle: pendingStyle.borderStyle };
              check(gridStyle.display === "flex" && gridStyle.flexWrap === "wrap" && gridStyle.columnGap === "6px",
                "grid uses wrapping flex layout and six pixel gaps");
              check(dayStyle.width === "34px" && dayStyle.height === "34px" && dayStyle.borderRadius === "8px",
                "day markers have the requested compact dimensions");
              check(dayStyle.backgroundColor === "rgb(194, 65, 12)" &&
                absentRule?.style.border.startsWith("2.5px") && absentStyle.backgroundColor === "rgba(0, 0, 0, 0)" &&
                pendingStyle.borderWidth === "2px" && pendingStyle.borderStyle === "dashed",
                "kind color and attendance status determine the marker fill: " + JSON.stringify(markerStyles));
              days[0].click();
              check(days[0].getAttribute("aria-pressed") === "true" &&
                $("member-attendance-detail").textContent.includes("giorno 3 di 3") &&
                $("member-attendance-detail").textContent.includes("Quota 10.00") &&
                $("member-attendance-detail").textContent.includes("Versato 4.00"),
                "selected multi-day marker announces date, day number and amounts");
              days[0].click();
              check(days[0].getAttribute("aria-pressed") === "false" &&
                $("member-attendance-detail").textContent.trim() === "Tocca un quadratino per vedere data e dettagli.",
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
