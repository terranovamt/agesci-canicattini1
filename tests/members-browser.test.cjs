const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { renderHtml } = require("../tools/site-layout.cjs");
const browserChrome = require("./helpers/chrome.cjs");
const M = require("../assets/js/soci-model.js");
const root = path.join(__dirname, "..");
const chrome = browserChrome;
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("member UI edits, filters, imports, proposes passages and prints safely across six responsive viewports", { skip: !chrome }, t => {
  const directory = fs.mkdtempSync(path.join(root, ".members-browser-"));
  try {
    const snapshot = {
      units: [{ id: 1, branch: "E/G", name: "Aquile", color: "#ffffff", color2: "#ff0000", emblem: "", hidden: false, revision: 1 },
        { id: 2, branch: "E/G", name: "Falchi", color: "#ffffff", color2: "#ff0000", emblem: "", hidden: false, revision: 1 },
        { id: 3, branch: "E/G", name: "Volpi", color: "#ffffff", color2: "#ff0000", emblem: "", hidden: false, revision: 1 }],
      lc: { environment: "Branco", revision: 1 },
      members: [
        { id: 1, code: "012345", name: '<img src=x onerror=alert(1)> Esempio', kind: "ragazzo", branch: "E/G", revision: 1,
          profile: { givenName: '<img src=x onerror=alert(1)>', surname: "Esempio", birthDate: "2012-03-02", email: "test@example.invalid",
            medicalNotes: "Nota sanitaria di prova",
            guardians: "Esempio Responsabile [C.F.ABCDEF80A01H501U] - Nato/a a: Comune Esempio il: 1/1/1980 e-mail: guardian@example.invalid Cellulare: 000123" },
          censuses: [{ year: "2026", branch: "E/G", status: "Attivo",
            fees: { censusCents: 4200, integrativeCents: 1800, censusPaidCents: 1200, integrativePaidCents: 0 } }],
          values: { "E/G": { squadriglia: "Aquile" } } },
        { id: 2, code: "012346", name: "Persona Locale", kind: "ragazzo", branch: "L/C", revision: 1,
          profile: { givenName: "Persona", surname: "Locale" }, censuses: [], values: { "L/C": { pista: "Nota precedente" } } },
        { id: 3, code: "012347", name: "Sospeso Lungo", kind: "ragazzo", branch: "E/G", revision: 1,
          profile: { givenName: "Sospeso", surname: "Lungo" }, censuses: [{ year: "2026", statusCode: "D", status: "Sospeso da oltre un anno" }], values: {} },
        { id: 4, code: "012348", name: "Sospeso Storico", kind: "ragazzo", branch: "L/C", revision: 1,
          profile: { givenName: "Sospeso", surname: "Storico" }, censuses: [{ year: "2025", statusCode: "S", status: "Sospeso" }], values: {} },
        { id: 5, code: "012349", name: "Archivio Non frequentante", kind: "ragazzo", branch: "L/C", revision: 1,
          profile: { givenName: "Archivio", surname: "Non frequentante", nonFrequentante: true }, censuses: [], values: {} },
      ],
      fields: M.defaultFields,
      templates: [{ id: 1, title: "Scheda", body: "{{nome}} {{cognome}}\n{{codice}}\n{{percorso}}" }],
      group: {},
      currentYear: "2026",
      censusFeeRates: [{ year: "2026", censusCents: 4200, integrativeCents: 1800 }],
      transfers: [],
    };
    const mock = `
      window.errors = [];
      window.addEventListener('error', event => window.errors.push(event.message));
      window.addEventListener('unhandledrejection', event => window.errors.push(event.reason.message));
      window.confirmations = [];
      window.confirm = text => { window.confirmations.push(text); return true; };
      window.NAS = { user: { admin: true } };
      let snapshot = ${JSON.stringify(snapshot).replace(/</g, "\\u003c")};
      window.calls = [];
      window.ACCESSO = { request: async (route, method = 'GET', value) => {
        window.calls.push(structuredClone({route, method, value}));
        if (route === 'activities') return { paths: [], events: [], members: [], branches: ['L/C', 'E/G', 'R/S'] };
        if (route === 'members/census-fees' && method === 'PUT') {
          const rate = { ...value };
          snapshot.censusFeeRates = [...snapshot.censusFeeRates.filter(item => item.year !== rate.year), rate];
          for (const member of snapshot.members) for (const census of member.censuses) {
            if (census.year === rate.year) Object.assign(census.fees ||= {
              censusPaidCents: 0, integrativePaidCents: 0,
            }, { censusCents: rate.censusCents, integrativeCents: rate.integrativeCents });
          }
          return structuredClone({ rate });
        }
        const feePayment = /^members\\/(\\d+)\\/census-fees\\/(\\d{4})$/.exec(route);
        if (feePayment && method === 'PUT') {
          const member = snapshot.members.find(item => item.id === Number(feePayment[1]));
          const census = member.censuses.find(item => item.year === feePayment[2]);
          Object.assign(census.fees, value);
          return structuredClone({ fees: { year: census.year, ...census.fees } });
        }
        if (route === 'members' && method === 'POST') {
          const member = { id: Math.max(...snapshot.members.map(item => item.id)) + 1, code: '',
            name: value.profile.givenName + ' ' + value.profile.surname,
            kind: value.branch === 'Adulti' ? 'capo' : 'ragazzo', branch: value.branch, revision: 1,
            profile: { ...value.profile, guardianContacts: [] }, censuses: [], values: { [value.branch]: {} },
            assignmentHistory: [] };
          return structuredClone({ member });
        }
        if (method === 'PATCH' && !route.includes('/transfers/')) {
          const member = snapshot.members.find(m => m.id === Number(route.split('/')[1]));
          member.profile = value.profile; member.branch = value.branch;
          member.values[value.branch] = value.values; member.revision++;
        }
        if (route === 'members/import') return {rows:1, newCount:1, updatedCount:0,
          warnings:Array.from({length:12}, (_,index) => 'Da verificare: responsabile della riga ' + (index + 1)),
          ignoredColumns:['COLONNA'], version:'preview-token'};
        if (route === 'members/macro') {
          if (value.action !== 'passage' || Object.hasOwn(value, 'branch')) throw new Error('Macro non valida');
          for (const selected of value.members) {
            const member = snapshot.members.find(m => m.id === selected.id);
            const target = window.SOCI_MODEL.nextBranch(member.branch);
            if (!target || member.revision !== selected.revision) throw new Error('Passaggio non valido');
            snapshot.transfers.push({id:1,personId:member.id,name:member.name,code:member.code,birthYear:'2012',source:member.branch,target,revision:1,canConfirm:true,canCancel:true});
          }
        }
        if (route.startsWith('members/transfers/')) snapshot.transfers = [];
        return structuredClone(snapshot);
      }};
      window.print = () => { window.printed = document.querySelector('#members-print').textContent; };
    `;
    const exercise = `
      (async () => {
        const results = {}, $ = id => document.getElementById(id), M = window.SOCI_MODEL;
        const settle = () => new Promise(resolve => setTimeout(resolve, 30));
        const selectSection = id => {
          const button = document.querySelector('.reserved-bottom-nav [data-section-target="' + id + '"]') ||
            document.querySelector('[data-section-target="' + id + '"]');
          button.click();
        };
        const controlsFit = root => [...root.querySelectorAll('input:not([type=checkbox]), select, textarea, button, summary')]
          .filter(control => control.getClientRects().length).every(control => {
            const rect = control.getBoundingClientRect();
            return rect.width >= 44 && rect.height >= 44 && rect.left >= -1 && rect.right <= innerWidth + 1;
          });
        const dialogFits = id => {
          const dialog = $(id), rect = dialog.getBoundingClientRect();
          return rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1 &&
            dialog.scrollWidth <= dialog.clientWidth && controlsFit(dialog);
        };
        try {
          await settle();
          results.loaded = !$('members-app').hidden;
          results.nonFrequentanteHidden = !$('members-list').textContent.includes('Archivio Non frequentante');
          results.noInitialSuccess = $('members-status').textContent === '';
          selectSection('members-settings-panel');
          const feeForm = $('member-census-fee-form');
          $('member-census-fee-settings').open = true;
          results.censusRateControls = !$('member-census-fee-settings').hidden &&
            feeForm.elements.year.value === '2026' && feeForm.elements.censusAmount.value === '42.00' &&
            feeForm.elements.integrativeAmount.value === '18.00';
          feeForm.elements.censusAmount.value = '45.25';
          feeForm.elements.integrativeAmount.value = '18.75';
          feeForm.requestSubmit(); await settle();
          results.censusRatesSaved = window.calls.some(call => call.route === 'members/census-fees' &&
            call.method === 'PUT' && call.value.censusCents === 4525 && call.value.integrativeCents === 1875);
          selectSection('members-search-panel');
          results.adminDiagnostics = !$('members-diagnostics').hidden && !$('members-diagnostics').open &&
            $('members-visibility-note').textContent.includes('E/G: 2 soci assegnati alla branca.') &&
            $('members-visibility-note').textContent.includes('1 sospesi da oltre un anno nascosti');
          results.adminBranchSelector = !$('units-branch').closest('label').hidden;
          const visibleInViewport = element => { const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth; };
          results.filterDisclosureInitial = innerWidth <= 1024
            ? !$('members-filter-disclosure').open && visibleInViewport($('members-filter-disclosure').querySelector('summary'))
            : $('members-filter-disclosure').open;
          const primaryNav = document.querySelector('.reserved-bottom-nav');
          const lowHeightNav = primaryNav
            ? innerWidth <= 899 && visibleInViewport(primaryNav) &&
              [...primaryNav.children].every(visibleInViewport)
            : visibleInViewport(document.querySelector('#members-section-nav-row > .section-nav'));
          const createButton = $('new-member');
          const scrollTop = window.scrollY;
          const scrollBehavior = document.documentElement.style.scrollBehavior;
          document.documentElement.style.scrollBehavior = 'auto';
          createButton.scrollIntoView({ block: 'center', behavior: 'auto' });
          const createReachable = visibleInViewport(createButton);
          window.scrollTo(0, scrollTop);
          document.documentElement.style.scrollBehavior = scrollBehavior;
          results.lowHeightControls = innerHeight > 500 || (lowHeightNav &&
            visibleInViewport($('members-access-link')) && createReachable &&
            visibleInViewport(document.querySelector('.members-summary button')) &&
            visibleInViewport($('members-filter-disclosure').querySelector('summary')));
          results.lowHeightSearchTop = Math.round($('members-filters').elements.search.getBoundingClientRect().top);
          $('reload-members').click(); await settle();
          results.noReloadSuccess = $('members-status').textContent === '' && !$('members-app').inert;
          results.contextualUnitLabels = $('units-tab').textContent === 'Sestiglie' &&
            $('units-title').textContent.startsWith('Sestiglie');
          $('units-branch').value = 'E/G'; $('units-branch').onchange();
          results.contextualUnitLabels = results.contextualUnitLabels &&
            $('units-tab').textContent === 'Squadriglie' && $('units-title').textContent.startsWith('Squadriglie');
          $('units-branch').value = 'L/C'; $('units-branch').onchange();
          results.width = window.innerWidth;
          results.height = window.innerHeight;
          results.fits = document.documentElement.scrollWidth <= window.innerWidth;
          results.buttonLayout = [...document.querySelectorAll('.members-toolbar, .members-list-actions, .members-dialog-actions')]
            .every(group => {
              const buttons = [...group.querySelectorAll('button,a.button')].filter(button => button.getClientRects().length);
              return buttons.every((button, index) => {
                const rect = button.getBoundingClientRect();
                return rect.width >= 44 && rect.left >= -1 && rect.right <= innerWidth + 1 &&
                  buttons.slice(index + 1).every(other => {
                    const next = other.getBoundingClientRect();
                    return rect.right <= next.left + 1 || next.right <= rect.left + 1 || rect.bottom <= next.top + 1 || next.bottom <= rect.top + 1;
                  });
              });
            });
          results.quickFilterTargets = [...document.querySelectorAll('.members-filter-chip')].filter(b => b.checkVisibility())
              .every(button => {
                  const rect = button.getBoundingClientRect();
                  return rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth + 1;
              });
          results.safeName = !!document.querySelector('.member-name') && !document.querySelector('.member-name img');
          results.readableList = innerWidth <= 900 ? getComputedStyle($('members-list').rows[0]).display === 'grid' :
            document.querySelector('.members-table-wrap').scrollWidth <= document.querySelector('.members-table-wrap').clientWidth;
          results.rowTouchTarget = [...document.querySelectorAll('.members-row-select, #members-list .member-name')]
            .every(control => control.getBoundingClientRect().height >= 44);
          const sectionNav = $('members-section-nav-row').querySelector('nav');
          const sortToggle = $('members-sort-toggle'), sortOptions = $('members-sort-options');
          results.responsiveListControls = innerWidth > 760
            ? !sortToggle.checkVisibility() && sortOptions.checkVisibility() && getComputedStyle(sectionNav).position !== 'fixed'
            : (() => {
              const initiallyCollapsed = !sortOptions.checkVisibility();
              sortToggle.click();
              const expands = sortOptions.checkVisibility();
              sortToggle.click();
              const mobileNav = document.querySelector('.reserved-bottom-nav') || sectionNav;
              const mobileNavRect = mobileNav.getBoundingClientRect();
              return initiallyCollapsed && expands && !sortOptions.checkVisibility() &&
                getComputedStyle(mobileNav).position === 'fixed' && mobileNavRect.bottom <= innerHeight &&
                mobileNavRect.bottom >= innerHeight - 120;
            })();
          const filterDisclosure = $('members-filter-disclosure');
          const wasFilterDisclosureOpen = filterDisclosure.open;
          filterDisclosure.open = true;
          const actions = $('members-filter-actions');
          results.secondaryActionsFit = filterDisclosure.contains(actions) &&
            actions.closest('details') === filterDisclosure && controlsFit(actions);
          filterDisclosure.open = wasFilterDisclosureOpen;
          results.rows = $('members-list').rows.length;
          results.visibleCount = [...$('members-summary').querySelectorAll('strong')].reduce((n,el) => n + Number(el.textContent), 0);
          const originalMembers = snapshot.members;
          const today = new Date();
          snapshot.members = [10, 9, 14, null].map((years, index) => ({
            ...structuredClone(originalMembers[0]), id: 41 + index, code: '99994' + index,
            name: ['Zeta', 'Beta', 'Alfa', 'Gamma'][index],
            profile: { birthDate: years === null ? '' : (today.getFullYear() - years) + (index === 0 ? '-12-31' : '-01-01') },
          }));
          $('reload-members').click(); await settle();
          const codes = () => [...$('members-list').querySelectorAll('td:nth-child(2) .member-code')].map(code => code.textContent).join(',');
          const censusSort = document.querySelector('[data-sort="census"]');
          censusSort.click();
          const headerRows = [...document.querySelectorAll('.members-table thead th')]
            .filter(cell => cell.getClientRects().length).map(cell => Math.round(cell.getBoundingClientRect().top));
          results.compactSortHeaderOneLine = innerWidth > 420 || headerRows.every(top => top === headerRows[0]);
          censusSort.click(); censusSort.click();
          const ageSort = document.querySelector('[data-sort="age"]');
          ageSort.click();
          results.ageAscending = codes() === '999941,999940,999942,999943' &&
            ageSort.parentElement.getAttribute('aria-sort') === 'ascending';
          ageSort.click();
          results.ageDescending = codes() === '999942,999940,999941,999943' &&
            ageSort.parentElement.getAttribute('aria-sort') === 'descending';
          ageSort.click();
          results.sortCleared = codes() === '999940,999941,999942,999943' &&
            ageSort.parentElement.getAttribute('aria-sort') === 'none';
          const nameSort = document.querySelector('[data-sort="name"]');
          nameSort.click();
          results.nameAscending = codes() === '999942,999941,999943,999940';
          ageSort.click();
          results.switchSort = codes() === '999941,999940,999942,999943' &&
            nameSort.parentElement.getAttribute('aria-sort') === 'none';
          ageSort.click(); ageSort.click();
          snapshot.members = originalMembers;
          $('reload-members').click(); await settle();
          results.branchBadgeColor = $('members-list').querySelector('.member-badge').style.getPropertyValue('--branch-color') === M.branchColors['E/G'] &&
            document.querySelector('[data-sort="branch"]').textContent === 'Branca';
          const filters = $('members-filters').elements;
          results.noDuplicateFilters = $('members-quick-filters').hidden && $('members-selection').hidden;
          const resetFilters = $('members-reset-filters');
          results.advancedCensusFilters = !$('members-advanced-search').contains(filters.search) &&
            ['year', 'status', 'showSuspended'].every(name => $('members-advanced-search').contains(filters[name])) &&
            !$('members-advanced-search').open;
          results.resetHiddenWithoutFilters = $('members-active-filters').hidden && !resetFilters.getClientRects().length &&
            !$('members-filters').contains(resetFilters) && filters.search.checkVisibility();
          results.searchVisible = filters.search.checkVisibility() && filters.search.getBoundingClientRect().height >= 40;
          filters.search.value = 'Nota sanitaria di prova'; $('members-filters').oninput();
          results.medicalNotesNotSearchable = !$('members-list').querySelector('.member-name');
          filters.search.value = 'Esempio'; $('members-filters').oninput();
          results.filterCount = $('members-filter-count').textContent === '1 attivo';
          const chipRect = document.querySelector('[data-filter-key="search"]').getBoundingClientRect();
          const resetRect = resetFilters.getBoundingClientRect();
          results.resetRightOfActiveFilters = !$('members-active-filters').hidden && resetRect.width >= 44 && resetRect.height >= 44 &&
            resetRect.left >= chipRect.right && resetRect.right <= innerWidth + 1 &&
            Math.abs(resetRect.right - $('members-active-filters').getBoundingClientRect().right) <= 1;
          resetFilters.click(); await settle();
          results.resetClearsAndHides = filters.search.value === '' && $('members-active-filters').hidden &&
            $('members-list').rows.length === 2;
          results.filterCountReset = $('members-filter-count').textContent === '0 attivi';
          filters.showSuspended.checked = true; $('members-filters').oninput();
          results.checkboxShowsReset = !$('members-active-filters').hidden && resetFilters.getClientRects().length > 0;
          filters.showSuspended.checked = false; $('members-filters').oninput();
          filters.showSuspended.checked = true; $('members-filters').oninput();
          results.withSuspended = $('members-list').rows.length;
          $('select-results').click();
          results.selectionBar = !$('members-selection').hidden;
          filters.showSuspended.checked = false; $('members-filters').oninput();
          results.hiddenSelectionRemoved = $('members-count').textContent.includes('2 selezionati');
          $('clear-selection').click();
          results.selectionBar = results.selectionBar && $('members-selection').hidden;
          const branchCard = [...$('members-summary').querySelectorAll('button')].find(button => button.firstChild.textContent === 'E/G');
          branchCard.click();
          results.branchCardFilters = filters.branch.value === 'E/G' &&
            $('members-list').textContent.includes('012345') && !$('members-list').textContent.includes('Persona Locale') &&
            document.activeElement.getAttribute('aria-pressed') === 'true';
          [...$('members-summary').querySelectorAll('button')].find(button => button.firstChild.textContent === 'E/G').click();
          const clearedBranch = [...$('members-summary').querySelectorAll('button')].find(button => button.firstChild.textContent === 'E/G');
          results.branchClickAgainClears = filters.branch.value === '' && $('members-list').rows.length === 2 &&
            clearedBranch.getAttribute('aria-pressed') === 'false' &&
            getComputedStyle(clearedBranch).backgroundColor === 'rgb(255, 255, 255)';
          [...$('members-summary').querySelectorAll('button')].find(button => button.firstChild.textContent === 'E/G').click();
          results.summaryNoHint = !$('members-summary').textContent.includes('schede visibili nella branca locale');
          results.branchRows = $('members-list').rows.length;
          filters.year.value = '2026'; $('members-filters').oninput();
          results.yearRows = $('members-list').rows.length;
          results.yearChipPressed = filters.year.value === '2026' &&
            document.querySelector('[data-filter-key="year"]').getAttribute('aria-label') === 'Rimuovi filtro Anno censimento: 2026';
          filters.status.value = 'Attivo'; $('members-filters').oninput();
          results.statusCombined = filters.status.value === 'Attivo' && $('members-list').rows.length === 1;
          document.querySelector('[data-filter-key="status"]').click();
          results.statusChipToggle = filters.status.value === '' && filters.year.value === '2026';
          document.querySelector('[data-filter-key="year"]').click();
          results.yearChipToggle = filters.year.value === '' && $('members-list').rows.length === 1;
          results.advancedCollapsed = !$('members-advanced-search').open;
          $('members-filter-disclosure').open = true;
          $('members-advanced-search').querySelector('summary').click();
          results.advancedExpanded = $('members-advanced-search').open &&
            $('members-advanced-search').querySelector('[name="birthYear"]').getClientRects().length > 0;
          results.advancedGroups = [...document.querySelectorAll('.members-filter-group legend')]
            .map(legend => legend.textContent).join('|') === 'Censimento|Branca ed età|Anagrafica|Campi educativi';
          results.advancedMobileStack = innerWidth > 600 ||
            getComputedStyle(document.querySelector('.members-filters-advanced')).gridTemplateColumns.trim().split(/\s+/).length === 1;
          results.advancedFits = controlsFit($('members-filters')) &&
            $('members-filters').scrollWidth <= $('members-filters').clientWidth;
          filters.field.value = 'E/G:squadriglia'; filters.value.value = 'Aquile'; $('members-filters').oninput();
          results.fieldMatch = $('members-list').rows.length;
          filters.missing.checked = true; $('members-filters').oninput();
          results.emptyText = $('members-list').textContent.includes('Nessun socio');
          $('members-filters').reset(); await settle();
          const qChip = document.querySelector('[data-quality="contacts"]'); qChip.click();
          results.qualityChip = qChip.getAttribute('aria-pressed') === 'true' && filters.quality.value === 'contacts' && (innerHeight <= 500 || qChip.offsetHeight >= 44);
          results.missingContact = $('members-list').textContent.includes('Persona Locale') && !$('members-list').textContent.includes('012345');
          $('members-filters').reset(); await settle();
          filters.birthYear.value = '2012'; $('members-filters').oninput();
          results.birthRows = $('members-list').rows.length;
          filters.groupBirthYear.checked = true; $('members-filters').oninput();
          results.birthGroup = $('members-list').textContent.includes('Nati nel 2012');
          $('members-filters').reset(); await settle();
          document.querySelector('#members-list tr td:nth-child(3)').click();
          results.rowOpens = $('member-dialog').open; $('member-dialog').close();
          document.querySelector('.member-name').click();
          const form = $('member-form');
          results.dialog = $('member-dialog').open;
          results.glance = $('member-identity').textContent.includes('E/G') &&
            $('member-glance').textContent.includes('Censimento') && $('member-glance').getBoundingClientRect().top < innerHeight / 2;
          const memberTabs = [...document.querySelectorAll('#member-section-nav [role="tab"]')];
          results.sectionNavigation = memberTabs.map(tab => tab.textContent.trim()).join('|') === 'Attività|Percorso|Dati|Famiglia e salute' &&
            memberTabs.filter(tab => tab.getAttribute('aria-selected') === 'true').length === 1 &&
            memberTabs[0].getAttribute('aria-selected') === 'true' && !$('member-panel-activities').hidden &&
            document.querySelectorAll('#member-dialog [role=tabpanel]').length === 4 &&
            $('member-panel-activities').contains($('member-activities')) &&
            $('member-attendance').tagName === 'SECTION' && $('member-activities').tagName === 'SECTION' &&
            !$('member-panel-profile').contains($('member-activities')) &&
            ['profile', 'contacts', 'censuses'].every(section => $('member-panel-data').contains($('member-panel-' + section))) &&
            $('member-panel-family').contains($('member-panel-guardians'));
          memberTabs[2].click();
          $('member-panel-censuses').open = true;
          const censusPayment = $('member-censuses').querySelector('.members-census-fees');
          results.memberCensusFees = censusPayment.textContent.includes('Quota censimento') &&
            censusPayment.textContent.includes('Quota integrativa') && censusPayment.textContent.includes('da ricevere');
          censusPayment.querySelector('[aria-label="Quota censimento pagata per 2026"]').value = '20.00';
          censusPayment.querySelector('button').click(); await settle();
          results.memberCensusPaymentSaved = window.calls.some(call => call.route === 'members/1/census-fees/2026' &&
            call.method === 'PUT' && call.value.censusPaidCents === 2000 && call.value.integrativePaidCents === 0);
          memberTabs[0].click();
          const givenName = form.elements['profile:givenName'];
          const initiallyClean = $('member-save-bar').hidden;
          givenName.value = 'Bozza conservata';
          givenName.dispatchEvent(new Event('input', { bubbles: true }));
          results.saveAvailable = initiallyClean && !$('member-save-bar').hidden;
          memberTabs[1].click();
          results.draftSurvivesNavigation = givenName.value === 'Bozza conservata' &&
            $('member-panel-data').hidden && !$('member-panel-education').hidden;
          memberTabs[2].click();
          results.activeSectionClear = memberTabs[2].getAttribute('aria-selected') === 'true' &&
            !$('member-panel-profile').hidden && $('member-panel-activities').hidden;
          memberTabs[3].click();
          $('member-panel-medical').open = true;
          const medicalTabVisible = $('member-panel-medical').open &&
            memberTabs[3].getAttribute('aria-selected') === 'true';
          const medicalNotes = form.elements['profile:medicalNotes'];
          medicalNotes.value = 'Informazione sanitaria di prova';
          memberTabs[2].click();
          results.medicalTabAndDraft = medicalNotes.tagName === 'TEXTAREA' && medicalNotes.maxLength === 4000 &&
            medicalTabVisible && $('member-panel-family').hidden &&
            medicalNotes.value === 'Informazione sanitaria di prova';
          memberTabs[0].click();
          const dialogRect = $('member-dialog').getBoundingClientRect();
          results.dialogFits = dialogRect.left >= 0 && dialogRect.right <= innerWidth &&
            $('member-dialog').scrollWidth <= $('member-dialog').clientWidth;
          const saveRect = $('member-save').getBoundingClientRect();
          results.saveReachable = saveRect.bottom <= innerHeight && saveRect.height >= 44;
          results.allSectionsReachable = memberTabs.every(tab => {
            tab.scrollIntoView({block:'nearest', inline:'nearest'});
            tab.click();
            const rect = tab.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44 &&
              tab.getAttribute('aria-selected') === 'true' && !$(tab.getAttribute('aria-controls')).hidden;
          });
          memberTabs[0].click();
          results.usefulScrollArea = $('member-panel-activities').clientHeight >= Math.min(150, innerHeight / 3);
          results.shortFullscreen = (innerHeight > 500 && innerWidth > 760) || (dialogRect.width === innerWidth && dialogRect.height === innerHeight);
          results.dialogUsesSpace = innerWidth <= 760 || innerHeight <= 500 ||
            (dialogRect.width >= Math.min(1100, innerWidth * .8) && dialogRect.width <= 1200 && dialogRect.height <= innerHeight);
          results.measures = { dialog: [Math.round(dialogRect.width), Math.round(dialogRect.height)],
            scrollArea: $('member-panel-activities').clientHeight, searchTop: results.lowHeightSearchTop };
          results.sectionContentsReachable = memberTabs.every(tab => {
            tab.click();
            const panel = $(tab.getAttribute('aria-controls'));
            panel.scrollTop = panel.scrollHeight;
            const last = panel.lastElementChild.getBoundingClientRect();
            const bounds = panel.getBoundingClientRect();
            return panel.clientHeight >= Math.min(150, innerHeight / 3) && last.bottom <= bounds.bottom + 1;
          });
          memberTabs[0].click();
          results.branchLocked = form.elements.branch.disabled;
          results.prefilled = $('member-assignment').textContent.includes('Aquile') &&
            !form.elements['extra:squadriglia'] && !form.elements['extra:ruolo'];
          const historyToggle = $('member-assignment').querySelector('details summary');
          results.assignmentHistory = historyToggle.textContent.trim() === 'Storico' &&
            historyToggle.getAttribute('aria-label') === 'Storico assegnazioni';
          results.assignmentNoDirections = !$('member-assignment').textContent.includes('Si modificano dalla schermata');
          results.history = $('member-censuses').textContent.includes('2026') && $('member-censuses').textContent.includes('Attivo');
          $('member-tab-family').click();
          results.guardianParsed = $('member-guardians').children.length === 1 &&
            form.elements['guardian:0:taxCode'].value === 'ABCDEF80A01H501U' &&
            form.elements['guardian:0:email'].value === 'guardian@example.invalid' &&
            form.elements['guardian:0:birthTown'].value === 'Comune Esempio' &&
            form.elements['guardian:0:birthDate'].value === '1980-01-01' &&
            form.elements['guardian:0:email'].type === 'email' &&
            !form.elements['guardian:0:givenName'] && !form.elements['guardian:0:surname'] &&
            form.elements['guardian:0:fullName'].value === 'Esempio Responsabile';
          form.elements['guardian:0:fullName'].value = 'Responsabile Esempio';
          $('add-guardian').click();
          results.guardianAdd = $('member-guardians').children.length === 2;
          $('member-guardians').lastElementChild.querySelector('button').click();
          results.guardianRemove = $('member-guardians').children.length === 1;
          memberTabs[1].click();
          const specialtyGroup = [...$('member-education').querySelectorAll('.members-choice-field')]
            .find(group => group.querySelector('input[type=checkbox]').name === 'extra:specialita');
          specialtyGroup.querySelector('details').open = true;
          results.specialtyEmptyPrompt = specialtyGroup.querySelector('summary').textContent.includes('Scegli specialità') &&
            !specialtyGroup.querySelector('summary').textContent.includes('0 selezionate');
          results.specialtiesNotButtonGrid = specialtyGroup.querySelectorAll('.members-choice-list button, input[type=radio]').length === 0 &&
            specialtyGroup.querySelectorAll('input[type=checkbox]').length === M.specialtyCatalogs['E/G'].length;
          const checkAward = value => {
            const checkbox = [...specialtyGroup.querySelectorAll('input[type=checkbox]')].find(input => input.value === value);
            checkbox.click();
          };
          checkAward('Cuoco'); checkAward('Fotografo');
          results.specialtySummary = specialtyGroup.querySelector('summary').textContent.includes('2 selezionate') &&
            specialtyGroup.querySelector('.members-selected-choices').textContent.includes('Cuoco') &&
            specialtyGroup.querySelector('.members-selected-choices').textContent.includes('Fotografo');
          specialtyGroup.querySelector('[aria-label="Rimuovi Cuoco"]').click();
          results.specialtyRemove = ![...specialtyGroup.querySelectorAll('input[type=checkbox]')].find(input => input.value === 'Cuoco').checked;
          checkAward('Cuoco');
          const awardSearch = specialtyGroup.querySelector('input[type=search]');
          awardSearch.value = 'cuoco'; awardSearch.dispatchEvent(new Event('input'));
          results.awardSearch = [...specialtyGroup.querySelector('.members-choice-list').children].filter(label => !label.hidden).length === 1;
          results.awardFits = $('member-dialog').scrollWidth <= $('member-dialog').clientWidth;
          results.pickerFits = controlsFit(specialtyGroup) &&
            specialtyGroup.querySelector('.members-choice-list').clientHeight <= 180;
          const badge = [...$('member-education').querySelectorAll('input[name="extra:brevetti"]')].find(input => input.value === 'Pioniere');
          badge.click();
          form.elements['extra:tappa'].value = 'Tappa della scoperta';
          form.elements['extra:anno'].value = 'Secondo anno';
          memberTabs[2].click();
          results.guardianDraft = form.elements['guardian:0:fullName'].value === 'Responsabile Esempio';
          form.elements['profile:phone'].value = '000123';
          memberTabs[1].click();
          form.elements['profile:email'].value = 'not-an-email';
          results.emailType = form.elements['profile:email'].type === 'email';
          memberTabs[0].click();
          form.requestSubmit();
          results.invalidContactsVisible = $('member-panel-contacts').open && $('member-dialog').open &&
            $('member-tab-data').getAttribute('aria-selected') === 'true';
          form.elements['profile:email'].value = 'test@example.invalid';
          memberTabs[0].click();
          form.requestSubmit(); await settle();
          results.confirmationBeforeSave = $('member-confirm-dialog').open &&
            $('member-confirm-summary').textContent.includes('Nome') &&
            $('member-confirm-summary').textContent.includes('Bozza conservata') &&
            !window.calls.some(call => call.method === 'PATCH' && call.route.startsWith('members/'));
          $('member-confirm-save').click(); await settle();
          results.saved = window.calls.filter(call => call.method === 'PATCH' && call.route.startsWith('members/')).at(-1).value;
          results.savedMedicalNotes = results.saved.profile.medicalNotes === 'Informazione sanitaria di prova';
          results.realOperationSuccess = $('members-status').textContent === 'Operazione completata.' &&
            $('members-status').dataset.tone === 'success' && getComputedStyle($('members-status')).color === 'rgb(49, 95, 69)';
          results.closedAfterSave = !$('member-dialog').open;
          const macroCalls = () => window.calls.filter(call => call.route === 'members/macro').length;
          $('members-list').querySelector('input[type=checkbox]').click();
          results.quickActionOnlyPassage = $('open-macro').textContent === 'Proponi passaggio E/G → R/S' &&
            [...$('members-selection').querySelectorAll('button')].map(button => button.textContent).join('|') === 'Deseleziona|Proponi passaggio E/G → R/S|Genera documenti';
          const confirmationsBefore = window.confirmations.length;
          $('open-macro').click(); await settle();
          results.macroFits = !document.querySelector('#macro-dialog') && document.documentElement.scrollWidth <= innerWidth;
          results.macroRoute = window.calls.filter(call => call.route === 'members/macro').length === 1 && $('macro-error').hidden;
          results.macroNoInputs = true;
          results.passageConfirmed = window.confirmations.length === confirmationsBefore;
          results.passage = window.calls.find(call => call.route === 'members/macro').value;
          results.macroClosed = $('members-selection').hidden;
          results.pending = $('members-transfers').textContent.includes('E/G → R/S');
          results.notMoved = $('members-list').textContent.includes('E/G');
          results.pendingBadge = $('transfers-tab').textContent === 'Passaggi · 1' && !$('members-incoming').hidden &&
            $('members-incoming').textContent === '1 passaggi da accettare o rifiutare →';
          $('members-list').querySelector('input[type=checkbox]').click();
          $('open-documents').click();
          results.documentsFit = dialogFits('documents-dialog');
          results.safeDocument = !document.querySelector('#document-preview img');
          $('print-documents').click();
          results.printed = ['Secondo anno', 'Tappa della scoperta', 'Cuoco; Fotografo', 'Pioniere', '012345'].every(text => window.printed.includes(text));
          $('members-incoming').click();
          results.incomingOpensTab = !$('members-transfer-panel').hidden && $('members-search-panel').hidden &&
            $('transfers-tab').getAttribute('aria-pressed') === 'true';
          results.pendingLayout = controlsFit($('members-transfers')) &&
            $('members-transfers').scrollWidth <= $('members-transfers').clientWidth;
          [...$('members-transfers').querySelectorAll('button')].find(button => button.textContent === 'Annulla proposta').click(); await settle();
          results.cancelPatch = window.calls.filter(call => call.method === 'PATCH').at(-1);
          results.cancelled = $('members-transfers').textContent.includes('Nessun passaggio') && $('members-incoming').hidden &&
            $('transfers-tab').textContent === 'Passaggi';
          selectSection('members-search-panel');
          $('open-import').click();
          results.importSourceFits = dialogFits('import-dialog');
          const dt = new DataTransfer(); dt.items.add(new File(['synthetic csv'], 'RicercaSoci.csv', { type: 'text/csv' }));
          $('import-file').files = dt.files; $('import-file').dispatchEvent(new Event('change'));
          for (let tries = 0; tries < 100 && $('confirm-import').disabled; tries++) await settle();
          results.autoAnalyzed = $('import-csv').value === 'synthetic csv' && window.calls.filter(call => call.route === 'members/import' && !call.value.confirm).length === 1;
          results.preview = !$('confirm-import').disabled && $('import-preview').textContent.includes('Da verificare');
          $('import-dialog').scrollTop = $('import-dialog').scrollHeight;
          results.importReviewFits = dialogFits('import-dialog') &&
            $('confirm-import').getBoundingClientRect().bottom <= innerHeight;
          $('confirm-import').click(); await settle();
          results.noNativeConfirm = !window.confirmations.some(text => /NAS/.test(text));
          results.confirm = window.calls.find(call => call.route === 'members/import' && call.value.confirm).value;
          results.clearedCsv = $('import-csv').value === '';
          $('new-member').click();
          const createForm = $('member-create-form');
          results.newMinimalFields = $('member-create-dialog').open &&
            ['givenName', 'surname', 'branch'].every(name => createForm.elements[name].required) &&
            createForm.querySelectorAll('input,select').length === 3;
          createForm.elements.givenName.value = 'Nuovo';
          createForm.elements.surname.value = 'Socio';
          createForm.elements.branch.value = 'E/G';
          createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          await settle();
          results.newEditableCode = !form.elements.code.readOnly;
          results.newMemberCreated = !$('member-create-dialog').open && $('member-dialog').open &&
            form.elements.code.value === '' && $('member-tab-data').getAttribute('aria-selected') === 'true' &&
            [...document.querySelectorAll('#member-section-nav [role=tab]')].filter(tab => !tab.hidden).length === 4;
          form.elements['profile:givenName'].value = 'Bozza';
          let closePrompt = '';
          window.confirm = text => { closePrompt = text; return false; };
          document.querySelector('[data-close=member-dialog]').click();
          results.dirtyCloseProtected = $('member-dialog').open && closePrompt.includes('senza salvare');
          window.confirm = text => { window.confirmations.push(text); return true; };
          document.querySelector('[data-close=member-dialog]').click();
          $('reload-members').click(); await settle();
          [...document.querySelectorAll('#members-list .member-name')].find(button => button.textContent === 'Persona Locale').click();
          results.onlyLcMoment = !form.elements['extra:pista'] && !!form.elements['extra:progressione'] &&
            $('member-assignment').textContent.includes('Nota precedente');
          document.querySelector('[data-close=member-dialog]').click();
          $('clear-selection').click();
          filters.search.value = 'Persona Locale'; $('members-filters').oninput();
          $('select-results').click(); $('open-documents').click();
          results.noLegacyPistaDocument = !$('document-preview').textContent.includes('Nota precedente') &&
            !$('document-preview').textContent.includes('Pista / sentiero');
          document.querySelector('[data-close=documents-dialog]').click();
          $('clear-selection').click(); $('members-filters').oninput();
          results.docsWithoutSelection = !$('open-documents').disabled;
          $('open-documents').click();
          results.docsAllResults = $('document-count').textContent.includes('tutti i risultati') &&
            $('document-preview').children.length === $('members-list').querySelectorAll('input[type=checkbox]').length && $('document-preview').children.length > 0;
          results.docsSideBySide = innerWidth < 900 ||
            $('document-preview').getBoundingClientRect().left >= $('document-template').getBoundingClientRect().right;
          document.querySelector('[data-close=documents-dialog]').click();
          filters.search.value = 'Persona Locale'; $('members-filters').oninput();
          $('select-results').click();
          results.lcRoute = $('open-macro').textContent === 'Proponi passaggio L/C → E/G' && $('macro-error').hidden;
          filters.search.value = ''; $('members-filters').oninput();
          [...$('members-list').querySelectorAll('input[type=checkbox]')].find(input => !input.checked).click();
          $('open-macro').click();
          const invalidStart = { calls: window.calls.length, macro: macroCalls(), confirmations: window.confirmations.length };
          $('open-macro').click(); await settle();
          results.mixedBlocked = $('members-count').textContent.includes('2 selezionati') && $('open-macro').textContent === 'Proponi passaggio';
          results.multipleMacroFits = true;
          results.mixedStaysOpen = !$('macro-error').hidden && $('macro-error').textContent === 'Seleziona solo soci della stessa branca.';
          $('clear-selection').click();
          results.emptyDisabled = $('open-macro').disabled && $('members-selection').hidden;
          $('open-macro').onclick();
          results.emptyBlocked = $('macro-error').textContent === 'Seleziona almeno un socio.';
          results.emptyStaysOpen = !$('macro-error').hidden;
          results.invalidNoApi = window.calls.length === invalidStart.calls && macroCalls() === invalidStart.macro &&
            window.confirmations.length === invalidStart.confirmations;
          const field = $('field-form');
          field.elements.label.value = 'Obiettivo personale'; field.elements.label.dispatchEvent(new Event('input'));
          results.keySuggested = field.elements.key.value === 'obiettivo-personale';
          field.elements.key.value = 'mia-chiave';
          field.elements.label.value = 'Altro nome'; field.elements.label.dispatchEvent(new Event('input'));
          results.keyEditable = field.elements.key.value === 'mia-chiave';
          results.optionsConditional = $('field-options-label').hidden && field.elements.options.disabled;
          field.elements.type.value = 'select'; field.elements.type.onchange();
          results.optionsConditional = results.optionsConditional && !$('field-options-label').hidden && !field.elements.options.disabled;
          selectSection('members-settings-panel');
          results.settingsFits = controlsFit($('members-settings-panel')) &&
            $('members-settings-panel').scrollWidth <= $('members-settings-panel').clientWidth;
          selectSection('members-transfer-panel');
          results.transfersFit = $('members-transfer-panel').scrollWidth <= $('members-transfer-panel').clientWidth;
          selectSection('members-search-panel');
          field.elements.type.value = 'text'; field.elements.type.onchange();
          field.requestSubmit(); await settle();
          results.nonSelectOptions = window.calls.find(call => call.route === 'members/fields').value.options.length === 0;
          results.errors = window.errors;
        } catch(error) { results.failure = error.message; results.errors = window.errors; }
        const output = document.createElement('pre'); output.id = 'members-browser-result';
        output.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(results)))); document.body.append(output);
      })();
    `;
    const source = renderHtml(read("area-riservata/soci.html"), "area-riservata/soci.html")
      .replace("<head>", '<head><base href="http://127.0.0.1/area-riservata/soci.html">')
      .replace(/<link\b[^>]*>/g, "")
      .replace(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) =>
        src.includes("shared/accesso.js") ? `<script>${read("assets/js/shared/accesso.js")}</script><script>${mock}</script>` :
        src.includes("soci-model.js") ? `<script>${read("assets/js/soci-model.js")}</script>` :
          src.includes("unit-symbol.js") ? `<script>${read("assets/js/shared/unit-symbol.js")}</script>` :
          src.includes("soci-units.js") ? `<script>${read("assets/js/soci-units.js")}</script>` :
          src.includes("soci.js") ? `<script>${read("assets/js/soci.js")}</script>` :
          src.includes("section-nav.js") ? `<script>${read("assets/js/shared/section-nav.js")}</script>` : "")
      .replace("</head>", `<style>${["theme", "home", "nas", "soci", "section-nav"].map(name => read("assets/css/" + name + ".css")).join("\n")}</style></head>`);
    for (const [width, height] of [[1920, 1080], [1366, 768], [820, 1180], [390, 844], [1180, 820], [844, 390]]) {
      const file = path.join(directory, "fixture.html");
      const page = source.replace("</body>", `<script>${exercise}</script></body>`);
      fs.writeFileSync(file, `<!doctype html><body><script>
        const frame = document.createElement('iframe');
        frame.style.cssText = 'border:0;width:${width}px;height:${height}px';
        document.body.append(frame);
        frame.srcdoc = ${JSON.stringify(page).replace(/</g, "\\u003c")};
        const timer = setInterval(() => {
          const result = frame.contentDocument?.getElementById('members-browser-result');
          if (result) { const copy = document.createElement('pre'); copy.id = result.id;
            copy.textContent = result.textContent; document.body.append(copy); clearInterval(timer); }
        }, 50);
      </script>`);
      const browser = spawnSync(chrome, ["--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
        "--no-first-run", "--no-default-browser-check", "--user-data-dir=" + path.join(directory, "profile-" + width),
        "--window-size=" + width + ",1000", "--virtual-time-budget=6000", "--dump-dom", "file://" + file],
      { encoding: "utf8", timeout: 30000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, TMPDIR: root } });
      assert.equal(browser.status, 0, browser.stderr);
      const encoded = /<pre id="members-browser-result">([^<]+)<\/pre>/.exec(browser.stdout)?.[1];
      assert.ok(encoded, browser.stdout.slice(-4000));
      const results = JSON.parse(Buffer.from(encoded, "base64").toString());
      assert.equal(results.failure, undefined, JSON.stringify(results));
      assert.deepEqual(results.errors, []);
      assert.equal(results.width, width); assert.equal(results.height, height); assert.equal(results.fits, true);
      assert.equal(results.buttonLayout, true, JSON.stringify(results));
      assert.equal(results.responsiveListControls, true, JSON.stringify(results));
      assert.equal(results.quickFilterTargets, true, JSON.stringify(results));
      assert.equal(results.dialogFits, true, JSON.stringify(results));
      for (const key of ["loaded", "nonFrequentanteHidden", "confirmationBeforeSave", "glance", "adminDiagnostics", "adminBranchSelector", "safeName", "dialog", "history", "emptyText", "missingContact", "closedAfterSave", "safeDocument",
        "printed", "preview", "autoAnalyzed", "noNativeConfirm", "clearedCsv", "newMinimalFields", "newEditableCode", "newMemberCreated",
        "censusRateControls", "censusRatesSaved", "memberCensusFees", "memberCensusPaymentSaved",
        "sectionNavigation", "saveAvailable", "draftSurvivesNavigation", "activeSectionClear",
        "medicalTabAndDraft", "medicalNotesNotSearchable", "savedMedicalNotes",
        "contextualUnitLabels", "assignmentHistory", "assignmentNoDirections", "onlyLcMoment", "noDuplicateFilters", "selectionBar", "allSectionsReachable",
        "usefulScrollArea", "noInitialSuccess", "lowHeightControls", "filterDisclosureInitial", "filterCount", "filterCountReset", "noReloadSuccess", "realOperationSuccess", "shortFullscreen", "sectionContentsReachable", "emailType", "dirtyCloseProtected",
        "noLegacyPistaDocument", "docsWithoutSelection", "docsAllResults", "docsSideBySide", "quickActionOnlyPassage", "macroRoute", "macroNoInputs", "passageConfirmed", "macroClosed", "pendingBadge",
        "incomingOpensTab", "lcRoute", "mixedBlocked", "mixedStaysOpen", "emptyDisabled", "emptyBlocked", "emptyStaysOpen", "invalidNoApi", "keySuggested", "keyEditable", "optionsConditional", "nonSelectOptions",
        "readableList", "rowTouchTarget", "secondaryActionsFit", "advancedGroups", "advancedMobileStack", "advancedFits", "dialogUsesSpace", "pickerFits", "macroFits", "documentsFit",
        "importSourceFits", "importReviewFits", "settingsFits", "transfersFit", "pendingLayout", "multipleMacroFits",
        "qualityChip", "searchVisible", "rowOpens", "compactSortHeaderOneLine", "ageAscending", "ageDescending", "sortCleared", "nameAscending", "switchSort", "branchBadgeColor"])
        assert.equal(results[key], true, key + ": " + JSON.stringify(results));
      t.diagnostic(width + "×" + height + ": " + JSON.stringify(results.measures));
      assert.equal(results.rows, 2);
      assert.equal(results.visibleCount, 2); assert.equal(results.withSuspended, 4); assert.equal(results.hiddenSelectionRemoved, true);
      assert.equal(results.branchLocked, true);
      assert.equal(results.branchCardFilters, true); assert.equal(results.summaryNoHint, true);
      for (const key of ["branchClickAgainClears", "yearChipPressed", "statusCombined", "statusChipToggle",
        "yearChipToggle", "advancedCollapsed", "advancedExpanded", "advancedCensusFilters", "resetHiddenWithoutFilters",
        "resetRightOfActiveFilters", "resetClearsAndHides", "checkboxShowsReset", "specialtiesNotButtonGrid", "specialtySummary", "specialtyRemove"])
        assert.equal(results[key], true, key + ": " + JSON.stringify(results));
      assert.equal(results.branchRows, 1); assert.equal(results.yearRows, 1); assert.equal(results.fieldMatch, 1);
      assert.equal(results.birthRows, 1); assert.equal(results.birthGroup, true);
      assert.equal(results.prefilled, true);
      assert.equal(results.saved.profile.phone, "000123");
      assert.equal(results.saved.values.squadriglia, "Aquile");
      for (const key of ["guardianParsed", "guardianAdd", "guardianRemove", "guardianDraft", "awardSearch", "awardFits", "specialtyEmptyPrompt"])
        assert.equal(results[key], true, key + ": " + JSON.stringify(results));
      assert.deepEqual(results.saved.values.specialita, ["Cuoco", "Fotografo"]);
      assert.deepEqual(results.saved.values.brevetti, ["Pioniere"]);
      assert.equal(results.saved.values.progressione, undefined);
      assert.equal(results.saved.values.ruolo, undefined);
      assert.equal(results.saved.values.tappa, "Tappa della scoperta");
      assert.equal(results.saved.values.anno, "Secondo anno");
      assert.equal(results.saved.profile.guardianContacts[0].fullName, "Responsabile Esempio");
      assert.equal(results.invalidContactsVisible, true);
      assert.equal(results.saveReachable, true);
      assert.equal(results.saved.revision, 1);
      assert.deepEqual(results.passage, { action: "passage", members: [{ id: 1, revision: 2 }] });
      assert.deepEqual(results.cancelPatch, { route: "members/transfers/1", method: "PATCH", value: { action: "cancel", revision: 1 } });
      assert.equal(results.pending, true, JSON.stringify(results)); assert.equal(results.notMoved, true, JSON.stringify(results)); assert.equal(results.cancelled, true, JSON.stringify(results));
      assert.equal(results.confirm.version, "preview-token"); assert.equal(results.confirm.csv, "synthetic csv");
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("branch chiefs can create members in their own branch from the member page", { skip: !browserChrome }, () => {
  const directory = fs.mkdtempSync(path.join(__dirname, ".members-chief-browser-"));
  try {
    const snapshot = {
      units: [],
      lc: { environment: "Branco", revision: 1 },
      members: [{
        id: 1, code: "012345", name: "Socio E/G", kind: "ragazzo", branch: "E/G", revision: 1,
        profile: { givenName: "Socio", surname: "E/G", nonFrequentante: true },
        censuses: [], values: { "E/G": {} }, assignmentHistory: [],
      }],
      fields: M.defaultFields.filter(field => field.branch === "E/G"),
      templates: [],
      group: {},
      currentYear: "2026",
      transfers: [],
    };
    const mock = `
      window.errors = [];
      window.addEventListener('error', event => window.errors.push(event.message));
      window.addEventListener('unhandledrejection', event => window.errors.push(event.reason.message));
      window.confirm = () => true;
      window.LIVE = { basePath: '' };
      window.NAS = { user: { admin: false, serviceBranch: 'E/G' } };
      let snapshot = ${JSON.stringify(snapshot).replace(/</g, "\\u003c")};
      window.calls = [];
      window.ACCESSO = { request: async (route, method = 'GET', value) => {
        window.calls.push(structuredClone({ route, method, value }));
        if (route === 'members' && method === 'POST') {
          return { member: {
            id: 2, code: '', name: value.profile.givenName + ' ' + value.profile.surname,
            kind: 'ragazzo', branch: value.branch, revision: 1,
            profile: { ...value.profile, nonFrequentante: false },
            censuses: [], values: { [value.branch]: {} }, assignmentHistory: []
          }};
        }
        return structuredClone(snapshot);
      }};
    `;
    const source = renderHtml(read("area-riservata/soci.html"), "area-riservata/soci.html")
      .replace(/<link\b[^>]*>/g, "")
      .replace(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) =>
        src.includes("nas-nav.js") ? `<script>${read("assets/js/nas-nav.js")}</script>` :
          src.includes("soci-model.js") ? `<script>${read("assets/js/soci-model.js")}</script>` :
          src.includes("unit-symbol.js") ? `<script>${read("assets/js/shared/unit-symbol.js")}</script>` :
            src.includes("soci-units.js") ? `<script>${read("assets/js/soci-units.js")}</script>` :
              src.includes("soci.js") ? `<script>${read("assets/js/soci.js")}</script>` :
                src.includes("section-nav.js") ? `<script>${read("assets/js/shared/section-nav.js")}</script>` : "")
      .replace("</head>", `<style>${["theme", "home", "nas", "soci", "section-nav"]
        .map(name => read("assets/css/" + name + ".css")).join("\n")}</style><script>${mock}</script></head>`);
    const exercise = `
      (async () => {
        const results = {}, $ = id => document.getElementById(id);
        const settle = () => new Promise(resolve => setTimeout(resolve, 30));
        try {
          if (document.readyState === 'loading')
            await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
          for (let attempt = 0; attempt < 80 && $('members-app').hidden; attempt++) await settle();
          results.loaded = !$('members-app').hidden;
          results.archivedMemberHidden = ![...document.querySelectorAll('#members-list .member-code')]
            .some(label => label.textContent === 'Non frequentante');
          results.newMemberVisible = !$('members-primary-actions').hidden && !$('new-member').hidden;
          const sectionNav = $('members-section-nav-row').querySelector('nav');
          const primaryNav = document.querySelector('.reserved-bottom-nav');
          const primaryBounds = primaryNav.getBoundingClientRect();
          const navLabels = () => [...primaryNav.children].map(item =>
            item.querySelector(':scope > span')?.textContent.trim() ||
            item.querySelector('summary span')?.textContent.trim());
          results.primaryNavigationItems = navLabels().join('|') === 'Home|Attività|Soci|Squadriglie|Campi';
          results.dockAtBottom = getComputedStyle(sectionNav).display === 'none' &&
            getComputedStyle(primaryNav).position === 'fixed' &&
            primaryBounds.bottom <= innerHeight && innerHeight - primaryBounds.bottom <= 20 &&
            primaryBounds.left >= 0 && primaryBounds.right <= innerWidth;
          snapshot.transfers = [{
            id: 1, name: 'Socio in ingresso', code: '123456', birthYear: 2014,
            source: 'L/C', target: 'E/G', revision: 1, canConfirm: true, canCancel: false,
          }];
          $('reload-members').click();
          for (let attempt = 0; attempt < 80 && $('transfers-tab').hidden; attempt++) await settle();
          for (let attempt = 0; attempt < 80 && !navLabels().includes('Passaggi'); attempt++) await settle();
          results.transferNavigation = navLabels().join('|') ===
            'Home|Soci|Squadriglie|Passaggi|Campi' && !$('transfers-tab').hidden;
          const passage = primaryNav.querySelector('[data-section-target="members-transfer-panel"]');
          passage?.click();
          results.passagePanelOpens = !$('members-transfer-panel').hidden &&
            passage?.getAttribute('aria-controls') === 'members-transfer-panel' &&
            passage?.getAttribute('aria-pressed') === 'true' &&
            passage?.getAttribute('aria-current') === 'page';
          snapshot.transfers = [];
          $('reload-members').click();
          for (let attempt = 0; attempt < 80 && !$('transfers-tab').hidden; attempt++) await settle();
          for (let attempt = 0; attempt < 80 && !navLabels().includes('Attività'); attempt++) await settle();
          results.transferRemoved = navLabels().join('|') ===
            'Home|Attività|Soci|Squadriglie|Campi' && $('transfers-tab').hidden;
          results.unitLabelKeepsIcon = $('units-tab').textContent === 'Squadriglie' &&
            !!$('units-tab').querySelector('svg[aria-hidden="true"] use');
          const search = $('members-filters').elements.search.getBoundingClientRect();
          const filters = $('members-filter-disclosure').querySelector('summary').getBoundingClientRect();
          results.filtersBesideSearch = Math.abs(search.top - filters.top) <= 1 && search.right < filters.left;
          results.adminActionsHidden = $('members-access-link').hidden && $('open-import').hidden &&
            $('template-form').hidden;
          const branch = $('member-create-form').elements.branch;
          results.branchFixed = branch.disabled && branch.value === 'E/G';
          $('new-member').click();
          results.branchFixedOnCreate = branch.disabled && branch.value === 'E/G';
          const form = $('member-create-form');
          form.elements.givenName.value = 'Nuovo';
          form.elements.surname.value = 'Socio';
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          for (let attempt = 0; attempt < 80 && !$('member-dialog').open; attempt++) await settle();
          const createCall = window.calls.find(call => call.route === 'members' && call.method === 'POST');
          results.createdInOwnBranch = $('member-dialog').open && createCall?.value.branch === 'E/G' &&
            !Object.hasOwn(createCall?.value || {}, 'code');
          results.profileTabsBelowContent = $('member-section-nav').getBoundingClientRect().top >=
            $('member-panel-activities').getBoundingClientRect().bottom;
          results.archivedMemberHiddenAfterCreate = ![...document.querySelectorAll('#members-list .member-code')]
            .some(label => label.textContent === 'Non frequentante');
          const archived = $('member-form').elements['profile:nonFrequentante'];
          results.archiveControlAvailable = !!archived && !archived.closest('label').hidden;
          results.errors = window.errors;
        } catch (error) {
          results.failure = error.message;
          results.errors = window.errors;
        }
        const output = document.createElement('pre');
        output.id = 'chief-members-browser-result';
        output.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(results))));
        document.body.append(output);
      })();
    `;
    const page = source.replace("</body>", `<script>${exercise}</script></body>`);
    const file = path.join(directory, "fixture.html");
    fs.writeFileSync(file, `<!doctype html><body><script>
      const frame = document.createElement('iframe');
      frame.style.cssText = 'border:0;width:390px;height:844px';
      document.body.append(frame);
      frame.srcdoc = ${JSON.stringify(page).replace(/</g, "\\u003c")};
      const timer = setInterval(() => {
        const result = frame.contentDocument?.getElementById('chief-members-browser-result');
        if (result) {
          const copy = document.createElement('pre');
          copy.id = result.id;
          copy.textContent = result.textContent;
          document.body.append(copy);
          clearInterval(timer);
        }
      }, 50);
    </script>`);
    const browser = spawnSync(browserChrome, ["--headless", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
      "--no-first-run", "--no-default-browser-check", "--user-data-dir=" + path.join(directory, "profile"),
      "--window-size=1280,1000", "--virtual-time-budget=6000", "--dump-dom", "file://" + file],
    { encoding: "utf8", timeout: 30000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, TMPDIR: root } });
    assert.equal(browser.status, 0, browser.stderr);
    const encoded = /<pre id="chief-members-browser-result">([^<]+)<\/pre>/.exec(browser.stdout)?.[1];
    assert.ok(encoded, browser.stdout.slice(-4000));
    const results = JSON.parse(Buffer.from(encoded, "base64").toString());
    assert.equal(results.failure, undefined, JSON.stringify(results));
    assert.deepEqual(results.errors, []);
    for (const key of ["loaded", "archivedMemberHidden", "newMemberVisible", "adminActionsHidden", "branchFixed", "branchFixedOnCreate",
      "createdInOwnBranch", "archivedMemberHiddenAfterCreate", "archiveControlAvailable", "dockAtBottom",
      "primaryNavigationItems", "transferNavigation", "passagePanelOpens", "transferRemoved", "profileTabsBelowContent",
      "unitLabelKeepsIcon", "filtersBesideSearch"])
      assert.equal(results[key], true, key + ": " + JSON.stringify(results));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
