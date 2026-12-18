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
    const openActions = async name => {
      await page.evaluate(`(async () => {
        const trigger = ${itemRow(name)}.querySelector('.document-menu-toggle');
        trigger.scrollIntoView({ block: 'center', behavior: 'instant' });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (!trigger.checkVisibility() || trigger.disabled) throw new Error('Menu unavailable');
        trigger.click();
      })()`);
      await wait(`${itemRow(name)}.querySelector('.document-menu-toggle').getAttribute('aria-expanded') === 'true'`);
    };
    const action = async (name, selector) => {
      await openActions(name);
      await page.evaluate(`{
        const control = ${itemRow(name)}.querySelector(${JSON.stringify(selector)});
        if (!control?.checkVisibility() || control.disabled) throw new Error('Action unavailable');
        control.click();
      }`);
    };
    const key = async value => {
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: value, code: value,
        ...(value === "Enter" ? { text: "\r" } : {}),
        windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[value] });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: value, code: value });
    };
    const startMove = async name => {
      await action(name, 'button[aria-label^="Sposta "]');
      await wait("document.getElementById('archive-move-dialog').open && !document.getElementById('archive-move-status').textContent.includes('Caricamento')");
    };
    const rename = async (oldName, newName) => {
      await action(oldName, 'button[aria-label^="Rinomina "]');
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
    // The section tabs only appear on phones; on wider screens every panel is already visible.
    const showArchive = () => page.evaluate(`{
      const tab = document.querySelector('[data-section-target="shared-archive-panel"]');
      if (tab?.checkVisibility() && tab.getAttribute('aria-pressed') !== 'true') tab.click();
    }`);
    await showArchive();
    await wait("document.getElementById('shared-archive-panel').checkVisibility()");
    await ready();
    assert.equal(await page.evaluate("!!document.querySelector('#archive-list button.danger')"), true, "chiefs can delete");
    await page.evaluate(`{
      document.getElementById('archive-upload').addEventListener('click', event => {
        event.preventDefault(); window.filePickerRequested = true;
      }, { once: true });
      document.getElementById('archive-upload-button').focus();
    }`);
    await key("Enter");
    assert.equal(await page.evaluate("window.filePickerRequested"), true, "the upload icon works with the keyboard; focus: " +
      await page.evaluate("document.activeElement.tagName + '#' + document.activeElement.id"));
    for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1280, 800]]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
      await showArchive();
      assert.equal(await page.evaluate(`${rows}.every(row => {
        const visible = [...row.querySelectorAll('button,a')].filter(control => control.checkVisibility());
        return visible.length === 2 && visible[1].classList.contains('document-menu-toggle') && !visible[1].textContent.trim();
      })`), true, "only the name and dots are visible " + width);
      await openActions(filename);
      assert.deepEqual(await page.evaluate(`(() => {
        const menu = document.querySelector('.document-action-menu:not([hidden])'), rect = menu.getBoundingClientRect();
        return { fits: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
          touch: [...menu.children].every(control => control.getBoundingClientRect().height >= 44 && control.getBoundingClientRect().width >= 44),
          icons: [...menu.children].every(control => !control.textContent.trim() && !!control.querySelector('svg[aria-hidden="true"]') &&
            !!control.getAttribute('aria-label') && control.title === control.getAttribute('aria-label')),
          last: menu.lastElementChild.dataset.documentIcon, focused: document.activeElement.dataset.documentIcon,
          pageFits: document.documentElement.scrollWidth <= innerWidth };
      })()`), { fits: true, touch: true, icons: true, last: "delete", focused: "download", pageFits: true }, width + "px menu");
      if (process.env.ARCHIVE_SCREENSHOTS) {
        await fs.mkdir(process.env.ARCHIVE_SCREENSHOTS, { recursive: true });
        const image = await page.send("Page.captureScreenshot", { format: "png" });
        await fs.writeFile(path.join(process.env.ARCHIVE_SCREENSHOTS, `archive-${width}.png`), Buffer.from(image.data, "base64"));
      }
      await key("End");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "delete");
      await key("Home");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "download");
      await key("ArrowRight");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "edit");
      await key("ArrowLeft");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "download");
      await key("ArrowUp");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "delete");
      await key("ArrowDown");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "download");
      await key("Escape");
      assert.equal(await page.evaluate(`${itemRow(filename)}.querySelector('.document-menu-toggle') === document.activeElement`), true);
      assert.equal(await page.evaluate("!!document.querySelector('.document-action-menu:not([hidden])')"), false);
      await key("ArrowDown");
      assert.equal(await page.evaluate("document.activeElement.dataset.documentIcon"), "download");
      await key("Tab");
      assert.equal(await page.evaluate("!!document.querySelector('.document-action-menu:not([hidden])')"), false);
      assert.equal(await page.evaluate("!!document.activeElement.closest('.document-action-menu')"), false);
      await openActions("Vuota");
      await page.evaluate(`${itemRow("Campo")}.querySelector('.document-menu-toggle').click()`);
      assert.equal(await page.evaluate("document.querySelectorAll('.document-action-menu:not([hidden])').length"), 1);
      await page.evaluate("document.getElementById('archive-status').click()");
      assert.equal(await page.evaluate("!!document.querySelector('.document-action-menu:not([hidden])')"), false);
    }
    await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
    assert.equal(await page.evaluate(`${itemRow(filename)}.querySelector('a[download]').download`), filename);
    await action(filename, "a[download]");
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

    await action("Nuovo.txt", 'button[aria-label^="Rinomina "]');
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
    assert.equal(await page.evaluate(`${itemRow("Nuovo.txt")}.querySelector('.document-menu-toggle') === document.activeElement`), true,
      "cancel returns focus to the menu trigger, not " + await page.evaluate("document.activeElement.tagName + '#' + document.activeElement.id"));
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
    await action("Documento.txt", "button.danger");
    assert.equal(await fs.readFile(path.join(filesDir, "Documento.txt"), "utf8"), "nuovo");
    assert.match(await page.evaluate("window.deleteConfirmation"), /anche su OneDrive/);
    await page.evaluate("window.confirm = () => true");
    for (const name of ["Documento.txt", "Vuota"]) {
      await action(name, "button.danger");
      await ready();
      assert.equal((await fs.readdir(filesDir)).includes(name), false);
    }
    await action("Archivio 2026", "button.danger");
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
