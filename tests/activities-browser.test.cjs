const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { test } = require("node:test");
const { startNasDev } = require("../tools/nas-dev.cjs");
const { startNasDemo } = require("../tools/nas-demo.cjs");
const activitiesModel = require("../assets/js/activities-model.js");
const tournamentModel = require("../assets/js/tournament-model.js");

const chrome = require("./helpers/chrome.cjs");
const browser = require("./helpers/browser.cjs");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test("demo screens expose navigation, individual paths, clear attendance and compact program controls",
  { skip: !chrome, timeout: 120000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-demo-ux-"));
    const app = await startNasDemo();
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      const click = selector => page.evaluate(`{
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element?.checkVisibility()) throw new Error('Control not visible: ' + ${JSON.stringify(selector)});
        element.scrollIntoView({block:'nearest',inline:'nearest'}); element.click();
      }`);
      const shot = async name => {
        if (!process.env.ACTIVITIES_SCREENSHOTS) return;
        await fs.mkdir(process.env.ACTIVITIES_SCREENSHOTS, { recursive: true });
        const { data } = await page.send("Page.captureScreenshot", { format: "png" });
        await fs.writeFile(path.join(process.env.ACTIVITIES_SCREENSHOTS, name + ".png"), Buffer.from(data, "base64"));
      };
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321')`);
      const context = await page.evaluate(`(async () => {
        const data = await ACCESSO.request('activities');
        const meeting = data.events.find(event=>event.kind==='riunione');
        const member = data.members.find(member=>member.id===data.paths[0].personId);
        const specialty = await ACCESSO.request('activities/paths','POST',{branch:'L/C',kind:'specialty',
          personId:member.id,title:'Cuoco',steps:[{title:'Ricetta preparata',done:true}],closed:false});
        const free = await ACCESSO.request('activities/events','POST',{branch:'L/C',kind:'riunione',
          title:'DEMO - Gratis',date:meeting.date,startTime:'07:00',endTime:'10:00',feeCents:0,program:[],tasks:[],
          attendance:[{personId:member.id,status:'presente',due:true,paidCents:0}]});
        return {member,meeting,free,specialty};
      })()`);
      await go("soci.html?member=" + context.member.id + "&section=education");
      await wait("document.getElementById('member-dialog')?.open && !document.getElementById('member-panel-education').hidden");
      const specialtyAward = `#member-paths-list [data-path-id="${context.specialty.id}"] button`;
      await wait(`document.querySelector(${JSON.stringify(specialtyAward)})`);
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(specialtyAward)})?.textContent`), "Assegna specialità");
      await click(specialtyAward);
      await wait("document.getElementById('member-paths-status').textContent === 'Specialità assegnata.'");
      await wait(`ACCESSO.request('members').then(data =>
        data.members.find(member => member.id === ${context.member.id})?.values['L/C'].specialita?.includes('Cuoco'))`);
      await page.evaluate("document.getElementById('member-dialog').close()");
      for (const [label, width, height] of [["telefono",390,844], ["tablet",820,1180],
        ["portatile",1366,768], ["desktop",1920,1080]]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:width < 500 });
        await go("attivita.html");
        await wait("!document.getElementById('activities-app').hidden");
        assert.equal(await page.evaluate("document.getElementById('activities-branch').closest('label').hidden"), true,
          "the L/C chief does not need a branch selector");
        assert.deepEqual(await page.evaluate(`(() => ({
          branch: document.getElementById('reserved-content').dataset.branch,
          label: document.querySelector('.branch-identity-marker').textContent.trim(),
          icon: document.querySelector('.branch-identity-marker img').getAttribute('src').endsWith('branca-lc-cappellino.svg')
        }))()`), { branch: "L/C", label: "Branca L/C", icon: true },
        "the shared content margin identifies the L/C chief's branch");
        assert.equal(await page.evaluate("document.getElementById('activities-search').closest('label').hidden"), false,
          "the 30-member branch exposes search");
        assert.equal(await page.evaluate("document.querySelector('.reserved-brand').getAttribute('aria-label').includes('Home capi')"), true);
        assert.equal(await page.evaluate("document.querySelector('.reserved-links [aria-current=page]').textContent"), "Attività");
        assert.equal(await page.evaluate("!!document.querySelector('#events-list .activity-event-extra, #events-list .activity-participants, .event-help')"), false);
        assert.equal(await page.evaluate(`(() => {
          const free = [...document.querySelectorAll('#events-list article')].find(row=>row.textContent.includes('DEMO - Gratis'));
          return [...free.querySelectorAll('button,a')].some(control=>control.checkVisibility() && control.textContent.trim()==='Quote');
        })()`), false);
        await go("attivita.html?event=" + context.free.id + "&vista=presenze");
        await wait("document.getElementById('event-dialog')?.open");
        assert.deepEqual(await page.evaluate(`(() => ({
          quickButtons: document.querySelectorAll('#event-attendance [data-attendance-action]').length,
          cardAction: document.querySelector('#event-attendance .activity-person').dataset.cardAction,
          cardTabIndex: document.querySelector('#event-attendance .activity-person').tabIndex,
          quoteHidden: document.querySelector('[data-event-view="quote"]').hidden,
          paidEditorHidden: document.querySelector('#event-attendance .activity-paid-label').hidden,
        }))()`), { quickButtons: 0, cardAction: 'cycle', cardTabIndex: 0, quoteHidden: true, paidEditorHidden: true },
        "free activities skip quota entry and make the card itself the attendance action");
        await go("attivita.html?event=" + context.meeting.id + "&vista=presenze");
        await wait("document.getElementById('event-dialog')?.open");
        assert.equal(await page.evaluate("document.getElementById('event-settings').checkVisibility()"), false,
          "activity data appear only in Program");
        assert.equal(await page.evaluate("document.querySelectorAll('#event-attendance .activity-person[data-status=\"\"]').length"), 0,
          "members without a saved status default to absent");
        await page.evaluate(`{
          const row = document.querySelector('#event-attendance .activity-person');
          const paid = row.querySelector('[data-paid]');
          paid.value = '0.00'; paid.dispatchEvent(new Event('input',{bubbles:true}));
          const status = row.querySelector('select');
          status.value = 'assente'; status.dispatchEvent(new Event('change',{bubbles:true}));
        }`);
        const initialAttendance = await page.evaluate(`(() => ({
          fee: ACTIVITIES_MODEL.cents(document.querySelector('#event-form [name=fee]').value),
          status: document.querySelector('#event-attendance select').value,
          paid: ACTIVITIES_MODEL.cents(document.querySelector('#event-attendance [data-paid]').value)
        }))()`);
        assert.deepEqual(await page.evaluate(`(() => {
          const row = document.querySelector('#event-attendance .activity-person');
          return [row.querySelectorAll('[data-attendance-action]').length, row.dataset.cardAction, row.tabIndex];
        })()`), [0, 'cycle', 0]);
        await click('#event-attendance .activity-presence-options > summary');
        assert.equal(await page.evaluate("document.querySelector('#event-attendance .activity-person').dataset.status"), 'assente',
          "secondary attendance controls do not trigger the card cycle");
        await click('#event-attendance .activity-person');
        assert.deepEqual(await page.evaluate(`(() => ({
          status: document.querySelector('#event-attendance .activity-person').dataset.status,
          paid: ACTIVITIES_MODEL.cents(document.querySelector('#event-attendance [data-paid]').value),
          label: document.querySelector('#event-attendance [data-person-status]').textContent
        }))()`), initialAttendance.fee > 0
          ? { status: 'presente', paid: 0, label: 'Presente · quota non inserita' }
          : { status: 'presente', paid: 0, label: '✓ Presente' });
        if (initialAttendance.fee > 0) {
          await click('#event-attendance .activity-person');
          assert.deepEqual(await page.evaluate(`(() => ({
            status: document.querySelector('#event-attendance .activity-person').dataset.status,
            paid: ACTIVITIES_MODEL.cents(document.querySelector('#event-attendance [data-paid]').value)
          }))()`), { status: 'assente', paid: 0 },
          "the attendance card only changes presence and does not create a payment");
          await click('#event-attendance .activity-person');
          await page.evaluate(`{
            const paid = document.querySelector('#event-attendance [data-paid]');
            paid.value = '1'; paid.dispatchEvent(new Event('input', { bubbles: true }));
          }`);
          await page.evaluate("window.confirm = () => false");
          await click('#event-attendance .activity-person');
          assert.deepEqual(await page.evaluate(`(() => ({
            status: document.querySelector('#event-attendance .activity-person').dataset.status,
            paid: ACTIVITIES_MODEL.cents(document.querySelector('#event-attendance [data-paid]').value)
          }))()`), { status: 'presente', paid: 100 },
          "declining the confirmation preserves the payment");
          await page.evaluate("window.confirm = () => true");
          await click('#event-attendance .activity-person');
          assert.deepEqual(await page.evaluate(`(() => ({
            status: document.querySelector('#event-attendance .activity-person').dataset.status,
            paid: ACTIVITIES_MODEL.cents(document.querySelector('#event-attendance [data-paid]').value),
            label: document.querySelector('#event-attendance [data-person-status]').textContent
          }))()`), { status: 'assente', paid: 0, label: '− Assente' });
        } else {
          await click('#event-attendance .activity-person');
          assert.equal(await page.evaluate("document.querySelector('#event-attendance .activity-person').dataset.status"), "assente");
        }
        await shot(label + "-correzioni-presenze");
        await click('[data-event-view="programma"]');
        assert.equal(await page.evaluate("document.getElementById('event-settings').checkVisibility()"), true,
          "activity data appear in Program");
        await page.evaluate("[...document.querySelector('.activity-program-item').querySelectorAll('[data-row-toggle]')].find(control => control.checkVisibility()).click()");
        assert.equal(await page.evaluate("document.querySelector('.program-item-sheet').open === matchMedia('(max-width: 760px)').matches"), true,
          label + ": mobile moment cards open the editing sheet");
        assert.equal(await page.evaluate("document.querySelectorAll('#event-program .activity-program-day-add').length === document.querySelectorAll('#event-program .activity-program-day').length && !document.getElementById('add-program-item')"), true,
          "each day has its own add action and the duplicate global action is gone");
        assert.equal(await page.evaluate(`[...document.querySelectorAll('.activity-program-item input[type=date]')].some(input=>input.checkVisibility())`), false);
        assert.equal(await page.evaluate(`[...document.querySelectorAll('#event-program button')].some(button=>/questo giorno/i.test(button.textContent))`), false);
        assert.equal(await page.evaluate(`(() => {
          const controls = [...document.querySelector('.program-material-row').querySelectorAll('input,button')];
          const boxes = controls.map(control=>control.getBoundingClientRect());
          return boxes.every(box=>Math.abs(box.top-boxes[0].top)<2 && box.right<=innerWidth &&
            box.left>=0 && box.height>=44);
        })()`), true, label + ": material controls stay on one row");
        if (width >= 1000)
          assert.ok(await page.evaluate("document.getElementById('event-dialog').getBoundingClientRect().width") >= Math.min(1100,width*.8));
        await shot(label + "-correzioni-programma");
        if (await page.evaluate("document.querySelector('.program-item-sheet').open"))
          await click('.program-item-sheet .program-sheet-done');
        await click('#event-form button[type=submit]');
        await wait("document.getElementById('event-confirm-dialog').open");
        await click('#event-confirm-save');
        await wait("!document.getElementById('event-dialog').open");
        assert.deepEqual(await page.evaluate(`ACCESSO.request('activities').then(data=>data.events.find(event=>event.id===${context.meeting.id}).program.map(moment=>moment.place))`),
          context.meeting.program.map(moment=>moment.place), "saving other edits preserves different legacy places");
        await go("soci.html?member=" + context.member.id + "&section=education");
        await wait("document.getElementById('member-dialog')?.open && !document.getElementById('member-panel-education').hidden");
        await wait("document.getElementById('member-paths')?.textContent.includes('Stagione di caccia')");
        assert.equal(await page.evaluate("document.getElementById('member-paths').textContent.includes('Percorso di un altro socio')"), false);
        assert.deepEqual(await page.evaluate("[...document.querySelectorAll('#member-section-nav [role=tab]')].map(tab=>tab.textContent.trim())"),
          ["Attività","Percorso","Dati","Famiglia e salute"]);
        await click("#member-tab-data");
        const originalGivenName = await page.evaluate("document.querySelector('#member-form [name=\"profile:givenName\"]').value");
        await page.evaluate(`document.querySelector('#member-form [name="profile:givenName"]').value='Bozza personale'`);
        for (const [tab, panel] of [["data","contacts"],["family","medical"],["family","guardians"],["data","censuses"],["education"]]) {
          await click("#member-tab-" + tab);
          if (panel) await page.evaluate(`document.getElementById('member-panel-${panel}').open=true`);
          assert.equal(await page.evaluate("document.querySelector('#member-form [name=\"profile:givenName\"]').value"), "Bozza personale");
        }
        if (label === "telefono") {
          await page.evaluate(`{
            const field = document.querySelector('#member-form [name="profile:givenName"]');
            field.value = ${JSON.stringify(originalGivenName)};
            field.dispatchEvent(new Event('input', {bubbles:true}));
          }`);
          await click("#member-tab-family");
          await page.evaluate("document.getElementById('member-panel-medical').open=true");
          await page.evaluate(`{
            const field = document.querySelector('#member-medical textarea');
            field.value = "Nota sanitaria demo";
            field.dispatchEvent(new Event('input', {bubbles:true}));
          }`);
          await click("#member-save");
          await click("#member-confirm-save");
          await wait("!document.getElementById('member-dialog').open");
          assert.equal(await page.evaluate(`ACCESSO.request('members').then(data =>
            data.members.find(member => member.id === ${context.member.id}).profile.medicalNotes)`),
          "Nota sanitaria demo", "the medical tab saves notes to the member profile");
          await page.evaluate(`{
            const filters = document.getElementById('members-filters');
            filters.elements.search.value = "Nota sanitaria demo";
            filters.oninput();
          }`);
          assert.equal(await page.evaluate("!document.querySelector('#members-list .member-name')"), true,
            "medical notes are not searchable in the general member list");
          await page.evaluate(`{
            const filters = document.getElementById('members-filters');
            filters.elements.search.value = "";
            filters.oninput();
          }`);
        }
        if (width >= 1000)
          assert.ok(await page.evaluate("document.getElementById('member-dialog').getBoundingClientRect().width") >= Math.min(1100,width*.8));
        await shot(label + "-correzioni-socio");
        await go("attivita.html#paths-panel");
        await wait("!document.getElementById('activities-app').hidden && !document.getElementById('paths-panel').hidden");
        assert.equal(await page.evaluate("document.querySelectorAll('#paths-members .activity-path-unit').length"), 6);
        assert.equal(await page.evaluate("[...document.querySelectorAll('#paths-members .activity-path-unit')].every(group => group.open)"), true);
        assert.equal(await page.evaluate("[...document.querySelectorAll('#paths-members .activity-path-unit')].every(group => group.style.getPropertyValue('--unit-color') === group.style.getPropertyValue('--unit-color-secondary'))"), true,
          "L/C sestiglie use one color rather than a two-color patrol swatch");
        assert.equal(await page.evaluate("document.querySelector('.activity-more').hidden"), true,
          "the activity-model menu is hidden when this branch has no model");
        const firstPathLink = await page.evaluate("document.querySelector('#paths-members .activity-path-unit .path-member-link').getAttribute('href')");
        assert.match(firstPathLink, /^attivita\.html\?member=\d+#paths-panel$/);
        await go(firstPathLink.replace(/^attivita\.html\?member=(\d+).*$/, "soci.html?member=$1&section=education"));
        await wait("document.getElementById('member-dialog')?.open && !document.getElementById('member-panel-education').hidden");
        await wait("document.getElementById('member-paths-list').textContent.includes('Stagione di caccia')");
        assert.match(await page.evaluate("document.getElementById('member-paths-list').textContent"), /Stagione di caccia/);
        assert.equal(await page.evaluate("document.getElementById('member-paths').textContent.includes('Percorsi individuali')"), false);
        const pathBeforeTick = await page.evaluate(`ACCESSO.request('activities').then(data =>
          data.paths.find(path => path.personId === Number(new URLSearchParams(location.search).get('member')) && path.kind === 'hunt'))`);
        const huntCheckbox = `#member-paths-list [data-path-id="${pathBeforeTick.id}"] input[type=checkbox]`;
        const stepBeforeTick = await page.evaluate(`document.querySelector(${JSON.stringify(huntCheckbox)}).checked`);
        await click(huntCheckbox);
        await wait(`ACCESSO.request('activities').then(data =>
          data.paths.find(path => path.id === ${pathBeforeTick.id})?.revision === ${pathBeforeTick.revision + 1})`);
        assert.equal(await page.evaluate("document.getElementById('member-paths-status').textContent"), "Salvato.");
        assert.notEqual(await page.evaluate(`document.querySelector(${JSON.stringify(huntCheckbox)}).checked`), stepBeforeTick);
        const pathsBeforeProfile = await page.evaluate("ACCESSO.request('activities').then(data => data.paths)");
        assert.deepEqual(await page.evaluate("ACCESSO.request('activities').then(data => data.paths)"), pathsBeforeProfile,
          "opening a member path does not move or alter their prey");
        await page.evaluate("document.getElementById('member-dialog').close()");
        await go("attivita.html?member=" + context.member.id + "#paths-panel");
        await wait("!document.getElementById('activities-app').hidden && !document.getElementById('paths-panel').hidden");
        assert.equal(await page.evaluate("document.getElementById('paths-list').textContent.includes('Stagione di caccia')"), true);
        await click("#new-path");
        assert.equal(await page.evaluate("document.querySelector('#path-form [name=personId]').value"), String(context.member.id));
        assert.equal(await page.evaluate("document.documentElement.scrollWidth > innerWidth"), false);
        await page.evaluate("document.getElementById('path-dialog').close()");
      }
      await go("attivita.html?event=" + context.free.id + "&vista=programma");
      await wait("document.getElementById('event-dialog')?.open");
      assert.equal(await page.evaluate("document.querySelector('[data-event-view=quote]').hidden"), true);
      await page.evaluate(`{
        const place = document.getElementById('event-place');
        place.value='Base demo'; place.dispatchEvent(new Event('input',{bubbles:true}));
      }`);
      await click('#event-form button[type=submit]');
      await wait("document.getElementById('event-error').textContent.includes('momento')");
      assert.equal(await page.evaluate("document.getElementById('event-dialog').open"), true);
      assert.equal(await page.evaluate("document.getElementById('event-place').value"), "Base demo");
      await click("#event-program .activity-program-day[open] .activity-program-day-add");
      await page.evaluate(`{
        const start = document.querySelector('#event-program [name^="program-time-"]');
        const title = document.querySelector('#event-program [name^="program-title-"]');
        start.value='08:00'; start.dispatchEvent(new Event('change',{bubbles:true}));
        title.value='Accoglienza'; title.dispatchEvent(new Event('input',{bubbles:true}));
      }`);
      await click('#event-form button[type=submit]');
      await wait("document.getElementById('event-confirm-dialog').open");
      await click('#event-confirm-save');
      await wait("!document.getElementById('event-dialog').open");
      assert.equal(await page.evaluate(`ACCESSO.request('activities').then(data=>data.events.find(event=>event.id===${context.free.id}).program[0].place)`), "Base demo");
      assert.deepEqual(page.errors, []);
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive:true, force:true, maxRetries:10, retryDelay:100 });
    }
  });

test("mobile materials aggregate sources, edit original quantities and preserve saved values",
  { skip: !chrome, timeout: 90000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-materials-mobile-"));
    const app = await startNasDemo();
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      const click = selector => page.evaluate(`{
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element?.checkVisibility()) throw new Error('Control not visible: ' + ${JSON.stringify(selector)});
        element.scrollIntoView({block:'nearest',inline:'nearest'}); element.click();
      }`);
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321')`);
      const event = await page.evaluate(`(async () => {
        return ACCESSO.request('activities/events', 'POST', {
          branch: 'L/C', kind: 'riunione', title: 'Materiali mobile',
          date: '2027-01-02', startTime: '07:00', endTime: '11:00', feeCents: 0,
          attendance: [], tasks: [],
          program: [
            { date: '2027-01-02', time: '08:00', title: 'Gioco uno', materials: [
              { title: 'Cerchi', quantity: 6, unit: 'pezzi' },
              { title: 'Cartelloni', quantity: null, unit: 'fogli' }
            ] },
            { date: '2027-01-02', time: '09:00', title: 'Gioco due', materials: [
              { title: 'cerchi', quantity: 4, unit: 'pezzi' }
            ], materialNote: 'Da riportare' }
          ],
          materials: [
            { title: 'Cerchi', done: false, reused: false, shopping: false, unit: 'pezzi' },
            { title: 'Pasta', done: false, reused: true, shopping: true, quantity: 4, unit: 'kg' }
          ],
          shopping: []
        });
      })()`);
      await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 844, deviceScaleFactor: 1, mobile: true });
      await go(`attivita.html?event=${event.id}&vista=programma`);
      await wait("document.getElementById('event-dialog')?.open");
      await page.evaluate("document.getElementById('event-materials-section').open = true");
      await wait("document.querySelector('#event-materials-mobile .event-material-mobile-card')");

      for (const [width, mobile] of [[360, true], [390, true], [768, false]]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width, height: 844, deviceScaleFactor: 1, mobile,
        });
        const layout = await page.evaluate(`(() => ({
          overflow: document.documentElement.scrollWidth > innerWidth,
          mobileList: getComputedStyle(document.getElementById('event-materials-mobile')).display !== 'none',
          desktopList: getComputedStyle(document.getElementById('event-materials')).display !== 'none',
          oldListsVisible: document.getElementById('event-shopping').checkVisibility() ||
            document.getElementById('event-prepare').checkVisibility(),
          cards: [...document.querySelectorAll('#event-materials-mobile .event-material-mobile-card')]
            .map(card => card.dataset.materialTitle),
          cerchiTotal: document.querySelector('#event-materials-mobile [data-material-title="Cerchi"] .event-material-mobile-total').textContent.trim(),
          cerchiSources: document.querySelectorAll('#event-materials-mobile [data-material-title="Cerchi"] .event-material-source').length,
          legacyNote: document.querySelector('#event-materials-mobile [data-material-title="Da riportare"] .event-material-legacy-note')?.textContent.trim(),
          legacyHasQuantity: !!document.querySelector('#event-materials-mobile [data-material-title="Da riportare"] .event-material-mobile-total'),
          activityPlaceholder: document.getElementById('event-materials-mobile').textContent.includes('Attività:'),
          missingWarning: document.getElementById('event-material-warning').textContent,
          quickAddAligned: Math.abs(
            document.getElementById('activity-material-name').getBoundingClientRect().top -
            document.getElementById('add-event-material').getBoundingClientRect().top
          ) < 2,
          suggestions: document.getElementById('activity-material-name').getAttribute('list'),
          unitSuggestions: document.getElementById('activity-material-unit').getAttribute('list')
        }))()`);
        assert.equal(layout.overflow, false, `${width}px material list has no horizontal overflow`);
        if (mobile) {
          assert.equal(layout.mobileList, true);
          assert.equal(layout.desktopList, false);
          assert.equal(layout.oldListsVisible, false);
          assert.deepEqual(layout.cards, ['Cartelloni', 'Cerchi', 'Da riportare', 'Pasta']);
          assert.equal(layout.cerchiTotal, '10 pezzi');
          assert.equal(layout.cerchiSources, 2, "duplicate source rows remain available");
          assert.match(layout.legacyNote, /Nota: Da riportare/);
          assert.equal(layout.legacyHasQuantity, false, "legacy notes stay secondary to the material quantity");
          assert.equal(layout.activityPlaceholder, false, "the old activity placeholder is removed");
          assert.match(layout.missingWarning, /1 voce senza quantità/);
          assert.equal(layout.quickAddAligned, true, "material name and add action share one row");
          assert.equal(layout.suggestions, 'material-suggestions');
          assert.equal(layout.unitSuggestions, 'material-unit-suggestions');
        } else {
          assert.equal(layout.mobileList, false);
          assert.equal(layout.desktopList, true);
        }
      }

      await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 844, deviceScaleFactor: 1, mobile: true });
      await page.evaluate(`{
        const card = document.querySelector('#event-materials-mobile [data-material-title="Cerchi"]');
        [...card.querySelectorAll('.event-material-source')].find(row => row.textContent.includes('Gioco uno'))
          .querySelector('[data-material-action="increase"]').click();
      }`);
      await wait(`document.querySelector('#event-materials-mobile [data-material-title="Cerchi"] .event-material-mobile-total').textContent.includes('11 pezzi')`);
      assert.equal(await page.evaluate(`[...document.querySelectorAll('.program-material-row')]
        .find(row => row.querySelector('[data-material-name]').value === 'Cerchi')
        .querySelector('[data-material-quantity]').value`), '7',
      "the stepper updates the original program quantity input");

      await page.evaluate(`{
        const unit = document.querySelector('#event-materials-mobile [data-material-source="program-0-0"][data-material-control="unit"]');
        unit.value = 'fogli'; unit.dispatchEvent(new Event('change', {bubbles:true}));
      }`);
      await page.evaluate(`{
        const unit = document.querySelector('#event-materials-mobile [data-material-source="program-1-0"][data-material-control="unit"]');
        unit.value = 'fogli'; unit.dispatchEvent(new Event('change', {bubbles:true}));
      }`);
      await wait(`document.querySelectorAll('#event-materials-mobile [data-material-title="Cerchi"]').length === 1 &&
        document.querySelector('#event-materials-mobile [data-material-title="Cerchi"] .event-material-mobile-total').textContent.includes('11 fogli')`);

      await click('#event-materials-mobile [data-material-title="Cartelloni"] [data-material-action="increase"]');
      await wait("document.getElementById('event-material-warning').hidden");
      await page.evaluate(`{
        const card = document.querySelector('#event-materials-mobile [data-material-title="Cartelloni"]');
        const unit = card.querySelector('.event-material-source-controls select');
        unit.value = 'pezzi'; unit.dispatchEvent(new Event('change', {bubbles:true}));
      }`);
      await wait(`document.querySelector('#event-materials-mobile [data-material-title="Cartelloni"] .event-material-mobile-total').textContent.includes('1 pezzi')`);
      assert.equal(await page.evaluate(`[...document.querySelectorAll('.program-material-row')]
        .find(row => row.querySelector('[data-material-name]').value === 'Cartelloni')
        .querySelector('[data-material-unit]').value`), 'pezzi',
      "the quick unit choice updates the original input");

      await click('#event-materials-mobile [data-material-title="Pasta"] .event-material-status');
      await wait(`document.querySelector('#event-materials-mobile [data-material-title="Pasta"] .event-material-status').textContent === 'Pronto'`);
      await click('#event-materials-mobile [data-material-title="Pasta"] .event-material-status');
      await wait(`document.querySelector('#event-materials-mobile [data-material-title="Pasta"] .event-material-status').textContent === 'Da comprare'`);
      await click('[data-material-filter="shopping"]');
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#event-materials-mobile .event-material-mobile-card')]
        .map(card => card.dataset.materialTitle)`), ['Pasta'], "the existing filters apply to the unified list");
      await click('[data-material-filter="all"]');

      await click('#event-form button[type="submit"]');
      await wait("document.getElementById('event-confirm-dialog').open");
      await click('#event-confirm-save');
      await wait("!document.getElementById('event-dialog').open || " +
        "document.getElementById('event-error').textContent !== 'Salvataggio in corso…'");
      assert.equal(await page.evaluate("document.getElementById('event-dialog').open"), false,
        await page.evaluate("document.getElementById('event-error').textContent") || "activity save did not close the editor");
      const saved = await page.evaluate(`ACCESSO.request('activities').then(data =>
        data.events.find(item => item.id === ${event.id}))`);
      assert.deepEqual(saved.program.map(moment => moment.materials), [
        [{ title: 'Cerchi', quantity: 7, unit: 'fogli' }, { title: 'Cartelloni', quantity: 1, unit: 'pezzi' }],
        [{ title: 'cerchi', quantity: 4, unit: 'fogli' }],
      ]);
      assert.equal(saved.program[1].materialNote, 'Da riportare');
      await go(`attivita.html?event=${event.id}&vista=programma`);
      await wait("document.getElementById('event-dialog')?.open");
      await page.evaluate("document.getElementById('event-materials-section').open = true");
      assert.equal(await page.evaluate(`document.querySelector('#event-materials-mobile [data-material-title="Cerchi"] .event-material-mobile-total').textContent.trim()`),
        '11 fogli', "the updated aggregate survives save and reopen");
      assert.deepEqual(page.errors, []);
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("mobile activity editor keeps its header, save action and view tabs reachable",
  { skip: !chrome, timeout: 60000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-activity-shell-"));
    const app = await startNasDemo();
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      const click = selector => page.evaluate(`{
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element?.checkVisibility()) throw new Error('Control not visible: ' + ${JSON.stringify(selector)});
        element.click();
      }`);
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 375, height: 844, deviceScaleFactor: 1, mobile: true,
      });
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321')`);
      await go("attivita.html#paths-panel");
      await wait("!document.querySelector('#activities-app > .section-nav').hidden");
      const sectionNav = await page.evaluate(`(() => {
        const nav = document.querySelector('#activities-app > .section-nav');
        const primaryNav = document.querySelector('.reserved-bottom-nav');
        const primaryRect = primaryNav.getBoundingClientRect();
        const items = [...primaryNav.children];
        const label = item => item.querySelector(':scope > span')?.textContent.trim() ||
          item.querySelector('summary span')?.textContent.trim();
        const tournament = document.getElementById('tournament-tab');
        return {
          sectionNavDisplay: getComputedStyle(nav).display,
          viewportBottom: innerHeight,
          primaryPosition: getComputedStyle(primaryNav).position,
          primaryBottom: primaryRect.bottom,
          primaryTop: primaryRect.top,
          labels: items.map(label),
          expectedLabels: ['Home', 'Attività', 'Percorsi',
            ...(tournament.hidden ? [] : [tournament.querySelector('span').textContent.trim()]),
            'Soci', ...(tournament.hidden ? ['Altro'] : [])],
          buttonsFit: items.every(button => {
            const buttonRect = button.getBoundingClientRect();
            return buttonRect.left >= 0 && buttonRect.right <= innerWidth &&
              buttonRect.width >= 44 && buttonRect.height >= 44;
          }),
          iconsVisible: items.every(button => {
            const icon = button.querySelector('.area-icon');
            return icon && getComputedStyle(icon).display !== 'none' && icon.getAttribute('aria-hidden') === 'true';
          }),
          pathsSelected: !document.getElementById('paths-panel').hidden &&
            primaryNav.querySelector('[data-section-target="paths-panel"]')?.getAttribute('aria-current') === 'page' &&
            primaryNav.querySelector('[data-section-target="paths-panel"]')?.getAttribute('aria-controls') === 'paths-panel' &&
            primaryNav.querySelector('[data-section-target="paths-panel"]')?.getAttribute('aria-pressed') === 'true' &&
            location.hash === '#paths-panel',
        };
      })()`);
      assert.equal(sectionNav.sectionNavDisplay, "none", "the old floating dock is hidden on mobile");
      assert.equal(sectionNav.primaryPosition, "fixed");
      assert.ok(sectionNav.primaryBottom <= sectionNav.viewportBottom &&
        sectionNav.viewportBottom - sectionNav.primaryBottom <= 20,
      "the five-item activity navigation stays at the bottom of the viewport");
      assert.deepEqual(sectionNav.labels, sectionNav.expectedLabels);
      assert.equal(sectionNav.buttonsFit, true, "all five navigation items fit their touch targets");
      assert.equal(sectionNav.iconsVisible, true, "bottom navigation uses decorative sprite icons");
      assert.equal(sectionNav.pathsSelected, true, "an incoming hash opens and announces the matching section");
      await click('.reserved-bottom-nav [data-section-target="events-panel"]');
      await wait("!document.getElementById('events-panel').hidden && document.getElementById('paths-panel').hidden");
      await click("#new-event");
      await wait("document.getElementById('event-dialog')?.open");
      await page.evaluate(`{
        const set = (selector, value, type) => {
          const field = document.querySelector(selector);
          field.value = value;
          field.dispatchEvent(new Event(type, {bubbles:true}));
        };
        set('#event-form [name=kind]', 'caccia', 'change');
        set('#event-form [name=title]', 'Fine settimana al bosco - L/C', 'input');
        set('#event-form [name=date]', '2027-01-03', 'input');
        set('#event-form [name=fee]', '12.50', 'input');
      }`);
      await wait(`Math.abs(parseFloat(getComputedStyle(document.getElementById('event-dialog'))
        .getPropertyValue('--event-mobile-heading-height')) -
        document.querySelector('#event-form > .members-dialog-heading').getBoundingClientRect().height) < 1`);
      const mobile = await page.evaluate(`(() => {
        const dialog = document.getElementById('event-dialog');
        const header = document.querySelector('#event-form > .members-dialog-heading');
        const title = document.getElementById('event-heading');
        const nav = document.getElementById('event-view-nav');
        const save = document.querySelector('#event-form .event-save-bar');
        const saveButton = save.querySelector('button[type=submit]');
        const ora = nav.querySelector('[data-event-view=ora]');
        const oraWasHidden = ora.hidden;
        ora.hidden = true;
        const hiddenOraDisplay = getComputedStyle(ora).display;
        ora.hidden = oraWasHidden;
        const navRect = nav.getBoundingClientRect();
        const saveRect = save.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          fullscreen: Math.abs(dialog.getBoundingClientRect().width - innerWidth) < 1 &&
            Math.abs(dialog.getBoundingClientRect().height - innerHeight) < 1,
          stickyHeader: getComputedStyle(header).position === 'sticky',
          titleFits: title.clientWidth > 200 && title.scrollWidth <= title.clientWidth &&
            getComputedStyle(title).whiteSpace === 'normal' && getComputedStyle(title).textOverflow === 'clip',
          meta: document.getElementById('event-mobile-meta').textContent,
          title: document.getElementById('event-heading').textContent,
          draftVisible: document.getElementById('event-mobile-draft').checkVisibility(),
          draftLabel: document.getElementById('event-mobile-draft').textContent.trim(),
          desktopBannerHidden: getComputedStyle(document.getElementById('event-draft-banner')).display === 'none',
          settingsVisible: !document.getElementById('event-settings').hidden,
          summary: document.getElementById('event-settings-summary').textContent,
          navPosition: getComputedStyle(nav).position,
          savePosition: getComputedStyle(save).position,
          saveAboveTabs: saveRect.bottom <= navRect.top + 1,
          saveTarget: {
            width: saveButton.getBoundingClientRect().width,
            height: saveButton.getBoundingClientRect().height,
          },
          tabsHaveIcons: [...nav.querySelectorAll('button:not([hidden]) .event-tab-icon')]
            .every(icon => getComputedStyle(icon).display !== 'none'),
          activeProgram: nav.querySelector('[data-event-view=programma]').getAttribute('aria-pressed'),
          hiddenOraDisplay,
        };
      })()`);
      assert.equal(mobile.overflow, false, "360px layout has no horizontal overflow");
      assert.equal(mobile.fullscreen, true);
      assert.equal(mobile.stickyHeader, true);
      assert.equal(mobile.titleFits, true, "the full activity title wraps instead of being clipped");
      assert.match(mobile.meta, /Caccia/);
      assert.equal(mobile.title, "Fine settimana al bosco - L/C");
      assert.equal(mobile.draftVisible, true);
      assert.equal(mobile.draftLabel, "Bozza");
      assert.equal(mobile.desktopBannerHidden, true);
      assert.equal(mobile.settingsVisible, true, "activity data remain visible in a fixed section");
      assert.match(mobile.summary, /Caccia/);
      assert.match(mobile.summary, /12,50/);
      assert.equal(mobile.navPosition, "fixed");
      assert.equal(mobile.savePosition, "fixed");
      assert.equal(mobile.saveAboveTabs, true);
      assert.ok(mobile.saveTarget.width >= 44 && mobile.saveTarget.height >= 44);
      assert.equal(mobile.tabsHaveIcons, true);
      assert.equal(mobile.activeProgram, "true");
      assert.equal(mobile.hiddenOraDisplay, "none", "Ora is not displayed while its tab is hidden");

      assert.equal(await page.evaluate("document.getElementById('event-settings').tagName"), "SECTION",
        "activity settings use a fixed, non-collapsible section");
      assert.equal(await page.evaluate("document.querySelectorAll('#event-settings [name=title]').length"), 1,
        "the section contains the original form fields");
      await click('[data-event-view="quote"]');
      assert.equal(await page.evaluate(`document.querySelector('[data-event-view=quote]').getAttribute('aria-pressed')`), "true");
      await click('[data-event-view="torneo"]');
      const tournamentUnits = await page.evaluate(`(() => {
        const list = document.querySelector('#tournament-mobile .tournament-mobile-units');
        return {
          overflow: list.scrollWidth > list.clientWidth,
          noteMargins: [
            getComputedStyle(document.querySelector('#event-tournament > p.members-note')).marginBlockStart,
            getComputedStyle(document.querySelector('#event-tournament > p.members-note')).marginBlockEnd,
          ],
          rows: [...list.querySelectorAll('.tournament-mobile-unit')].map(tab => ({
            open: tab.open,
            presentation: tab.querySelector('.tournament-mobile-unit-status')?.textContent,
            statusRadius: getComputedStyle(tab.querySelector('.tournament-mobile-unit-status')).borderRadius,
            summary: tab.querySelector('.tournament-mobile-unit-summary')?.textContent,
            width: tab.clientWidth,
          }))
        };
      })()`);
      assert.equal(tournamentUnits.overflow, false, "sestiglie are stacked without horizontal scrolling");
      assert.deepEqual(tournamentUnits.noteMargins, ["0px", "0px"], "the tournament note has no vertical margins");
      assert.ok(tournamentUnits.rows.length > 1);
      assert.ok(tournamentUnits.rows.every(row => !row.open && row.width > 200 && row.statusRadius === "0px" &&
        /Presentazione (fatta|da fare)/.test(row.presentation) &&
        /Presenti \d+\/\d+|Nessuna persona/.test(row.summary)),
      "closed, compact rows report presentation and attendance/evaluation status without pill badges");
      await click('#tournament-mobile .tournament-mobile-unit[data-unit="Bianchi"] > summary');
      await wait(`document.querySelector('#tournament-mobile .tournament-mobile-unit[data-unit="Bianchi"]').open`);
      await click('#tournament-mobile .tournament-mobile-unit[data-unit="Bruni"] > summary');
      await wait(`document.querySelector('#tournament-mobile .tournament-mobile-unit[data-unit="Bruni"]').open &&
        !document.querySelector('#tournament-mobile .tournament-mobile-unit[data-unit="Bianchi"]').open`);
      const openedUnit = await page.evaluate(`(() => {
        const unit = document.querySelector('#tournament-mobile .tournament-mobile-unit[open]');
        const card = unit.querySelector('.tournament-mobile-presentation').getBoundingClientRect();
        const details = unit.querySelector('.tournament-mobile-unit-details').getBoundingClientRect();
        return {
          name:unit.dataset.unit,
          hasPresentation:!!unit.querySelector('.tournament-mobile-unit-details .tournament-mobile-presentation'),
          hasMembers:!!unit.querySelector('.tournament-mobile-unit-details .tournament-mobile-members'),
          presentationInset:Math.min(card.left - details.left, details.right - card.right),
          scaleOverflow:unit.querySelector('.tournament-mobile-scale').scrollWidth >
            unit.querySelector('.tournament-mobile-scale').clientWidth,
        };
      })()`);
      assert.equal(openedUnit.name, "Bruni");
      assert.equal(openedUnit.hasPresentation, true);
      assert.equal(openedUnit.hasMembers, true);
      assert.ok(openedUnit.presentationInset >= 8,
        `the presentation card is inset from the sestiglia frame (${openedUnit.presentationInset}px)`);
      assert.equal(openedUnit.scaleOverflow, false, "the six presentation scores fit their card");
      await click('[data-event-view="quote"]');

      for (const [width, mobileViewport] of [[390, true], [768, false]]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width, height: 844, deviceScaleFactor: 1, mobile: mobileViewport,
        });
        const layout = await page.evaluate(`(() => ({
          overflow: document.documentElement.scrollWidth > innerWidth,
          navPosition: getComputedStyle(document.getElementById('event-view-nav')).position,
          savePosition: getComputedStyle(document.querySelector('#event-form .event-save-bar')).position,
          headerMetaVisible: document.getElementById('event-mobile-meta').checkVisibility(),
          settingsVisible: !document.getElementById('event-settings').hidden,
        }))()`);
        assert.equal(layout.overflow, false, `${width}px layout has no horizontal overflow`);
        if (mobileViewport) {
          assert.equal(layout.navPosition, "fixed");
          assert.equal(layout.savePosition, "fixed");
          assert.equal(layout.headerMetaVisible, true);
        } else {
          assert.notEqual(layout.navPosition, "fixed", "desktop navigation keeps its existing layout");
          assert.notEqual(layout.savePosition, "fixed", "desktop save action keeps its existing layout");
          assert.equal(layout.headerMetaVisible, false);
          assert.equal(layout.settingsVisible, true, "desktop activity data remain visible");
        }
      }
      assert.deepEqual(page.errors, []);
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("R/S activity view hides the redundant section navigation",
  { skip: !chrome, timeout: 60000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-rs-activity-nav-"));
    const app = await startNasDemo();
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
      });
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '23816938')`);
      await go("attivita.html");
      await wait("!document.getElementById('activities-app').hidden && document.getElementById('activities-branch').options.length > 1");
      await page.evaluate(`{
        const branch = document.getElementById('activities-branch');
        branch.value = 'R/S';
        branch.dispatchEvent(new Event('change', {bubbles:true}));
      }`);
      await wait("document.querySelector('#activities-app > .section-nav').hidden");
      assert.deepEqual(await page.evaluate(`(() => ({
        branch: document.getElementById('activities-branch').value,
        navHidden: document.querySelector('#activities-app > .section-nav').hidden,
        pathsHidden: document.getElementById('paths-tab').hidden,
        tournamentHidden: document.getElementById('tournament-tab').hidden,
        eventsVisible: !document.getElementById('events-panel').hidden,
        bottomPadding: getComputedStyle(document.body).paddingBottom,
      }))()`), {
        branch: "R/S", navHidden: true, pathsHidden: true, tournamentHidden: true,
        eventsVisible: true, bottomPadding: "0px",
      });
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("E/G activities show game rankings and cumulative Olympics only for that branch",
  { skip: !chrome, timeout: 60000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-eg-olympiads-"));
    const app = await startNasDemo();
    const currentYear = String(tournamentModel.scoutingSeasonStartYear(activitiesModel.clock().date));
    const previousYear = String(Number(currentYear) - 1);
    const currentDate = currentYear + "-10-02";
    const previousDate = previousYear + "-10-02";
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '23816938')`);
      await go("attivita.html");
      await wait("!document.getElementById('activities-app').hidden");
      const fixture = await page.evaluate(`(async () => {
        const data = await ACCESSO.request('activities');
        const units = [...new Set(data.members.filter(person => person.branch === 'E/G')
          .map(person => person.unit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it')).slice(0, 3);
        if (units.length < 3) throw new Error('The E/G demo needs at least three assigned squadriglie');
        const program = [
          {date:${JSON.stringify(currentDate)}, time:'10:00', title:'Staffetta test', olympiad:{scores:[
            {unit:units[0], points:10}, {unit:units[1], points:5}, {unit:units[2], points:0}
          ]}},
          {date:${JSON.stringify(currentDate)}, time:'11:00', title:'Percorso test', olympiad:{scores:[
            {unit:units[0], points:0}, {unit:units[1], points:5}, {unit:units[2], points:10}
          ]}}
        ];
        await ACCESSO.request('activities/events', 'POST', {
          branch:'E/G', kind:'uscita', title:'Olimpiadi browser test', date:${JSON.stringify(currentDate)},
          attendance:[], tasks:[], program
        });
        await ACCESSO.request('activities/events', 'POST', {
          branch:'E/G', kind:'uscita', title:'Olimpiadi anno precedente', date:${JSON.stringify(previousDate)},
          attendance:[], tasks:[], program:[{date:${JSON.stringify(previousDate)}, time:'10:00',
            title:'Gioco anno precedente', olympiad:{scores:[
              {unit:units[0], points:20}, {unit:units[1], points:10}, {unit:units[2], points:0}
            ]}}]
        });
        return {units, currentYear:${JSON.stringify(currentYear)}, previousYear:${JSON.stringify(previousYear)}};
      })()`);
      await go("attivita.html");
      await wait("!document.getElementById('activities-app').hidden");
      await page.evaluate(`{
        const branch = document.getElementById('activities-branch');
        branch.value = 'E/G';
        branch.dispatchEvent(new Event('change', {bubbles:true}));
        document.getElementById('tournament-tab').click();
      }`);
      await wait("document.querySelectorAll('#tournament-events .olympiad-game').length === 2");
      assert.equal(await page.evaluate("document.getElementById('tournament-season').value"), fixture.currentYear);
      assert.equal(await page.evaluate("document.querySelector('#tournament-season option:checked').textContent"),
        `${fixture.currentYear}/${String(Number(fixture.currentYear) + 1).slice(-2)}`);
      assert.equal(await page.evaluate("document.querySelector('#tournament-tab span').textContent"), "Olimpiadi");
      assert.equal(await page.evaluate("document.querySelector('#tournament-panel .members-heading h2').textContent"), "Olimpiadi E/G");
      const rankings = await page.evaluate(`(() => ({
        overall: [...document.querySelectorAll('#tournament-rankings .olympiad-ranking-entry')]
          .filter(row => ${JSON.stringify(fixture.units)}.includes(row.dataset.unit))
          .map(row => [row.dataset.unit, row.dataset.rank, row.querySelector('.olympiad-points').textContent.trim()])
          .sort((a, b) => a[0].localeCompare(b[0], 'it')),
        games: [...document.querySelectorAll('#tournament-events .olympiad-game')].map(card => ({
          title: card.querySelector('h4').textContent,
          entries: [...card.querySelectorAll('.olympiad-game-entry')].map(row =>
            [row.dataset.unit, row.dataset.rank, row.querySelector('.olympiad-points').textContent.trim()])
        }))
      }))()`);
      assert.deepEqual(rankings.overall, fixture.units.map(unit => [unit, "1", "10 pt"]));
      const staffetta = rankings.games.find(game => game.title === "Staffetta test");
      const percorso = rankings.games.find(game => game.title === "Percorso test");
      assert.deepEqual(staffetta.entries.map(row => row.slice(0, 2)), [
        [fixture.units[0], "1"], [fixture.units[1], "2"], [fixture.units[2], "3"],
      ]);
      assert.deepEqual(percorso.entries.map(row => row.slice(0, 2)), [
        [fixture.units[2], "1"], [fixture.units[1], "2"], [fixture.units[0], "3"],
      ]);
      await page.evaluate(`{
        const year = document.getElementById('tournament-season');
        year.value = ${JSON.stringify(previousYear)};
        year.dispatchEvent(new Event('change', {bubbles:true}));
      }`);
      await wait("document.querySelectorAll('#tournament-events .olympiad-game').length === 1");
      assert.equal(await page.evaluate("document.querySelector('#tournament-events .olympiad-game h4').textContent"),
        "Gioco anno precedente");
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#tournament-rankings .olympiad-ranking-entry')]
        .filter(row => ${JSON.stringify(fixture.units)}.includes(row.dataset.unit))
        .map(row => [row.dataset.unit, row.querySelector('.olympiad-points').textContent.trim()])
        .sort((a, b) => a[0].localeCompare(b[0], 'it'))`), fixture.units.map((unit, index) =>
        [unit, [20, 10, 0][index] + " pt"]));
      await page.evaluate("document.querySelector('[data-section-target=events-panel]').click()");
      await page.evaluate("document.getElementById('new-event').click()");
      await wait("document.getElementById('event-dialog').open");
      await page.evaluate(`document.querySelector('#event-program .activity-program-day .activity-program-day-add').click()`);
      await wait("document.querySelector('#event-program [data-olympiad-toggle]')");
      const toggleState = await page.evaluate(`(() => {
        const toggle = document.querySelector('#event-program [data-olympiad-toggle]');
        const panel = toggle.closest('fieldset');
        const scores = panel.querySelector('.program-olympiad-scores');
        const toggleVisible = toggle.checkVisibility();
        const scoresHiddenInitially = scores.hidden;
        toggle.click();
        return {
          availableSquadriglie: panel.querySelectorAll('[data-olympiad-unit]').length,
          toggleVisible,
          scoresHiddenInitially,
          scoresVisibleAfterEnable: !scores.hidden,
        };
      })()`);
      assert.equal(toggleState.toggleVisible, true);
      assert.equal(toggleState.scoresHiddenInitially, true);
      assert.equal(toggleState.scoresVisibleAfterEnable, true);
      assert.equal(toggleState.availableSquadriglie >= 3, true);
      await go("attivita.html");
      await page.evaluate(`{
        const branch = document.getElementById('activities-branch');
        branch.value = 'L/C';
        branch.dispatchEvent(new Event('change', {bubbles:true}));
        document.getElementById('new-event').click();
      }`);
      assert.equal(await page.evaluate("document.getElementById('tournament-season-filter').hidden"), false,
        "the scouting-season selector also applies to L/C");
      assert.equal(await page.evaluate("document.getElementById('tournament-season').value"), fixture.currentYear);
      assert.equal(await page.evaluate("document.querySelector('#tournament-tab span').textContent"), "Torneo sestiglie");
      await wait("document.getElementById('event-dialog').open");
      await page.evaluate(`document.querySelector('#event-program .activity-program-day .activity-program-day-add').click()`);
      assert.equal(await page.evaluate("document.querySelector('#event-program [data-olympiad-toggle]')"), null,
        "L/C program moments do not expose E/G Olympics controls");
      assert.deepEqual(page.errors, []);
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("L/C members use chief, deputy, older and younger order in activity views",
  { skip: !chrome, timeout: 60000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-sestiglia-order-"));
    const app = await startNasDemo();
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321')`);
      const fixture = await page.evaluate(`(async () => {
        const data = await ACCESSO.request('activities');
        const event = await ACCESSO.request('activities/events', 'POST', {
          branch: 'L/C', kind: 'caccia', title: 'Ordine sestiglia',
          date: '2027-01-03', startTime: '08:00', endTime: '12:00',
          feeCents: 0, attendance: [], program: [], tasks: []
        });
        return {eventId:event.id, members:data.members};
      })()`);
      const checkRoles = async selector => page.evaluate(`(() => {
        const members = ${JSON.stringify(fixture.members)};
        const rank = role => role === 'Capo sestiglia' ? 0
          : role === 'Vice capo sestiglia' ? 1
          : role === 'Sestigliere' ? 2
          : ['Cucciolo', 'Cocci'].includes(role) ? 3 : 4;
        const rows = [...document.querySelectorAll(${JSON.stringify(selector)})];
        const roles = rows.map(row => {
          const id = Number(row.dataset.personId || new URL(row.href, location.href).searchParams.get('member'));
          return members.find(member => member.id === id)?.role || '';
        });
        const ranks = roles.map(rank);
        return {roles, ordered:ranks.every((value, index) => !index || ranks[index - 1] <= value)};
      })()`);

      await go("attivita.html");
      await wait("document.querySelector('#paths-members .activity-path-unit')");
      const paths = await page.evaluate(`(() => {
        const group = [...document.querySelectorAll('#paths-members .activity-path-unit')]
          .find(item => item.querySelector('summary').textContent.includes('Bianchi'));
        return group ? [...new Set([...group.querySelectorAll('.path-member-link')]
          .map(link => new URL(link.href).searchParams.get('member')))] : [];
      })()`);
      assert.equal(paths.length, 5, "the demo Bianchi sestiglia has five members");
      const pathSelector = paths.map(id => `#paths-members .path-member-link[href*="member=${id}"]`).join(',');
      const pathOrder = await checkRoles(pathSelector);
      assert.equal(pathOrder.ordered, true, "path members put chiefs, deputies, older and younger in order");

      await go(`attivita.html?event=${fixture.eventId}&vista=presenze`);
      await wait("document.getElementById('event-dialog')?.open");
      const attendance = await checkRoles('#event-attendance [data-unit=\"Bianchi\"] .activity-person');
      assert.equal(attendance.ordered, true, "attendance and quota rows use sestiglia role order");
      assert.deepEqual(await page.evaluate(`(() => {
        const group = document.querySelector('#event-attendance .activity-attendance-group[data-branch="L/C"][data-unit="Bianchi"]');
        const style = getComputedStyle(group);
        return { topWidth:style.borderTopWidth, topColor:style.borderTopColor, sideColor:style.borderLeftColor };
      })()`), {
        topWidth: '3px', topColor: 'rgb(184, 170, 198)', sideColor: 'rgb(207, 196, 217)',
      }, "the white Bianchi group has a visible, subtle border");

      await go(`attivita.html?event=${fixture.eventId}&vista=torneo`);
      await wait("document.getElementById('event-dialog')?.open");
      const tournament = await checkRoles('#tournament-members tbody[data-unit=\"Bianchi\"] .tournament-person');
      assert.equal(tournament.ordered, true, "tournament members use sestiglia role order");
      assert.deepEqual(page.errors, []);
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("mobile attendance, quotas and live materials stay separate and save correctly",
  { skip: !chrome, timeout: 90000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-activity-live-mobile-"));
    const app = await startNasDemo();
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      const click = selector => page.evaluate(`{
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element?.checkVisibility()) throw new Error('Control not visible: ' + ${JSON.stringify(selector)});
        element.click();
      }`);
      const fill = (selector, value, event = "input") => page.evaluate(`{
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element?.checkVisibility()) throw new Error('Field not visible: ' + ${JSON.stringify(selector)});
        element.value = ${JSON.stringify(value)};
        element.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
      }`);
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
      });
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321')`);
      const fixture = await page.evaluate(`(async () => {
        const data = await ACCESSO.request('activities');
        const member = data.members[0];
        const clock = ACTIVITIES_MODEL.clock();
        const now = Number(clock.time.slice(0, 2)) * 60 + Number(clock.time.slice(3, 5));
        const at = minute => String(Math.floor(minute / 60)).padStart(2, '0') + ':' +
          String(minute % 60).padStart(2, '0');
        const material = {title:'Corde',unit:'rotoli',quantity:2,reused:false,shopping:false,done:false};
        const event = await ACCESSO.request('activities/events', 'POST', {
          branch:'L/C',kind:'caccia',title:'Fase 5 mobile',date:clock.date,
          startTime:at(Math.max(0, now - 5)),endTime:at(Math.min(1439, now + 20)),feeCents:1000,
          attendance:[{personId:member.id,status:'assente',paidCents:0}],
          materials:[{title:'Corde',unit:'rotoli',reused:false,shopping:false,done:false}],
          program:[
            {date:clock.date,time:'00:00',title:'Apertura',materials:[material]},
            {date:clock.date,time:'23:59',title:'Chiusura',materials:[material]},
          ],tasks:[]
        });
        return {eventId:event.id,personId:member.id,memberCount:data.members.length};
      })()`);

      await go(`attivita.html?event=${fixture.eventId}&vista=presenze`);
      await wait("document.getElementById('event-dialog')?.open");
      assert.equal(await page.evaluate("document.getElementById('event-attendance-count').textContent"),
        `0 su ${fixture.memberCount} presenti`, "the presence counter counts the full roster");
      const row = `#event-attendance [data-person-id="${fixture.personId}"]`;
      await page.evaluate(`document.querySelector(${JSON.stringify(row)}).click()`);
      assert.deepEqual(await page.evaluate(`(() => {
        const row = document.querySelector(${JSON.stringify(row)});
        return [row.dataset.status, ACTIVITIES_MODEL.cents(row.querySelector('[data-paid]').value)];
      })()`), ['presente', 0], "a presence tap does not record a fee");
      await page.evaluate(`document.querySelector(${JSON.stringify(row)}).click()`);
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(row)}).dataset.status`), 'assente');
      await page.evaluate(`document.querySelector(${JSON.stringify(row)}).click()`);
      assert.equal(await page.evaluate("document.getElementById('event-filters-panel').hidden"), true);
      await click('#event-filters-toggle');
      assert.equal(await page.evaluate("document.getElementById('event-filters-toggle').getAttribute('aria-expanded')"), 'true');
      assert.equal(await page.evaluate("document.querySelectorAll('#event-filters [data-member-filter]').length"), 4);
      await click('#event-filters [data-member-filter=\"paid\"]');
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(row)}).hidden`), true);
      assert.equal(await page.evaluate("document.querySelector('#event-filters [data-member-filter=\"paid\"]').getAttribute('aria-pressed')"), 'true');
      assert.equal(await page.evaluate("document.getElementById('event-attendance-count').textContent"),
        `1 su ${fixture.memberCount} presenti`, "filtering members does not change the global presence count");
      await click('#event-filters [data-member-filter=\"\"]');
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(row)}).hidden`), false);
      await click('#event-filters-toggle');
      assert.equal(await page.evaluate("document.getElementById('event-filters-panel').hidden"), true);
      await click('[data-event-view="quote"]');
      const layoutWidths = [];
      for (const [width, mobile] of [[360, true], [390, true], [768, false]]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width, height: 844, deviceScaleFactor: 1, mobile,
        });
        layoutWidths.push(await page.evaluate(`(() => ({
          width:innerWidth,overflow:document.documentElement.scrollWidth > innerWidth,
          sticky:getComputedStyle(document.querySelector('#event-people-view > .event-people-totals')).position,
          stickyMetrics:(() => {
            const dialog=document.getElementById('event-dialog');
            const body=document.querySelector('.event-editor-body');
            const totals=document.querySelector('#event-people-view > .event-people-totals');
            const heading=document.querySelector('#event-form > .members-dialog-heading');
            const mobile=innerWidth <= 760;
            const scrollport=mobile ? dialog : body;
            const scrollable=scrollport.scrollHeight > scrollport.clientHeight;
            scrollport.scrollTop=scrollport.scrollHeight;
            const top=totals.getBoundingClientRect().top;
            const bodyTop=body.getBoundingClientRect().top;
            const headingBottom=heading.getBoundingClientRect().bottom;
            const pinned=mobile ? Math.abs(top - headingBottom) <= 10 : top <= bodyTop + 10;
            const metrics={scrollable,scrollHeight:scrollport.scrollHeight,clientHeight:scrollport.clientHeight,top,bodyTop,headingBottom,pinned,
              scrollport:mobile ? 'dialog' : 'body',bodyOverflow:getComputedStyle(body).overflowY};
            scrollport.scrollTop=0;
            return metrics;
          })(),
          quickSettle:document.querySelector('#event-attendance .activity-person').dataset.cardAction === 'settle' &&
            !!document.querySelector('#event-attendance .activity-presence-options > summary')
        }))()`));
      }
      assert.deepEqual(layoutWidths.map(item => [item.width, item.overflow]), [[360, false], [390, false], [768, false]]);
      assert.equal(layoutWidths[0].sticky, 'sticky');
      assert.equal(layoutWidths[1].sticky, 'sticky');
      assert.equal(layoutWidths[2].sticky, 'static');
      assert.equal(layoutWidths[0].stickyMetrics.scrollable && layoutWidths[0].stickyMetrics.pinned,
        true, JSON.stringify(layoutWidths[0].stickyMetrics));
      assert.equal(layoutWidths[1].stickyMetrics.scrollable && layoutWidths[1].stickyMetrics.pinned,
        true, JSON.stringify(layoutWidths[1].stickyMetrics));
      assert.equal(layoutWidths[0].stickyMetrics.scrollport, 'dialog');
      assert.equal(layoutWidths[0].stickyMetrics.bodyOverflow, 'visible');
      assert.equal(layoutWidths[2].stickyMetrics.scrollport, 'body');
      assert.equal(layoutWidths[1].quickSettle, true);
      await click(row);
      assert.equal(await page.evaluate(`ACTIVITIES_MODEL.cents(document.querySelector(${JSON.stringify(row)}).querySelector('[data-paid]').value)`), 1000);
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(row)}).dataset.balanceState`), 'paid');
      await click(`${row} .activity-presence-options > summary`);
      await fill(`${row} [data-paid]`, "5");
      assert.equal(await page.evaluate(`ACTIVITIES_MODEL.cents(document.querySelector(${JSON.stringify(row)}).querySelector('[data-paid]').value)`), 500,
        "the three-dot menu accepts a partial payment");
      await click(row);
      assert.equal(await page.evaluate(`ACTIVITIES_MODEL.cents(document.querySelector(${JSON.stringify(row)}).querySelector('[data-paid]').value)`), 1000,
        "a card tap settles the full fee after a partial payment");
      assert.match(await page.evaluate("document.getElementById('event-totals').textContent"), /10,00/);

      await click('[data-event-view="ora"]');
      await wait("document.querySelector('#event-live-material-list input[type=checkbox]')");
      const liveState = await page.evaluate(`(() => ({
        labels:[...document.querySelectorAll('#event-live-moment .event-live-period')].map(item=>item.textContent),
        title:document.getElementById('event-live-moment').textContent,
        material:document.querySelector('#event-live-material-list').textContent,
        named:document.querySelector('#event-live-material-list input').name,
        overflow:document.documentElement.scrollWidth > innerWidth
      }))()`);
      assert.ok(liveState.labels.includes('Adesso'));
      assert.match(liveState.title, /Dopo/);
      assert.match(liveState.material, /Corde/);
      assert.equal(liveState.named, "", "the checklist does not add duplicate form fields");
      assert.equal(liveState.overflow, false);
      await click('#event-live-material-list input[type=checkbox]');
      assert.equal(await page.evaluate("document.getElementById('event-save-state').dataset.state"), 'draft');
      await click('#event-form button[type=submit]');
      await wait("document.getElementById('event-confirm-dialog').open");
      await click('#event-confirm-save');
      await wait("!document.getElementById('event-dialog').open");
      const saved = await page.evaluate(`ACCESSO.request('activities').then(data => {
        const event = data.events.find(item => item.id === ${fixture.eventId});
        return {
          paid:event.attendance.find(person => person.personId === ${fixture.personId}).paidCents,
          material:event.materials.find(item => item.title === 'Corde')
        };
      })`);
      assert.equal(saved.paid, 1000);
      assert.equal(saved.material.done, true);

      await go(`attivita.html?event=${fixture.eventId}&vista=ora`);
      await wait("document.getElementById('event-dialog')?.open && document.querySelector('#event-live-material-list input[type=checkbox]')");
      assert.equal(await page.evaluate("document.querySelector('#event-live-material-list input').checked"), true,
        "the live checklist restores its saved state");
      await page.evaluate("document.getElementById('event-live-attendance').click()");
      assert.equal(await page.evaluate("document.getElementById('event-form').dataset.view"), 'presenze');
      assert.deepEqual(page.errors, []);
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("a second authorized session can watch an activity draft without editable controls",
  { skip: !chrome, timeout: 60000 }, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-live-watch-ui-"));
    const editorDirectory = path.join(directory, "editor"), viewerDirectory = path.join(directory, "viewer");
    await fs.mkdir(editorDirectory); await fs.mkdir(viewerDirectory);
    const app = await startNasDemo();
    let editor, viewer;
    try {
      editor = await browser(editorDirectory);
      viewer = await browser(viewerDirectory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async (page, expression) => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async (page, route) => {
        await page.send("Page.navigate", { url: base + route });
        await wait(page, "document.readyState === 'complete' && !!window.ACCESSO");
      };
      await go(editor, "");
      await editor.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '7654321')`);
      await go(viewer, "");
      await viewer.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '23816938')`);
      const event = await editor.evaluate(`(async () => {
        const data = await ACCESSO.request('activities');
        return ACCESSO.request('activities/events', 'POST', {
          branch: 'L/C', kind: 'riunione', title: 'Riunione osservata',
          date: data.events[0].date, startTime: '15:00', endTime: '17:00',
          attendance: [], program: [], tasks: []
        });
      })()`);
      await go(editor, "attivita.html?event=" + event.id);
      await wait(editor, "document.getElementById('event-dialog')?.open");
      await editor.evaluate(`{
        const title = document.querySelector('#event-form [name=title]');
        title.value = 'Riunione aggiornata live';
        title.dispatchEvent(new Event('input', {bubbles:true}));
      }`);
      await go(viewer, "attivita.html?event=" + event.id);
      await wait(viewer, "document.getElementById('activity-watch-dialog')?.open");
      await wait(viewer, "document.getElementById('activity-watch-heading').textContent === 'Riunione aggiornata live'");
      assert.equal(await viewer.evaluate(`!!document.querySelector(
        '#activity-watch-content input, #activity-watch-content select, #activity-watch-content textarea, #activity-watch-content button')`), false);
      assert.match(await viewer.evaluate("document.getElementById('activity-watch-owner').textContent"), /sola lettura/);
      assert.deepEqual(editor.errors, []);
      assert.deepEqual(viewer.errors, []);
    } finally {
      if (viewer) await viewer.stop();
      if (editor) await editor.stop();
      await app.stop();
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("Messa follows one Sunday liturgy at /messa and shares its prayer intentions",
  { skip: !chrome, timeout: 120000 }, async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-messa-browser-"));
    const nextSunday = activitiesModel.nextSunday(activitiesModel.clock().date);
    const saturday = new Date(nextSunday + "T00:00:00Z");
    saturday.setUTCDate(saturday.getUTCDate() - 1);
    const fakeNow = saturday.toISOString().slice(0, 10) + "T18:00:00Z";
    const dateLabel = new Intl.DateTimeFormat("it-IT", {
      timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric",
    }).format(new Date(nextSunday + "T00:00:00Z"));
    const sections = [
      ["Antifona", "Antifona della domenica.\nSi dice il Gloria."],
      ["Colletta", "Preghiera propria della domenica.\nPrima frase del versetto.\nSeconda frase del versetto.\nOppure:\nSeconda preghiera.\nPrimo verso alternativo.\nSecondo verso alternativo."],
      ["Prima lettura", "Lettura della domenica.\nPrimo versetto.\nSecondo versetto.\nParola di Dio."],
      ["Salmo responsoriale", "R. Ritornello del salmo.\nVerso della strofa. R.\nSeconda strofa. R."],
      ["Seconda lettura", "Seconda lettura della domenica.\nPrimo versetto.\nParola di Dio."],
      ["Acclamazione al Vangelo", "Alleluia, alleluia."],
      ["Vangelo", "Dal Vangelo secondo Giovanni\nGv 1,1-10\nIl testo del Vangelo.\nParola del Signore."],
      ["Orazione sulle offerte", "Preghiera sulle offerte."],
      ["Prefazio", "Prefazio proprio della domenica."],
      ["Antifona alla comunione", "Antifona della comunione. (Cf. Sal 97,3)\n&amp;nbsp;\nOppure:\nAntifona alternativa. ( Gv 1,14 )"],
      ["Orazione dopo la comunione", "Preghiera dopo la comunione."],
    ];
    const ceiPage = `<!doctype html><main id="cci_documenti_main_content">
      <span class="cci-data-estesa-liturgia">${dateLabel}</span>
      <h3 class="cci_content_single_title">DOMENICA DEL TEMPO ORDINARIO - ANNO A</h3>
      ${sections.map(([title, text]) => `<div class="cci-liturgia-giorno-dettagli-content">
        <h2 class="cci-liturgia-giorno-section-title">${title}</h2>
        ${title === "Vangelo" ? '<h3 class="cci-liturgia-giorno-section-subtitle">In mezzo a voi sta uno che non conoscete.</h3>' : ""}
        <div class="cci-liturgia-giorno-section-content"><p>${text}</p></div>
      </div>`).join("")}
    </main><div class="col-md-4 cci-sidebar-container"></div>`;
    const prayerHome = '<a href="/domenica/#10618" title="Preghiera dei fedeli">Preghiera dei fedeli</a>';
    const prayerPage = `<section id="10618"><h2>Preghiera dei fedeli</h2><p>
      C - Introduzione autentica.<br /><br />
      Lettore - Preghiamo insieme:<br />Vieni, Signore Gesù!<br /><br />
      1. Per la Chiesa: annunci il Vangelo.<br /><br />
      C - Accogli la nostra preghiera.<br />A - Amen.
    </p></section>`;
    let prayerFetchCount = 0;
    const app = await startNasDev({
      basePath: "/agesci-canicattini1",
      censusCodes: "23816938",
      liturgyFetch: async () => new Response(ceiPage, {
        status: 200, headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
      prayerFetch: async () => new Response(
        prayerFetchCount++ ? prayerPage : prayerHome,
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
      ),
    });
    let page;
    try {
      page = await browser(profile);
      const base = app.origin + "/agesci-canicattini1";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          try {
            if (await page.evaluate(expression)) return;
          } catch (error) {
            throw new Error("Wait failed for " + expression + ": " + error.message);
          }
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
        const RealDate = Date;
        window.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [${JSON.stringify(fakeNow)}])); }
          static now() { return new RealDate(${JSON.stringify(fakeNow)}).getTime(); }
        };
      }` });
      await page.send("Page.navigate", { url: base + "/" });
      await wait("document.readyState === 'complete' && !document.getElementById('messa-home-link').hidden");
      await page.send("Page.navigate", { url: base + "/messa" });
      await wait("document.readyState === 'complete' && !document.getElementById('messa-content').hidden");
      await wait("document.getElementById('messa-liturgy-status').textContent.includes('pronti')");
      await wait("document.getElementById('messa-faithful-status').textContent.includes('La Domenica')");
      const publicPrayer = await page.evaluate(`({
        editorExists: !!document.getElementById('messa-faithful-editor'),
        readonlyHidden: document.getElementById('messa-faithful-readonly').hidden,
        readonlyText: document.getElementById('messa-faithful-readonly').textContent,
        speakers: [...document.querySelectorAll('#messa-faithful-readonly .messa-turn-speaker')]
          .map(item => item.textContent.trim()),
        prayerVerseLines: [...document.querySelectorAll('#messa-faithful-readonly .messa-turn--reader')]
          .find(item => item.textContent.includes('Preghiamo insieme:'))?.textContent
          .split(String.fromCharCode(10)).map(line => line.trim()),
        assemblyWeight: getComputedStyle(document.querySelector('#messa-faithful-readonly .messa-turn--assembly'))
          .fontWeight,
        source: document.querySelector('#messa-faithful-status a')?.href,
        prayerLoaded: document.getElementById('messa-faithful-status').classList.contains('messa-status--loaded'),
        liturgyLoaded: document.getElementById('messa-liturgy-status').classList.contains('messa-status--loaded'),
        statusAtEnd: document.querySelector('.messa-prayer').lastElementChild.id === 'messa-faithful-status'
      })`);
      assert.equal(publicPrayer.editorExists, false);
      assert.equal(publicPrayer.readonlyHidden, false);
      assert.match(publicPrayer.readonlyText, /Introduzione autentica/);
      assert.doesNotMatch(publicPrayer.readonlyText, /raccogli.*ascolto della Parola/i);
      assert.deepEqual(publicPrayer.speakers.slice(0, 3), ['C -', 'L -', 'C -']);
      assert.deepEqual(publicPrayer.prayerVerseLines, ['L - Preghiamo insieme:', 'Vieni, Signore Gesù!']);
      assert.ok(Number(publicPrayer.assemblyWeight) >= 700);
      assert.equal(publicPrayer.source, 'https://www.la-domenica.it/domenica/#10618');
      assert.equal(publicPrayer.prayerLoaded, true);
      assert.equal(publicPrayer.liturgyLoaded, true);
      assert.equal(publicPrayer.statusAtEnd, true);
      await page.send("Page.navigate", { url: base + "/area-riservata/" });
      await wait("document.readyState === 'complete' && !!window.ACCESSO");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '23816938')`);
      await page.send("Page.navigate", { url: base + "/messa" });
      await wait("document.readyState === 'complete' && !document.getElementById('messa-content').hidden");
      await wait("document.getElementById('messa-liturgy-status').textContent.includes('pronti')");
      await wait("document.getElementById('messa-faithful-status').textContent.includes('La Domenica')");
      assert.deepEqual(await page.evaluate(`({
        editorExists: !!document.getElementById('messa-faithful-editor'),
        readonlyHidden: document.getElementById('messa-faithful-readonly').hidden,
        saveButtonExists: !!document.getElementById('messa-faithful-save'),
        statusAtEnd: document.querySelector('.messa-prayer').lastElementChild.id === 'messa-faithful-status'
      })`), { editorExists: false, readonlyHidden: false, saveButtonExists: false, statusAtEnd: true });
      await wait("document.querySelectorAll('.messa-rite-section').length === 8");
      await wait("document.querySelector('#messa-intro .messa-turn--assembly .messa-turn-speaker')");
      const participation = await page.evaluate(`(() => ({
        introSpeakers: [...document.querySelectorAll('#messa-intro .messa-turn-speaker')]
          .map(item => item.textContent.trim()),
        assemblyReplies: [...document.querySelectorAll('#messa-intro .messa-turn--assembly')]
          .map(item => item.textContent),
        assemblyTag: document.querySelector('#messa-intro .messa-turn--assembly')?.tagName,
        celebrantLabels: [...document.querySelectorAll('#messa-intro .messa-turn--minister .messa-turn-speaker')]
          .map(item => item.textContent.trim()),
        assemblyLabels: [...document.querySelectorAll('#messa-intro .messa-turn--assembly .messa-turn-speaker')]
          .map(item => item.textContent.trim()),
        speechHasWrapperSpan: !!document.querySelector('#messa-intro .messa-turn--minister span:not(.messa-turn-speaker)'),
        assemblyAlign: getComputedStyle(document.querySelector('#messa-intro .messa-turn--assembly')).textAlign,
        celebrantAlign: getComputedStyle(document.querySelector('#messa-intro .messa-turn--minister')).textAlign,
        celebrantRoleWeight: getComputedStyle(document.querySelector('#messa-intro .messa-turn-speaker')).fontWeight,
        statusVisible: getComputedStyle(document.getElementById('messa-liturgy-status')).position !== 'absolute',
        shortResponseEmphasized: document.querySelector('#messa-intro .messa-turn--response')?.textContent,
        pause: document.querySelector('#messa-intro .messa-rubric--pause')?.textContent,
        creedRole: document.querySelector('#messa-creed .messa-turn-speaker')?.textContent.trim(),
        creedEmphasized: document.querySelector('#messa-creed .messa-turn--assembly')?.classList.contains('messa-turn--response'),
        guide: !!document.querySelector('.messa-participation-guide'),
      }))()`);
      assert.ok(participation.introSpeakers.includes('Celebrante:'));
      assert.ok(participation.introSpeakers.includes('C -'));
      assert.ok(participation.introSpeakers.includes('Assemblea:'));
      assert.ok(participation.introSpeakers.includes('A -'));
      assert.ok(participation.assemblyReplies.some(text => /A -\s+E con il tuo spirito\./.test(text)));
      assert.equal(participation.assemblyTag, 'P');
      assert.equal(participation.celebrantLabels[0], 'Celebrante:');
      assert.ok(participation.celebrantLabels.slice(1).includes('C -'));
      assert.equal(participation.assemblyLabels[0], 'Assemblea:');
      assert.ok(participation.assemblyLabels.slice(1).includes('A -'));
      assert.equal(participation.speechHasWrapperSpan, false);
      assert.equal(participation.assemblyAlign, 'right');
      assert.equal(participation.celebrantAlign, 'left');
      assert.equal(participation.celebrantRoleWeight, '500');
      assert.equal(participation.statusVisible, false);
      assert.match(participation.shortResponseEmphasized, /Amen\./);
      assert.equal(participation.pause, 'Breve silenzio.');
      assert.equal(participation.creedRole, 'A -');
      assert.equal(participation.creedEmphasized, false);
      assert.equal(participation.guide, false);

      const rendered = await page.evaluate(`(() => {
        const content = document.getElementById('messa-content');
        return {
          date: document.getElementById('messa-date').textContent,
          text: content.innerText,
          headings: [...content.querySelectorAll('.messa-step > h2')].map(item => item.textContent),
          psalm: (() => {
            const article = [...content.querySelectorAll('#messa-word .messa-daily-section')]
              .find(item => item.querySelector('h3')?.textContent === 'Salmo responsoriale');
            const paragraph = article?.querySelector('p');
            return {
              responses: [...(paragraph?.querySelectorAll('.messa-psalm-response') || [])]
                .map(item => item.textContent),
              verses: paragraph?.querySelectorAll('.messa-psalm-verse').length || 0,
              verseMargin: paragraph?.querySelector('.messa-psalm-verse') &&
                getComputedStyle(paragraph.querySelector('.messa-psalm-verse')).marginBottom,
              quoteBlocks: paragraph?.querySelectorAll('blockquote').length || 0,
              indent: paragraph ? getComputedStyle(paragraph).marginLeft : null,
            };
          })(),
          gospel: (() => {
            const article = [...content.querySelectorAll('#messa-word .messa-daily-section')]
              .find(item => item.querySelector('h3')?.textContent === 'Vangelo');
            return {
              headings: [...(article?.querySelectorAll('h3') || [])].map(item => item.textContent),
              theme: article?.querySelector('.messa-reading-theme')?.textContent,
              source: article?.querySelector('.messa-reading-source')?.textContent,
              reference: article?.querySelector('.messa-reading-reference')?.textContent,
              text: article?.querySelector('.messa-reading-body')?.textContent,
              responseRubrics: [...(article?.querySelectorAll('.messa-reading-acclamation .messa-rubric') || [])]
                .map(item => item.textContent),
              responseTurns: [...(article?.querySelectorAll('.messa-reading-acclamation .messa-turn') || [])]
                .map(item => item.textContent),
              greeting: [...document.querySelectorAll('#messa-word .messa-reading-acclamation .messa-turn')]
                .find(item => item.textContent.includes('Dal Vangelo secondo'))?.textContent.trim(),
            };
          })(),
          readingTools: {
            visible: !document.getElementById('messa-reading-tools').hidden,
            menuHidden: document.getElementById('messa-reading-menu').hidden,
          },
          readingEndings: [...document.querySelectorAll('#messa-word .messa-daily-section')]
            .filter(article => /^(?:prima|seconda) lettura$/i.test(article.querySelector('h3')?.textContent.trim() || ''))
            .map(article => ({
              body: article.querySelector('.messa-reading-body')?.textContent,
              acclamation: article.querySelector('.messa-reading-acclamation')?.innerText,
            })),
          wordText: document.querySelector('#messa-word').innerText,
          staticAcclamationHeading: [...document.querySelectorAll('#messa-word h3')]
            .some(item => item.textContent === 'Acclamazioni della Parola'),
          entranceTitle: document.querySelector('#messa-entrance-antiphon h3')?.textContent,
          entranceText: document.querySelector('#messa-entrance-antiphon .messa-reading-body')?.textContent,
          gloriaHidden: document.getElementById('messa-gloria').hidden,
          gloriaText: document.getElementById('messa-gloria').innerText,
          wordHeadings: [...document.querySelectorAll('#messa-word h3')].map(item => item.textContent),
          collect: (() => {
            const article = document.querySelector('#messa-collect .messa-daily-section');
            return {
              title: article?.querySelector('h3')?.textContent,
              opening: article?.querySelector('.messa-collect-prayer')?.textContent,
              openingWhiteSpace: article?.querySelector('.messa-collect-prayer') &&
                getComputedStyle(article.querySelector('.messa-collect-prayer')).whiteSpace,
              label: article?.querySelector('.messa-collect-option-label')?.textContent,
              labelWeight: article?.querySelector('.messa-collect-option-label') &&
                getComputedStyle(article.querySelector('.messa-collect-option-label')).fontWeight,
              labelColor: article?.querySelector('.messa-collect-option-label') &&
                getComputedStyle(article.querySelector('.messa-collect-option-label')).color,
              alternative: article?.querySelector('.messa-collect-alternative')?.textContent,
              alternativeWhiteSpace: article?.querySelector('.messa-collect-alternative') &&
                getComputedStyle(article.querySelector('.messa-collect-alternative')).whiteSpace,
            };
          })(),
          riteVerseLines: (() => {
            const lines = (selector, phrase) => {
              const turn = [...document.querySelectorAll(selector)].find(item => item.textContent.includes(phrase));
              return turn?.textContent.split(String.fromCharCode(10)).map(line => line.trim()) || [];
            };
            return {
              confiteor: lines('#messa-intro .messa-turn', 'Confesso a Dio'),
              gloria: lines('#messa-gloria .messa-turn', 'Gloria a Dio'),
              father: lines('#messa-communion .messa-turn', 'Padre nostro'),
            };
          })(),
          order: ['messa-entrance-antiphon','messa-intro','messa-gloria','messa-collect','messa-word',
            'messa-creed','messa-faithful-heading','messa-offering',
            'messa-offering-prayer','messa-preface','messa-eucharistic-prayer','messa-communion',
            'messa-communion-antiphon','messa-after-communion','messa-conclusion-text']
            .map(id => document.getElementById(id).getBoundingClientRect().top),
          dateControls: content.querySelectorAll('input[type="date"]').length,
          dateDisclosures: content.querySelectorAll('.messa-date-controls').length,
          iframes: content.querySelectorAll('iframe').length,
          communionAntiphonFollowsRite:
            document.getElementById('messa-communion-antiphon').previousElementSibling?.id === 'messa-communion',
          communionAntiphonText:
            document.querySelector('#messa-communion-antiphon .messa-reading-body')?.textContent,
          publicLinks: [...content.querySelectorAll('a')].map(link => link.href),
        };
      })()`);
      assert.equal(rendered.date, dateLabel);
      assert.match(rendered.text, /Antifona della domenica/);
      assert.doesNotMatch(rendered.entranceText, /Si dice il Gloria/);
      assert.equal(rendered.gloriaHidden, false);
      assert.match(rendered.gloriaText, /Gloria a Dio nell’alto dei cieli/);
      assert.match(rendered.text, /Preghiera propria della domenica/);
      assert.match(rendered.text, /Lettura della domenica/);
      assert.equal(rendered.entranceTitle, 'Antifona d’ingresso');
      assert.equal(rendered.wordHeadings[0], 'Prima lettura');
      assert.equal(rendered.staticAcclamationHeading, false);
      assert.deepEqual(rendered.collect, {
        title: 'Orazione colletta',
        opening: 'Preghiera propria della domenica.\nPrima frase del versetto.\nSeconda frase del versetto.',
        openingWhiteSpace: 'pre-line',
        label: 'Oppure',
        labelWeight: '400',
        labelColor: 'rgb(74, 51, 100)',
        alternative: 'Seconda preghiera.\nPrimo verso alternativo.\nSecondo verso alternativo.',
        alternativeWhiteSpace: 'pre-line',
      });
      assert.deepEqual(rendered.psalm, {
        responses: ["R. Ritornello del salmo.", "R.", "R."],
        verses: 2,
        verseMargin: "12.8px",
        quoteBlocks: 0,
        indent: "0px",
      });
      assert.deepEqual(rendered.gospel, {
        headings: ["Vangelo"],
        theme: "In mezzo a voi sta uno che non conoscete.",
        source: "Dal Vangelo secondo Giovanni",
        reference: "Gv 1,1-10",
        text: "Il testo del Vangelo.",
        responseRubrics: ["Al termine:", "Seguono l’omelia e un breve silenzio."],
        responseTurns: ["C - Parola del Signore.", "A - Lode a te, o Cristo."],
        greeting: "C - Dal Vangelo secondo Giovanni.",
      });
      assert.deepEqual(rendered.readingTools, { visible: true, menuHidden: true });
      await page.evaluate(`document.getElementById('messa-reading-menu-toggle').click()`);
      assert.equal(await page.evaluate("document.getElementById('messa-reading-menu').hidden"), false);
      await page.evaluate(`document.getElementById('messa-reading-smaller').click()`);
      assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.messa-reading-body')).fontSize"), "14.4px");
      await page.evaluate(`document.getElementById('messa-reading-larger').click()`);
      assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.messa-reading-body')).fontSize"), "16px");
      assert.deepEqual(rendered.readingEndings, [
        {
          body: "Lettura della domenica.\nPrimo versetto.\nSecondo versetto.",
          acclamation: "Lettore: Parola di Dio.\n\nA - Rendiamo grazie a Dio.",
        },
        {
          body: "Seconda lettura della domenica.\nPrimo versetto.",
          acclamation: "Lettore: Parola di Dio.\n\nA - Rendiamo grazie a Dio.",
        },
      ]);
      const acclamationOrder = [
        "Prima lettura",
        "Lettore: Parola di Dio.",
        "A - Rendiamo grazie a Dio.",
        "Salmo responsoriale",
        "Seconda lettura",
        "Lettore: Parola di Dio.",
        "A - Rendiamo grazie a Dio.",
        "Acclamazione al Vangelo",
        "Al Vangelo:",
        "Il Signore sia con voi.",
        "Vangelo",
        "Parola del Signore.",
        "A - Lode a te, o Cristo.",
      ];
      let wordSearchStart = 0;
      for (const phrase of acclamationOrder) {
        const index = rendered.wordText.indexOf(phrase, wordSearchStart);
        assert.notEqual(index, -1, `missing liturgical text in order: ${phrase}`);
        wordSearchStart = index + phrase.length;
      }
      assert.match(rendered.text, /Prefazio proprio della domenica/);
      assert.match(rendered.text, /Preghiera dopo la comunione/);
      assert.match(rendered.text, /Padre nostro/);
      assert.match(rendered.text, /Preghiera eucaristica II/);
      assert.deepEqual(rendered.riteVerseLines.confiteor, [
        "A - Confesso a Dio onnipotente e a voi, fratelli e sorelle,",
        "che ho molto peccato in pensieri, parole, opere e omissioni;",
        "per mia colpa, mia colpa, mia grandissima colpa.",
        "E supplico la beata sempre Vergine Maria,",
        "gli angeli, i santi e voi, fratelli e sorelle,",
        "di pregare per me il Signore Dio nostro.",
      ]);
      assert.equal(rendered.riteVerseLines.gloria.length, 15);
      assert.equal(rendered.riteVerseLines.father.length, 9);
      assert.doesNotMatch(rendered.text, /PDF|Lezionario|Messa oggi/i);
      assert.deepEqual(rendered.headings, [
        "Riti di introduzione", "Liturgia della Parola", "Liturgia eucaristica", "Riti di conclusione",
      ]);
      assert.ok(rendered.order.every((position, index, positions) => index === 0 || position >= positions[index - 1]),
        "the texts are arranged in liturgical order");
      assert.equal(rendered.dateControls, 1);
      assert.equal(rendered.dateDisclosures, 1);
      assert.equal(await page.evaluate("document.querySelector('.messa-date-controls').open"), false,
        "date navigation stays discreet until requested");
      assert.equal(rendered.iframes, 0);
      assert.equal(rendered.communionAntiphonFollowsRite, true);
      assert.match(rendered.text, /Il Corpo di Cristo\./);
      assert.match(rendered.text, /Amen\./);
      assert.equal(rendered.communionAntiphonText,
        'Antifona della comunione.\n(Cf. Sal 97,3)\n\nOppure:\nAntifona alternativa.\n(Gv 1,14)');
      assert.deepEqual(rendered.publicLinks, ['https://www.la-domenica.it/domenica/#10618']);

      assert.equal(await page.evaluate("document.querySelector('.messa-prayer').lastElementChild.id"),
        'messa-faithful-status');
      await page.evaluate(`{
        const picker = document.getElementById('messa-date-picker');
        picker.value = '2026-12-25';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      }`);
      await wait("document.getElementById('messa-date').textContent.includes('25 dicembre 2026')");
      assert.equal(await page.evaluate("document.getElementById('messa-date-picker').value"), "2026-12-25");
      await page.evaluate("document.querySelector('.messa-date-controls').open = true");
      assert.equal(await page.evaluate("document.getElementById('messa-date-picker').checkVisibility()"), true,
        "the date picker is available after opening the date controls");
      await page.evaluate("document.getElementById('messa-date-next').click()");
      assert.equal(await page.evaluate("document.getElementById('messa-date-picker').value"), "2026-12-26");
      await page.evaluate("document.getElementById('messa-date-previous').click()");
      assert.equal(await page.evaluate("document.getElementById('messa-date-picker').value"), "2026-12-25");
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

test("branch chiefs land on today's program, including the last camp day, across five screen formats",
  { skip: !chrome, timeout: 120000 }, async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-live-browser-"));
    const app = await startNasDev({ basePath: "/agesci-canicattini1", censusCodes: "7654321,7654322,7654323" });
    let page;
    try {
      page = await browser(directory);
      const base = app.origin + "/agesci-canicattini1/area-riservata/";
      const wait = async expression => {
        for (let attempt = 0; attempt < 200; attempt++) {
          if (await page.evaluate(expression)) return;
          await delay(25);
        }
        throw new Error("Timed out waiting for: " + expression);
      };
      const go = async route => {
        await page.send("Page.navigate", { url: base + route });
        await wait("document.readyState === 'complete' && !!window.ACCESSO");
      };
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
        const RealDate = Date;
        window.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : ['2027-01-05T09:00:00Z'])); }
          static now() { return new RealDate('2027-01-05T09:00:00Z').getTime(); }
        };
      }` });
      await go("");
      await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '23816938')`);
      const assignmentTest = await page.evaluate(`(async () => {
        window.testChiefs = {};
        const people = (await ACCESSO.request('people')).people;
        for (const [index, branch] of ['L/C','E/G','R/S'].entries()) {
          const chief = people.find(person => person.code === String(7654321 + index));
          await ACCESSO.request('people/' + chief.id, 'PATCH', {serviceBranch:branch});
          window.testChiefs[branch] = chief.id;
          await ACCESSO.request('members', 'POST', {code:'49000'+index, branch,
            profile:{givenName:'Socio', surname:'Prova'}, values:branch === 'L/C' ? {sestiglia:'Bianchi'} :
              branch === 'E/G' ? {squadriglia:'Aironi'} : {}});
          await ACCESSO.request('activities/events', 'POST', {branch,
            kind:branch === 'R/S' ? 'route' : branch === 'E/G' ? 'uscita' : 'riunione',
            title:'Oggi con la branca ' + branch, date:branch === 'L/C' ? '2027-01-05' : '2027-01-02',
            endDate:'2027-01-05', attendance:[], tasks:[], program:[
              {date:'2027-01-04',time:'22:00',title:'Il momento di ieri'},
              {date:'2027-01-05',time:'09:00',title:'Gioco nel bosco',place:'Prato della base',
                description:'Dividere i ragazzi in squadre e spiegare il gioco.',materials:'Corde e cartelloni'},
              {date:'2027-01-05',time:'11:00',title:'Cerchio e verifica'}
            ].filter(item => branch !== 'L/C' || item.date === '2027-01-05'),
            ...(branch === 'L/C' ? {startTime:'08:30',endTime:'17:00'} : {})});
        }
        const unitless = await ACCESSO.request('members', 'POST', {code:'490003', branch:'E/G',
          profile:{givenName:'Socio', surname:'Senza squadriglia'}, values:{}});
        const aironi = (await ACCESSO.request('members')).units.find(unit =>
          unit.branch === 'E/G' && unit.name === 'Aironi');
        const attendanceEvent = await ACCESSO.request('activities/events', 'POST', {
          branch:'E/G', kind:'riunione', title:'Riunione assegnazione squadriglia',
          date:'2027-01-05', startTime:'08:30', endTime:'17:00',
          attendance:[{personId:unitless.member.id, status:'assente'}], tasks:[], program:[],
        });
        await ACCESSO.request('activities/paths', 'POST', {branch:'E/G', kind:'badge',
          personId:unitless.member.id, title:'Percorso senza squadriglia',
          steps:[{title:'Tappa di prova',done:false}], closed:false});
        return {
          eventId:attendanceEvent.id, memberId:unitless.member.id,
          revision:unitless.member.revision, unitId:aironi.id,
        };
      })()`);
      assert.deepEqual(await page.evaluate(`ACCESSO.request('activities').then(data => {
        const event = data.events.find(item => item.title === 'Oggi con la branca L/C');
        return [event.kind, event.startTime, event.endTime, event.endDate];
      })`), ['riunione', '08:30', '17:00', '2027-01-05']);
      assert.deepEqual(await page.evaluate(`ACCESSO.request('activities').then(data => {
        const event = data.events.find(item => item.title === 'Oggi con la branca L/C');
        const live = ACTIVITIES_MODEL.liveProgram(event, new Date('2027-01-05T09:00:00Z'));
        return [live.active, live.current?.endTime, live.next?.endTime];
      })`), [true, '11:00', '17:00']);
      const chiefs = await page.evaluate("window.testChiefs");
      const images = [];
      const shot = async name => {
        const { data } = await page.send("Page.captureScreenshot", { format: "png" });
        images.push({ name, data });
        if (process.env.ACTIVITIES_SCREENSHOTS) {
          await fs.mkdir(process.env.ACTIVITIES_SCREENSHOTS, { recursive: true });
          await fs.writeFile(path.join(process.env.ACTIVITIES_SCREENSHOTS, name + ".png"), Buffer.from(data, "base64"));
        }
      };
      for (const [branch, color] of [["L/C", "rgb(211, 168, 23)"], ["E/G", "rgb(57, 130, 88)"], ["R/S", "rgb(188, 78, 80)"]]) {
        await page.evaluate(`ACCESSO.request('auth/view-as', 'POST', {personId:${chiefs[branch]}})`);
        for (const [label, width, height] of [["telefono compatto",390,844], ["telefono ampio",430,932],
          ["tablet",820,1180], ["portatile",1366,768], ["desktop",1920,1080]]) {
          await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:width < 500 });
          await go("");
          const nextTime = branch === "L/C" ? "11:00–17:00" : "11:00";
          await wait("document.getElementById('dashboard-event-title').textContent.startsWith('Oggi con') && " +
            `document.getElementById('dashboard-event-next').textContent.includes(${JSON.stringify(nextTime)})`);
          const dashboard = await page.evaluate(`(() => {
            const panel = document.getElementById('dashboard-event-panel'), action = document.getElementById('dashboard-event-action');
            return {branch:document.getElementById('reserved-content').dataset.branch,
              title:document.getElementById('dashboard-title').textContent,
              color:getComputedStyle(panel).borderTopColor,
              first:panel.getBoundingClientRect().top <= document.getElementById('dashboard-overview').getBoundingClientRect().top,
              actionVisible:action.getBoundingClientRect().bottom <= innerHeight,
              overflow:document.documentElement.scrollWidth > innerWidth,
              details:document.getElementById('dashboard-event-details').textContent,
              now:document.getElementById('dashboard-event-moment').textContent,
              next:document.getElementById('dashboard-event-next').textContent,
              stats:!document.getElementById('dashboard-metrics').hidden,
              urls:[...document.querySelectorAll('#dashboard-branch-tools a')].map(link=>link.getAttribute('href'))};
          })()`);
          assert.equal(dashboard.branch, branch);
          assert.equal(dashboard.color, color);
          assert.equal(dashboard.first, true);
          assert.equal(dashboard.actionVisible, true, `${branch} ${label}: primary action must be above the fold`);
          assert.equal(dashboard.overflow, false);
          assert.equal(dashboard.stats, false);
          if (branch === "L/C") assert.match(dashboard.details, /08:30–17:00/);
          assert.equal(dashboard.now, "09:00–11:00 · Gioco nel bosco");
          assert.match(dashboard.next, branch === "L/C"
            ? /11:00–17:00 · Cerchio e verifica/ : /11:00 · Cerchio e verifica/);
          await shot(label + "-live-home-" + branch.replace("/", ""));
          await page.evaluate("document.getElementById('dashboard-event-action').click()");
          await wait("document.getElementById('event-dialog')?.open");
          assert.equal(await page.evaluate("document.activeElement.id"), "event-live");
          assert.equal(await page.evaluate("document.getElementById('event-live').hidden"), false);
          assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#event-program .activity-program-item')].map(row => [
            row.querySelector('[name^="program-title-"]').value, row.dataset.timeState])`),
          branch === "L/C" ? [["Gioco nel bosco", "current"], ["Cerchio e verifica", "upcoming"]] :
            [["Il momento di ieri", "past"], ["Gioco nel bosco", "current"], ["Cerchio e verifica", "upcoming"]]);
          assert.deepEqual(await page.evaluate(`(() => {
            const row = [...document.querySelectorAll('#event-program .activity-program-item')]
              .find(item => item.dataset.timeState === 'current');
            const badge = row.querySelector('.program-now').getBoundingClientRect();
            return { hidden: row.querySelector('.program-now').hidden,
              above: badge.bottom <= row.getBoundingClientRect().top + 1 };
          })()`), { hidden: false, above: true }, `${branch} ${label}: In corso sits above its program card`);
          assert.match(await page.evaluate("document.getElementById('event-live-moment').textContent"), /Gioco nel bosco.*Prato della base.*Corde e cartelloni/);
          await shot(label + "-live-programma-" + branch.replace("/", ""));
          // A clock refresh must not reset unsaved attendance or reopen the editor.
          await page.evaluate(`{
            const select = document.querySelector('#event-attendance select');
            select.value='presente'; select.dispatchEvent(new Event('change',{bubbles:true}));
            dispatchEvent(new Event('focus'));
          }`);
          assert.equal(await page.evaluate("document.querySelector('#event-attendance select').value"), "presente");
          await page.evaluate("document.getElementById('event-live-attendance').click()");
          assert.equal(await page.evaluate("document.activeElement.matches('#event-attendance .activity-person[tabindex=\"0\"]')"), true);
          await page.evaluate("document.getElementById('event-dialog').close()");
          for (const href of dashboard.urls.filter(href => href.includes("#"))) {
            await go(href);
            await wait("!document.getElementById('activities-app').hidden");
            const id = href.split("#")[1];
            assert.equal(await page.evaluate(`document.getElementById(${JSON.stringify(id)}).hidden`), false, "branch shortcut opens its section");
            assert.equal(await page.evaluate("document.getElementById('activities-branch').closest('label').hidden"), true,
              `${branch}: the chief does not need a branch selector`);
            const navigationShortcuts = await page.evaluate(`(() => ({
              menuHasMembers:!!document.querySelector('.reserved-links a[href$="soci.html"]'),
              menuHasDocuments:!!document.querySelector('.reserved-links a[href$="documenti.html"]'),
              menuHasCanzoniere:!!document.querySelector('.reserved-links a[href$="canzoniere.html"]'),
              pageLinkCount:document.querySelectorAll('.activities-page > .members-heading > a[href="soci.html"]').length
            }))()`);
            assert.equal(navigationShortcuts.menuHasMembers, true, `${branch}: Libro soci remains in the shared menu`);
            assert.equal(navigationShortcuts.menuHasDocuments, true, `${branch}: documenti are in the shared menu`);
            assert.equal(navigationShortcuts.menuHasCanzoniere, true, `${branch}: Canzoniere is in the shared menu`);
            assert.equal(navigationShortcuts.pageLinkCount, 0,
              `${branch} ${label}: Libro soci uses only the shared navigation`);
            assert.deepEqual(await page.evaluate(`(() => ({
              branch: document.getElementById('reserved-content').dataset.branch,
              label: document.querySelector('.branch-identity-marker').textContent.trim(),
              icon: document.querySelector('.branch-identity-marker img').getAttribute('src').split('/').pop()
            }))()`), { branch, label: "Branca " + branch, icon:
              branch === "L/C" ? "branca-lc-cappellino.svg" :
                branch === "E/G" ? "branca-eg-tenda.svg" : "branca-rs-forcola.svg" },
            `${branch}: the shared content margin shows the right branch graphic`);
            const identityLayout = await page.evaluate(`(() => {
              const marker = document.querySelector('.branch-identity-marker');
              const heading = marker.closest('.branch-heading-title');
              const title = heading?.querySelector('h1');
              const markerRect = marker.getBoundingClientRect();
              const titleRect = title?.getBoundingClientRect();
              return {visible:!marker.hidden, integrated:!!title && marker.parentElement === heading,
                sameLine:!!titleRect && Math.abs(markerRect.top + markerRect.height / 2 -
                  (titleRect.top + titleRect.height / 2)) < 6,
                iconWidth:marker.querySelector('img').getBoundingClientRect().width,
                desktopStripe:getComputedStyle(document.getElementById('reserved-content'),'::after').display};
            })()`);
            assert.equal(identityLayout.integrated, true, `${branch} ${label}: identity is integrated with the page title`);
            assert.equal(identityLayout.sameLine, true, `${branch} ${label}: identity shares the title row`);
            assert.equal(identityLayout.desktopStripe, "none", `${branch} ${label}: no detached desktop rail`);
            if (width <= 1024) {
              assert.equal(identityLayout.visible, true, `${branch} ${label}: branch remains visible on compact screens`);
              assert.ok(identityLayout.iconWidth >= (width <= 430 ? 28 : 36),
                `${branch} ${label}: branch icon remains readable: ${JSON.stringify(identityLayout)}`);
            }
          }
          t.diagnostic(branch + " " + label + ": live home, current program and shortcuts");
        }
        if (branch === "E/G") {
          await go("attivita.html");
          await wait("!document.getElementById('activities-app').hidden");
          await page.evaluate("document.getElementById('paths-tab').click()");
          await wait("!document.getElementById('paths-panel').hidden");
          assert.equal(await page.evaluate(`(() => {
            const panel = document.getElementById('paths-panel');
            const group = [...panel.querySelectorAll('.activity-path-unit')].find(item =>
              item.textContent.includes('Senza squadriglia'));
            return !!group && [...group.querySelectorAll('.path-row')].some(row =>
              row.textContent.includes('Socio Senza squadriglia') &&
              row.textContent.includes('Percorso senza squadriglia'));
          })()`), true, "paths without an assigned squadron remain visible and updatable");
          assert.equal(await page.evaluate(`(() => {
            const group = document.querySelector('#paths-members .activity-path-unit[data-branch="E/G"]');
            const summary = group?.querySelector(':scope > summary');
            const label = summary?.querySelector('span')?.textContent || '';
            const identity = window.SOCI_MODEL.patrolIdentity(label.slice(0, label.lastIndexOf(' · ')));
            const colors = getComputedStyle(summary, '::after');
            const symbol = summary?.firstElementChild;
            return !!identity &&
              symbol?.matches('svg[aria-label^="Guidone della squadriglia"]') &&
              getComputedStyle(symbol).width === '64px' &&
              colors.display !== 'none' && colors.width === '92px' &&
              group.style.getPropertyValue('--unit-color') === identity.color &&
              group.style.getPropertyValue('--unit-color-secondary') === identity.color2;
          })()`), true, "E/G path groups show the same guidone and patrol colors as the Libro soci");
          await page.evaluate(`ACCESSO.request('members/units/assign', 'PATCH', {
              memberId:${assignmentTest.memberId}, revision:${assignmentTest.revision},
              unitId:${assignmentTest.unitId}, role:'Squadrigliere',
          })`);
          await go("attivita.html?event=" + assignmentTest.eventId + "&vista=presenze");
          await wait("document.getElementById('event-dialog')?.open");
          assert.equal(await page.evaluate(`(() => {
            const row = document.querySelector('#event-attendance [data-name="socio senza squadriglia"]');
            return row?.dataset.unit || '';
          })()`), "Aironi", "an existing meeting reflects the member's current squadron assignment");
        }
        await page.evaluate("ACCESSO.request('auth/view-as', 'DELETE')");
      }
      assert.deepEqual(page.errors, []);
      if (process.env.ACTIVITIES_SCREENSHOTS) {
        await page.send("Emulation.setDeviceMetricsOverride", { width:1200,height:1800,deviceScaleFactor:1,mobile:false });
        await page.evaluate(`(async () => {
          document.body.replaceChildren();
          const canvas = document.createElement('canvas'); canvas.width=1200; canvas.height=1800;
          document.body.append(canvas); document.body.style='margin:0;background:white';
          const context = canvas.getContext('2d'); context.fillStyle='white'; context.fillRect(0,0,1200,1800);
          const shots = ${JSON.stringify(images.filter(image => image.name.includes("-live-home-")))};
          for (let i=0;i<shots.length;i++) {
            const image = new Image(); image.src='data:image/png;base64,'+shots[i].data; await image.decode();
            const x=Math.floor(i/4)*400,y=(i%4)*450;
            context.fillStyle='#222'; context.font='16px sans-serif'; context.fillText(shots[i].name,x+8,y+20);
            const scale=Math.min(390/image.width,420/image.height);
            context.drawImage(image,x+5,y+28,image.width*scale,image.height*scale);
          }
        })()`);
        const { data } = await page.send("Page.captureScreenshot", { format:"png" });
        await fs.writeFile(path.join(process.env.ACTIVITIES_SCREENSHOTS,"confronto-home-branche.png"),Buffer.from(data,"base64"));
      }
    } finally {
      if (page) await page.stop();
      await app.stop();
      await fs.rm(directory, { recursive:true, force:true, maxRetries:10, retryDelay:100 });
    }
  });

test("E/G attendance groups show the patrol guidon and role badges without extra headings", { skip: !chrome, timeout: 120000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-role-attendance-"));
  const app = await startNasDev({ basePath: "/agesci-canicattini1", censusCodes: "7654321" });
  let page;
  try {
    page = await browser(directory);
    const base = app.origin + "/agesci-canicattini1/area-riservata/";
    const wait = async expression => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (await page.evaluate(expression)) return;
        await delay(25);
      }
      throw new Error("Timed out waiting for: " + expression);
    };
    const go = async route => {
      await page.send("Page.navigate", { url: base + route });
      await wait("document.readyState === 'complete' && !!window.ACCESSO");
    };
    await go("");
    await page.evaluate(`ACCESSO.entra(${JSON.stringify(app.password)}, '23816938')`);
    const fixture = await page.evaluate(`(async () => {
      const chief = (await ACCESSO.request('people')).people.find(person => person.code === '7654321');
      await ACCESSO.request('people/' + chief.id, 'PATCH', {serviceBranch:'E/G'});
      const roles = [
        ['491101', 'Capo', 'Capo squadriglia'],
        ['491102', 'Vice', 'Vice capo squadriglia'],
        ['491103', 'Squadrigliere', 'Squadrigliere'],
        ['491104', 'Senza ruolo', ''],
        ['491105', 'Piede tenero', 'Piede tenero'],
      ];
      for (const [code, surname, role] of roles) {
        const created = await ACCESSO.request('members', 'POST', {code, branch:'E/G',
          profile:{givenName:'Socio', surname}, values:{squadriglia:'Aironi'}});
        if (role) await ACCESSO.request('members/' + created.member.id, 'PATCH', {
          revision:created.member.revision, branch:'E/G', profile:created.member.profile,
          values:{...created.member.values['E/G'], ruolo:role},
        });
      }
      const event = await ACCESSO.request('activities/events', 'POST', {
        branch:'E/G', kind:'uscita', title:'Ordinamento delle presenze',
        date:'2027-01-05', attendance:[], tasks:[], program:[],
      });
      await ACCESSO.request('auth/view-as', 'POST', {personId:chief.id});
      return event.id;
    })()`);
    await go(`attivita.html?event=${fixture}&presenze=1`);
    await wait(`document.getElementById('event-dialog')?.open &&
      document.querySelector('#event-attendance .activity-attendance-group[data-unit="Aironi"] > summary svg')`);
    const group = await page.evaluate(`(() => {
      const group = [...document.querySelectorAll('.activity-attendance-group')]
        .find(item => item.dataset.unit === 'Aironi');
      const symbol = group.querySelector(':scope > summary svg');
      const identity = SOCI_MODEL.patrolIdentity('Aironi');
      return group && {
        summary: group.querySelector('.activity-attendance-unit-label')?.textContent,
        guidon: {
          label: symbol?.getAttribute('aria-label'),
          colors: [...(symbol?.querySelectorAll('path') || [])]
            .map(path => path.getAttribute('fill')).filter(color => color && color !== 'none'),
          expectedColors: [identity.color, identity.color2],
        },
        roleHeadings: group.querySelectorAll('.activity-attendance-role-heading, .activity-attendance-role-group').length,
        cards: [...group.querySelectorAll(':scope > .activity-person')].map(card => {
          const badge = card.querySelector('.activity-person-summary > abbr');
          return [card.querySelector('.activity-person-summary > strong').textContent,
            badge?.textContent || '', badge?.getAttribute('aria-label') || ''];
        }),
        namesAligned: (() => {
          const lefts = [...group.querySelectorAll('.activity-person-summary > strong')]
            .map(name => name.getBoundingClientRect().left);
          return Math.max(...lefts) - Math.min(...lefts) <= 1;
        })(),
      };
    })()`);
    assert.deepEqual(group, {
      summary: 'Aironi · 0/5 presenti',
      guidon: {
        label: 'Guidone della squadriglia Aironi',
        colors: ['#398258', '#898989'],
        expectedColors: ['#398258', '#898989'],
      },
      roleHeadings: 0,
      cards: [
        ['Socio Capo', 'CS', 'Capo squadriglia'],
        ['Socio Vice', 'VC', 'Vice capo squadriglia'],
        ['Socio Squadrigliere', '', ''],
        ['Socio Piede tenero', 'PT', 'Piede tenero'],
        ['Socio Senza ruolo', '', ''],
      ],
      namesAligned: true,
    });
    await page.evaluate("document.getElementById('event-dialog').close()");
    await go('attivita.html#paths-panel');
    await wait("!document.getElementById('paths-panel').hidden && document.querySelector('.activity-path-unit[data-branch=\"E/G\"] .path-member-link')");
    const pathMembers = await page.evaluate(`(() => {
      const group = [...document.querySelectorAll('.activity-path-unit')]
        .find(item => item.dataset.branch === 'E/G' && item.textContent.includes('Aironi'));
      return [...group.querySelectorAll('.path-row')].map(row => {
        const link = row.querySelector('.path-member-link'), role = link.querySelector('abbr');
        return [role?.textContent || '', link.querySelector('span')?.textContent || '',
          role?.getAttribute('aria-label') || ''];
      });
    })()`);
    assert.deepEqual(pathMembers, [
      ['CS', 'Socio Capo', 'Capo squadriglia'],
      ['VC', 'Socio Vice', 'Vice capo squadriglia'],
      ['', 'Socio Squadrigliere', ''],
      ['PT', 'Socio Piede tenero', 'Piede tenero'],
      ['', 'Socio Senza ruolo', ''],
    ], "path member lists follow unit role order with CS, VC and PT badges");
    assert.deepEqual(page.errors, []);
  } finally {
    if (page) await page.stop();
    await app.stop();
    await fs.rm(directory, { recursive:true, force:true, maxRetries:10, retryDelay:100 });
  }
});

test("combined login accepts autofill in one submit and preserves mandatory password setup", { skip: !chrome, timeout: 30000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-login-autofill-"));
  const app = await startNasDev({ basePath: "/agesci-canicattini1", censusCodes: "7654321" });
  let page;
  try {
    page = await browser(directory);
    const wait = async expression => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (await page.evaluate(expression)) return;
        await delay(25);
      }
      throw new Error("Timed out waiting for: " + expression);
    };
    const orders = ["username-first", "password-first", "without-events", "manual"];
    for (const [width, order] of [390, 1280].flatMap(width => orders.map(order => [width, order]))) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
      await page.send("Page.navigate", { url: app.origin + "/agesci-canicattini1/area-riservata/" });
      await wait("document.readyState === 'complete' && !!window.ACCESSO && !document.getElementById('nas-login-form').hidden");
      assert.deepEqual(await page.evaluate(`(() => {
        const password = document.getElementById('nas-password');
        return { visible: password.checkVisibility(), disabled: password.disabled,
          required: password.required, method: password.form.method };
      })()`), { visible: true, disabled: false, required: true, method: "post" });
      if (order === "username-first" && process.env.ACTIVITIES_SCREENSHOTS) {
        await fs.mkdir(process.env.ACTIVITIES_SCREENSHOTS, { recursive: true });
        const image = await page.send("Page.captureScreenshot", { format: "png" });
        await fs.writeFile(path.join(process.env.ACTIVITIES_SCREENSHOTS, `login-${width}.png`), Buffer.from(image.data, "base64"));
      }
      await page.evaluate(`{
        window.authRequests = [];
        const fetch = window.fetch;
        window.fetch = (url, options) => {
          if (url.includes('/api/auth/')) window.authRequests.push(url.split('/api/')[1]);
          return fetch(url, options);
        };
        const code = document.getElementById('census-code'), password = document.getElementById('nas-password');
        if (${JSON.stringify(order)} === 'password-first') password.value = ${JSON.stringify(app.password)};
        code.value = '23816938';
        if (${JSON.stringify(order)} !== 'without-events') code.dispatchEvent(new Event('input', { bubbles: true }));
        if (!['password-first', 'manual'].includes(${JSON.stringify(order)})) password.value = ${JSON.stringify(app.password)};
        if (${JSON.stringify(order)} !== 'without-events') code.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#nas-login-form button[type=submit]').click();
      }`);
      if (order === "manual") {
        assert.equal(await page.evaluate("document.getElementById('nas-password').validity.valueMissing"), true);
        assert.equal(await page.evaluate("document.getElementById('riservata').hidden"), true);
        assert.deepEqual(await page.evaluate("window.authRequests"), []);
        await page.evaluate(`{
          document.getElementById('nas-password').value = ${JSON.stringify(app.password)};
          document.querySelector('#nas-login-form button[type=submit]').click();
        }`);
      }
      await wait("!document.getElementById('riservata').hidden");
      assert.deepEqual(await page.evaluate("window.authRequests"), ["auth/login"]);
      assert.equal(await page.evaluate("document.getElementById('nas-password').value"), "");
      await page.evaluate("ACCESSO.esci()");
    }
    await page.send("Page.navigate", { url: app.origin + "/agesci-canicattini1/area-riservata/" });
    await wait("document.readyState === 'complete' && !!window.ACCESSO && !document.getElementById('nas-login-form').hidden");
    await page.evaluate(`{
      document.getElementById('census-code').value = '7654321';
      document.getElementById('nas-password').value = 'Canicattini1';
      document.querySelector('#nas-login-form button[type=submit]').click();
    }`);
    await wait("!document.getElementById('confirmation-field').hidden");
    assert.deepEqual(await page.evaluate(`({
      authenticated: ACCESSO.verificata(), hidden: document.getElementById('riservata').hidden,
      password: document.getElementById('nas-password').value,
      autocomplete: document.getElementById('nas-password').autocomplete,
      required: document.getElementById('nas-confirmation').required
    })`), { authenticated: false, hidden: true, password: "", autocomplete: "new-password", required: true });
    await page.evaluate(`{
      document.getElementById('nas-password').value = 'Password-personale1!';
      document.getElementById('nas-confirmation').value = 'Diversa1!';
      document.querySelector('#nas-login-form button[type=submit]').click();
    }`);
    await wait("document.getElementById('accesso-stato').dataset.state === 'error'");
    assert.match(await page.evaluate("document.getElementById('accesso-stato').textContent"), /non coincidono/);
    assert.equal(await page.evaluate("document.getElementById('nas-password').value"), "Password-personale1!");
    await page.evaluate(`{
      document.getElementById('nas-confirmation').value = 'Password-personale1!';
      document.querySelector('#nas-login-form button[type=submit]').click();
    }`);
    await wait("!document.getElementById('riservata').hidden");
    assert.equal(await page.evaluate("ACCESSO.verificata()"), true);
    assert.equal(await page.evaluate("document.getElementById('nas-password').value"), "");
    assert.deepEqual(page.errors, []);
  } finally {
    if (page) await page.stop();
    await app.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("login autofill, education dates, activities and progression work on four screen formats", { skip: !chrome, timeout: 120000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "agesci-activities-browser-"));
  const app = await startNasDev({ basePath: "/agesci-canicattini1" });
  let page;
  try {
    page = await browser(directory);
    const base = app.origin + "/agesci-canicattini1";
    const wait = async (expression, attempts = 200) => {
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (await page.evaluate(expression)) return;
        await delay(25);
      }
      throw new Error("Timed out waiting for: " + expression);
    };
    const go = async route => {
      await page.send("Page.navigate", { url: base + "/area-riservata/" + route });
      await wait("document.readyState === 'complete' && !!window.ACCESSO");
    };
    const click = async selector => page.evaluate(`{
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element?.checkVisibility()) throw new Error('Control not visible: ' + ${JSON.stringify(selector)});
      element.scrollIntoView({block:'nearest'}); element.click();
    }`);
    const expand = async selector => {
      if (!await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).open`))
        await click(selector + " > summary");
    };
    const fill = async (selector, value, event = "input") => page.evaluate(`{
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!input?.checkVisibility()) throw new Error('Field not visible: ' + ${JSON.stringify(selector)});
      input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event(${JSON.stringify(event)}, {bubbles:true}));
    }`);
    const shot = async name => {
      const fits = await page.evaluate(`(() => {
        const dialog = document.querySelector('dialog[open]');
        const root = dialog || document.querySelector('main');
        const controls = [...root.querySelectorAll('input:not([type=checkbox]), textarea, select, button, a.button')]
          .filter(element => element.checkVisibility());
        const clipped = controls.filter(element => { const r = element.getBoundingClientRect();
          return (!element.matches('.member-activities-day') && (r.width < 43 || r.height < 43)) ||
            (!element.closest('.tournament-judging, .tournament-rankings') && (r.left < -1 || r.right > innerWidth + 1)); });
        const scrollRegionsFit = [...root.querySelectorAll('.tournament-judging')]
          .filter(element => element.checkVisibility()).every(element => {
            const r = element.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth + 1 && element.tabIndex === 0;
          });
        return {page:document.documentElement.scrollWidth <= innerWidth,
          dialog:!dialog || dialog.scrollWidth <= dialog.clientWidth,
          scrollRegionsFit,
          clipped:clipped.map(element => element.outerHTML)};
      })()`);
      assert.equal(fits.page, true, name + ": page overflow");
      assert.equal(fits.dialog, true, name + ": dialog overflow");
      assert.equal(fits.scrollRegionsFit, true, name + ": accessible scoring-table scroll regions fit");
      assert.deepEqual(fits.clipped, [], name + ": clipped controls");
      if (process.env.ACTIVITIES_SCREENSHOTS) {
        await fs.mkdir(process.env.ACTIVITIES_SCREENSHOTS, { recursive: true });
        const dialog = await page.evaluate("!!document.querySelector('dialog[open]')");
        const { cssContentSize } = await page.send("Page.getLayoutMetrics");
        const image = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: !dialog,
          ...(!dialog ? { clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } } : {}) });
        await fs.writeFile(path.join(process.env.ACTIVITIES_SCREENSHOTS, name + ".png"), Buffer.from(image.data, "base64"));
      }
    };
    for (const [label, width, height] of [["telefono", 390, 844], ["tablet", 820, 1180],
      ["portatile", 1366, 768], ["desktop", 1920, 1080]]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
      await go("");
      if (label !== "telefono") {
        await page.evaluate("window.ACCESSO.esci()");
        await go("");
      }
      await wait("!document.getElementById('nas-login-form').hidden");
      await fill("#census-code", "23816938");
      await shot(label + "-01-login-codice");
      await fill("#nas-password", app.password);
      await fill("#census-code", "23816938");
      assert.equal(await page.evaluate("document.getElementById('password-fields').hidden"), false, "same-code autofill must not reset");
      await shot(label + "-02-login-password");
      await click('#nas-login-form button[type="submit"]');
      await wait("!document.getElementById('riservata').hidden");
      await wait("document.getElementById('dashboard-group-status').textContent.includes('censiment')");
      await shot(label + "-03-dashboard");
      if (label === "telefono") {
        await page.evaluate(`(async () => {
          window.ids = {};
          for (const [index, branch] of ['L/C','E/G','R/S'].entries()) {
            const values = branch === 'L/C' ? {sestiglia:'Bianchi'} :
              branch === 'E/G' ? {squadriglia:'Aironi'} : {};
            await ACCESSO.request('members','POST',{code:'12345'+index,branch,
              profile:{givenName:'Socio',surname:branch,birthDate:'2014-03-12'},values});
            await ACCESSO.request('members','POST',{code:'22345'+index,branch,
              profile:{givenName:'Zeta',surname:'Secondo '+branch,birthDate:'2014-03-12'},values});
          }
          const members = await ACCESSO.request('members');
          for (const member of members.members) if (member.kind === 'ragazzo') window.ids[member.branch] = member.id;
          for (const [title, done] of [['Astronomo',false],['Campeggiatore',true]]) {
            await ACCESSO.request('activities/paths','POST',{branch:'E/G',kind:'specialty',personId:window.ids['E/G'],
              title,closed:false,steps:[{title:'Concordare il progetto',done:true},{title:'Realizzare il progetto',done}]});
          }
        })()`);
      }
      await go("soci.html");
      await wait("!document.getElementById('members-app').hidden");
      await click(".member-name");
      await click('#member-tab-education');
      await wait("!document.getElementById('member-panel-education').hidden");
      const education = await page.evaluate(`(() => {
        const date = document.querySelector('[data-education-key="promessa"] input');
        const year = document.querySelector('[data-education-key="anno"] select');
        const a = date.getBoundingClientRect(), b = year.getBoundingClientRect();
        return {separate:a.right <= b.left || a.bottom <= b.top, stacked:a.bottom <= b.top};
      })()`);
      assert.equal(education.separate, true, label + ": date and year overlap");
      if (width < 500) assert.equal(education.stacked, true);
      await shot(label + "-04-percorso-socio");
      await click('[data-close="member-dialog"]');
      await page.evaluate(`[...document.querySelectorAll('.member-name')].find(button=>button.textContent.includes('L/C')).click()`);
      await click('#member-tab-education');
      await shot(label + "-04-percorso-LC");
      await go("attivita.html");
      await wait("!document.getElementById('activities-app').hidden");
      assert.equal(await page.evaluate("document.getElementById('messa-today-tab')"), null,
        "Messa is no longer a section of Attività");
      await go("attivita.html");
      await wait("!document.getElementById('activities-app').hidden");
      for (const branch of ["L/C", "E/G", "R/S"]) {
        await fill("#activities-branch", branch, "change");
        await shot(label + "-05-incontri-" + branch.replace("/", ""));
        await click("#new-event");
        assert.match(await page.evaluate("document.getElementById('event-save-state').textContent"), /Bozza non registrata/);
        assert.equal(await page.evaluate("document.querySelector('#event-form button[type=submit]').textContent.trim()"), "Salva attività");
        assert.deepEqual(await page.evaluate(`(() => ({
          label: document.getElementById('event-date-label').textContent,
          endDateHidden: document.getElementById('event-end-date-field').hidden,
          startTimeHidden: document.getElementById('event-start-time-field').hidden,
          endTimeHidden: document.getElementById('event-end-time-field').hidden,
          endDateRequired: document.querySelector('#event-form [name=endDate]').required,
          startTimeRequired: document.querySelector('#event-form [name=startTime]').required,
          endTimeRequired: document.querySelector('#event-form [name=endTime]').required,
        }))()`), { label: 'Giorno', endDateHidden: true, startTimeHidden: false, endTimeHidden: false,
          endDateRequired: false, startTimeRequired: true, endTimeRequired: true });
        const scheduleGeometry = await page.evaluate(`(() => {
          const container = document.querySelector('#event-form .event-schedule-fields');
          const bounds = container.getBoundingClientRect();
          const labels = [...container.querySelectorAll('label:not([hidden])')];
          return {
            controls: labels.flatMap(label => [...label.querySelectorAll('input,select')].map(control => {
              const rect = control.getBoundingClientRect();
              return { name: control.name, width: rect.width, right: rect.right, top: rect.top };
            })),
            rowEnds: labels.map(label => Math.round(label.getBoundingClientRect().bottom)),
            right: bounds.right,
          };
        })()`);
        assert.equal(scheduleGeometry.controls.length, 5);
        assert.ok(scheduleGeometry.controls.every(control =>
          control.width <= 170 && control.right <= scheduleGeometry.right + 1),
        `${label}: date and time inputs stay compact inside their schedule row`);
        assert.ok(new Set(scheduleGeometry.rowEnds).size < scheduleGeometry.controls.length,
          `${label}: schedule controls align side by side where space allows`);
        assert.equal(new Set(scheduleGeometry.controls
          .filter(control => ['startTime', 'endTime', 'fee'].includes(control.name))
          .map(control => Math.round(control.top))).size, 1,
        `${label}: start, end and fee controls share one line`);
        const compactGeometry = await page.evaluate(`(() => {
          const inputWidth = selector => document.querySelector(selector).getBoundingClientRect().width;
          return {
            fee: inputWidth('#event-form [name=fee]'),
            title: inputWidth('#event-form [name=title]'),
            place: inputWidth('#event-form [name=place]'),
          };
        })()`);
        assert.ok(compactGeometry.fee <= 140 && compactGeometry.title <= 322 && compactGeometry.place <= 322,
          `${label}: fee, title and place inputs stay compact: ${JSON.stringify(compactGeometry)}`);
        await click('#event-tasks + button');
        assert.match(await page.evaluate("document.getElementById('event-save-state').textContent"), /modifiche non salvate/);
        const options = await page.evaluate("[...document.querySelector('#event-form [name=kind]').options].map(option => option.value)");
        assert.deepEqual(options, branch === "L/C" ? ["riunione", "caccia", "messa"] :
          branch === "E/G" ? ["riunione", "uscita", "messa"] : ["riunione", "route", "messa"]);
        await fill('#event-form [name=kind]', options[2], "change");
        assert.deepEqual(await page.evaluate(`(() => ({
          title: document.querySelector('#event-form [name=title]').value,
          titleHidden: document.getElementById('event-title-field').hidden,
          feeHidden: document.getElementById('event-fee-setting').hidden,
          placeHidden: document.getElementById('event-place-field').hidden,
          programHidden: document.getElementById('event-program-section').hidden,
          materialsHidden: document.getElementById('event-materials-section').hidden,
          tasksHidden: document.getElementById('event-tasks-section').hidden,
          taskDisabled: document.querySelector('#event-tasks textarea')?.disabled,
          visibleViews: [...document.querySelectorAll('#event-view-nav button:not([hidden])')].map(button => button.dataset.eventView),
        }))()`), {
          title: 'Messa', titleHidden: true, feeHidden: true, placeHidden: true,
          programHidden: true, materialsHidden: true, tasksHidden: true,
          taskDisabled: true, visibleViews: ['presenze'],
        });
        await fill('#event-form [name=startTime]', '15:00');
        await fill('#event-form [name=endTime]', '16:00');
        await page.evaluate("document.getElementById('event-form').requestSubmit()");
        assert.equal(await page.evaluate("document.getElementById('event-confirm-dialog').open"), true);
        assert.match(await page.evaluate("document.getElementById('event-confirm-summary').textContent"), /Messa/);
        await click('#event-confirm-cancel');
        await fill('#event-form [name=kind]', options[1], "change");
        assert.deepEqual(await page.evaluate(`(() => ({
          label: document.getElementById('event-date-label').textContent,
          endDateHidden: document.getElementById('event-end-date-field').hidden,
          startTimeHidden: document.getElementById('event-start-time-field').hidden,
          endTimeHidden: document.getElementById('event-end-time-field').hidden,
          endDateRequired: document.querySelector('#event-form [name=endDate]').required,
          startTimeRequired: document.querySelector('#event-form [name=startTime]').required,
          endTimeRequired: document.querySelector('#event-form [name=endTime]').required,
        }))()`), { label: 'Dal', endDateHidden: false, startTimeHidden: true, endTimeHidden: true,
          endDateRequired: true, startTimeRequired: false, endTimeRequired: false });
        await fill('#event-form [name=title]', "Incontro " + branch + " " + label);
        await fill('#event-form [name=date]', "2025-11-15");
        await click('[data-event-view="presenze"]');
        assert.equal(await page.evaluate("document.querySelector('#event-attendance select').value"), "assente",
          "new activity attendance defaults to absent");
        await click('#event-attendance .activity-person');
        assert.equal(await page.evaluate("document.querySelector('#event-attendance select').value"), "presente");
        await click('[data-event-view="programma"]');
        await fill('#event-form [name=fee]', "10.25");
        await click('[data-event-view="quote"]');
        assert.deepEqual(await page.evaluate(`(() => {
          const totals = document.getElementById('event-totals').textContent;
          return [totals.includes('10,25'), totals.includes('20,50')];
        })()`), [true, false],
        "only present members owe the quota; unrecorded attendance is not due");
        const quoteCard = await page.evaluate(`(() => {
          const row = document.querySelector('#event-attendance .activity-person');
          return [row.dataset.cardAction, row.querySelector('.activity-quote-summary').textContent,
            row.querySelector('.activity-presence-options').querySelector('[data-paid]') !== null];
        })()`);
        assert.equal(quoteCard[0], 'settle');
        assert.match(quoteCard[1], /Da saldare/);
        assert.equal(quoteCard[2], true);
        if (!await page.evaluate("document.querySelector('#event-attendance .activity-presence-options').open"))
          await click('#event-attendance .activity-presence-options > summary');
        await fill('#event-attendance [data-paid]', "5");
        await click('#event-attendance .activity-person');
        assert.equal(await page.evaluate("document.querySelector('#event-attendance [data-paid]').value"), "10.25",
          "a quote-card tap records presence and pays the full amount");
        if (!await page.evaluate("document.querySelector('#event-attendance .activity-presence-options').open"))
          await click('#event-attendance .activity-presence-options > summary');
        await fill('#event-attendance [data-paid]', "5");
        await click("#event-attendance .activity-person:nth-of-type(2)");
        await page.evaluate(`{
          const row = document.querySelectorAll('#event-attendance .activity-person')[1];
          const paid = row.querySelector('[data-paid]'); paid.value='15';
          paid.dispatchEvent(new Event('input',{bubbles:true}));
        }`);
        assert.deepEqual(await page.evaluate(`(() => {
          const text = document.getElementById('event-totals').textContent;
          return ['20,50','20,00','5,25','4,75'].map(amount=>text.includes(amount));
        })()`), [true, true, true, true], "live amounts must keep excess separate from debt");
        await click('[data-event-view="programma"]');
        await fill('#event-tasks textarea', "Preparare i materiali");
        await shot(label + "-06-attivita-" + branch.replace("/", ""));
        await click('#event-form button[type=submit]');
        await wait("document.getElementById('event-confirm-dialog').open");
        await click('#event-confirm-save');
        await wait("!document.getElementById('event-dialog').open");
        assert.equal(await page.evaluate("document.getElementById('activities-status').textContent"), "Attività salvata.");
        await shot(label + "-05-incontri-" + branch.replace("/", ""));
        assert.equal(await page.evaluate("!!document.querySelector('#events-list .activity-participants, #events-list .activity-event-extra')"), false);
        await click("#events-list button");
        await wait("document.getElementById('event-dialog').open");
        assert.equal(await page.evaluate("document.querySelector('#event-attendance select').value"), "presente");
        if (branch !== "R/S") assert.match(await page.evaluate("document.querySelector('#event-attendance .activity-attendance-group > summary').textContent"),
          branch === "L/C" ? /Bianchi/ : /Aironi/);
        assert.equal(await page.evaluate("document.querySelector('#event-attendance [data-paid]').value"), "5.00");
        const memberUrl = await page.evaluate("document.querySelector('#event-attendance a.activity-person-profile').href");
        await click('[data-event-view="quote"]');
        await click("#event-attendance .activity-presence-options > summary");
        assert.equal(await page.evaluate("document.querySelector('#event-attendance [data-paid]').value"), "5.00",
          "the three-dot payment editor shows the previously recorded amount");
        await fill('#event-attendance [data-paid]', "5");
        await shot(label + "-12-quote-" + branch.replace("/", ""));
        await click("#event-filters-toggle");
        await click('#event-filters [data-member-filter="unpaid"]');
        assert.equal(await page.evaluate("[...document.querySelectorAll('#event-attendance .activity-person')].filter(row=>!row.hidden).length"), 1);
        assert.equal(await page.evaluate("document.getElementById('event-totals').textContent.includes('20,50')"), true);
        await click('#event-filters [data-member-filter=""]');
        await click('[data-event-view="programma"]');
        await click("#event-tasks input[type=checkbox]");
        await click('#event-form button[type=submit]');
        await wait("document.getElementById('event-confirm-dialog').open");
        const changeSummary = await page.evaluate(`(() => ({
          heading:document.getElementById('event-confirm-heading').textContent,
          intro:document.querySelector('#event-confirm-dialog > div > p')?.textContent || '',
          labels:[...document.querySelectorAll('#event-confirm-summary .event-confirm-label')].map(item=>item.textContent),
          text:document.getElementById('event-confirm-summary').textContent
        }))()`);
        assert.equal(changeSummary.heading, "Modifiche");
        assert.equal(changeSummary.intro, "");
        assert.equal(changeSummary.labels.includes("Attività"), false, "the summary omits the redundant event-title row");
        assert.match(changeSummary.text, /Cose da fare.*Da fare.*Completata/);
        assert.doesNotMatch(changeSummary.text, /Branca:|Giorno:|Quote:|Programma:/);
        await click('#event-confirm-save');
        await wait("!document.getElementById('event-dialog').open || " +
          "(document.getElementById('event-error').textContent && " +
          "document.getElementById('event-error').textContent !== 'Salvataggio in corso…')");
        assert.equal(await page.evaluate("document.getElementById('event-dialog').open"), false,
          await page.evaluate("document.getElementById('event-error').textContent"));
        await page.send("Page.navigate", { url: memberUrl });
        await wait("document.readyState === 'complete' && document.getElementById('member-dialog')?.open");
        await wait("document.getElementById('member-activities-summary').textContent.includes('Storico attività')");
        assert.deepEqual(await page.evaluate(`({
          attendance:document.getElementById('member-attendance').tagName,
          history:document.getElementById('member-activities').tagName,
          historyVisible:!document.getElementById('member-activities').hidden
        })`), { attendance: "SECTION", history: "SECTION", historyVisible: true },
        "attendance and history blocks stay visible instead of collapsing");
        await wait("document.querySelector('#member-activities-list a') !== null");
        assert.equal(await page.evaluate("document.getElementById('member-activities-list').textContent.includes('5,25')"), true);
        await shot(label + "-13-storico-" + branch.replace("/", ""));
        if (label === "telefono" && branch === "L/C") {
          await page.evaluate(`(async () => {
            const original = ACCESSO.request;
            let fail = true;
            ACCESSO.request = (...args) => {
              if (args[0].startsWith('activities/members/') && fail) {
                fail = false; return Promise.reject(new Error('Connessione interrotta'));
              }
              return original(...args);
            };
            const id = Number(new URLSearchParams(location.search).get('member'));
            await MEMBER_ACTIVITIES.load({id,kind:'ragazzo',branch:'L/C'});
          })()`);
          assert.equal(await page.evaluate("document.getElementById('member-activities-status').textContent.includes('Connessione interrotta')"), true);
          await click("#member-activities-retry");
          await wait("document.getElementById('member-activities-list').textContent.includes('5,25')");
        }
        await page.send("Page.navigate", { url: await page.evaluate("document.querySelector('#member-activities-list a').href") });
        await wait("document.readyState === 'complete' && document.getElementById('event-dialog')?.open", 400);
        await wait("document.querySelector('#event-attendance [data-paid]')?.value === '5.00'");
        await click("#event-dialog [data-close]");
        if (branch === "R/S") {
          assert.equal(await page.evaluate("document.getElementById('paths-tab').hidden"), true);
          continue;
        }
        await click("#paths-tab");
        if (await page.evaluate("document.getElementById('paths-members').checkVisibility()")) {
          await page.send("Page.navigate", { url: await page.evaluate("document.querySelector('#paths-members a').href") });
          await wait("document.readyState === 'complete' && !document.getElementById('activities-app')?.hidden && !document.getElementById('new-path')?.hidden");
        }
        if (label === "telefono") {
          await click("#new-path");
          if (branch === "L/C") {
            await click("#add-path-step");
            await fill('#path-steps textarea', "Collaborare con la sestiglia");
            await click("#add-path-step");
            await page.evaluate(`document.querySelectorAll('#path-steps textarea')[1].value='Prendersi cura del materiale'`);
            await shot(label + "-07-prede-definite");
            await click('#path-form button[type=submit]');
            await wait("!document.getElementById('path-dialog').open");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .activity-state').textContent"), "Definito");
            await click("#paths-list .path-inline-steps input");
            await wait("document.querySelector('#paths-list .activity-state').textContent === 'In lavorazione'");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .activity-state').textContent"), "In lavorazione");
            await fill("#activities-branch", "E/G", "change");
            assert.equal(await page.evaluate("document.querySelector('.activity-more').hidden"), false,
              "the activity model remains available for E/G");
            await fill("#activities-branch", "L/C", "change");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .path-inline-steps input').checked"), true,
              "switching branch must preserve an unsaved path tick");
            await page.evaluate(`{
              const request = ACCESSO.request;
              let fail = true;
              ACCESSO.request = (...args) => {
                if (fail && args[0].startsWith('activities/paths/') && args[1] === 'PATCH') {
                  fail = false; return Promise.reject(new Error('Connessione interrotta'));
                }
                return request(...args);
              };
            }`);
            await click("#save-paths");
            await wait("document.getElementById('paths-save-status').textContent.includes('Connessione interrotta')");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .path-inline-steps input').checked"), true);
            assert.equal(await page.evaluate("document.getElementById('paths-save-bar').hidden"), false,
              "a failed save must retain the draft and expose retry");
            await click("#save-paths");
            await wait("document.getElementById('paths-save-bar').hidden");
            await click("#paths-list .path-inline-steps label:nth-child(2) input");
            await wait("document.querySelector('#paths-list .activity-state').textContent === 'Conquistato'");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .activity-state').textContent"), "Conquistato");
            await click("#save-paths");
            await wait("document.getElementById('paths-save-bar').hidden");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .activity-state').textContent"), "Conquistato",
              "all prey completed must not silently close the hunting season");
            await click("#new-path");
            await fill("#path-form [name=kind]", "specialty", "change");
            assert.deepEqual(await page.evaluate(`(() => {
              const choice = document.querySelector('#path-form [name=choice]');
              return [document.getElementById('path-title-field').hidden, choice.checkVisibility(), choice.required,
                choice.options.length - 1, choice.value];
            })()`), [true, true, true, await page.evaluate("SOCI_MODEL.specialtyCatalogs['L/C'].length"), ""],
            "specialties are chosen from the branch catalog instead of free text");
            await fill("#path-form [name=choice]", "Artigiano", "change");
            await click("#add-path-step");
            await fill('#path-steps textarea', "Scegliere una tappa");
            await click('#path-form button[type=submit]');
            await wait("!document.getElementById('path-dialog').open");
            assert.equal(await page.evaluate("[...document.querySelectorAll('#paths-list .path-card h3')].some(title => title.textContent === 'Artigiano')"), true,
              "a specialty can start before explicitly closing the hunting season");
            await page.evaluate(`{
              const hunt = [...document.querySelectorAll('#paths-list .path-card')]
                .find(card => card.querySelector('.eyebrow').textContent === 'Stagione di caccia');
              hunt.querySelector(':scope > button').click();
            }`);
            await wait("!document.getElementById('paths-save-bar').hidden");
            await shot(label + "-08-stagione-conclusa");
            await click("#save-paths");
            await wait("document.getElementById('paths-save-bar').hidden");
            assert.equal(await page.evaluate("document.querySelector('#paths-list .activity-state').textContent"), "Conclusa");
            await click("#new-path");
          }
          await fill("#path-form [name=kind]", branch === "L/C" ? "specialty" : "badge", "change");
          if (branch === "L/C") assert.equal(await page.evaluate(`[...document.querySelector('#path-form [name=choice]').options]
            .find(option => option.value === 'Artigiano')?.disabled`), true,
          "a specialty already in the member's paths cannot be chosen twice");
          await fill("#path-form [name=choice]", branch === "L/C" ? "Amico della Natura" : "Pioniere", "change");
          await click("#add-path-step");
          await fill('#path-steps textarea', "Concordare il progetto con i capi");
          await click('#path-form button[type=submit]');
          await wait("!document.getElementById('path-dialog').open");
          const pathCard = branch === "L/C" ? "Amico della Natura" : "Pioniere";
          const cardSelector = `[...document.querySelectorAll('#paths-list .path-card')].find(card => card.querySelector('h3').textContent === ${JSON.stringify(pathCard)})`;
          await page.evaluate(`${cardSelector}.querySelector('.path-inline-steps input').click()`);
          assert.equal(await page.evaluate("document.getElementById('path-dialog').open"), false,
            "ticking a step from the card must not open the editor");
          assert.equal(await page.evaluate(`${cardSelector}.querySelector('.path-inline-steps input').checked`), true);
          await page.evaluate(`${cardSelector}.querySelector('.path-card-open').click()`);
          assert.deepEqual(await page.evaluate(`[document.getElementById('path-dialog').open,
            document.getElementById('path-heading').textContent, document.querySelector('#path-form [name=choice]').value,
            document.getElementById('delete-path').hidden]`), [true, "Gestisci percorso", pathCard, false],
          "the path editor opens with the current catalog choice and delete action");
          await page.evaluate("window.confirm = () => false");
          await click("#delete-path");
          assert.equal(await page.evaluate("document.getElementById('path-dialog').open"), true, "cancelling keeps the path");
          await page.evaluate("window.confirm = () => true");
          await click("#delete-path");
          await wait("!document.getElementById('path-dialog').open");
          assert.equal(await page.evaluate(`!${cardSelector} && document.getElementById('paths-save-bar').hidden`), true,
            "a confirmed deletion removes the path and its unsaved ticks");
          assert.equal(await page.evaluate(`ACCESSO.request('activities').then(data => data.paths.some(item => item.title === ${JSON.stringify(pathCard)} &&
            item.personId === Number(new URLSearchParams(location.search).get('member'))))`), false);
          await click("#new-path");
          await fill("#path-form [name=kind]", branch === "L/C" ? "specialty" : "badge", "change");
          await fill("#path-form [name=choice]", pathCard, "change");
          await click("#add-path-step");
          await fill('#path-steps textarea', "Concordare il progetto con i capi");
          await click('#path-form button[type=submit]');
          await wait("!document.getElementById('path-dialog').open");
        }
        await shot(label + "-09-percorsi-" + branch.replace("/", ""));
        assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#paths-filters > [role="group"] > .path-filter-label')]
          .map(label=>label.textContent.trim())`), ["Stato di avanzamento", "Tipo di percorso"],
        `${branch}: path filters distinguish progress from path type`);
        assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.path-filter-kind .members-filter-chip')]
          .map(button=>button.textContent.trim().replace(/\\s+\\d+$/, ''))`),
        branch === "L/C" ? ["Specialità"] : ["Brevetto", "Specialità"],
        `${branch}: path type choices are available independently of existing records`);
        if (branch === "E/G") {
          assert.equal(await page.evaluate(`(async () => {
            const data = await ACCESSO.request('activities'), roles = SOCI_MODEL.unitRoles('E/G');
            return [...document.querySelectorAll('#paths-members .activity-path-unit')].every(group => {
              const rows = [...group.querySelectorAll('.path-member-link')].map(link => ({
                name: link.textContent,
                role: data.members.find(member => member.name === link.textContent)?.role || '',
              }));
              const order = role => {
                const index = roles.indexOf(role);
                return index < 0 ? roles.length : index;
              };
              return rows.every((row, index) => !index ||
                order(rows[index - 1].role) < order(row.role) ||
                order(rows[index - 1].role) === order(row.role) &&
                  rows[index - 1].name.localeCompare(row.name, 'it') <= 0);
            });
          })()`), true, "E/G members sort by squad role within each unit");
        }
        assert.equal(await page.evaluate("document.getElementById('paths-filter-panel').hidden"),
          width <= 1024, `${label}: compact filter panel defaults closed on mobile and tablet`);
        if (width <= 1024) {
          assert.equal(await page.evaluate("document.querySelector('.path-filter-toggle').checkVisibility()"), true,
            `${label}: compact filter control is visible`);
          await click(".path-filter-toggle");
          assert.equal(await page.evaluate("document.getElementById('paths-filter-panel').hidden"), false,
            `${label}: filter groups open on demand`);
        }
        await click("#paths-list .path-card-open");
        await wait("document.getElementById('path-dialog').open");
        await shot(label + "-10-tappe-" + branch.replace("/", ""));
        await click("#path-dialog [data-close]");
        await page.evaluate(`[...document.querySelectorAll('#paths-filters button')].find(item => item.textContent.startsWith('Definito')).click()`);
        assert.equal(await page.evaluate("[...document.querySelectorAll('#paths-list .activity-state')].every(item=>item.textContent==='Definito')"), true);
        await page.evaluate(`document.querySelector('#paths-filters [aria-pressed="true"]').click()`);
        if (branch === "L/C" && label !== "telefono") {
          await page.evaluate(`{
            const card = [...document.querySelectorAll('#paths-list article')].find(card=>card.textContent.includes('Stagione di caccia'));
            card.querySelector('.path-card-open').click();
          }`);
          await wait("document.getElementById('path-dialog').open");
          await shot(label + "-08-stagione-conclusa");
          await click("#path-dialog [data-close]");
        }
        await click('[data-section-target="events-panel"]');
      }
      await fill("#activities-branch", "E/G", "change");
      await expand(".activity-more");
      await click("#new-winter-camp");
      assert.equal(await page.evaluate("document.querySelector('#event-form [name=title]').value"), "Campo invernale");
      assert.equal(await page.evaluate("document.querySelector('#event-form [name=date]').value"), "2027-01-02");
      assert.equal(await page.evaluate("document.querySelector('#event-form [name=endDate]').value"), "2027-01-05");
      const useMobileProgramEditor = label === "desktop";
      if (useMobileProgramEditor)
        await page.send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
      await click("#event-program .activity-program-day[open] .activity-program-day-add");
      assert.equal(await page.evaluate(`(() => {
        const start = document.querySelector('#event-program [name="program-time-1"]');
        const sheet = document.querySelector('.program-item-sheet');
        return start.pattern && start.inputMode === 'numeric' && !start.required &&
          !document.querySelector('#event-program [name^="program-end-time-"]') &&
          document.activeElement === document.querySelector('#event-program [name="program-title-1"]') &&
          sheet.open === matchMedia('(max-width: 760px)').matches;
      })()`), true, "new moments have only an optional start time and open with the title focused");
      assert.equal(await page.evaluate("!document.querySelector('#event-program .program-row-summary').textContent.includes('--:--')"),
        true, "empty times are not rendered as placeholder dashes");
      if (label === "telefono") {
        for (const width of [360, 390]) {
          await page.send("Emulation.setDeviceMetricsOverride", { width, height:844, deviceScaleFactor:1, mobile:true });
          const layout = await page.evaluate(`(() => {
            const row = document.querySelector('#event-program .activity-program-item');
            const sheet = row.querySelector('.program-item-sheet');
            const fab = document.querySelector('#event-program .activity-program-day[open] .activity-program-day-add');
            const bounds = fab.getBoundingClientRect();
            return {
              overflow:document.documentElement.scrollWidth > innerWidth,
              selectedDays:document.querySelectorAll('#event-program .activity-program-day[open]').length,
              tabsVisible:document.getElementById('event-day-tabs').checkVisibility(),
              pressedTabs:document.querySelectorAll('#event-day-tabs [aria-pressed="true"]').length,
              sheet:sheet.open && sheet.getAttribute('role') === 'dialog' && sheet.getAttribute('aria-modal') === 'true',
              titleInSheet:sheet.contains(row.querySelector('[name="program-title-1"]')),
              sourceTitleCount:document.querySelectorAll('[name="program-title-1"]').length,
              outsideInputsVisible:[...row.querySelectorAll('input,textarea,select')].some(control =>
                !sheet.contains(control) && control.checkVisibility()),
              fabVisible:fab.checkVisibility() && bounds.left >= 0 && bounds.right <= innerWidth
            };
          })()`);
          assert.deepEqual(layout, {
            overflow:false, selectedDays:1, tabsVisible:true, pressedTabs:1, sheet:true,
            titleInSheet:true, sourceTitleCount:1, outsideInputsVisible:false, fabVisible:true,
          }, `${width}px program sheet keeps source fields accessible without page overflow`);
        }
        await click('#event-program .program-sheet-done');
        await page.evaluate("document.getElementById('event-form').requestSubmit()");
        await wait("document.querySelector('.program-item-sheet').open");
        assert.equal(await page.evaluate("document.activeElement === document.querySelector('#event-program [name=\"program-title-1\"]')"),
          true, "an invalid hidden title opens its sheet and receives focus before save");
        await click('#event-program .program-sheet-done');
        const rowDate = await page.evaluate("document.querySelector('#event-program [name=\"program-date-1\"]').value");
        const otherDate = await page.evaluate(`document.querySelector('#event-day-tabs button:not([data-date="${rowDate}"])').dataset.date`);
        await click(`#event-day-tabs [data-date="${otherDate}"]`);
        assert.equal(await page.evaluate("document.querySelector('#event-program .activity-program-item').checkVisibility()"), false,
          "switching days hides moments from the previous day");
        await click(`#event-day-tabs [data-date="${rowDate}"]`);
        assert.equal(await page.evaluate("document.querySelector('#event-program .activity-program-item').checkVisibility()"), true,
          "the selected day shows its moments");
        await page.send("Emulation.setDeviceMetricsOverride", { width:768, height:844, deviceScaleFactor:1, mobile:false });
        assert.equal(await page.evaluate("document.documentElement.scrollWidth > innerWidth"), false,
          "768px program layout has no horizontal page overflow");
        await page.send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
        await click('#event-program .activity-program-item .program-row-summary');
      }
      await fill('#event-program [name="program-time-1"]', "08:00", "change");
      await fill('#event-program [name="program-title-1"]', "Lancio");
      await fill('#event-place', "Sede scout");
      assert.equal(await page.evaluate(`(() => {
        const summary = document.querySelector('#event-program .program-row-summary').textContent;
        return summary.includes('08:00') && summary.includes('Lancio') &&
          summary.includes('Sede scout') && !summary.includes('–');
      })()`), true, "a missing end time shows no dash while the available place stays visible");
      await fill("#event-program textarea", "Ci troviamo e presentiamo il campo.");
      await click("#event-program .program-materials-column button");
      await fill("#event-program [data-material-name]", "Cerchi");
      await fill("#event-program [data-material-quantity]", "6");
      await fill("#event-program [data-material-unit]", "pezzi");
      if (label === "telefono" || useMobileProgramEditor) await click('#event-program .program-sheet-done');
      if (useMobileProgramEditor) {
        await click('#event-program .activity-program-day[open] .activity-program-day-add');
        await fill('#event-program [name="program-time-2"]', "09:00", "change");
        await fill('#event-program [name="program-title-2"]', "Chiusura");
        assert.equal(await page.evaluate(`(() => {
          const sheet = document.querySelector('.program-item-sheet[open]');
          return !!sheet && !sheet.querySelector('.program-move-up').disabled &&
            sheet.querySelector('.program-move-down').disabled;
        })()`), true, "program moments can be reordered from the sheet");
        await click('#event-program .program-item-sheet[open] .program-move-up');
        assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#event-program .activity-program-item')].map(row => [
          row.querySelector('input[name^="program-title-"]').value,
          row.querySelector('input[name^="program-time-"]').value
        ])`), [["Chiusura", "08:00"], ["Lancio", "09:00"]],
        "moving a moment up swaps start times and preserves chronological order");
        await page.evaluate("window.originalProgramConfirm = window.confirm; window.confirm = () => false");
        await click('#event-program .program-item-sheet[open] .program-remove-moment');
        assert.equal(await page.evaluate("document.querySelectorAll('#event-program .activity-program-item').length === 2 && document.querySelector('.program-item-sheet[open]') !== null"), true,
          "cancelling removal keeps the moment and its sheet open");
        await page.evaluate("window.confirm = window.originalProgramConfirm; delete window.originalProgramConfirm");
        await click('#event-program .program-sheet-done');
      }
      if (useMobileProgramEditor)
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:false });
      await page.evaluate(`{
        const row = document.querySelector('.activity-program-item');
        const date = row.querySelector('input[name^="program-date-"]').value;
        for (const day of document.querySelectorAll('.activity-program-day'))
          day.open = day.dataset.date === date;
        document.querySelector('.activity-program-item').dataset.open = '';
        delete document.querySelector('.activity-program-item').dataset.open;
        row.scrollIntoView({block:'center'});
      }`);
      await shot(label + "-14a-programma-timeline");
      await expand("#event-materials-section");
      await fill("#activity-material-name", "Pasta");
      await fill("#activity-material-quantity", "4");
      await fill("#activity-material-unit", "kg");
      await page.evaluate(`{
        const shopping = document.getElementById('activity-material-shopping');
        shopping.checked = true; shopping.dispatchEvent(new Event('change', {bubbles:true}));
      }`);
      await click("#add-event-material");
      assert.match(await page.evaluate("document.getElementById('event-materials').textContent"), /Cerchi — 6 pezzi.*Pasta — 4 kg/);
      await shot(label + "-14-campo-programma");
      if (label === "desktop") {
        await fill('#event-form [name=fee]', "25.00");
        await click('[data-event-view="quote"]');
        await click("#event-attendance .activity-person");
        const paymentState = await page.evaluate(`(() => {
          const paid = document.querySelector('#event-attendance [data-paid]');
          const row = paid.closest('.activity-person'), select = row.querySelector('select');
          paid.value = '10'; paid.dispatchEvent(new Event('input',{bubbles:true}));
          const partial = { status: select.value, balance: row.dataset.balanceState,
            label: row.querySelector('[data-person-status]').textContent };
          paid.value = '25'; paid.dispatchEvent(new Event('input',{bubbles:true}));
          return { partial, complete: {
            status: select.value, label: row.querySelector('[data-person-status]').textContent,
            balance: row.dataset.balanceState,
          }};
        })()`);
        assert.deepEqual([paymentState.partial.status, paymentState.partial.balance], ['presente', 'unpaid']);
        assert.match(paymentState.partial.label, /^Presente · mancano .*15,00/);
        assert.deepEqual(paymentState.complete, {
          status: 'presente', label: 'Presenza e quota', balance: 'paid',
        });
        await click('#event-form button[type=submit]');
        await wait("document.getElementById('event-confirm-dialog').open");
        await click('#event-confirm-save');
        await wait("!document.getElementById('event-dialog').open");
        const campId = await page.evaluate("ACCESSO.request('activities').then(data => data.events.find(item => item.title === 'Campo invernale')?.id)");
        assert.ok(campId);
        await page.evaluate(`{
          const card = [...document.querySelectorAll('#events-list .activity-card')].find(item => item.textContent.includes('Campo invernale'));
          card.querySelector('button').click();
        }`);
        await wait("document.getElementById('event-dialog').open");
        assert.equal(await page.evaluate("document.querySelector('#event-form [name=endDate]').value"), "2027-01-05");
        assert.equal(await page.evaluate("document.querySelector('#event-program [name=program-title-1]').value"), "Chiusura");
        assert.deepEqual(await page.evaluate(`ACCESSO.request('activities').then(data => {
          const event = data.events.find(item => item.id === ${Number(campId)});
          return event.program.map(({time,title,place,description,materials}) =>
            ({time,title,place,description,materials}));
        })`), [
          { time:"08:00", title:"Chiusura", place:"Sede scout", description:"", materials:[] },
          { time:"09:00", title:"Lancio", place:"Sede scout", description:"Ci troviamo e presentiamo il campo.",
            materials:[{ title:"Cerchi", quantity:6, unit:"pezzi" }] },
        ], "program moments retain swapped times, order and fields after save and reopen");
        assert.match(await page.evaluate("document.getElementById('event-materials').textContent"), /Cerchi — 6 pezzi.*Pasta — 4 kg/);
        await page.evaluate("document.getElementById('event-dialog').close()");
        await go("");
        await wait("!document.getElementById('dashboard-branch-tools').hidden");
        assert.equal(await page.evaluate("document.getElementById('dashboard-event-panel').hidden"), true,
          "a camp weeks away stays off the home until 15 minutes before its first moment");
        await shot("desktop-17-prossimo-evento");

        await page.evaluate(`(async () => {
          const created = await ACCESSO.request('members','POST',{code:'323450',branch:'L/C',
            profile:{givenName:'Terzo',surname:'Socio L/C',birthDate:'2014-03-12'},values:{}});
          await ACCESSO.request('members/' + created.member.id,'PATCH',{
            revision:created.member.revision,branch:'L/C',profile:created.member.profile,values:{sestiglia:'Bianchi'}
          });
        })()`);
        await go("attivita.html");
        await wait("!document.getElementById('activities-app').hidden");
        await fill("#activities-branch", "L/C", "change");
        await click("#new-event");
        await fill('#event-form [name=kind]', "caccia", "change");
        assert.equal(await page.evaluate("document.querySelector('[data-event-view=torneo]').hidden"), false,
          "the L/C tournament is available for hunts");
        await fill('#event-form [name=title]', "Caccia torneo di prova");
        await fill('#event-form [name=date]', "2026-11-20");
        await click('[data-event-view="presenze"]');
        await page.evaluate(`(() => {
          const rows = [...document.querySelectorAll('#tournament-members .tournament-person')];
          const absent = rows.find(row => row.closest('tbody').dataset.unit === 'Bianchi');
          for (const row of rows) {
            const person = [...document.querySelectorAll('#event-attendance .activity-person')]
              .find(item => item.dataset.personId === row.dataset.personId);
            const status = person.querySelector('select');
            status.value = row === absent ? 'assente' : 'presente';
            status.dispatchEvent(new Event('change', {bubbles:true}));
          }
        })()`);
        await click('[data-event-view="torneo"]');
        await fill("#event-tournament [data-presentation]", "5");
        await page.evaluate(`{
          const row = document.querySelector('#tournament-members tbody[data-unit="Bianchi"] .tournament-person:not(.is-absent)');
          const scores = row.querySelectorAll('input');
          scores.forEach(input => { input.value = '5'; input.dispatchEvent(new Event('input',{bubbles:true})); });
          for (const [field, value] of [['punctuality', 'true'], ['huntNotebook', '5']]) {
            const control = row.querySelector('[data-tournament-field="' + field + '"]');
            control.value = value;
            control.dispatchEvent(new Event('change', {bubbles:true}));
          }
        }`);
        const disabledScores = await page.evaluate(`([...document.querySelectorAll('#tournament-members .tournament-person')].map(row => ({
          id: row.dataset.personId, unit: row.closest('tbody').dataset.unit, name: row.querySelector('th a')?.textContent,
          absent: row.classList.contains('is-absent'),
          disabled: [...row.querySelectorAll('select:disabled, input:disabled')].map(input => input.outerHTML)
        })))`);
        assert.deepEqual(disabledScores.filter(row => row.absent).map(row => row.disabled.length), [6], JSON.stringify(disabledScores));
        const secondPresentId = await page.evaluate(`(() => {
          const body = document.querySelector('#tournament-members .tournament-person').closest('tbody');
          const row = [...body.querySelectorAll('.tournament-person')].at(-1);
          const attendance = [...document.querySelectorAll('#event-attendance .activity-person')]
            .find(person => person.dataset.personId === row.dataset.personId);
          const status = attendance.querySelector('select');
          status.value = 'presente';
          status.dispatchEvent(new Event('change', {bubbles:true}));
          return row.dataset.personId;
        })()`);
        const firstPresentId = await page.evaluate(`document.querySelector('#tournament-members tbody[data-unit="Bianchi"] .tournament-person:not(.is-absent)').dataset.personId`);
        await page.send("Emulation.setDeviceMetricsOverride", {
          width:360, height:844, deviceScaleFactor:1, mobile:true,
        });
        await page.evaluate(`document.querySelector('#tournament-mobile .tournament-mobile-unit[data-unit="Bianchi"] > summary').click()`);
        await wait(`document.querySelector('#tournament-mobile .tournament-mobile-unit[data-unit="Bianchi"]').open`);
        for (const width of [360, 390, 768]) {
          await page.send("Emulation.setDeviceMetricsOverride", {
            width, height:844, deviceScaleFactor:1, mobile:width < 500,
          });
          const mobileTournament = await page.evaluate(`(() => ({
            overflow:document.documentElement.scrollWidth > innerWidth,
            sourceHidden:getComputedStyle(document.getElementById('tournament-members')).display === 'none',
            cardsVisible:getComputedStyle(document.getElementById('tournament-mobile')).display !== 'none',
            selectorCount:document.querySelectorAll('#tournament-mobile .tournament-mobile-unit').length,
            unitColors:[...document.querySelectorAll('#tournament-mobile .tournament-mobile-unit')].map(tab=>({
              color:tab.style.getPropertyValue('--unit-color'),
              background:getComputedStyle(tab).backgroundColor,
              selected:tab.open
            })),
            presentationBackground:getComputedStyle(document.querySelector('#tournament-mobile .tournament-mobile-scale button')).backgroundColor,
            unitHeadingPadding:getComputedStyle(document.querySelector('#tournament-mobile .tournament-mobile-unit-heading')).paddingRight,
            unitChevronJustify:getComputedStyle(document.querySelector('#tournament-mobile .tournament-mobile-unit-heading'), '::after').justifySelf,
            unitChevronWidth:getComputedStyle(document.querySelector('#tournament-mobile .tournament-mobile-unit-heading'), '::after').width,
            absentAction:!!document.querySelector('#tournament-mobile .tournament-mobile-person.is-absent .tournament-mobile-attendance-link'),
            absentCard:(() => {
              const card = document.querySelector('#tournament-mobile .tournament-mobile-person.is-absent');
              const heading = card.querySelector('.tournament-mobile-person-heading').getBoundingClientRect();
              const action = card.querySelector('.tournament-mobile-attendance-link');
              const actionRect = action.getBoundingClientRect();
              return {
                height:card.getBoundingClientRect().height,
                radius:getComputedStyle(card).borderRadius,
                aligned:Math.abs((heading.top + heading.height / 2) - (actionRect.top + actionRect.height / 2)) < 2,
                statusRadius:getComputedStyle(card.querySelector('.tournament-mobile-person-heading > span:last-child')).borderRadius,
                actionHeight:actionRect.height,
                actionRadius:getComputedStyle(action).borderRadius,
                actionLabel:action.textContent.trim(),
                arrow:getComputedStyle(action, '::after').content
              };
            })(),
            completeCard:document.querySelector('#tournament-mobile .tournament-mobile-person[data-person-id="${firstPresentId}"]')
              ?.getAttribute('aria-label')
          }))()`);
          assert.equal(mobileTournament.overflow, false, `${width}px tournament editor has no horizontal page overflow`);
          assert.equal(mobileTournament.sourceHidden, true, `${width}px hides the source grid from interaction`);
          assert.equal(mobileTournament.cardsVisible, true, `${width}px shows the mobile tournament cards`);
          assert.ok(mobileTournament.selectorCount > 0,
            `${width}px mobile tournament offers a selectable sestiglia (${mobileTournament.selectorCount} found)`);
          assert.ok(mobileTournament.unitColors.every(tab => tab.color),
            `${width}px each sestiglia button uses its unit color`);
          assert.notEqual(mobileTournament.unitColors.find(tab => tab.selected)?.background, 'rgb(80, 51, 106)',
            `${width}px the selected sestiglia button is not the generic purple`);
          assert.notEqual(mobileTournament.presentationBackground, 'rgb(245, 241, 248)',
            `${width}px presentation buttons use the selected sestiglia color`);
          assert.equal(mobileTournament.unitHeadingPadding, "10px", `${width}px the section heading keeps its horizontal inset`);
          assert.equal(mobileTournament.unitChevronJustify, "center", `${width}px the disclosure chevron is centered in its own column`);
          assert.equal(mobileTournament.unitChevronWidth, "7px", `${width}px the disclosure chevron stays visible`);
          assert.equal(mobileTournament.absentAction, true, "absent members have a presence action");
          assert.ok(mobileTournament.absentCard.height < 60,
            `${width}px absent-member cards stay on one compact row (${mobileTournament.absentCard.height}px)`);
          assert.equal(mobileTournament.absentCard.aligned, true,
            `${width}px the absent status and presence action align`);
          assert.equal(mobileTournament.absentCard.radius, "8px");
          assert.equal(mobileTournament.absentCard.statusRadius, "5px");
          assert.ok(mobileTournament.absentCard.actionHeight <= 36,
            `${width}px the presence action is compact (${mobileTournament.absentCard.actionHeight}px)`);
          assert.equal(mobileTournament.absentCard.actionRadius, "6px");
          assert.equal(mobileTournament.absentCard.actionLabel, "Apri presenze");
          assert.match(mobileTournament.absentCard.arrow, /→/,
            "the presence action shows a next-view arrow");
          assert.match(mobileTournament.completeCard, /Completo, 6 di 6 criteri compilati, totale 25 su 25 punti/);
        }
        await page.evaluate(`{
          const option = document.querySelector('#tournament-mobile [data-presentation-value="4"]');
          option.click();
        }`);
        assert.equal(await page.evaluate("document.querySelector('#event-tournament [data-presentation]').value"), "4",
          "mobile presentation buttons update the original field");
        await page.evaluate(`document.querySelector('#tournament-mobile .tournament-mobile-person[data-person-id="${firstPresentId}"]').click()`);
        await wait("document.getElementById('tournament-mobile').querySelector('.tournament-score-sheet').open");
        const scoreSheet = await page.evaluate(`(() => {
          const sheet = document.querySelector('#tournament-mobile .tournament-score-sheet');
          return {
            role:sheet.getAttribute('role'),
            modal:sheet.getAttribute('aria-modal'),
            profile:sheet.querySelector('.tournament-sheet-profile')?.getAttribute('href'),
            scoreButtons:sheet.querySelectorAll('[data-score-field]').length,
            notebookChoices:sheet.querySelectorAll('[data-notebook-choice]').length,
            punctualityButtons:sheet.querySelectorAll('[data-punctuality]').length,
            fieldLabels:[...sheet.querySelectorAll('.tournament-sheet-field legend')].map(legend=>legend.textContent.trim()),
            unitColor:sheet.style.getPropertyValue('--unit-color'),
            unitTabColor:document.querySelector('#tournament-mobile .tournament-mobile-unit[data-unit="Bianchi"]')
              .style.getPropertyValue('--unit-color'),
            nextEnabled:!sheet.querySelector('.tournament-sheet-navigation button:last-child').disabled,
            selectedUnit:document.querySelector('#tournament-mobile .tournament-mobile-unit[open]')?.dataset.unit,
            memberIds:[...document.querySelectorAll('#tournament-mobile .tournament-mobile-person:not(.is-absent)')].map(item=>item.dataset.personId),
            firstPresentId:${JSON.stringify(firstPresentId)},secondPresentId:${JSON.stringify(secondPresentId)}
          };
        })()`);
        assert.deepEqual([scoreSheet.role, scoreSheet.modal], ["dialog", "true"]);
        assert.match(scoreSheet.profile, /soci\.html\?member=/);
        assert.equal(scoreSheet.scoreButtons, 24, "the sheet exposes 0–5 scales for the four numeric criteria");
        assert.equal(scoreSheet.notebookChoices, 2, "the hunting notebook is a carried/not-carried choice");
        assert.equal(scoreSheet.unitColor, scoreSheet.unitTabColor, "the score sheet uses its sestiglia color");
        assert.equal(scoreSheet.punctualityButtons, 2, "the sheet exposes both punctuality choices");
        assert.deepEqual(scoreSheet.fieldLabels,
          ["Puntualità", "Quaderno di caccia", "Stile", "Comportamento", "Lealtà", "Regole di Baloo"]);
        assert.equal(scoreSheet.nextEnabled, true,
          "navigation skips absent members in the selected sestiglia: " + JSON.stringify(scoreSheet));
        await click('#tournament-mobile .tournament-score-sheet [data-score-field="loyalty"][data-score-value="4"]');
        const selectedScoreBackground = await page.evaluate(`getComputedStyle(document.querySelector(
          '#tournament-mobile .tournament-score-sheet [data-score-field="loyalty"][data-score-value="4"]'
        )).backgroundColor`);
        assert.notEqual(selectedScoreBackground, "rgb(255, 255, 255)",
          "the selected secondary score button keeps a colored unit accent");
        const syncedScore = await page.evaluate(`(() => ({
          source:document.querySelector('#tournament-members [name="tournament-loyalty-${firstPresentId}"]').value,
          selected:document.querySelector('#tournament-mobile .tournament-score-sheet [data-score-field="loyalty"][data-score-value="4"]').getAttribute('aria-pressed')
        }))()`);
        assert.deepEqual(syncedScore, { source:"4", selected:"true" }, "the sheet writes through to the original scoring field");
        await click('#tournament-mobile .tournament-score-sheet [data-notebook-choice="0"]');
        assert.equal(await page.evaluate(`document.querySelector('#tournament-members [name="tournament-huntNotebook-${firstPresentId}"]').value`), "0",
          "the not-carried notebook choice records zero points");
        await click('#tournament-mobile .tournament-score-sheet .tournament-sheet-navigation button:last-child');
        assert.equal(await page.evaluate("document.querySelector('#tournament-mobile .tournament-score-sheet h3').textContent"),
          await page.evaluate(`document.querySelector('#tournament-members .tournament-person[data-person-id="${secondPresentId}"] th a').textContent`),
          "Next skips absent members");
        await click('#tournament-mobile .tournament-score-sheet .tournament-sheet-navigation button:first-child');
        await click('#tournament-mobile .tournament-score-sheet .tournament-sheet-close');
        await wait("!document.querySelector('#tournament-mobile .tournament-score-sheet').open");
        assert.equal(await page.evaluate("document.activeElement.dataset.personId"), firstPresentId,
          "closing the sheet restores focus to its member card");
        await click('#tournament-mobile .tournament-mobile-person.is-absent .tournament-mobile-attendance-link');
        assert.equal(await page.evaluate("document.getElementById('event-form').dataset.view"), "presenze",
          "the absent-member action opens the attendance view");
        await click('[data-event-view="torneo"]');
        await page.send("Emulation.setDeviceMetricsOverride", { width:1366, height:768, deviceScaleFactor:1, mobile:false });
        await shot("desktop-15-torneo-sestiglie");
        await click('#event-form button[type=submit]');
        await wait("document.getElementById('event-confirm-dialog').open");
        await click('#event-confirm-save');
        await wait("!document.getElementById('event-dialog').open");
        await click("#tournament-tab");
        await page.evaluate(`{
          const activity = [...document.querySelectorAll('#tournament-events article')]
            .find(card => card.textContent.includes('Caccia torneo di prova'));
          activity.querySelector('button').click();
        }`);
        await wait("document.getElementById('event-dialog').open && document.getElementById('event-heading').textContent === 'Caccia torneo di prova'");
        const savedTournamentValues = await page.evaluate(`(() => {
          const first = document.querySelector('#tournament-members .tournament-person[data-person-id="${firstPresentId}"]');
          const second = document.querySelector('#tournament-members .tournament-person[data-person-id="${secondPresentId}"]');
          return {
            presentation:document.querySelector('#tournament-members [data-presentation]').value,
            punctuality:first.querySelector('[data-tournament-field="punctuality"]').value,
            loyalty:first.querySelector('[data-tournament-field="loyalty"]').value,
            balooRules:first.querySelector('[data-tournament-field="balooRules"]').value,
            secondPresent:document.querySelector('#event-attendance .activity-person[data-person-id="${secondPresentId}"] select').value
          };
        })()`);
        assert.deepEqual(savedTournamentValues, {
          presentation:"4", punctuality:"true", loyalty:"4", balooRules:"5", secondPresent:"presente",
        }, "mobile tournament controls save and reload the same source values");
        const changedMemberName = await page.evaluate(`document.querySelector(
          '#tournament-members .tournament-person[data-person-id="${firstPresentId}"] th a'
        ).textContent`);
        await fill(`#tournament-members [name="tournament-loyalty-${firstPresentId}"]`, "3");
        await click('#event-form button[type=submit]');
        await wait("document.getElementById('event-confirm-dialog').open");
        const tournamentSummary = await page.evaluate(`(() => ({
          heading:document.getElementById('event-confirm-heading').textContent,
          text:document.getElementById('event-confirm-summary').textContent
        }))()`);
        assert.equal(tournamentSummary.heading, "Modifiche");
        assert.ok(tournamentSummary.text.includes(changedMemberName));
        assert.match(tournamentSummary.text, /Lealtà: 4 → 3/);
        assert.doesNotMatch(tournamentSummary.text, /Modifiche a «Caccia torneo di prova»/);
        await click('#event-confirm-cancel');
        await wait("!document.getElementById('event-confirm-dialog').open");
        await page.evaluate("document.getElementById('event-dialog').close()");
        await wait("!document.getElementById('event-dialog').open");
        const categories = await page.evaluate("[...document.querySelectorAll('#tournament-rankings .tournament-category-ranking')].map(section=>section.dataset.category)");
        assert.deepEqual(categories, ["presentation", "presence", "punctuality", "loyalty", "balooRules", "huntNotebook", "style", "behavior"]);
        const compactState = await page.evaluate(`(() => {
          const section = document.querySelector('#tournament-rankings [data-category="presentation"]');
          const heading = section.querySelector('.tournament-category-heading');
          const list = section.querySelector('.tournament-category-list');
          const leader = section.querySelector('.tournament-category-entry[data-rank="1"]');
          const winner = heading.querySelector('.tournament-category-winner');
          const compact = heading.getAttribute('aria-expanded') === 'false' && list.hidden &&
            getComputedStyle(heading).borderBottomWidth === '0px' &&
            getComputedStyle(heading).textAlign === 'center' &&
            heading.getBoundingClientRect().height <= 52 &&
            winner?.querySelector('.tournament-category-winner-name').textContent === leader?.dataset.unit &&
            winner?.querySelector('.tournament-category-winner-color').style.getPropertyValue('--unit-color') ===
              leader?.style.getPropertyValue('--unit-color');
          const title = heading.querySelector('h3').getBoundingClientRect();
          const result = winner?.getBoundingClientRect();
          const oneLine = result && Math.abs((title.top + title.height / 2) - (result.top + result.height / 2)) < 2;
          heading.click();
          const expanded = heading.getAttribute('aria-expanded') === 'true' && !list.hidden;
          heading.click();
          return compact && oneLine && expanded && heading.getAttribute('aria-expanded') === 'false' && list.hidden;
        })()`);
        assert.equal(compactState, true, "compact cards align the title and colored first-place result on one line");
        const firstPlaceEmphasis = await page.evaluate(`(() => {
          const leader = document.querySelector('#tournament-rankings [data-category="presentation"] .tournament-category-entry[data-rank="1"]');
          return !!leader && getComputedStyle(leader).backgroundColor === 'rgb(255, 248, 231)';
        })()`);
        assert.equal(firstPlaceEmphasis, true, "the first-place row has distinct visual emphasis");
        const rankingsAreSorted = await page.evaluate(`[...document.querySelectorAll('#tournament-rankings .tournament-category-ranking')].every(section => {
          const scores = [...section.querySelectorAll('.tournament-category-score')].map(score =>
            score.textContent === '—' ? null : Number.parseFloat(score.textContent));
          const recorded = scores.filter(score => score !== null);
          return recorded.every((score, index) => !index || score <= recorded[index - 1]);
        })`);
        assert.equal(rankingsAreSorted, true, "each category shows a descending ranking");
        assert.doesNotMatch(await page.evaluate("document.getElementById('tournament-rankings').textContent"), /Totale/);
        assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.tournament-judging-table thead th')].map(cell=>cell.textContent.trim())"),
          ["Componente", "Puntualità", "Lealtà", "Regole di Baloo", "Quaderno di caccia", "Stile", "Comportamento"]);
        await shot("desktop-16-classifica-torneo");
        await page.send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
        await go("attivita.html");
        await wait("!document.getElementById('activities-app').hidden");
        await fill("#activities-branch", "L/C", "change");
        await click("#tournament-tab");
        await wait("document.querySelectorAll('#tournament-rankings .tournament-category-ranking').length === 8");
        const mobileRanking = await page.evaluate(`(() => ({
          overflow:document.documentElement.scrollWidth > innerWidth,
          categories:document.querySelectorAll('#tournament-rankings .tournament-category-ranking').length,
          visibleCategories:[...document.querySelectorAll('#tournament-rankings .tournament-category-ranking')].every(section => section.checkVisibility()),
          totalEntries:document.querySelectorAll('#tournament-rankings .tournament-category-entry').length,
          hasSelector:!!document.querySelector('#tournament-mobile-sort'),
          firstUnit:document.querySelector('[data-category="presence"] .tournament-category-entry').dataset.unit,
          firstUnitColor:document.querySelector('[data-category="presence"] .tournament-category-entry').style.getPropertyValue('--unit-color'),
          expectedUnitColor:SOCI_MODEL.sestigliaColors[
            document.querySelector('[data-category="presence"] .tournament-category-entry').dataset.unit
          ] || SOCI_MODEL.branchColors['L/C']
        }))()`);
        assert.equal(mobileRanking.overflow, false, "mobile leaderboard must not require horizontal page scrolling");
        assert.equal(mobileRanking.categories, 8, "mobile shows all category rankings together");
        assert.equal(mobileRanking.visibleCategories, true, "every category ranking is visible");
        assert.ok(mobileRanking.totalEntries >= 8, "each category lists the sestiglie");
        assert.equal(mobileRanking.hasSelector, false, "mobile does not hide categories behind a selector");
        assert.equal(mobileRanking.firstUnitColor, mobileRanking.expectedUnitColor,
          `${mobileRanking.firstUnit} uses its sestiglia color`);
        await page.send("Emulation.setDeviceMetricsOverride", { width:1366, height:768, deviceScaleFactor:1, mobile:false });
        await click("#tournament-events button");
        await wait("document.getElementById('event-dialog').open && !document.getElementById('event-tournament').hidden");
        assert.equal(await page.evaluate("document.querySelector('#event-tournament [data-presentation]').value"), "4");
        await page.send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
        const mobileTournament = await page.evaluate(`(() => {
          const region = document.getElementById('tournament-members');
          const row = region.querySelector('.tournament-person');
          const regionBounds = region.getBoundingClientRect();
          const controls = [...row.querySelectorAll('input, select')];
          return {
            pageOverflow:document.documentElement.scrollWidth > innerWidth,
            regionOverflow:region.scrollWidth > region.clientWidth + 1,
            rowDisplay:getComputedStyle(row).display,
            labels:[...row.querySelectorAll('td')].map(cell => ({
              label:cell.dataset.label, visible:getComputedStyle(cell, '::before').content !== 'none'
            })),
            controlsFit:controls.every(control => {
              const bounds = control.getBoundingClientRect();
              return bounds.left >= regionBounds.left - 1 && bounds.right <= regionBounds.right + 1;
            })
          };
        })()`);
        assert.equal(mobileTournament.pageOverflow, false, "mobile tournament scoring does not overflow the page");
        assert.equal(mobileTournament.regionOverflow, false, "mobile tournament scoring does not need horizontal scrolling");
        assert.equal(mobileTournament.rowDisplay, "grid", "each member is displayed as a mobile scoring card");
        assert.deepEqual(mobileTournament.labels.map(cell => cell.label),
          ["Puntualità", "Lealtà", "Regole di Baloo", "Quaderno di caccia", "Stile", "Comportamento"]);
        assert.ok(mobileTournament.labels.every(cell => cell.visible), "mobile cards show each score label");
        assert.equal(mobileTournament.controlsFit, true, "all mobile scoring controls fit their card");
        await page.evaluate("document.getElementById('event-dialog').close()");
      } else {
        await page.evaluate("document.getElementById('event-dialog').close()");
      }
      // Capture the first-access layout without creating or changing any credentials.
      await page.evaluate("window.ACCESSO.esci()"); await go("");
      await page.evaluate(`{
        window.ACCESSO.entra = async () => ({ mustChange: true });
      }`);
      await fill("#census-code", "7654321");
      await fill("#nas-password", "Canicattini1");
      await click('#nas-login-form button[type=submit]');
      await wait("!document.getElementById('confirmation-field').hidden");
      await shot(label + "-11-primo-accesso");
      assert.deepEqual(page.errors, [], label + ": browser exceptions");
      t.diagnostic(label + ": " + width + "x" + height + ", login, percorso e attivita verificati");
    }
  } finally {
    if (page) await page.stop();
    await app.stop();
    await fs.rm(directory, { recursive: true, force: true, maxRetries:10, retryDelay:100 });
  }
});
