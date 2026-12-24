const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const { renderHtml } = require('../tools/site-layout.cjs');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const chrome = require('./helpers/chrome.cjs');
const pages = ['index.html', 'documenti/index.html', 'assemblea/index.html', 'canzoniere/index.html',
  'canzoniere/canzone.html', 'foto/index.html', 'peg/edizioni/2026-2028.html',
  '404.html', 'area-riservata/index.html', 'area-riservata/documenti.html', 'area-riservata/persone.html',
  'area-riservata/soci.html', 'area-riservata/attivita.html', 'area-riservata/statistiche.html',
  'area-riservata/canzoniere.html', 'area-riservata/foto.html', 'area-riservata/assemblea/setup.html',
  'area-riservata/assemblea/regia.html', 'area-riservata/assemblea/guida.html', 'area-riservata/assemblea/index.html'];
const viewports = [
  [1920, 1080], [1366, 768], [820, 1180], [390, 844], [1180, 820], [844, 390],
  [320, 568], [375, 900], [768, 900], [1024, 900], [1025, 900], [1440, 900],
];
const statisticsSections = ['statistics-version', 'statistics-traffic', 'statistics-server', 'statistics-diagnostic-panel'];
const applicationRoots = {
  'area-riservata/index.html': '#riservata',
  'area-riservata/documenti.html': '#documents-app',
  'area-riservata/persone.html': '#people-app',
  'area-riservata/soci.html': '#members-app',
  'area-riservata/attivita.html': '#activities-app',
  'area-riservata/canzoniere.html': '#canzoniere-admin',
  'area-riservata/foto.html': '#foto-admin',
  'area-riservata/statistiche.html': '#statistics-data',
  'area-riservata/assemblea/setup.html': '#app',
  'area-riservata/assemblea/regia.html': '#app',
  'area-riservata/assemblea/guida.html': 'main',
  'area-riservata/assemblea/index.html': '#stage',
};

test('statistics displays all sections together without tabs', () => {
  const html = read('area-riservata/statistiche.html');
  assert.doesNotMatch(html, /data-section-nav|data-section-panel|section-nav\.(?:js|css)/);
  for (const id of statisticsSections) {
    assert.match(html, new RegExp(`<div[^>]*id="${id}"[^>]*>`));
    assert.doesNotMatch(html.match(new RegExp(`<div[^>]*id="${id}"[^>]*>`))[0], /\bhidden\b/);
  }
});

function fixture(file) {
  const css = [];
  return renderHtml(read(file), file)
    .replace('<head>', '<head><base href="http://127.0.0.1/' + file + '">')
    .replace(/<link\b[^>]*href="([^"]+)"[^>]*>/g, (tag, href) => {
      if (tag.includes('stylesheet') && !/^https?:/.test(href))
        css.push(read(path.normalize(path.join(path.dirname(file), href.split('?')[0]))));
      return '';
    })
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<iframe\b([^>]*)>[\s\S]*?<\/iframe>/g, (_, attributes) =>
      `<iframe${attributes.replace(/\s(?:src|srcdoc)="[^"]*"/g, '')} srcdoc="<!doctype html><title>Anteprima locale</title>"></iframe>`)
    .replace(/<img\b[^>]*>/g, tag => tag.replace(/src="[^"]*"/, 'src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22460%22 height=%22526%22/%3E"'))
    .replace('</head>', `<style>${css.join('\n')}</style></head>`)
    .replace('</body>', `<script>
      window.errors = [];
      addEventListener('error', event => errors.push(event.message));
      window.LIVE = { nas: ${file.startsWith('area-riservata/')}, basePath: '' };
      window.NAS = { user: { admin: true } };
      ${read('assets/js/nas-nav.js')}
      ${read('assets/js/shared/section-nav.js')}
      ${file === 'area-riservata/assemblea/index.html' ? read('area-riservata/assemblea/core/base.js') : ''}
      const allowed = ['riservata', 'documents-app', 'members-app', 'activities-app', 'people-app', 'statistics-data', 'canzoniere-admin', 'foto-admin', 'app'];
      allowed.forEach(id => { const node = document.getElementById(id); if (node) node.hidden = false; });
      document.querySelectorAll('header [hidden], #esci').forEach(node => { node.hidden = false; });
      for (const id of ['login', 'accesso', 'avviso']) {
        const node = document.getElementById(id); if (node) node.hidden = true;
      }
    </script></body>`);
}

test('all screens fit real responsive viewports and section navigation preserves panels and drafts',
  { skip: !chrome, timeout: 120000 }, async t => {
  const dir = fs.mkdtempSync(path.join(__dirname, '.section-navigation-'));
  let browser, socket;
  try {
    const html = `<!doctype html><body style="margin:0"><script>
      window.runResponsive = async () => {
        const pages = ${JSON.stringify(pages.map(fixture)).replace(/</g, '\\u003c')};
        const names = ${JSON.stringify(pages)};
        const results = [];
        for (let page = 0; page < pages.length; page++) {
          const frame = document.createElement('iframe');
          frame.style.cssText = 'display:block;border:0;width:1920px;height:1080px';
          document.body.append(frame);
          const loaded = new Promise(resolve => frame.onload = resolve);
          frame.srcdoc = pages[page]; await loaded;
          const doc = frame.contentDocument;
          const win = frame.contentWindow;
          const visible = node => !!node && node.checkVisibility() &&
            win.getComputedStyle(node).visibility !== 'hidden';
          const waitFor = async predicate => {
            const deadline = Date.now() + 200;
            while (!predicate() && Date.now() < deadline)
              await new Promise(resolve => setTimeout(resolve, 20));
            return predicate();
          };
          for (const [width, height] of ${JSON.stringify(viewports)}) {
            frame.style.width = width + 'px';
            frame.style.height = height + 'px';
            // Real time lets resize/media-query events settle without virtual-time/rAF races.
            await new Promise(resolve => setTimeout(resolve, 40));
            const record = values => results.push({ page: names[page], width, height, ...values });
            const measureOverflow = scope => {
              const client = doc.documentElement.clientWidth;
              const fits = doc.documentElement.scrollWidth <= client + 1;
              record({ scope, fits, overflow: doc.documentElement.scrollWidth - client,
                offenders: fits ? [] : [...doc.body.querySelectorAll('*')].filter(visible)
                  .filter(node => { const box = node.getBoundingClientRect(); return box.left < -1 || box.right > client + 1; })
                  .slice(0, 6).map(node => node.tagName.toLowerCase() + (node.id ? '#' + node.id : '')) });
            };
            record({ dimensions: win.innerWidth === width && win.innerHeight === height });
            const applicationRoot = ${JSON.stringify(applicationRoots)}[names[page]];
            if (applicationRoot) record({ applicationVisible: visible(doc.querySelector(applicationRoot)) });
            if (names[page].startsWith('area-riservata/') && !names[page].endsWith('assemblea/index.html')) {
              const header = doc.querySelector('.reserved-navbar');
              const brand = header?.querySelector('.reserved-brand');
              const toggle = doc.getElementById('reserved-menu-toggle');
              const menu = doc.getElementById('reserved-menu');
              const compact = width <= 1024;
              record({ wayfinding: visible(brand) && !!header.querySelector('.reserved-title')?.textContent &&
                brand.getAttribute('href') === '/area-riservata/' &&
                brand.getBoundingClientRect().height >= 44,
                commonLinks: header.querySelector('.reserved-links').textContent === 'Home capiAttivitàSociDocumentiCanzoniere',
                compactHeader: !compact || header.getBoundingClientRect().height <= 76,
                menuBreakpoint: visible(toggle) === compact && visible(menu) === !compact,
                menuAria: toggle.getAttribute('aria-controls') === menu.id && toggle.getAttribute('aria-expanded') === 'false' });
              if (compact) {
                record({ hiddenCommands: ![...menu.querySelectorAll('a, button, summary')].some(visible) });
                toggle.click();
                record({ openedMenu: visible(menu) && toggle.getAttribute('aria-expanded') === 'true' });
              }
              const menuBox = menu.getBoundingClientRect();
              record({ menuFits: menuBox.left >= 0 && menuBox.right <= width + 1 &&
                (!compact || menuBox.bottom <= height + 1),
                menuTouchTargets: [...menu.querySelectorAll('a, button, summary')].filter(visible)
                  .every(node => node.getBoundingClientRect().height >= 44) });
              if (compact) {
                const home = menu.querySelector('a');
                home.focus();
                home.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                record({ escapeCloses: !visible(menu) && doc.activeElement === toggle });
                toggle.click();
                doc.body.click();
                record({ outsideCloses: !visible(menu) });
                toggle.click();
                home.addEventListener('click', event => event.preventDefault(), { once: true });
                home.click();
                record({ linkCloses: !visible(menu) });
                toggle.click();
                // Leaving the navigation by keyboard must not leave an overlay over the page.
                const next = doc.createElement('button');
                doc.body.append(next);
                home.focus(); next.focus();
                record({ tabAwayCloses: !visible(menu) && doc.activeElement === next });
                next.remove();
                toggle.click();
                frame.style.width = '1366px';
                record({ resizeDesktop: await waitFor(() =>
                  visible(menu) && !visible(toggle) && toggle.getAttribute('aria-expanded') === 'false') });
                frame.style.width = width + 'px';
                record({ resizeMobile: await waitFor(() =>
                  !visible(menu) && visible(toggle) && toggle.getAttribute('aria-expanded') === 'false') });
              }
            }
            const navs = [...doc.querySelectorAll('[data-section-nav]')];
            if (width === 375 && names[page] === 'area-riservata/index.html') {
              const primary = doc.querySelector('.reserved-bottom-nav');
              const more = primary.querySelector('.reserved-bottom-more');
              more.open = true;
              record({ fiveHomeItems: [...primary.children].length === 5 &&
                [...primary.children].map(item => item.querySelector(':scope > span')?.textContent.trim() ||
                  item.querySelector('summary span')?.textContent.trim()).join('|') === 'Home|Attività|Soci|Documenti|Altro',
                moreOpens: more.open && visible(more.querySelector('.reserved-bottom-more-panel')),
                photoInMore: !!more.querySelector('.reserved-bottom-more-panel a[href="/area-riservata/foto.html"]') &&
                  ![...more.querySelectorAll('.reserved-bottom-more-panel a')].some(link => link.textContent.trim() === 'Documenti'),
                managementInMore: !more.querySelector('.reserved-bottom-nav-management').hidden });
              more.open = false;
            }
            if (width === 375 && names[page] === 'area-riservata/attivita.html') {
              const primary = doc.querySelector('.reserved-bottom-nav');
              const tournament = doc.getElementById('tournament-tab');
              tournament.hidden = false;
              tournament.querySelector('span').textContent = 'Olimpiadi';
              const labels = () => [...primary.children].map(item =>
                item.querySelector(':scope > span')?.textContent.trim() ||
                item.querySelector('summary span')?.textContent.trim()).join('|');
              const dynamicLayout = await waitFor(() => labels() ===
                'Home|Attività|Percorsi|Olimpiadi|Soci');
              const activeActivity = primary.querySelector('[data-section-target="events-panel"]');
              const activeStyle = win.getComputedStyle(activeActivity);
              const paths = primary.querySelector('[data-section-target="paths-panel"]');
              paths.click();
              record({ fiveActivityItems: dynamicLayout,
                activeStyleSoft: activeStyle.backgroundColor !== 'rgb(33, 22, 56)' &&
                  activeStyle.color !== 'rgb(255, 255, 255)' && activeStyle.boxShadow !== 'none',
                activityPanelControls: paths.getAttribute('aria-controls') === 'paths-panel' &&
                  paths.getAttribute('aria-pressed') === 'true' &&
                  paths.getAttribute('aria-current') === 'page' &&
                  !doc.getElementById('paths-panel').hidden && win.location.hash === '#paths-panel',
                activitySectionBorder: !!primary.querySelector('.section') });
            }
            if (width === 375 && names[page] === 'area-riservata/soci.html') {
              const primary = doc.querySelector('.reserved-bottom-nav');
              const transfers = doc.getElementById('transfers-tab');
              const labels = () => [...primary.children].map(item =>
                item.querySelector(':scope > span')?.textContent.trim() ||
                item.querySelector('summary span')?.textContent.trim()).join('|');
              const withoutTransfers = labels() === 'Home|Attività|Soci|Squadriglie|Campi' &&
                !primary.querySelector('[data-section-target="members-transfer-panel"]');
              transfers.hidden = false;
              const withTransfers = await waitFor(() => labels() === 'Home|Soci|Squadriglie|Passaggi|Campi');
              const soci = primary.querySelector('[data-section-target="members-search-panel"]');
              soci.click();
              const sociPanel = soci.getAttribute('aria-controls') === 'members-search-panel' &&
                soci.getAttribute('aria-pressed') === 'true' &&
                soci.getAttribute('aria-current') === 'page' &&
                !doc.getElementById('members-search-panel').hidden;
              const passage = primary.querySelector('[data-section-target="members-transfer-panel"]');
              passage.click();
              const passagePanel = passage.getAttribute('aria-controls') === 'members-transfer-panel' &&
                passage.getAttribute('aria-pressed') === 'true' &&
                passage.getAttribute('aria-current') === 'page' &&
                !doc.getElementById('members-transfer-panel').hidden;
              doc.querySelector('#members-section-nav-row [data-section-nav]')
                .dispatchEvent(new win.CustomEvent('section-select', { detail: 'members-search-panel' }));
              transfers.hidden = true;
              const campi = primary.querySelector('[data-section-target="members-settings-panel"]');
              campi.click();
              record({ membersWithoutPassages: withoutTransfers, membersWithPassages: withTransfers,
                sociPanel, passagePanel,
                campiPanel: campi.getAttribute('aria-controls') === 'members-settings-panel' &&
                  campi.getAttribute('aria-pressed') === 'true' &&
                  !doc.getElementById('members-settings-panel').hidden });
            }
            if (width === 375 && names[page] === 'area-riservata/documenti.html') {
              const primary = doc.querySelector('.reserved-bottom-nav');
              const labels = () => [...primary.children].map(item =>
                  item.querySelector(':scope > span')?.textContent.trim() ||
                  item.querySelector('summary span')?.textContent.trim()).join('|');
              const archiveSource = doc.querySelector(
                  '#documents-section-nav [data-section-target="shared-archive-panel"]');
              const withoutArchive = labels() === 'Home|Documenti|Carica / modifica|Altro';
              archiveSource.hidden = false;
              const withArchive = await waitFor(() =>
                  labels() === 'Home|Documenti|Carica / modifica|Condivisi|Altro');
              const upload = primary.querySelector('[data-section-target="documents-edit-panel"]');
              upload.click();
              const uploadWorks = !doc.getElementById('documents-edit-panel').hidden &&
                  upload.getAttribute('aria-pressed') === 'true';
              const shared = primary.querySelector('[data-section-target="shared-archive-panel"]');
              shared.click();
              const sharedWorks = !doc.getElementById('shared-archive-panel').hidden &&
                  shared.getAttribute('aria-pressed') === 'true' &&
                  shared.getAttribute('aria-label') === 'Documenti condivisi';
              const more = primary.querySelector('.reserved-bottom-more');
              const photoLink = () => more.querySelector(
                '.reserved-bottom-nav-management a[href="/area-riservata/foto.html"]');
              let management = more.querySelector('.reserved-bottom-nav-management');
              let photo = photoLink();
              more.open = true;
              const photoForAdmin = !management.hidden && visible(photo);
              win.NAS.user.admin = false;
              win.dispatchEvent(new win.Event('nas:identitychange'));
              management = more.querySelector('.reserved-bottom-nav-management');
              photo = photoLink();
              const photoHiddenForChief = management.hidden && !visible(photo);
              win.NAS.user.admin = true;
              win.dispatchEvent(new win.Event('nas:identitychange'));
              management = more.querySelector('.reserved-bottom-nav-management');
              photo = photoLink();
              const photoRestoredForAdmin = !management.hidden && visible(photo);
              more.open = false;
              record({ contextualDocumentTabs: withoutArchive && withArchive,
                  uploadWorks, sharedWorks,
                  photoForAdmin, photoHiddenForChief, photoRestoredForAdmin,
                  otherPagesReachable: !!more.querySelector('a[href="/area-riservata/attivita.html"]') &&
                    !!more.querySelector('a[href="/area-riservata/soci.html"]'),
                  documentNavTouchTargets: [...primary.children].every(item => {
                    const box = item.getBoundingClientRect();
                    return box.width >= 44 && box.height >= 44;
                  }) });
              archiveSource.hidden = true;
            }
            if (width <= 899 && names[page].startsWith('area-riservata/') &&
                !names[page].endsWith('assemblea/index.html')) {
              record({ noSecondDock: [...doc.querySelectorAll('.section-nav--dock')].every(nav => !visible(nav)) });
            }
            if (names[page] === 'area-riservata/index.html') {
              // This fixture represents an admin; runtime permission tests cover other roles.
              for (const id of ['dashboard-group-overview', 'dashboard-metrics'])
                doc.getElementById(id).hidden = false;
              const extra = doc.querySelector('#dashboard-overview > .dashboard-extra');
              record({ unifiedDashboard: !navs.length && !doc.querySelector('[role="tab"], [role="tablist"]') &&
                visible(doc.getElementById('dashboard-group-overview')) && !!extra && !extra.open &&
                ['documents-tool', 'dashboard-assembly-panel', 'dashboard-documents-title', 'dashboard-metrics']
                  .every(id => extra.contains(doc.getElementById(id))) });
              record({ primaryNavigation: visible(doc.querySelector('.reserved-bottom-nav')) === (width <= 899) });
              if (width === 375) {
                const adminOnlyLinks = [...doc.querySelectorAll('.dashboard-navigation [data-admin-only]')];
                const messaLinks = [...doc.querySelectorAll(
                  '.dashboard-navigation a[data-admin-only][href="../messa"]')];
                const canzoniereLinks = [...doc.querySelectorAll(
                  '.dashboard-navigation a[href="canzoniere.html"] use')];
                const mobileNav = doc.querySelector('.dashboard-navigation-mobile');
                const visibleForAdmin = adminOnlyLinks.length === 4 && adminOnlyLinks.every(link => !link.hidden) &&
                  messaLinks.length === 2 &&
                  !mobileNav.classList.contains('dashboard-navigation-mobile--compact');
                win.NAS.user.admin = false;
                win.dispatchEvent(new win.Event('nas:identitychange'));
                const hiddenForChief = adminOnlyLinks.every(link => link.hidden) &&
                  mobileNav.classList.contains('dashboard-navigation-mobile--compact');
                const canzoniereIcon = canzoniereLinks.length === 2 &&
                  canzoniereLinks.every(icon => icon.getAttribute('href').endsWith('#music'));
                const bottomNav = doc.querySelector('.reserved-bottom-nav');
                const chiefCanCanzoniereDirectly = [...bottomNav.children].map(item =>
                  item.querySelector(':scope > span')?.textContent.trim() ||
                  item.querySelector('summary span')?.textContent.trim()).join('|') ===
                    'Home|Attività|Soci|Documenti|Canzoniere' &&
                  !bottomNav.querySelector('.reserved-bottom-more') &&
                  !bottomNav.querySelector('a[href="/messa"]') &&
                  bottomNav.querySelector('[data-nav-key="canzoniere"] use')
                    ?.getAttribute('href').endsWith('#music');
                win.NAS.user.admin = true;
                win.dispatchEvent(new win.Event('nas:identitychange'));
                const restoredForAdmin = adminOnlyLinks.every(link => !link.hidden) &&
                  !mobileNav.classList.contains('dashboard-navigation-mobile--compact');
                const adminMoreRestored = !!bottomNav.querySelector('.reserved-bottom-more') &&
                  !!bottomNav.querySelector('.reserved-bottom-more a[href="/messa"]');
                win.NAS.viewAs = { target: { serviceBranch: 'E/G' } };
                win.dispatchEvent(new win.Event('nas:identitychange'));
                const hiddenWhileViewingAsChief = adminOnlyLinks.every(link => link.hidden);
                delete win.NAS.viewAs;
                win.dispatchEvent(new win.Event('nas:identitychange'));
                record({ dashboardPhotoAdminOnly: visibleForAdmin && hiddenForChief && restoredForAdmin,
                  chiefCanCanzoniereDirectly, adminMoreRestored, canzoniereIcon,
                  hiddenWhileViewingAsChief });
              }
              if (width >= 900) {
                const main = doc.getElementById('reserved-content');
                const mainRect = main.getBoundingClientRect();
                const layoutWidth = doc.documentElement.clientWidth;
                record({ dashboardMainCentered: Math.abs(mainRect.left - (layoutWidth - mainRect.width) / 2) <= 1 &&
                  mainRect.width <= 1121 });
                if (width === 1024) {
                  const login = doc.getElementById('login');
                  const dashboard = doc.getElementById('riservata');
                  login.hidden = false;
                  dashboard.hidden = true;
                  const loginRect = main.getBoundingClientRect();
                  const loginLayoutWidth = doc.documentElement.clientWidth;
                  record({ loginMainCentered: Math.abs(loginRect.left -
                    (loginLayoutWidth - loginRect.width) / 2) <= 1 &&
                    loginRect.width <= 581 });
                  login.hidden = true;
                  dashboard.hidden = false;
                }
              }
            }
            if (names[page] === 'area-riservata/statistiche.html') {
              record({ allStatisticsVisible: !navs.length && !doc.querySelector('[role="tab"], [role="tablist"]') &&
                ${JSON.stringify(statisticsSections)}.every(id => visible(doc.getElementById(id))) });
            }
            for (const nav of navs) {
              const dialog = nav.closest('dialog');
              const openDialog = dialog && !dialog.open;
              if (openDialog) dialog.showModal();
              const buttons = [...nav.querySelectorAll('[data-section-target]')];
              const panels = buttons.map(button => doc.getElementById(button.dataset.sectionTarget));
              if (!buttons.length || new Set(panels).size !== buttons.length ||
                  panels.some(panel => !panel || panels.some(other => other !== panel && other.contains(panel))))
                throw new Error('Nested, duplicate or missing section: ' + names[page]);
              const drafts = panels.map(panel => panel.querySelector(
                'textarea:not([disabled]), input:not([type]):not([disabled]), input[type=text]:not([disabled]), input[type=search]:not([disabled])'
              )).filter(Boolean);
              drafts.forEach((input, i) => { input.value = 'draft-preserved-' + i; });
              for (let index = 0; index < buttons.length; index++) {
                buttons[index].click();
                const exclusive = !nav.hasAttribute('data-section-mobile') || win.matchMedia(nav.getAttribute('data-section-mobile') || '(max-width: 760px)').matches;
                record({ section: buttons[index].dataset.sectionTarget,
                  visible: panels.every((panel, i) => panel.hidden === (exclusive && i !== index)),
                  panelVisibility: panels.every((panel, i) => visible(panel) === (!exclusive || i === index)),
                  selected: buttons[index].getAttribute('aria-pressed') === 'true',
                  aria: buttons.every((button, i) => button.getAttribute('aria-controls') === panels[i].id &&
                    button.getAttribute('aria-pressed') === String(i === index)),
                  retained: drafts.every((input, i) => input.value === 'draft-preserved-' + i),
                  drafts: drafts.length });
                measureOverflow(buttons[index].dataset.sectionTarget);
                if (exclusive && nav.classList.contains('section-nav--dock')) {
                  const dockShouldBeVisible = width > 899 || !doc.querySelector('.reserved-bottom-nav');
                  record({ section: buttons[index].dataset.sectionTarget,
                    navigationVisible: visible(nav) === dockShouldBeVisible });
                }
                if (visible(nav)) {
                  const boxes = buttons.filter(visible).map(button => button.getBoundingClientRect());
                  const navBox = nav.getBoundingClientRect();
                  record({ section: buttons[index].dataset.sectionTarget,
                    touch: boxes.every(box => box.height >= 44 && box.width >= 44),
                    separate: boxes.every((box, i) => boxes.slice(i + 1).every(next =>
                      box.right <= next.left + 1 || next.right <= box.left + 1 ||
                      box.bottom <= next.top + 1 || next.bottom <= box.top + 1)),
                    navWithinViewport: navBox.left >= -1 && navBox.right <= width + 1,
                    buttonSizes: boxes.map(box => [Math.round(box.width), Math.round(box.height)]) });
                }
              }
              nav.dispatchEvent(new win.CustomEvent('section-select', { detail: panels[0].id }));
              record({ programmatic: buttons[0].getAttribute('aria-pressed') === 'true',
                programmaticPanel: visible(panels[0]),
                retainedAfterReturn: drafts.every((input, i) => input.value === 'draft-preserved-' + i) });
              if (openDialog) dialog.close();
            }
            measureOverflow('page');
            const stage = doc.getElementById('stage')?.getBoundingClientRect();
            if (stage) record({ stageWithinViewport: stage.width > 0 && stage.height > 0 &&
              stage.left >= -1 && stage.right <= width + 1 && stage.top >= -1 && stage.bottom <= height + 1,
              stage: { left: stage.left, right: stage.right, top: stage.top, bottom: stage.bottom } });
            record({ noErrors: win.errors.length === 0, errors: win.errors,
              noDuplicateHeader: doc.querySelectorAll('body > header').length <= 1 });
          }
          frame.remove();
        }
        return results;
      };
    </script>`;
    const file = path.join(dir, 'fixture.html');
    fs.writeFileSync(file, html);
    const profile = path.join(dir, 'profile');
    browser = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      '--no-proxy-server', '--user-data-dir=' + profile, '--remote-debugging-port=0',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--window-size=2100,1400', pathToFileURL(file).href], { stdio: 'ignore', cwd: dir, env: { ...process.env, TMPDIR: "." } });
    const deadline = Date.now() + 20000;
    const portFile = path.join(profile, 'DevToolsActivePort');
    while (!fs.existsSync(portFile) && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(fs.existsSync(portFile), 'Chrome did not expose its isolated debugging port');
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let nextId = 0;
    function command(method, params) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          socket.removeEventListener('message', receive);
          reject(new Error('Chrome command timed out: ' + method));
        }, 90000);
        const receive = event => {
          const message = JSON.parse(event.data);
          if (message.id !== id) return;
          clearTimeout(timer);
          socket.removeEventListener('message', receive);
          if (message.error) reject(new Error(JSON.stringify(message.error)));
          else resolve(message.result);
        };
        socket.addEventListener('message', receive);
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    let ready = false;
    while (!ready && Date.now() < deadline) {
      const state = await command('Runtime.evaluate', {
        expression: "document.readyState === 'complete' && typeof runResponsive === 'function'", returnByValue: true,
      });
      ready = state.result.value === true;
      if (!ready) await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(ready, 'Responsive browser fixture did not load');
    const output = await command('Runtime.evaluate', {
      expression: 'runResponsive()', awaitPromise: true, returnByValue: true,
    });
    assert.ok(!output.exceptionDetails, JSON.stringify(output.exceptionDetails));
    const results = output.result.value;
    const failures = [];
    for (const result of results) {
      for (const [key, value] of Object.entries(result)) {
        if (value === false) failures.push(key + ': ' + JSON.stringify(result));
      }
    }
    assert.equal(failures.length, 0, failures.join('\n'));
    for (const page of pages)
      for (const [width, height] of viewports)
        assert.ok(results.some(result => result.page === page && result.width === width &&
          result.height === height && result.dimensions), page + ': missing viewport ' + width + 'x' + height);
    assert.ok(results.some(result => result.drafts > 0), 'Draft retention must exercise real form controls');
    t.diagnostic(pages.length + ' screens × ' + viewports.length + ' real width/height viewports; ' +
      results.filter(result => 'selected' in result).length + ' section selections; ' +
      results.filter(result => result.drafts > 0).length + ' draft-retention checks');
    assert.match(read('peg/index.html'), /2026-2028/);
  } finally {
    socket?.close();
    if (browser && browser.exitCode === null) {
      const closed = new Promise(resolve => browser.once('exit', resolve));
      browser.kill('SIGTERM');
      await closed;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
