const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { startNasDev } = require("../tools/nas-dev.cjs");
const { renderHtml } = require("../tools/site-layout.cjs");
const {
  findLaDomenicaPrayerLink,
  parseLaDomenicaPrayer,
  parsePage,
  validDate,
} = require("../server/liturgy.cjs");

const page = `<!doctype html><main id="cci_documenti_main_content">
  <span class="cci-data-estesa-liturgia">domenica 13 Dicembre 2026</span>
  <h3 class="cci_content_single_title cci_content_single_title_new">III DOMENICA DI AVVENTO - ANNO B</h3>
  <h3 class="cci_content_single_title">III DOMENICA DI AVVENTO - ANNO B</h3>
  <div class="cci-liturgia-giorno-dettagli-content cci-fontsize-dynamic">
    <h2 class="cci-liturgia-giorno-section-title">Colletta</h2>
    <div class="cci-liturgia-giorno-section-content">
      <p>Prima parte &amp; segno.<br>Seconda riga.</p>
      <script>non visualizzare</script>
    </div>
  </div>
  <div class="cci-liturgia-giorno-dettagli-content cci-fontsize-dynamic">
    <h2 class="cci-liturgia-giorno-section-title">Vangelo</h2>
    <h3 class="cci-liturgia-giorno-section-subtitle">Annuncio della buona notizia.</h3>
    <div class="cci-liturgia-giorno-section-content"><p>Dal Vangelo.<br>Parola del Signore.</p></div>
  </div>
</main><div class="col-md-4 cci-sidebar-container"></div>`;
const christmasMasses = `<!doctype html><main id="cci_documenti_main_content">
  <span class="cci-data-estesa-liturgia">venerdì 25 Dicembre 2026</span>
  <h3 class="cci_content_single_title">NATALE DEL SIGNORE (MESSA NELLA NOTTE) – SOLENNITÀ</h3>
  <h2 class="cci-liturgia-giorno-section-title">Vangelo</h2>
  <div class="cci-liturgia-giorno-section-content"><p>Vangelo della notte.</p></div>
  <h3 class="cci_content_single_title">NATALE DEL SIGNORE (MESSA DEL GIORNO) - SOLENNITÀ</h3>
  <h2 class="cci-liturgia-giorno-section-title">Antifona</h2>
  <div class="cci-liturgia-giorno-section-content"><p>Antifona del giorno.</p></div>
  <h2 class="cci-liturgia-giorno-section-title">Vangelo</h2>
  <h3 class="cci-liturgia-giorno-section-subtitle">Il Verbo si fece carne.</h3>
  <div class="cci-liturgia-giorno-section-content"><p>Vangelo del giorno.</p></div>
</main><div class="col-md-4 cci-sidebar-container"></div>`;
const prayerSource = "https://www.la-domenica.it/iv-domenica-di-avvento-2026/#10618";
const prayerHome = `<a href="/iv-domenica-di-avvento-2026/#10618" title="Preghiera dei fedeli">Preghiera dei fedeli</a>`;
const prayerPage = `<section id="10618"><h2>Preghiera dei fedeli</h2><p>
  C - Introduzione alla preghiera.<br /><br />
  Lettore - Preghiamo insieme:<br />Vieni, Signore Gesù!<br /><br />
  1. Per la Chiesa: annunci il Vangelo.<br /><br />
  C - Accogli la nostra preghiera.<br />A - Amen.
</p></section>`;

test("Messa uses the responsive public-site header", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "messa.html"), "utf8");
  const html = renderHtml(source, "messa.html");
  assert.match(html, /<body class="messa-page">/);
  assert.match(html, /<header class="site-header">/);
  assert.match(html, /id="menu-toggle"/);
  assert.match(html, /id="main-nav"/);
  assert.match(html, /src="assets\/js\/site-menu\.js" defer/);
  assert.doesNotMatch(html, /reserved-page|reserved-header/);
});

test("liturgy dates reject impossible calendar days", () => {
  assert.equal(validDate("20261213"), true);
  assert.equal(validDate("20260229"), false);
  assert.equal(validDate("20240229"), true);
  assert.equal(validDate("20261301"), false);
  assert.equal(validDate("2026-12-13"), false);
});

test("CEI page parser returns safe, readable headings and multiline texts", () => {
  const result = parsePage(page, "20261213");
  assert.equal(result.title, "III DOMENICA DI AVVENTO - ANNO B");
  assert.equal(result.dateLabel, "domenica 13 Dicembre 2026");
  assert.equal(result.sections.length, 2);
  assert.equal(result.sections[0].title, "Colletta");
  assert.equal(result.sections[0].text, "Prima parte & segno.\nSeconda riga.");
  assert.doesNotMatch(result.sections[0].text, /non visualizzare/);
  assert.equal(result.sections[1].subtitle, "Annuncio della buona notizia.");
  assert.equal(result.sections[1].text, "Dal Vangelo.\nParola del Signore.");
});

test("CEI parser selects the Messa del Giorno instead of Christmas night readings", () => {
  const result = parsePage(christmasMasses, "20261225");
  assert.equal(result.title, "NATALE DEL SIGNORE (MESSA DEL GIORNO) - SOLENNITÀ");
  assert.deepEqual(result.sections.map(section => section.text), ["Antifona del giorno.", "Vangelo del giorno."]);
  assert.equal(result.sections[1].subtitle, "Il Verbo si fece carne.");
});

test("La Domenica prayer link is discovered and its linked section is parsed", () => {
  const source = findLaDomenicaPrayerLink(prayerHome);
  assert.equal(source.href, prayerSource);
  assert.equal(
    parseLaDomenicaPrayer(prayerPage, source.href),
    "C - Introduzione alla preghiera.\n\nLettore - Preghiamo insieme:\nVieni, Signore Gesù!\n\n1. Per la Chiesa: annunci il Vangelo.\n\nC - Accogli la nostra preghiera.\nA - Amen.",
  );
  assert.throws(() => findLaDomenicaPrayerLink(
    '<a href="https://example.com/prayer" title="Preghiera dei fedeli">Preghiera</a>',
  ), /non appartiene a La Domenica/);
});

test("daily liturgy is public, validates dates, and caches CEI responses", async () => {
  let fetchCount = 0;
  let prayerFetchCount = 0;
  const app = await startNasDev({
    basePath: "/agesci-canicattini1",
    censusCodes: "7654321",
    liturgyFetch: async url => {
      fetchCount++;
      assert.equal(url, "https://www.chiesacattolica.it/liturgia-del-giorno/?data-liturgia=20261213");
      return new Response(page, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
    prayerFetch: async url => {
      prayerFetchCount++;
      if (url === "https://www.la-domenica.it/") return new Response(prayerHome, { status: 200 });
      assert.equal(url, prayerSource);
      return new Response(prayerPage, { status: 200 });
    },
  });
  let cookie = "";
  const route = app.origin + "/agesci-canicattini1/api/liturgy";
  const request = (date, authenticated = true, options = {}) => fetch(route + "?date=" + date, {
    ...options,
    headers: {
      ...(authenticated ? { Cookie: cookie } : {}),
      ...options.headers,
    },
  });
  try {
    const publicLiturgy = await request("20261213", false);
    assert.equal(publicLiturgy.status, 200);
    assert.equal((await publicLiturgy.json()).title, "III DOMENICA DI AVVENTO - ANNO B");
    assert.equal((await request("20260230", false)).status, 400);
    const login = await fetch(app.origin + "/agesci-canicattini1/api/auth/login", {
      method: "POST",
      headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ code: "23816938", password: app.password }),
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie").split(";")[0];

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await request("20261213");
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.title, "III DOMENICA DI AVVENTO - ANNO B");
      assert.equal(result.sections[0].text, "Prima parte & segno.\nSeconda riga.");
    }
    assert.equal(fetchCount, 1);

    const prayerRoute = app.origin + "/agesci-canicattini1/api/liturgy/prayer";
    const prayerRequest = (date, authenticated = true, options = {}) =>
      fetch(prayerRoute + "?date=" + date, {
        ...options,
        headers: {
          ...(authenticated ? { Cookie: cookie } : {}),
          ...options.headers,
        },
      });
    const publicPrayer = await prayerRequest("20261213", false);
    assert.equal(publicPrayer.status, 200);
    assert.deepEqual(await publicPrayer.json(), {
      date: "20261213",
      text: "C - Introduzione alla preghiera.\n\nLettore - Preghiamo insieme:\nVieni, Signore Gesù!\n\n1. Per la Chiesa: annunci il Vangelo.\n\nC - Accogli la nostra preghiera.\nA - Amen.",
      revision: 0,
      updated: null,
      source: prayerSource,
    });
    assert.equal(prayerFetchCount, 2);
    const weekdayPrayer = await prayerRequest("20261225", false);
    assert.deepEqual(await weekdayPrayer.json(), {
      date: "20261225", text: "", revision: 0, updated: null,
    });
    assert.equal(prayerFetchCount, 2, "a Sunday prayer must not be reused for Christmas");
    assert.equal((await prayerRequest("20261213", false, {
      method: "PUT",
      headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Modifica anonima.", revision: 0 }),
    })).status, 401);
    const firstAccess = await fetch(app.origin + "/agesci-canicattini1/api/auth/login", {
      method: "POST",
      headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ code: "7654321", password: "Canicattini1" }),
    });
    assert.deepEqual(await firstAccess.json(), { mustChange: true });
    const chiefPassword = "Chief-test-password1!";
    const chiefLogin = await fetch(app.origin + "/agesci-canicattini1/api/auth/login", {
      method: "POST",
      headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        code: "7654321", temporary: "Canicattini1",
        password: chiefPassword, confirmation: chiefPassword,
      }),
    });
    assert.equal(chiefLogin.status, 200);
    const chiefCookie = chiefLogin.headers.get("set-cookie").split(";")[0];
    assert.equal((await prayerRequest("20261213", true, {
      method: "PUT",
      headers: {
        Cookie: chiefCookie, Origin: app.origin, "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "Modifica senza branca.", revision: 0 }),
    })).status, 403);
    assert.equal((await prayerRequest("20260230")).status, 400);
    const emptyPrayer = await prayerRequest("20261213");
    assert.equal((await emptyPrayer.json()).text, "C - Introduzione alla preghiera.\n\nLettore - Preghiamo insieme:\nVieni, Signore Gesù!\n\n1. Per la Chiesa: annunci il Vangelo.\n\nC - Accogli la nostra preghiera.\nA - Amen.");
    assert.equal(prayerFetchCount, 2);
    const save = text => prayerRequest("20261213", true, {
      method: "PUT",
      headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ text, revision: 0 }),
    });
    assert.equal((await save("   ")).status, 400);
    const created = await save("Intenzioni per la comunità.");
    assert.equal(created.status, 200);
    assert.equal((await created.json()).revision, 1);
    assert.equal((await save("Testo in conflitto.")).status, 409);

    const update = await prayerRequest("20261213", true, {
      method: "PUT",
      headers: { Origin: app.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Intenzioni aggiornate.", revision: 1 }),
    });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).revision, 2);
    const savedPrayer = await prayerRequest("20261213");
    assert.equal((await savedPrayer.json()).text, "Intenzioni aggiornate.");
    const publicSavedPrayer = await prayerRequest("20261213", false);
    assert.equal((await publicSavedPrayer.json()).text, "Intenzioni aggiornate.");
  } finally {
    await app.stop();
  }
});
