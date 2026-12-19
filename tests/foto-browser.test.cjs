const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { startNasDemo } = require("../tools/nas-demo.cjs");
const chrome = require("./helpers/chrome.cjs");
const browser = require("./helpers/browser.cjs");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test("Foto page follows the albums the admin adds, hides, edits and deletes", { skip: !chrome, timeout: 120000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-foto-browser-"));
  const app = await startNasDemo();
  let page;
  try {
    page = await browser(directory);
    const base = app.origin + "/agesci-canicattini1/";
    const wait = async expression => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (await page.evaluate(expression)) return;
        await delay(25);
      }
      const state = await page.evaluate(`(() => ({
        url: location.href,
        publicStatus: document.getElementById('photo-status')?.textContent,
        adminStatus: document.getElementById('foto-admin-status')?.textContent,
        formStatus: document.getElementById('photo-admin-form-status')?.textContent,
      }))()`);
      throw new Error("Timed out waiting for: " + expression + " · " + JSON.stringify(state));
    };
    const go = async route => {
      await page.send("Page.navigate", { url: base + route });
      await wait("document.readyState === 'complete'");
    };
    const publicPage = async (route = "foto/") => {
      await go(route);
      await wait("document.getElementById('photo-results').getAttribute('aria-busy') === 'false'");
    };
    const adminPage = async () => {
      await go("area-riservata/foto.html");
      await wait("!document.getElementById('foto-admin').hidden && document.getElementById('foto-admin-status').textContent === 'Elenco aggiornato.'");
    };
    const titles = () => page.evaluate("[...document.querySelectorAll('#photo-results .photo-card h3')].map(title => title.textContent)");
    const type = (selector, value) => page.evaluate(`{
      const field = document.querySelector(${JSON.stringify(selector)});
      field.value = ${JSON.stringify(value)};
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    }`);
    const press = selector => page.evaluate(`{
      const control = document.querySelector(${JSON.stringify(selector)});
      if (!control || control.disabled || !control.checkVisibility()) throw new Error('Control unavailable: ' + ${JSON.stringify(selector)});
      control.click();
    }`);
    const search = async text => {
      await type("#photo-search", text);
      return (await titles()).sort();
    };
    const record = title => `[...document.querySelectorAll('#photo-admin-list .photo-admin-record')]
      .find(row => row.querySelector('strong').textContent === ${JSON.stringify(title)})`;
    const adminStatus = text => wait(`document.getElementById('foto-admin-status').textContent === ${JSON.stringify(text)}`);

    await publicPage();
    assert.deepEqual((await titles()).sort(), ["Campo estivo 2025", "Promesse 2026", "VDB 2025"],
      "only the albums with a link are public; the drafts stay hidden");
    assert.match(await page.evaluate("document.getElementById('photo-status').textContent"), /^3 album · 4\.?152 foto$/);
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#photo-results .photo-group h2 > span:first-child')]
      .map(heading => heading.textContent)`), ["L/C · Lupetti e Coccinelle", "E/G · Esploratori e Guide"]);
    const links = await page.evaluate(`[...document.querySelectorAll('#photo-results .photo-card a')].map(link => ({
      href: link.href, target: link.target, rel: link.rel,
    }))`);
    assert.equal(links.length, 3);
    for (const link of links) {
      assert.match(link.href, /^https:\/\/photos\.example\.com\/share\/demo-/);
      assert.equal(link.target, "_blank", "albums open in a new tab");
      assert.equal(link.rel, "noopener noreferrer");
    }
    assert.equal(await page.evaluate("[...document.querySelectorAll('#photo-year option')].map(option => option.value).join()"), ",2026,2025");

    assert.deepEqual(await search("lupetti"), ["Promesse 2026", "VDB 2025"]);
    assert.equal(await page.evaluate("location.search"), "?q=lupetti");
    assert.deepEqual(await search("luglio 2025"), ["Campo estivo 2025", "VDB 2025"]);
    assert.deepEqual(await search("2025-07"), ["Campo estivo 2025", "VDB 2025"]);
    assert.deepEqual(await search("agosto 2025"), ["Campo estivo 2025"]);
    assert.deepEqual(await search("campo estivo"), ["Campo estivo 2025"]);
    assert.deepEqual(await search("08/02/2026"), ["Promesse 2026"]);
    assert.deepEqual(await search("zzz"), []);
    assert.equal(await page.evaluate("document.querySelector('.photo-empty h2').textContent"), "Nessun album corrisponde alla ricerca");
    await press(".photo-empty button");
    assert.equal(await page.evaluate("document.getElementById('photo-search').value + '|' + location.search"), "|");
    assert.equal((await titles()).length, 3);

    await type("#photo-year", "2026");
    assert.deepEqual(await titles(), ["Promesse 2026"]);
    await type("#photo-year", "2025");
    await type("#photo-branch", "E/G");
    assert.deepEqual(await titles(), ["Campo estivo 2025"]);
    assert.equal(await page.evaluate("location.search"), "?branca=eg&anno=2025");
    await press("#photo-clear");
    assert.equal((await titles()).length, 3);

    await press("#photo-view-date");
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#photo-results .photo-group h2 > span:first-child')]
      .map(heading => heading.textContent)`), ["Febbraio 2026", "Luglio 2025"]);
    assert.equal(await page.evaluate("location.search"), "?vista=data");
    await publicPage("foto/?q=campo&vista=data&anno=2025");
    assert.deepEqual(await titles(), ["Campo estivo 2025"]);
    assert.equal(await page.evaluate(`document.getElementById('photo-view-date').getAttribute('aria-pressed') + '|' +
      document.getElementById('photo-search').value + '|' + document.getElementById('photo-year').value`), "true|campo|2025");

    for (const width of [320, 390, 768, 1280]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
      await publicPage();
      assert.equal(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true, "no sideways scrolling at " + width);
    }
    await page.send("Emulation.clearDeviceMetricsOverride");

    await go("area-riservata/");
    await wait("!!window.ACCESSO");
    await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, "23816938")`);
    await adminPage();
    assert.equal(await page.evaluate("document.getElementById('photo-admin-summary').textContent"),
      "11 album · 3 pubblicati · 8 senza link");
    assert.equal(await page.evaluate("document.querySelectorAll('#photo-admin-list .photo-admin-record').length"), 11);
    assert.equal(await page.evaluate(`${record("Veglia 2026")}.dataset.state`), "missing");
    assert.equal(await page.evaluate(`${record("Campo estivo 2025")}.dataset.state`), "published");

    await press("#photo-admin-new");
    assert.equal(await page.evaluate("document.getElementById('photo-admin-published').disabled"), true,
      "nothing to publish without a link");
    await type("#photo-admin-name", "Uscita di prova");
    await type("#photo-admin-url", "https://photos.example.com/share/uscita-prova");
    assert.equal(await page.evaluate("document.getElementById('photo-admin-published').checked"), true,
      "adding a link publishes the album unless it is unticked");
    await type("#photo-admin-branch", "E/G");
    await type("#photo-admin-photos", "42");
    await type("#photo-admin-start", "2026-12-05");
    await press("#photo-admin-save");
    await adminStatus("Album aggiunto.");
    assert.equal(await page.evaluate(`${record("Uscita di prova")}.dataset.state`), "published");
    assert.equal(await page.evaluate("document.getElementById('photo-admin-form').hidden"), true);

    await press("#photo-admin-new");
    await type("#photo-admin-name", "Doppione");
    await type("#photo-admin-url", "https://photos.example.com/share/uscita-prova");
    await press("#photo-admin-save");
    await wait("document.getElementById('photo-admin-form-status').dataset.state === 'error'");
    assert.equal(await page.evaluate("document.getElementById('photo-admin-form-status').textContent"),
      "Questo link è già usato dall'album «Uscita di prova»");
    await press("#photo-admin-cancel");
    assert.equal(await page.evaluate("document.getElementById('photo-admin-form').hidden"), true);

    await publicPage();
    assert.deepEqual((await titles()).sort(), ["Campo estivo 2025", "Promesse 2026", "Uscita di prova", "VDB 2025"],
      "the new album shows without any deploy");
    assert.deepEqual(await search("dicembre 2026"), ["Uscita di prova"]);
    assert.deepEqual(await search("esploratori"), ["Campo estivo 2025", "Uscita di prova"]);

    await adminPage();
    await page.evaluate(`${record("Uscita di prova")}.querySelector('[data-action="toggle"]').click()`);
    await adminStatus("Album nascosto dalla pagina pubblica.");
    assert.equal(await page.evaluate(`${record("Uscita di prova")}.dataset.state`), "hidden");
    await publicPage();
    assert.equal((await titles()).includes("Uscita di prova"), false, "a hidden album leaves the public page");
    await adminPage();
    await page.evaluate(`${record("Uscita di prova")}.querySelector('[data-action="toggle"]').click()`);
    await adminStatus("Album pubblicato.");

    await page.evaluate(`${record("Uscita di prova")}.querySelector('[data-action="edit"]').click()`);
    assert.equal(await page.evaluate("document.getElementById('photo-admin-name').value"), "Uscita di prova");
    await type("#photo-admin-name", "Uscita di reparto");
    await type("#photo-admin-end", "2026-12-06");
    await press("#photo-admin-save");
    await adminStatus("Album salvato.");
    await publicPage();
    assert.deepEqual(await page.evaluate(`[...[...document.querySelectorAll('#photo-results .photo-card')]
      .find(card => card.querySelector('h3').textContent === 'Uscita di reparto').querySelectorAll('.photo-card-meta span')]
      .map(span => span.textContent)`), ["5–6 dicembre 2026", "42 foto"]);

    await adminPage();
    await page.evaluate(`${record("Veglia 2026")}.querySelector('[data-action="url"]').click()`);
    assert.equal(await page.evaluate("document.activeElement.id"), "photo-admin-url");
    await type("#photo-admin-url", "https://photos.example.com/share/veglia");
    await press("#photo-admin-save");
    await adminStatus("Album salvato.");
    assert.equal(await page.evaluate(`${record("Veglia 2026")}.dataset.state`), "published");
    await publicPage();
    assert.equal((await titles()).includes("Veglia 2026"), true, "a draft goes live as soon as it gets a link");

    await adminPage();
    await page.evaluate("window.confirm = () => true");
    await page.evaluate(`${record("Uscita di reparto")}.querySelector('[data-action="delete"]').click()`);
    await adminStatus("Album eliminato.");
    await page.evaluate(`${record("Veglia 2026")}.querySelector('[data-action="delete"]').click()`);
    await wait("!" + record("Veglia 2026"));
    await publicPage();
    assert.deepEqual((await titles()).sort(), ["Campo estivo 2025", "Promesse 2026", "VDB 2025"]);

    assert.deepEqual(page.errors, [], "no uncaught script errors");
  } finally {
    if (page) await page.stop();
    await app.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
