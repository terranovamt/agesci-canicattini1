const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { startNasDev } = require("../tools/nas-dev.cjs");
const chrome = require("./helpers/chrome.cjs");
const browser = require("./helpers/browser.cjs");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test("shared archive lets chiefs download, upload, move, rename and delete with explicit choices", { skip: !chrome, timeout: 60000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-archive-browser-"));
  const filesDir = path.join(directory, "files"), downloads = path.join(directory, "downloads");
  const filename = "Verbale d'assemblea è pronto.pdf", original = "%PDF-1.7\noriginale";
  const copyName = number => filename.replace(/\.pdf$/, "_" + number + ".pdf");
  await fs.mkdir(path.join(filesDir, "Campo", "Foto"), { recursive: true });
  await fs.mkdir(path.join(filesDir, "Destinazione", "Campo"), { recursive: true });
  await fs.mkdir(path.join(filesDir, "Vuota"));
  await fs.mkdir(downloads);
  await fs.writeFile(path.join(filesDir, filename), original);
  await fs.writeFile(path.join(filesDir, copyName(1)), "prima copia");
  await fs.writeFile(path.join(filesDir, "Campo", "Foto", "prova.txt"), "contenuto cartella");
  await fs.writeFile(path.join(filesDir, "Destinazione", filename), "altro originale");
  await fs.writeFile(path.join(filesDir, "Destinazione", "Campo", "altro.txt"), "da conservare");
  const app = await startNasDev({ basePath: "/agesci-canicattini1", censusCodes: "7654321", filesDir });
  let page;
  try {
    page = await browser(path.join(directory, "profile"));
    const base = app.origin + "/agesci-canicattini1/area-riservata/";
    const wait = async expression => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (await page.evaluate(expression)) return;
        await delay(25);
      }
      throw new Error("Timed out waiting for: " + expression);
    };
    const click = selector => page.evaluate(`{
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!button?.checkVisibility() || button.disabled) throw new Error('Control unavailable: ' + ${JSON.stringify(selector)});
      button.click();
    }`);
    const rows = "[...document.querySelectorAll('#archive-list .archive-item')]";
    const itemRow = name => `${rows}.find(row => row.querySelector('.archive-name').textContent === ${JSON.stringify(name)})`;
    const ready = () => wait("document.getElementById('archive-list').getAttribute('aria-busy') === 'false'");
    const startMove = async name => {
      await page.evaluate(`${itemRow(name)}.querySelector('button[aria-label^="Sposta "]').click()`);
      await wait("document.getElementById('archive-move-dialog').open && !document.getElementById('archive-move-status').textContent.includes('Caricamento')");
    };
    const rename = async (oldName, newName) => {
      await page.evaluate(`${itemRow(oldName)}.querySelector('button[aria-label^="Rinomina "]').click()`);
      await wait("document.getElementById('archive-rename-dialog').open");
      await page.evaluate(`document.getElementById('archive-rename-name').value = ${JSON.stringify(newName)}`);
      await click("#archive-rename-submit");
    };
    const destination = async name => {
      await page.evaluate(`[...document.querySelectorAll('#archive-move-folders button')].find(button => button.textContent === ${JSON.stringify(name)}).click()`);
      await wait("!document.getElementById('archive-move-submit').disabled");
    };
    const upload = async entries => {
      await page.evaluate(`{
        const transfer = new DataTransfer();
        for (const [name, content] of ${JSON.stringify(entries)}) transfer.items.add(new File([content], name));
        const input = document.getElementById('archive-upload');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }`);
      await wait("document.getElementById('archive-conflict-dialog').open");
    };
    const dialogFits = async () => {
      for (const width of [390, 1280]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
        assert.equal(await page.evaluate(`(() => {
          const dialog = document.querySelector('dialog[open]'), box = dialog.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth &&
            [...dialog.querySelectorAll('button')].filter(button => button.checkVisibility())
              .every(button => button.getBoundingClientRect().right <= box.right);
        })()`), true, "dialog fits " + width + "px");
      }
    };
    await page.send("Page.navigate", { url: base });
    await wait("document.readyState === 'complete' && !!window.ACCESSO");
    await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321', ${JSON.stringify(app.password)}, 'Canicattini1')`);
    await page.send("Page.navigate", { url: base + "documenti.html" });
    await wait("document.readyState === 'complete' && !!document.querySelector('#archive-list .archive-item')");
    await click('[data-section-target="shared-archive-panel"]');
    await ready();
    assert.equal(await page.evaluate("!!document.querySelector('#archive-list button.danger')"), true, "chiefs can delete");
    await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
    assert.equal(await page.evaluate(`${itemRow(filename)}.querySelector('a[download]').download`), filename);
    await page.evaluate(`${itemRow(filename)}.querySelector('a[download]').click()`);
    let downloaded = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      if ((await fs.readdir(downloads)).includes(filename)) { downloaded = true; break; }
      await delay(25);
    }
    assert.equal(downloaded, true, "Scarica saves a real file");
    assert.equal(await fs.readFile(path.join(downloads, filename), "utf8"), original);
    assert.equal(await page.evaluate("location.href"), base + "documenti.html");

    await upload([[filename, "%PDF-1.7\ncopia"]]);
    await dialogFits();
    assert.equal(await page.evaluate("document.getElementById('archive-conflict-replace').hidden"), false);
    await click("#archive-conflict-both");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, copyName(2)), "utf8"), "%PDF-1.7\ncopia");
    assert.equal(await fs.readFile(path.join(filesDir, filename), "utf8"), original);
    assert.match(await page.evaluate("document.getElementById('archive-status').textContent"), /_2\.pdf/);
    await upload([[filename, "%PDF-1.7\nsostituito"]]);
    await click("#archive-conflict-replace");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, filename), "utf8"), "%PDF-1.7\nsostituito");
    await upload([[filename, "da saltare"], ["Nuovo.txt", "nuovo"]]);
    await click("#archive-conflict-cancel");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "Nuovo.txt"), "utf8"), "nuovo");
    assert.equal(await fs.readFile(path.join(filesDir, filename), "utf8"), "%PDF-1.7\nsostituito");
    assert.match(await page.evaluate("document.getElementById('archive-status').textContent"), /1 file saltato/);

    await startMove(filename);
    await dialogFits();
    assert.equal(await page.evaluate("document.getElementById('archive-move-submit').disabled"), true);
    await destination("Destinazione");
    await click("#archive-move-submit");
    await wait("document.getElementById('archive-conflict-dialog').open");
    await click("#archive-conflict-both");
    await ready();
    assert.equal((await fs.readdir(filesDir)).includes(filename), false);
    assert.equal(await fs.readFile(path.join(filesDir, "Destinazione", copyName(1)), "utf8"), "%PDF-1.7\nsostituito");
    assert.equal(await fs.readFile(path.join(filesDir, "Destinazione", filename), "utf8"), "altro originale");

    await startMove("Campo");
    assert.equal(await page.evaluate("[...document.querySelectorAll('#archive-move-folders button')].some(button => button.textContent === 'Campo')"), false);
    await destination("Destinazione");
    await click("#archive-move-submit");
    await wait("document.getElementById('archive-conflict-dialog').open");
    assert.equal(await page.evaluate("document.getElementById('archive-conflict-replace').hidden"), true);
    await click("#archive-conflict-both");
    await ready();
    assert.equal((await fs.readdir(filesDir)).includes("Campo"), false);
    assert.equal(await fs.readFile(path.join(filesDir, "Destinazione", "Campo_1", "Foto", "prova.txt"), "utf8"), "contenuto cartella");
    assert.equal(await fs.readFile(path.join(filesDir, "Destinazione", "Campo", "altro.txt"), "utf8"), "da conservare");

    await page.evaluate(`{
      const original = window.fetch;
      window.fetch = (url, options) => {
        if (url.includes('/api/files?')) { window.fetch = original; return Promise.reject(new Error('Offline simulato')); }
        return original(url, options);
      };
    }`);
    await startMove("Nuovo.txt");
    assert.equal(await page.evaluate("document.getElementById('archive-move-submit').disabled"), true);
    assert.match(await page.evaluate("document.getElementById('archive-move-status').textContent"), /Offline simulato/);
    await click("#archive-move-retry");
    await wait("document.getElementById('archive-move-retry').hidden && !!document.querySelector('#archive-move-folders button')");
    await click("#archive-move-cancel");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "Nuovo.txt"), "utf8"), "nuovo");

    await page.evaluate(`{
      document.getElementById('archive-query').value = 'prova.txt';
      document.getElementById('archive-search').requestSubmit();
    }`);
    await ready();
    await startMove("prova.txt");
    await click("#archive-move-breadcrumb button");
    await wait("!document.getElementById('archive-move-submit').disabled");
    await click("#archive-move-submit");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "prova.txt"), "utf8"), "contenuto cartella");
    assert.equal(await page.evaluate(`${rows}.length`), 1, "search refreshes after moving");
    await rename("prova.txt", "Documento.txt");
    await ready();
    assert.equal(await page.evaluate(`${rows}.length`), 0, "search refreshes after renaming");
    assert.equal(await fs.readFile(path.join(filesDir, "Documento.txt"), "utf8"), "contenuto cartella");
    await click("#archive-breadcrumb button");
    await ready();

    await page.evaluate(`${itemRow("Nuovo.txt")}.querySelector('button[aria-label^="Rinomina "]').click()`);
    await wait("document.getElementById('archive-rename-dialog').open");
    await dialogFits();
    assert.deepEqual(await page.evaluate(`(() => {
      const input = document.getElementById('archive-rename-name');
      return [input.selectionStart, input.selectionEnd];
    })()`), [0, 5], "rename selects only the basename");
    await page.evaluate("document.getElementById('archive-rename-name').value = ''");
    await click("#archive-rename-submit");
    assert.equal(await page.evaluate("document.getElementById('archive-rename-dialog').open"), true);
    await click("#archive-rename-cancel");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "Nuovo.txt"), "utf8"), "nuovo");
    await rename("Nuovo.txt", "Documento.txt");
    await wait("document.getElementById('archive-conflict-dialog').open");
    await click("#archive-conflict-both");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "Documento_1.txt"), "utf8"), "nuovo");
    await rename("Documento_1.txt", "Documento.txt");
    await wait("document.getElementById('archive-conflict-dialog').open");
    await click("#archive-conflict-replace");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "Documento.txt"), "utf8"), "nuovo");
    await rename("Destinazione", "Archivio 2026");
    await ready();
    assert.equal(await fs.readFile(path.join(filesDir, "Archivio 2026", "Campo", "altro.txt"), "utf8"), "da conservare");

    await page.evaluate("window.confirm = text => { window.deleteConfirmation = text; return false; }");
    await page.evaluate(`${itemRow("Documento.txt")}.querySelector('button.danger').click()`);
    assert.equal(await fs.readFile(path.join(filesDir, "Documento.txt"), "utf8"), "nuovo");
    assert.match(await page.evaluate("window.deleteConfirmation"), /anche su OneDrive/);
    await page.evaluate("window.confirm = () => true");
    for (const name of ["Documento.txt", "Vuota"]) {
      await page.evaluate(`${itemRow(name)}.querySelector('button.danger').click()`);
      await ready();
      assert.equal((await fs.readdir(filesDir)).includes(name), false);
    }
    await page.evaluate(`${itemRow("Archivio 2026")}.querySelector('button.danger').click()`);
    await ready();
    assert.match(await page.evaluate("document.getElementById('archive-status').textContent"), /Non eliminato:.*non è vuota/);
    assert.equal(await fs.readFile(path.join(filesDir, "Archivio 2026", "Campo", "altro.txt"), "utf8"), "da conservare");
    assert.deepEqual(page.errors, []);
  } finally {
    if (page) await page.stop();
    await app.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
