(function () {
  'use strict';
  const $ = id => document.getElementById(id), A = window.ACCESSO, M = window.SOCI_MODEL,
    AM = window.ACTIVITIES_MODEL, TM = window.TOURNAMENT_MODEL;
  const eventForm = $('event-form'), pathForm = $('path-form');
  const eventDialogHeading = eventForm.querySelector('.members-dialog-heading');
  function syncEventMobileHeadingHeight() {
    const dialog = $('event-dialog');
    if (dialog.open && matchMedia('(max-width: 760px)').matches)
      dialog.style.setProperty('--event-mobile-heading-height', `${eventDialogHeading.getBoundingClientRect().height}px`);
  }
  const eventHeadingObserver = window.ResizeObserver
    ? new ResizeObserver(syncEventMobileHeadingHeight)
    : null;
  if (eventHeadingObserver) eventHeadingObserver.observe(eventDialogHeading);
  const kinds = { 'L/C': ['riunione', 'caccia', 'messa'], 'E/G': ['riunione', 'uscita', 'messa'], 'R/S': ['riunione', 'route', 'messa'] };
  const isMeetingEvent = () => eventForm.elements.kind.value === 'riunione';
  const isMassEvent = () => eventForm.elements.kind.value === 'messa';
  const isTimedMeetingEvent = () => isMeetingEvent() || isMassEvent();
  const tournamentEvent = kind => branch() === 'L/C' && ['riunione', 'caccia'].includes(kind);
  const pathLabels = { hunt: 'Stagione di caccia', specialty: 'Specialità', badge: 'Brevetto' };
  const pathFilterKinds = { 'L/C': ['specialty'], 'E/G': ['badge', 'specialty'] };
  const pathDrafts = new Map();
  const editLocks = new Map();
  const pendingLockReleases = new Map();
  const livePublishTimers = new Map();
  const livePublishQueues = new Map();
  let activityWatchStream = null;
  const pathFilter = { state: '', kind: '' };
  const pathFilterToggle = $('paths-filter-toggle');
  const compactPathFilters = matchMedia('(max-width: 1024px)');
  function setPathFiltersOpen(open) {
    const expanded = !compactPathFilters.matches || open;
    $('paths-filter-panel').hidden = !expanded;
    pathFilterToggle.setAttribute('aria-expanded', String(expanded));
    pathFilterToggle.setAttribute('aria-label', expanded ? 'Nascondi i filtri percorsi' : 'Mostra i filtri percorsi');
  }
  setPathFiltersOpen(!compactPathFilters.matches);
  compactPathFilters.addEventListener('change', () => {
    setPathFiltersOpen(!compactPathFilters.matches);
  });
  const materialOptions = new Map();
  const linkedMemberId = new URLSearchParams(location.search).get('member');
  let activityPlaceChanged = false;
  let memberFilter = '';
  let attendanceUnits = [];
  let materialFilter = 'all';
  let pathSaving = false, pathSaveError = '';
  const tournamentFields = [
    ['loyalty', 'Lealtà'], ['balooRules', 'Regole di Baloo'], ['huntNotebook', 'Quaderno di caccia'],
    ['style', 'Stile'], ['behavior', 'Comportamento'],
  ];
  const tournamentSheetFieldOrder = ['huntNotebook', 'style', 'behavior', 'loyalty', 'balooRules'];
  const programSheetFocus = new WeakMap();
  let data, editingEvent, editingPath, busy = false, originalForm = '', previousStartDate = '', pendingEventSave = null;
  let invalidProgramSheetQueued = false;
  let syncTournamentMobile = () => {};
  let programIndex = 0, eventView = 'programma';
  const eventViews = new Map();
  const branch = () => $('activities-branch').value;
  const lockKey = (category, id) => `${category}/${id}`;
  function watchSection(title, lines) {
    const section = node('section', undefined, 'activity-watch-section');
    section.append(node('h3', title));
    if (!lines.length) section.append(node('p', 'Nessun dato.'));
    else {
      const list = node('ul', undefined, 'activity-watch-list');
      list.append(...lines.map(line => {
        const item = node('li');
        if (typeof line === 'string') item.textContent = line;
        else item.append(node('strong', line.label + ': '), node('span', line.value || '—'));
        return item;
      }));
      section.append(list);
    }
    return section;
  }
  function renderActivityWatch(category, draft) {
    const content = $('activity-watch-content');
    content.replaceChildren();
    $('activity-watch-heading').textContent = category === 'events' ? (draft.title || 'Attività') : (draft.title || 'Percorso');
    if (category === 'events') {
      const date = draft.date || '';
      const endDate = draft.endDate && draft.endDate !== date ? ` – ${draft.endDate}` : '';
      content.append(watchSection('Dettagli', [
        { label: 'Tipo', value: draft.kind || '—' },
        { label: 'Data', value: date + endDate },
        { label: 'Orario', value: [draft.startTime, draft.endTime].filter(Boolean).join('–') || '—' },
        { label: 'Quota per socio', value: draft.fee || (Number.isInteger(draft.feeCents) ? AM.money(draft.feeCents) : '') || '—' },
      ]));
      const attendance = (draft.attendance || []).map(person => ({
        label: person.name || data.members.find(member => member.id === person.personId)?.name || `Socio ${person.personId}`,
        value: `${person.status || 'assente'}${person.paid !== undefined
          ? ` · versato ${person.paid || '0'} €`
          : Number.isInteger(person.paidCents) ? ` · versato ${AM.money(person.paidCents)}` : ''}`,
      }));
      content.append(watchSection('Presenze e quote', attendance));
      content.append(watchSection('Programma', (draft.program || []).map(moment =>
        `${moment.date || ''}${moment.time ? ' · ' + moment.time : ''} · ${moment.title || 'Momento senza titolo'}`)));
      content.append(watchSection('Cose da fare', (draft.tasks || []).map(task =>
        `${task.done ? 'Completata' : 'Da fare'} · ${task.title || 'Voce senza titolo'}`)));
      content.append(watchSection('Materiali', (draft.materials || []).map(item =>
        `${item.title || 'Materiale'}${item.quantity != null ? ` · ${item.quantity} ${item.unit || ''}` : ''}`)));
      if (draft.tournament) content.append(watchSection('Torneo', [
        `${draft.tournament.members?.length || 0} partecipanti · ${draft.tournament.presentations?.length || 0} presentazioni`,
      ]));
    } else {
      content.append(watchSection('Dettagli del percorso', [
        { label: 'Tipo', value: pathLabels[draft.kind] || draft.kind || '—' },
        { label: 'Socio', value: draft.memberName || data.members.find(member => member.id === draft.personId)?.name || '—' },
        { label: 'Stato', value: draft.closed ? 'Concluso' : 'In modifica' },
      ]));
      content.append(watchSection(draft.kind === 'hunt' ? 'Prede' : 'Tappe',
        (draft.steps || []).map(step => `${step.done ? 'Completata' : 'Da fare'} · ${step.title || 'Voce senza titolo'}`)));
    }
  }
  async function openActivityWatch(category, item) {
    const initial = await A.request(`activities/live/${category}/${item.id}`);
    if (activityWatchStream) activityWatchStream.close();
    $('activity-watch-owner').textContent = `${initial.editorName} sta modificando · sola lettura · aggiornamento in tempo reale`;
    $('activity-watch-status').dataset.state = 'live';
    $('activity-watch-status').textContent = 'Connessione live attiva.';
    renderActivityWatch(category, initial.draft);
    $('activity-watch-dialog').showModal();
    const source = new EventSource((window.NAS.basePath || '') +
      `/api/activities/watch/${category}/${item.id}`);
    activityWatchStream = source;
    source.addEventListener('snapshot', event => {
      try { renderActivityWatch(category, JSON.parse(event.data)); }
      catch (error) {
        $('activity-watch-status').textContent = 'Aggiornamento live non leggibile: ' + error.message;
      }
    });
    source.addEventListener('ended', event => {
      source.close();
      if (activityWatchStream === source) activityWatchStream = null;
      const result = JSON.parse(event.data);
      $('activity-watch-status').dataset.state = 'ended';
      $('activity-watch-status').textContent = result.reason || 'La modifica e’ terminata.';
    });
    source.onerror = () => {
      if (activityWatchStream === source && $('activity-watch-dialog').open)
        $('activity-watch-status').textContent = 'Connessione live interrotta. Il browser sta tentando di riconnettersi…';
    };
  }
  $('activity-watch-close').onclick = () => $('activity-watch-dialog').close();
  $('activity-watch-dialog').addEventListener('close', () => {
    if (activityWatchStream) activityWatchStream.close();
    activityWatchStream = null;
  });
  const queueCurrentEventDraft = () => {
    if (!editingEvent) return;
    try { queueLiveDraft('events', editingEvent.id, eventLiveDraft()); }
    catch (error) { $('event-error').textContent = 'Anteprima live non aggiornata: ' + error.message; }
  };
  const queueCurrentPathDraft = () => {
    if (!editingPath) return;
    try { queueLiveDraft('paths', editingPath.id, pathLiveDraft(editingPath)); }
    catch (error) { $('path-error').textContent = 'Anteprima live non aggiornata: ' + error.message; }
  };
  for (const eventName of ['input', 'change', 'click'])
    eventForm.addEventListener(eventName, queueCurrentEventDraft);
  for (const eventName of ['input', 'change', 'click'])
    pathForm.addEventListener(eventName, queueCurrentPathDraft);
  function queueLiveDraft(category, id, draft) {
    const key = lockKey(category, id);
    if (!editLocks.has(key)) return;
    clearTimeout(livePublishTimers.get(key));
    livePublishTimers.set(key, setTimeout(() => {
      livePublishTimers.delete(key);
      const previous = livePublishQueues.get(key) || Promise.resolve();
      const next = previous.catch(() => {}).then(() =>
        A.request(`activities/live/${category}/${id}`, 'POST', { draft }));
      livePublishQueues.set(key, next);
      next.catch(error => {
        const target = category === 'events' ? $('event-error') : $('path-error');
        if ((category === 'events' ? editingEvent?.id : editingPath?.id) === Number(id))
          target.textContent = 'Anteprima live non aggiornata: ' + error.message;
      }).finally(() => {
        if (livePublishQueues.get(key) === next) livePublishQueues.delete(key);
      });
    }, 180));
  }
  function eventLiveDraft() {
    const attendance = [...$('event-attendance').querySelectorAll('.activity-person')].map(row => ({
      personId: Number(row.dataset.personId), name: row.dataset.memberName,
      status: row.querySelector('select')?.value || '',
      paid: row.querySelector('[data-paid]')?.value || '0',
    }));
    return {
      kind: eventForm.elements.kind.value, title: isMassEvent() ? 'Messa' : eventForm.elements.title.value,
      date: eventForm.elements.date.value, endDate: eventForm.elements.endDate.value,
      startTime: eventForm.elements.startTime.value, endTime: eventForm.elements.endTime.value,
      fee: eventForm.elements.fee.value, attendance, tasks: readSteps($('event-tasks')),
      program: readProgram(), materials: [...materialOptions.values()],
      tournament: tournamentEvent(eventForm.elements.kind.value) ? readTournament() : null,
    };
  }
  function pathLiveDraft(item) {
    if ($('path-dialog').open && editingPath?.id === item.id) {
      return { kind: pathForm.elements.kind.value, personId: Number(pathForm.elements.personId.value),
        memberName: item.memberName, title: pathTitle(), steps: readSteps($('path-steps')),
        closed: pathForm.elements.closed.checked };
    }
    return pathDrafts.get(item.id) || item;
  }
  async function acquireEditLock(category, id) {
    const key = lockKey(category, id);
    if (editLocks.has(key)) return;
    await pendingLockReleases.get(key);
    await A.request('activities/locks/' + key, 'POST');
    editLocks.set(key, true);
  }
  async function releaseEditLock(category, id) {
    const key = lockKey(category, id);
    if (!editLocks.has(key)) return;
    editLocks.delete(key);
    clearTimeout(livePublishTimers.get(key));
    livePublishTimers.delete(key);
    // Una riapertura immediata deve attendere il DELETE, altrimenti cancellerebbe il nuovo blocco.
    const release = (async () => {
      try {
        const response = await fetch((window.NAS.basePath || '') + '/api/activities/locks/' + key, {
          method: 'DELETE', credentials: 'same-origin', cache: 'no-store', keepalive: true,
        });
        if (!response.ok) throw new Error(await response.text());
      } catch (error) {
        $('activities-status').textContent = 'Blocco non rilasciato: ' + error.message;
        $('activities-status').dataset.tone = 'error';
      }
    })();
    pendingLockReleases.set(key, release);
    await release;
    if (pendingLockReleases.get(key) === release) pendingLockReleases.delete(key);
  }
  window.addEventListener('pagehide', () => {
    if (activityWatchStream) activityWatchStream.close();
    for (const timer of livePublishTimers.values()) clearTimeout(timer);
    livePublishTimers.clear();
    for (const key of editLocks.keys())
      fetch((window.NAS.basePath || '') + '/api/activities/locks/' + key, {
        method: 'DELETE', credentials: 'same-origin', cache: 'no-store', keepalive: true,
      }).catch(() => {});
    editLocks.clear();
  });
  window.setInterval(() => {
    for (const key of editLocks.keys()) {
      const [category, id] = key.split('/');
      const needed = category === 'events'
        ? $('event-dialog').open && editingEvent?.id === Number(id)
        : pathDrafts.has(Number(id)) || $('path-dialog').open && editingPath?.id === Number(id);
      if (!needed) continue;
      A.request('activities/locks/' + key, 'PUT').catch(error => {
        editLocks.delete(key);
        const dialog = category === 'events' ? $('event-dialog') : $('path-dialog');
        if (dialog.open) (category === 'events' ? $('event-error') : $('path-error')).textContent =
          'Il blocco di modifica e’ scaduto: ' + error.message;
      });
    }
  }, 15000);
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function updateProgramTimeline() {
    if (!eventForm.elements.date.value) return;
    const live = AM.liveProgram({ date: eventForm.elements.date.value,
      endDate: eventForm.elements.endDate.value, kind: eventForm.elements.kind.value,
      startTime: eventForm.elements.startTime.value, endTime: eventForm.elements.endTime.value,
      program: readProgram() });
    const today = AM.clock().date;
    for (const row of $('event-program').querySelectorAll('.activity-program-item')) {
      const date = row.querySelector('input[name^="program-date-"]').value;
      const time = row.querySelector('input[name^="program-time-"]').value;
      const endTime = momentEndTime(row);
      const current = date === today && live.active && live.current &&
        live.current.time === time && live.current.title === row.querySelector('input[name^="program-title-"]').value;
      const past = date < today || date === today && live.active && time &&
        (endTime ? endTime <= live.time : time < live.time) &&
        !current;
      row.dataset.timeState = current ? 'current' : past ? 'past' : 'upcoming';
      row.querySelector('.program-now').hidden = !current;
      updateProgramSummary(row);
    }
  }
  function scrollToCurrentProgram() {
    if (!matchMedia('(max-width: 760px)').matches) return;
    $('event-program').querySelector('.activity-program-item[data-time-state="current"]')
      ?.scrollIntoView({ block: 'center' });
  }
  function options(select, values) {
    select.replaceChildren(...values.map(([value, label]) => {
      const option = node('option', label); option.value = value; return option;
    }));
  }
  function state(path) {
    if (path.closed) return 'Conclusa';
    const count = path.steps.filter(step => step.done).length;
    return !count ? 'Definito' : count === path.steps.length ? 'Conquistato' : 'In lavorazione';
  }
  function button(label, action) {
    const element = node('button', label, 'button button-secondary');
    element.type = 'button'; element.onclick = action; return element;
  }
  function eventCardAction(label, icon, action) {
    const element = button(label, action);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
    svg.setAttribute('class', 'area-icon');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `../assets/img/area-icons.svg#${icon}`);
    svg.append(use);
    element.prepend(svg);
    return element;
  }
  function time24(input, value) {
    input.type = 'text'; input.inputMode = 'numeric'; input.maxLength = 5; input.placeholder = 'HH:MM';
    input.pattern = '([01][0-9]|2[0-3]):[0-5][0-9]'; input.title = 'Orario in formato 24 ore, es. 15:30';
    input.dataset.time24 = ''; input.autocomplete = 'off'; input.value = value || '';
    input.addEventListener('input', event => {
      if (event.inputType?.startsWith('delete')) return;
      const digits = input.value.replace(/\D/g, '').slice(0, 4);
      input.value = digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits.length === 2 ? digits + ':' : digits;
    });
  }
  time24(eventForm.elements.startTime);
  time24(eventForm.elements.endTime);
  function checkMeetingTime() {
    const start = eventForm.elements.startTime.value, end = eventForm.elements.endTime.value;
    eventForm.elements.endTime.setCustomValidity(isTimedMeetingEvent() && start && end && end <= start
      ? 'L’orario di fine deve essere successivo all’inizio.' : '');
    for (const input of $('event-program').querySelectorAll('input[name^="program-time-"]')) {
      const time = input.value;
      input.setCustomValidity(isTimedMeetingEvent() && time && start && end && (time < start || time >= end)
        ? 'L’orario del momento deve rientrare nella riunione.' : '');
    }
  }
  for (const input of [eventForm.elements.startTime, eventForm.elements.endTime]) {
    input.addEventListener('input', () => {
      checkMeetingTime(); updateEventContext();
      for (const row of $('event-program').querySelectorAll('.activity-program-item')) updateProgramSummary(row);
      updateProgramTimeline();
    });
  }
  function roster() { return data.members.filter(member => member.branch === branch() && !M.isNonFrequentante(member)); }
  function pathRoster() { return roster(); }
  const lcNewcomerRoles = new Set([
    M.unitRoles('L/C', 'Branco').at(-1), M.unitRoles('L/C', 'Cerchio').at(-1),
  ]);
  function compareUnitRole(a, b, branchName) {
    const roles = M.unitRoles(branchName);
    const order = role => {
      if (branchName === 'L/C' && lcNewcomerRoles.has(role)) return 3;
      const index = roles.indexOf(role);
      return index < 0 ? roles.length : index;
    };
    return order(a.role) - order(b.role) || a.name.localeCompare(b.name, 'it');
  }
  function orderUnitMembers(members, branchName = branch()) {
    return ['L/C', 'E/G'].includes(branchName)
      ? members.slice().sort((a, b) => compareUnitRole(a, b, branchName))
      : members;
  }
  function unitRoleBadge(person) {
    const roles = M.unitRoles('E/G'), index = roles.indexOf(person?.role);
    const code = index === 0 ? 'CS' : index === 1 ? 'VC' : index === 3 ? 'PT' : '';
    if (!code) return null;
    const style = index === 0 ? 'unit-chief' : index === 1 ? 'unit-deputy' : 'unit-newcomer';
    const badge = node('abbr', code, `unit-role-badge ${style}`);
    badge.title = person.role;
    badge.setAttribute('aria-label', person.role);
    return badge;
  }
  function pathFilterMatch(item) {
    const selectedState = pathFilter.state, kind = pathFilter.kind;
    const hidden = !selectedState && !pathMember() && ['Conquistato', 'Conclusa'].includes(state(item));
    return !hidden && (!selectedState || state(item) === selectedState || (selectedState === 'Conquistato' && state(item) === 'Conclusa')) &&
      (!kind || item.kind === kind);
  }
  function pathFiltersActive() { return !!(pathFilter.state || pathFilter.kind); }
  function renderPathFilters(scope) {
    const activeCount = Number(!!pathFilter.state) + Number(!!pathFilter.kind);
    $('paths-filter-count').textContent = activeCount
      ? `${activeCount} ${activeCount === 1 ? 'attivo' : 'attivi'}` : '';
    $('paths-filter-count').hidden = !activeCount;
    const chip = (label, group, value) => {
      const element = button(label, () => { pathFilter[group] = pathFilter[group] === value ? '' : value; render(); });
      element.className = 'members-filter-chip'; element.setAttribute('aria-pressed', String(pathFilter[group] === value));
      return element;
    };
    const filterGroup = (label, className, id, chips) => {
      const group = node('div', undefined, `path-filter-group ${className}`);
      const heading = node('span', label, 'path-filter-label');
      heading.id = id;
      group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', id);
      group.append(heading, ...chips);
      return group;
    };
    const states = ['Definito', 'In lavorazione', 'Conquistato', 'Conclusa'];
    const kinds = pathFilterKinds[branch()] || [];
    $('paths-filters').replaceChildren(
      filterGroup('Stato di avanzamento', 'path-filter-status', 'paths-state-filter-label',
        states.map(label => chip(`${label} ${scope.filter(item => state(item) === label).length}`, 'state', label))),
      ...(kinds.length ? [filterGroup('Tipo di percorso', 'path-filter-kind', 'paths-kind-filter-label',
        kinds.map(kind => chip(`${pathLabels[kind]} ${scope.filter(item => item.kind === kind).length}`, 'kind', kind)))] : []));
  }
  function pathMember() {
    return pathRoster().find(member => String(member.id) === linkedMemberId);
  }
  function attendanceColors(unit) {
    const saved = attendanceUnits.find(item => item.branch === branch() && M.unitKey(item.name) === M.unitKey(unit));
    const identity = branch() === 'E/G' ? M.patrolIdentity(unit) : null;
    const color = identity?.color || saved?.color || (branch() === 'L/C'
      ? Object.entries(M.sestigliaColors).find(([name]) => M.unitKey(name) === M.unitKey(unit))?.[1]
      : null);
    const primary = color || M.branchColors[branch()];
    return branch() === 'L/C'
      ? [primary, primary]
      : [primary, identity?.color2 || saved?.color2 || primary];
  }
  function memberLink(person) {
    const link = node('a', person.name);
    link.href = 'soci.html?member=' + person.personId;
    return link;
  }
  function dateLabel(date) {
    return new Date(date + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function materialKey(title, unit = '') {
    return `${title.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it')}\u0000${unit.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it')}`;
  }
  function dateShort(date) {
    const label = new Date(date + 'T12:00:00Z').toLocaleDateString('it-IT', {
      weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Rome',
    });
    const today = AM.clock().date === date;
    return label[0].toLocaleUpperCase('it') + label.slice(1) + (today ? ' · Oggi' : '');
  }
  function dateRange(item) {
    const date = item.endDate && item.endDate !== item.date
      ? dateLabel(item.date) + ' – ' + dateLabel(item.endDate) : dateLabel(item.date);
    return ['riunione', 'messa'].includes(item.kind) && item.startTime && item.endTime
      ? `${date} · ${item.startTime}–${item.endTime}` : date;
  }
  function updateEventContext() {
    const kind = eventForm.elements.kind.selectedOptions[0]?.textContent || eventForm.elements.kind.value;
    const range = dateRange({
      kind: eventForm.elements.kind.value,
      date: eventForm.elements.date.value,
      endDate: eventForm.elements.endDate.value,
      startTime: eventForm.elements.startTime.value,
      endTime: eventForm.elements.endTime.value,
    });
    const feeValue = eventForm.elements.fee.value.trim();
    const fee = feeValue === '' ? 'Quota da definire' : new Intl.NumberFormat('it-IT', {
      style: 'currency', currency: 'EUR',
    }).format(Number(feeValue));
    $('event-context').textContent = `${kind} · ${range}`;
    $('event-mobile-meta').textContent = `${kind} · ${range}`;
    $('event-settings-summary').textContent = [kind, range, fee].filter(Boolean).join(' · ');
    $('event-heading').textContent = eventForm.elements.title.value.trim() ||
      (editingEvent ? 'Attività' : 'Nuova attività');
    syncEventMobileHeadingHeight();
  }
  function syncEventKindFields() {
    const mass = isMassEvent(), meeting = isTimedMeetingEvent(), date = eventForm.elements.date.value;
    const previousKind = eventForm.dataset.previousKind;
    if (mass) eventForm.elements.title.value = 'Messa';
    else if (previousKind === 'messa' && eventForm.elements.title.value === 'Messa')
      eventForm.elements.title.value = eventForm.elements.kind.value === 'riunione' ? 'Riunione' : '';
    eventForm.dataset.previousKind = eventForm.elements.kind.value;
    $('event-date-label').textContent = meeting ? 'Giorno' : 'Dal';
    $('event-end-date-field').hidden = meeting;
    eventForm.elements.endDate.required = !meeting;
    if (meeting) eventForm.elements.endDate.value = date;
    $('event-start-time-field').hidden = $('event-end-time-field').hidden = !meeting;
    eventForm.elements.startTime.disabled = eventForm.elements.endTime.disabled = !meeting;
    eventForm.elements.startTime.required = eventForm.elements.endTime.required = meeting;
    $('event-title-field').hidden = mass;
    eventForm.elements.title.readOnly = mass;
    $('event-fee-setting').hidden = mass;
    $('event-place-field').hidden = mass;
    for (const id of ['event-program-section', 'event-materials-section', 'event-tasks-section']) {
      const section = $(id);
      section.hidden = mass;
      for (const control of section.querySelectorAll('input, select, textarea, button')) control.disabled = mass;
    }
    if (mass) eventForm.elements.fee.value = '0.00';
    for (const row of $('event-program').querySelectorAll('.activity-program-item')) {
      if (meeting) row.querySelector('input[name^="program-date-"]').value = date;
      const dayField = row.querySelector('.program-day-field');
      const daySelect = row.querySelector('.program-day-select');
      dayField.hidden = meeting;
      daySelect.disabled = meeting;
    }
    $('event-context').hidden = mass;
    updateEventContext();
    if (mass) setEventView('presenze');
  }
  function totals(target, event) {
    const sums = AM.totals(event);
    const values = [
      ['Totale atteso', sums.expected], ['Incassato', sums.paid],
      ['Da ricevere', sums.remaining], ['In eccesso', sums.excess],
    ];
    target.replaceChildren(...values.map(([label, amount]) => {
      const item = node('p', label + ': ');
      item.append(node('strong', AM.money(amount))); return item;
    }));
  }
  function render() {
    const lc = branch() === 'L/C', eg = branch() === 'E/G', rs = branch() === 'R/S';
    const search = $('activities-search');
    search.closest('label').hidden = !search.value && pathRoster().length <= 12 &&
      data.events.filter(item => item.branch === branch()).length <= 12 &&
      data.paths.filter(item => item.branch === branch() &&
        pathRoster().some(member => member.id === item.personId)).length <= 12;
    document.querySelector('.activities-context').hidden =
      [...document.querySelectorAll('.activities-context > label')].every(label => label.hidden);
    $('paths-tab').hidden = rs;
    $('tournament-tab').hidden = !(lc || eg);
    $('tournament-tab').querySelector('span').textContent = eg ? 'Olimpiadi' : 'Torneo sestiglie';
    $('tournament-season-filter').hidden = !(lc || eg);
    const tournamentPanel = $('tournament-panel');
    tournamentPanel.querySelector('.members-heading h2').textContent = eg ? 'Olimpiadi E/G' : 'Classifica per argomento';
    tournamentPanel.querySelector(':scope > .members-note').textContent = eg
      ? 'La classifica generale somma i punti dei giochi classificati nella stagione scout selezionata (1 ottobre–30 settembre). I pari punti sono ex aequo.'
      : 'Il passaggio al 1° ottobre azzera i conteggi, non i soci o le sestiglie. La classifica considera i punteggi dal 1° ottobre al 30 settembre della stagione selezionata.';
    tournamentPanel.querySelector(':scope > h3').textContent = eg ? 'Classifiche dei singoli giochi' : 'Riunioni e punteggi';
    $('tournament-rankings').setAttribute('aria-label', eg ? 'Classifica generale delle Olimpiadi' : 'Tutte le classifiche per categoria');
    document.querySelector('#activities-app > .section-nav').hidden = rs;
    $('activity-models').hidden = branch() !== 'E/G';
    $('new-winter-camp').hidden = branch() !== 'E/G';
    const activeTab = document.querySelector('[data-section-target="tournament-panel"]');
    if ((!lc && !eg && activeTab.getAttribute('aria-pressed') === 'true') ||
        (rs && document.querySelector('[data-section-target="paths-panel"]').getAttribute('aria-pressed') === 'true'))
      document.querySelector('[data-section-target="events-panel"]').click();
    const selectedMember = pathMember();
    $('paths-heading').textContent = selectedMember ? 'Percorso di ' + selectedMember.name : 'Percorsi individuali';
    $('paths-member-back').hidden = !selectedMember;
    document.querySelector('.path-member-nav').hidden = !selectedMember;
    $('paths-member-back').href = selectedMember
      ? `soci.html?member=${selectedMember.id}&section=education` : 'soci.html';
    $('new-path').hidden = !selectedMember;
    $('paths-hint').hidden = false;
    $('paths-hint').textContent = lc
      ? 'Segna le prede completate; concludi la caccia quando sono tutte conquistate.'
      : 'Spunta le tappe completate, poi salva i percorsi.';
    if (!selectedMember) $('paths-hint').textContent = linkedMemberId
      ? 'Socio non disponibile nella branca selezionata. Scegli un socio della branca.'
      : 'Scegli un socio per aprire i suoi percorsi individuali. Puoi cercarlo per nome.';
    $('events-hint').textContent = 'Prima l’attività in corso o la prossima. Scegli cosa fare.';
    const query = $('activities-search').value.trim().toLocaleLowerCase('it');
    const matches = text => text.toLocaleLowerCase('it').includes(query);
    const events = data.events.filter(item => item.branch === branch() &&
      matches(item.title + ' ' + item.attendance.map(person => person.name).join(' ')));
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    const when = item => (item.endDate || item.date) < today ? 'past' : item.date <= today ? 'now' : 'next';
    const dayCount = item => Math.round((Date.parse(item.date) - Date.parse(today)) / 86400000);
    const rank = { now: 0, next: 1, past: 2 };
    const labels = { now: 'In corso', next: 'Prossime', past: 'Passate' };
    events.sort((a, b) => rank[when(a)] - rank[when(b)] ||
      (when(a) === 'past' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
    const eventNodes = [];
    let lastGroup = '';
    events.forEach(item => {
      const group = when(item);
      if (group !== lastGroup) {
        const heading = node('h3', labels[group], 'activity-group-heading'); heading.dataset.when = group;
        eventNodes.push(heading); lastGroup = group;
      }
      const card = node('article', undefined, 'activity-card activity-event-row');
      card.dataset.when = group;
      card.style.setProperty('--branch-color', M.branchColors[branch()]);
      const days = dayCount(item);
      const badge = group === 'now' ? 'In corso oggi' : group === 'next'
        ? (days === 1 ? 'Domani' : days <= 7 ? `Tra ${days} giorni` : '') : '';
      const eyebrow = node('p', undefined, 'eyebrow activity-event-meta');
      eyebrow.append(node('span', dateRange(item), 'activity-event-date'));
      if (badge) eyebrow.append(node('b', badge, 'activity-when'));
      card.append(eyebrow, node('h3', item.title));
      const present = item.attendance.filter(person => person.status === 'presente').length;
      const summary = node('p', present + '/' + item.attendance.length + ' presenti', 'activity-event-summary');
      if (item.feeCents > 0) {
        const sums = AM.totals(item);
        summary.append(node('span', ' · incassato ' + AM.money(sums.paid) + ' · da ricevere ' + AM.money(sums.remaining), 'activity-event-money'));
      }
      card.append(summary);
      const actions = node('div', undefined, 'activity-event-actions');
      actions.append(eventCardAction('Presenze', 'people', () => openEvent(item, true)));
      if (item.kind !== 'messa')
        actions.append(eventCardAction('Programma', 'calendar', async () => { await openEvent(item); setEventView('programma'); }));
      if (item.feeCents > 0 && item.kind !== 'messa')
        actions.append(eventCardAction('Quote', 'coins', async () => { await openEvent(item); setEventView('quote'); }));
      card.append(actions);
      eventNodes.push(card);
    });
    $('events-list').replaceChildren(...eventNodes);
    if (!events.length) $('events-list').append(node('p', 'Nessuna attività trovata. Crea il primo incontro di branca.', 'members-note'));
    $('paths-members').hidden = !!selectedMember;
    if (!selectedMember) {
      const grouped = pathRoster().filter(member => matches(member.name) || data.paths.some(item =>
        item.branch === branch() && item.personId === member.id && matches(item.title))).reduce((groups, member) => {
        const unit = member.unit || (branch() === 'L/C' ? 'Senza sestiglia' : 'Senza squadriglia');
        if (!groups.has(unit)) groups.set(unit, []);
        groups.get(unit).push(member);
        return groups;
      }, new Map());
      const groups = [...grouped].sort(([a], [b]) => a.localeCompare(b, 'it'));
      $('paths-members').replaceChildren(...groups.map(([unit, members]) => {
        const group = node('details', undefined, 'activity-path-unit');
        group.dataset.branch = branch();
        const [color, color2] = attendanceColors(unit);
        group.style.setProperty('--unit-color', color);
        group.style.setProperty('--unit-color-secondary', color2);
        group.open = true;
        const summary = node('summary');
        if (branch() === 'E/G') summary.append(window.SOCI_UNIT_SYMBOL({
          branch: branch(), name: unit, color, color2,
        }));
        summary.append(node('span', `${unit} · ${members.length}`));
        group.append(summary);
        const list = node('div', undefined, 'activity-path-unit-members');
        const orderedMembers = orderUnitMembers(members);
        list.append(...orderedMembers.flatMap(member => {
          const link = () => {
            const anchor = node('a', undefined, 'path-member-link');
            const roleBadge = branch() === 'E/G' ? unitRoleBadge(member) : null;
            if (roleBadge) anchor.append(roleBadge);
            anchor.append(node('span', member.name));
            anchor.href = `attivita.html?member=${member.id}#paths-panel`;
            return anchor;
          };
          const memberPaths = data.paths.filter(item => item.branch === branch() && item.personId === member.id &&
            pathFilterMatch(item));
          if (!memberPaths.length && pathFiltersActive()) return [];
          if (!memberPaths.length) {
            const row = node('div', undefined, 'path-row path-row-none');
            const finished = data.paths.some(item => item.branch === branch() && item.personId === member.id);
            row.append(link(), node('span', finished ? 'Nessun percorso in corso' : 'Nessun percorso', 'path-row-empty'));
            return [row];
          }
          return memberPaths.map(item => {
            const row = node('div', undefined, 'path-row'), status = state(item);
            const done = item.steps.filter(step => step.done).length;
            const badge = node('span', status, 'activity-state'); badge.dataset.state = status;
            const progress = node('progress'); progress.max = item.steps.length || 1; progress.value = done;
            progress.setAttribute('aria-label', `${done} di ${item.steps.length}`);
            const amount = node('span', `${done}/${item.steps.length}`, 'path-row-amount');
            const title = node('span', undefined, 'path-row-title');
            title.append(node('strong', item.title));
            if (item.title !== pathLabels[item.kind]) title.append(node('small', pathLabels[item.kind]));
            row.append(link(), title, badge, progress, amount);
            return row;
          });
        }));
        group.append(list);
        return group;
      }));
      if (!groups.length) $('paths-members').append(node('p',
        'Nessun socio trovato nella branca.', 'members-note'));
    } else {
      $('paths-members').replaceChildren();
    }
    const paths = data.paths.map(item => pathDrafts.get(item.id) || item)
      .filter(item => selectedMember && item.branch === branch() && item.personId === selectedMember.id &&
        matches(item.title + ' ' + item.memberName));
    renderPathFilters(selectedMember ? paths : data.paths.filter(item => item.branch === branch() &&
      roster().some(member => member.id === item.personId)));
    const filtered = paths.filter(pathFilterMatch);
    $('paths-list').replaceChildren(...filtered.map(item => {
      const card = node('article', undefined, 'activity-card path-card'), status = state(item);
      card.style.setProperty('--branch-color', M.branchColors[branch()]);
      const badge = node('span', status, 'activity-state'); badge.dataset.state = status;
      const progress = node('progress'); progress.max = item.steps.length || 1;
      progress.value = item.steps.filter(step => step.done).length;
      progress.setAttribute('aria-label', `${progress.value} di ${item.steps.length} ${item.kind === 'hunt' ? 'prede conquistate' : 'tappe completate'}`);
      const owner = node('p', undefined, 'activity-path-owner');
      const ownerBadge = branch() === 'E/G'
        ? unitRoleBadge(data.members.find(member => member.id === item.personId)) : null;
      if (ownerBadge) owner.append(ownerBadge);
      owner.append(node('span', item.memberName));
      const heading = node('h3'), open = button(item.title, () => openPath(item));
      open.className = 'path-card-open'; open.disabled = pathSaving;
      open.setAttribute('aria-label', 'Modifica percorso ' + item.title);
      heading.append(open);
      card.onclick = event => {
        if (pathSaving || event.target.closest('button, a, input, label, .path-inline-steps')) return;
        openPath(item);
      };
      card.append(node('p', pathLabels[item.kind], 'eyebrow'), heading,
        owner, badge, progress,
        node('p', `${progress.value}/${item.steps.length} ${item.kind === 'hunt' ? 'prede conquistate' : 'tappe completate'}`),
        ...(status === 'Conclusa' ? [node('p', 'Stagione di caccia conclusa.', 'activity-path-closure')] : []));
      const steps = node('div', undefined, 'path-inline-steps');
      item.steps.forEach((step, index) => {
        const label = node('label'), tick = node('input');
        tick.type = 'checkbox'; tick.checked = step.done;
        tick.disabled = item.closed || pathSaving;
        tick.dataset.pathTick = `${item.id}-${index}`;
        tick.onchange = async () => {
          tick.disabled = true;
          try { await acquireEditLock('paths', item.id); }
          catch (error) {
            tick.checked = step.done;
            tick.disabled = false;
            try { await openActivityWatch('paths', item); }
            catch (watchError) {
              $('activities-status').textContent = watchError.message || error.message;
              $('activities-status').dataset.tone = 'error';
            }
            return;
          }
          tick.disabled = false;
          const draft = { ...item, steps: item.steps.map((value, i) => i === index ? { ...value, done: tick.checked } : value) };
          retainPathDraft(draft); render();
          document.querySelector(`[data-path-tick="${item.id}-${index}"]`)?.focus();
        };
        label.append(tick, node('span', step.title)); steps.append(label);
      });
      card.append(steps);
      if (item.kind === 'hunt' && !item.closed && item.steps.length && item.steps.every(step => step.done)) {
        const close = button('Concludi stagione di caccia', async () => {
          try { await acquireEditLock('paths', item.id); }
          catch (error) {
            try { await openActivityWatch('paths', item); }
            catch (watchError) {
              $('activities-status').textContent = watchError.message || error.message;
              $('activities-status').dataset.tone = 'error';
            }
            return;
          }
          const draft = { ...item, closed: true };
          retainPathDraft(draft); render();
        });
        close.disabled = pathSaving; card.append(close);
      }
      if (pathDrafts.has(item.id)) card.append(node('p', 'Modifiche da salvare', 'path-draft-label'));
      return card;
    }));
    if (selectedMember && !filtered.length) $('paths-list').append(node('p', 'Nessun percorso trovato per questo socio. Aggiungi il suo primo percorso.', 'members-note'));
    $('new-path').disabled = pathSaving || !roster().length;
    updatePathSaveBar();
    renderTournament();
  }
  function retainPathDraft(item) {
    const saved = data.paths.find(path => path.id === item.id);
    const payload = path => JSON.stringify([path.kind, path.personId, path.title, path.steps, path.closed]);
    if (saved && payload(saved) === payload(item)) {
      pathDrafts.delete(item.id);
      if (!$('path-dialog').open) releaseEditLock('paths', item.id);
    }
    else {
      pathDrafts.set(item.id, item);
      queueLiveDraft('paths', item.id, item);
    }
    pathSaveError = '';
  }
  function updatePathSaveBar() {
    $('paths-save-bar').hidden = !pathDrafts.size;
    $('save-paths').disabled = pathSaving;
    $('paths-save-status').textContent = pathSaveError || (pathSaving ? 'Salvataggio…' :
      `Modifiche non salvate · ${pathDrafts.size} percorsi`);
  }
  async function persistPath(item, payload) {
    return A.request('activities/paths' + (item ? '/' + item.id : ''), item ? 'PATCH' : 'POST',
      { ...payload, branch: item?.branch || branch(), ...(item ? { revision: item.revision } : {}) });
  }
  function pathPayload(item) {
    return { kind: item.kind, personId: item.personId, title: item.title, steps: item.steps, closed: !!item.closed };
  }
  $('save-paths').onclick = async () => {
    if (pathSaving) return;
    pathSaving = true; pathSaveError = ''; render();
    for (const [id, draft] of pathDrafts) {
      try {
        const saved = await persistPath(draft, pathPayload(draft));
        editLocks.delete(lockKey('paths', Number(id)));
        data.paths = [saved, ...data.paths.filter(item => item.id !== id)];
        pathDrafts.delete(id);
      } catch (error) {
        pathSaveError = error.message + ' · Modifiche non salvate conservate. Riprova; in caso di conflitto copia le modifiche prima di ricaricare.';
        break;
      }
    }
    pathSaving = false; render();
    if (!pathDrafts.size) $('activities-status').textContent = 'Percorsi salvati.';
  };
  window.addEventListener('beforeunload', event => {
    if (pathDrafts.size) { event.preventDefault(); event.returnValue = ''; }
  });
  function snapshot(form) {
    return JSON.stringify([[...new FormData(form)],
      ...(form === eventForm ? [readProgram(), [...materialOptions.values()]] : [])]);
  }
  function setEventView(view) {
    const mass = isMassEvent(), tournamentEnabled = tournamentEvent(eventForm.elements.kind.value);
    if (mass && view !== 'presenze') view = 'presenze';
    if (!['presenze', 'quote', 'programma', 'torneo', 'ora'].includes(view) ||
        (view === 'torneo' && !tournamentEnabled)) view = 'programma';
    eventView = view;
    if (editingEvent) eventViews.set(editingEvent.id, view);
    eventForm.dataset.view = view;
    $('event-program-view').hidden = view !== 'programma' && !mass;
    $('event-people-view').hidden = !['presenze', 'quote'].includes(view);
    $('event-totals').hidden = view !== 'quote' || mass;
    $('event-tournament').hidden = view !== 'torneo' || !tournamentEnabled;
    $('event-people-heading').textContent = view === 'quote' ? 'Quote' : 'Presenze';
    for (const control of $('event-view-nav').querySelectorAll('[data-event-view]')) {
      control.setAttribute('aria-pressed', String(control.dataset.eventView === view));
      control.hidden = mass ? control.dataset.eventView !== 'presenze'
        : control.dataset.eventView === 'torneo' && !tournamentEnabled;
    }
    renderLiveProgram();
    if (view === 'programma' && $('event-dialog').open) scrollToCurrentProgram();
    updateAttendance();
  }
  function setEventSettingsCollapsed(collapsed) {
    $('event-settings').dataset.collapsed = String(collapsed);
    $('event-settings-toggle').setAttribute('aria-expanded', String(!collapsed));
    $('event-settings-toggle').textContent = collapsed ? 'Modifica' : 'Chiudi';
  }
  function updateEventSaveState() {
    const state = $('event-save-state');
    if (!$('event-dialog').open) return;
    const changed = snapshot(eventForm) !== originalForm;
    state.dataset.state = changed ? 'draft' : editingEvent ? 'saved' : 'new';
    state.textContent = changed
      ? editingEvent ? 'Modifiche non salvate' : 'Bozza · modifiche non salvate'
      : editingEvent ? 'Attività salvata' : 'Bozza non registrata · salva per crearla';
  }
  function openDialog(id, form) {
    $(id).showModal(); originalForm = snapshot(form);
    if (id === 'event-dialog') syncEventMobileHeadingHeight();
    if (id === 'event-dialog') updateEventSaveState();
  }
  function closeDialog(dialog) {
    if (busy) return;
    if (snapshot(dialog.querySelector('form')) !== originalForm && !confirm('Chiudere senza salvare le modifiche?')) return;
    dialog.close();
  }
  for (const dialog of document.querySelectorAll('.activities-dialog')) {
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(dialog); });
    dialog.querySelector('[data-close]').onclick = () => closeDialog(dialog);
    dialog.addEventListener('close', () => {
      if (dialog.id === 'event-dialog' && editingEvent) releaseEditLock('events', editingEvent.id);
      if (dialog.id === 'path-dialog' && editingPath && !pathDrafts.has(editingPath.id))
        releaseEditLock('paths', editingPath.id);
    });
  }
  window.addEventListener('beforeunload', event => {
    const dialog = document.querySelector('.activities-dialog[open]');
    if (dialog && snapshot(dialog.querySelector('form')) !== originalForm) { event.preventDefault(); event.returnValue = ''; }
  });
  let stepIndex = 0;
  function appendStep(container, item = { title: '', done: false }) {
    const row = node('div', undefined, 'activity-step'), index = ++stepIndex;
    const label = node('label', undefined, 'activities-check'), done = node('input');
    done.type = 'checkbox'; done.checked = item.done; done.name = 'done-' + index;
    done.setAttribute('aria-label', 'Completato: ' + (item.title || 'nuova tappa'));
    label.append(done);
    const title = node('textarea'); title.rows = 2; title.value = item.title; title.name = 'step-' + index;
    title.required = true; title.maxLength = 500; title.placeholder = 'Descrivi il passo da compiere';
    title.setAttribute('aria-label', container === $('event-tasks') ? 'Cosa da fare' : 'Tappa o preda');
    title.oninput = () => done.setAttribute('aria-label', 'Completato: ' + title.value);
    const remove = button('×', () => { row.remove(); closure(); });
    remove.setAttribute('aria-label', 'Rimuovi questo passo');
    done.onchange = closure;
    row.append(label, title, remove); container.append(row);
    return title;
  }
  const readSteps = container => [...container.children].map(row => ({
    title: row.querySelector('textarea').value,
    done: row.querySelector('input[type="checkbox"]').checked,
  }));
  function programDay(date) {
    let group = [...$('event-program').children].find(day => day.dataset.date === date);
    if (group) return group;
    group = node('details', undefined, 'activity-program-day'); group.dataset.date = date;
    const summary = node('summary', dateShort(date));
    const rows = node('div', undefined, 'activity-program-day-rows');
    const add = button('+ Aggiungi momento', () => {
      selectProgramDay(date);
      const row = appendProgram({ date }, true);
      if (matchMedia('(max-width: 760px)').matches) openProgramSheet(row, add);
      else row.querySelector('input[name^="program-title-"]').focus();
    });
    add.classList.add('activity-program-day-add');
    add.setAttribute('aria-label', 'Aggiungi momento');
    group.append(summary, rows, add);
    const next = [...$('event-program').children].find(day => day.dataset.date > date);
    $('event-program').insertBefore(group, next || null);
    return group;
  }
  function selectProgramDay(date) {
    for (const group of $('event-program').children) group.open = group.dataset.date === date;
    renderDayTabs();
  }
  function renderDayTabs() {
    const groups = [...$('event-program').children], tabs = $('event-day-tabs');
    tabs.hidden = !groups.length;
    tabs.dataset.singleDay = String(groups.length === 1);
    tabs.replaceChildren(...groups.map(group => {
      const count = group.querySelectorAll('.activity-program-item').length;
      const tab = button(dateShort(group.dataset.date) + (count ? ` (${count})` : ''), () => {
        selectProgramDay(group.dataset.date);
        [...tabs.children].find(item => item.dataset.date === group.dataset.date)?.focus();
      });
      tab.dataset.date = group.dataset.date;
      tab.setAttribute('aria-pressed', String(group.open));
      return tab;
    }));
  }
  function setRowOpen(row, open) {
    if (open) for (const other of $('event-program').querySelectorAll('.activity-program-item[data-open]'))
      if (other !== row) setRowOpen(other, false);
    if (open) row.dataset.open = 'true'; else delete row.dataset.open;
    for (const control of row.querySelectorAll('[data-row-toggle]')) control.setAttribute('aria-expanded', String(open));
  }
  function openProgramSheet(row, opener = document.activeElement, focusTarget) {
    const sheet = row.querySelector('.program-item-sheet');
    if (!sheet || sheet.open) return;
    const content = sheet.querySelector('.program-item-sheet-content');
    const titleField = row.querySelector('.program-title-field');
    const times = row.querySelector('.activity-program-times');
    const extra = row.querySelector('.activity-program-extra');
    programSheetFocus.set(sheet, opener);
    setRowOpen(row, true);
    content.append(titleField, times, extra);
    const title = row.querySelector('input[name^="program-title-"]');
    const label = title.value.trim() || 'Nuovo momento';
    sheet.querySelector('.program-item-sheet-heading').textContent = label;
    sheet.setAttribute('aria-label', `Modifica momento: ${label}`);
    sheet.showModal();
    refreshProgramOrderButtons(row);
    (focusTarget || title).focus();
  }
  function closeProgramSheet(row, restoreFocus = true) {
    const sheet = row.querySelector('.program-item-sheet');
    if (!sheet) return;
    if (sheet.open) sheet.close();
    const detail = row.querySelector('.program-detail-toggle');
    const titleField = row.querySelector('.program-title-field');
    const times = row.querySelector('.activity-program-times');
    const extra = row.querySelector('.activity-program-extra');
    row.insertBefore(times, detail);
    row.insertBefore(titleField, detail);
    row.insertBefore(extra, sheet);
    setRowOpen(row, false);
    const opener = programSheetFocus.get(sheet);
    programSheetFocus.delete(sheet);
    if (restoreFocus && opener?.isConnected) opener.focus();
  }
  function refreshProgramOrderButtons(row) {
    const rows = [...row.closest('.activity-program-day-rows').children];
    const index = rows.indexOf(row);
    const time = row.querySelector('input[name^="program-time-"]').value;
    const previous = rows[index - 1]?.querySelector('input[name^="program-time-"]').value;
    const next = rows[index + 1]?.querySelector('input[name^="program-time-"]').value;
    row.querySelector('.program-move-up').disabled = index === 0 || time === previous;
    row.querySelector('.program-move-down').disabled = index === rows.length - 1 || time === next;
  }
  function moveProgramMoment(row, direction) {
    const rows = [...row.closest('.activity-program-day-rows').children];
    const index = rows.indexOf(row), adjacent = rows[index + direction];
    if (!adjacent) return;
    const time = row.querySelector('input[name^="program-time-"]');
    const adjacentTime = adjacent.querySelector('input[name^="program-time-"]');
    if (time.value === adjacentTime.value) return;
    [time.value, adjacentTime.value] = [adjacentTime.value, time.value];
    for (const input of [time, adjacentTime]) {
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    sortProgramDay(row.closest('.activity-program-day'));
    updateProgramTimeline();
    refreshProgramOrderButtons(row);
    const nextControl = row.querySelector(direction < 0 ? '.program-move-down' : '.program-move-up');
    (nextControl.disabled ? row.querySelector('.program-sheet-done') : nextControl).focus();
  }
  function updateProgramSummary(row) {
    const value = name => row.querySelector(`[name^="program-${name}-"]`).value;
    const time = value('time'), end = momentEndLabel(row), place = value('place');
    const timeText = [time, end].filter(Boolean).join('–');
    const olympiad = row.querySelector('[data-olympiad-toggle]')?.checked;
    row.querySelector('.program-row-summary').replaceChildren(
      ...(timeText ? [node('strong', timeText)] : []),
      node('span', value('title') || 'Nuovo momento'),
      ...(place ? [node('small', place)] : []),
      ...(olympiad ? [node('small', 'Classifica Olimpiadi')] : []));
  }
  function momentEnd(row) {
    const date = row.querySelector('input[name^="program-date-"]').value;
    const time = row.querySelector('input[name^="program-time-"]').value;
    if (!date || !time) return null;
    const moments = [...$('event-program').querySelectorAll('.activity-program-item')]
      .map(item => ({ row: item, date: item.querySelector('input[name^="program-date-"]').value,
        time: item.querySelector('input[name^="program-time-"]').value }))
      .filter(item => item.date && item.time)
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    const next = moments[moments.findIndex(item => item.row === row) + 1];
    if (next) return { date: next.date, time: next.time };
    return isMeetingEvent() && date === eventForm.elements.date.value
      ? { date, time: eventForm.elements.endTime.value } : null;
  }
  function momentEndTime(row) {
    return momentEnd(row)?.time || '';
  }
  function momentEndLabel(row) {
    const end = momentEnd(row);
    if (!end?.time) return '';
    return end.date === row.querySelector('input[name^="program-date-"]').value
      ? end.time : `${end.time} · ${dateShort(end.date)}`;
  }
  function refreshDaySelects() {
    const dates = [...$('event-program').children].map(group => group.dataset.date);
    for (const select of $('event-program').querySelectorAll('.program-day-select')) {
      const current = select.closest('.activity-program-item').querySelector('input[name^="program-date-"]').value;
      options(select, dates.map(date => [date, dateShort(date)]));
      select.value = current;
    }
  }
  function prepareProgramDays() {
    const start = eventForm.elements.date.value, end = eventForm.elements.endDate.value;
    if (!start || !end || end < start) return;
    const day = new Date(start + 'T12:00:00Z'), last = new Date(end + 'T12:00:00Z');
    let count = 0;
    while (day <= last && count++ < 366) {
      programDay(day.toISOString().slice(0, 10));
      day.setUTCDate(day.getUTCDate() + 1);
    }
    if (day <= last) programDay(end);
    for (const row of $('event-program').querySelectorAll('.activity-program-item')) {
      const date = row.querySelector('input[name^="program-date-"]').value;
      if (date) programDay(date).querySelector('.activity-program-day-rows').append(row);
    }
    for (const group of $('event-program').children) {
      group.querySelector('summary').textContent = dateShort(group.dataset.date);
      sortProgramDay(group);
    }
    for (const group of [...$('event-program').children])
      if ((group.dataset.date < start || group.dataset.date > end) && !group.querySelector('.activity-program-item')) group.remove();
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    const groups = [...$('event-program').children];
    if (!groups.some(group => group.open))
      (groups.find(group => group.dataset.date === today) || groups.at(-1))?.setAttribute('open', '');
    refreshDaySelects();
    renderDayTabs();
  }
  function appendProgram(item = {}, isNew = false) {
    const row = node('fieldset', undefined, 'activity-program-item');
    const index = ++programIndex;
    const label = (name, control) => { const wrapper = node('label'); wrapper.append(node('span', name, 'program-label'), control); return wrapper; };
    const activeDay = [...$('event-program').children].findLast(group => group.open);
    const day = node('input'); day.type = 'hidden';
    day.value = isMeetingEvent() ? eventForm.elements.date.value :
      item.date || activeDay?.dataset.date || eventForm.elements.endDate.value || eventForm.elements.date.value;
    day.name = `program-date-${index}`;
    const time = node('input'); time24(time, item.time);
    time.name = `program-time-${index}`;
    const title = node('input'); title.type = 'text'; title.maxLength = 200; title.required = true; title.value = item.title || '';
    title.name = `program-title-${index}`;
    title.placeholder = 'es. Lancio o gioco uno';
    const place = node('input'); place.type = 'text'; place.maxLength = 200;
    place.value = activityPlaceChanged || !Object.hasOwn(item, 'place') ? $('event-place').value : item.place || '';
    place.name = `program-place-${index}`;
    const description = node('textarea'); description.rows = 2; description.maxLength = 2000;
    description.name = `program-description-${index}`;
    description.value = item.description || ''; description.placeholder = 'Descrivi cosa fare';
    const note = node('textarea'); note.rows = 2; note.maxLength = 1000;
    note.name = `program-material-note-${index}`;
    note.value = item.materialNote || (typeof item.materials === 'string' ? item.materials : '');
    if (typeof item.materials === 'string') row.dataset.legacyMaterials = item.materials;
    note.placeholder = 'Nota materiali esistente';
    note.dataset.legacyMaterialNote = '';
    const materialList = node('div', undefined, 'program-materials');
    for (const material of Array.isArray(item.materials) ? item.materials : []) appendProgramMaterial(materialList, material);
    const addMaterial = button('+ Materiale', () => {
      const row = appendProgramMaterial(materialList);
      row.querySelector('[data-material-name]').focus();
    });
    const extra = node('div', undefined, 'activity-program-extra');
    const daySelect = node('select', undefined, 'program-day-select');
    const dayField = label('Giorno', daySelect);
    dayField.className = 'program-day-field';
    dayField.hidden = isMeetingEvent();
    daySelect.disabled = isMeetingEvent();
    daySelect.addEventListener('change', () => {
      day.value = daySelect.value;
      programDay(day.value).querySelector('.activity-program-day-rows').append(row);
      sortProgramDay(programDay(day.value));
      selectProgramDay(day.value);
      updateProgramTimeline();
      daySelect.focus();
    });
    const placeField = label('Luogo', place);
    placeField.className = 'program-place-field';
    const noteDetails = node('details', undefined, 'program-material-note');
    noteDetails.open = !!note.value.trim();
    noteDetails.append(node('summary', 'Nota materiali'), label('Nota aggiuntiva', note));
    const descriptionColumn = node('div', undefined, 'program-description-column');
    descriptionColumn.append(label('Cosa si fa', description));
    const materialsColumn = node('div', undefined, 'program-materials-column');
    materialsColumn.append(node('h4', 'Materiali'), materialList, addMaterial);
    const content = node('div', undefined, 'program-extra-content');
    content.append(descriptionColumn, materialsColumn);
    const orderControls = node('div', undefined, 'program-sheet-order');
    const moveUp = button('↑', () => moveProgramMoment(row, -1));
    moveUp.classList.add('program-move-up');
    const moveDown = button('↓', () => moveProgramMoment(row, 1));
    moveDown.classList.add('program-move-down');
    for (const [control, text] of [[moveUp, 'Sposta su'], [moveDown, 'Sposta giù']]) {
      control.setAttribute('aria-label', text);
      control.title = text;
    }
    orderControls.append(node('span', 'Ordine', 'program-sheet-order-label'), moveUp, moveDown);
    let olympiadPanel;
    if (branch() === 'E/G') {
      olympiadPanel = node('fieldset', undefined, 'program-olympiad');
      const savedScores = new Map((item.olympiad?.scores || []).map(score => [score.unit, score.points]));
      const units = [...new Set([
        ...roster().map(member => member.unit),
        ...savedScores.keys(),
      ].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
      const toggle = node('input');
      toggle.type = 'checkbox';
      toggle.checked = !!item.olympiad;
      toggle.dataset.olympiadToggle = '';
      toggle.setAttribute('role', 'switch');
      const toggleLabel = node('label', undefined, 'program-olympiad-toggle');
      const toggleText = node('span', undefined, 'program-olympiad-text');
      toggleText.append(node('strong', 'Vale per le Olimpiadi'),
        node('small', 'Punti per ogni squadriglia'));
      toggleLabel.append(toggleText, toggle);
      const scores = node('div', undefined, 'program-olympiad-scores');
      for (const unit of units) {
        const points = node('input');
        points.type = 'number';
        points.min = '0';
        points.max = '1000000';
        points.step = '1';
        points.inputMode = 'numeric';
        points.value = savedScores.has(unit) ? String(savedScores.get(unit)) : '';
        points.dataset.olympiadUnit = unit;
        const scoreLabel = node('label', undefined, 'program-olympiad-score');
        points.placeholder = '0';
        points.setAttribute('aria-label', 'Punti ' + unit);
        scoreLabel.append(node('span', unit), points);
        scores.append(scoreLabel);
      }
      if (!units.length) scores.append(node('p', 'Assegna prima i soci alle squadriglie.', 'members-note'));
      olympiadPanel.append(node('legend', 'Classifica del gioco'), toggleLabel, scores);
      scores.hidden = !toggle.checked;
      toggle.addEventListener('change', () => {
        scores.hidden = !toggle.checked;
        if (toggle.checked) scores.querySelector('input')?.focus();
        updateProgramSummary(row);
      });
    }
    const remove = button('Elimina momento', () => {
      if (!confirm('Rimuovere questo momento?')) return;
      const rows = row.closest('.activity-program-day-rows');
      const fallback = row.nextElementSibling || row.previousElementSibling;
      closeProgramSheet(row, false);
      row.remove();
      renderDayTabs(); renderMaterialsSummary(); updateProgramTimeline();
      (fallback?.querySelector('.program-row-summary') || rows.closest('.activity-program-day')
        .querySelector('.activity-program-day-add'))?.focus();
    });
    remove.classList.add('program-remove-moment');
    extra.append(dayField, placeField, content, noteDetails,
      ...(olympiadPanel ? [olympiadPanel] : []), orderControls, remove);
    const legacyPlace = node('p', place.value ? 'Luogo: ' + place.value : 'Luogo non indicato', 'program-legacy-place members-note');
    legacyPlace.hidden = !$('event-place-note').dataset.mixed;
    const times = node('div', undefined, 'activity-program-times');
    times.append(label('Inizio', time));
    const toggle = () => setRowOpen(row, row.dataset.open !== 'true');
    const summary = button('', () => openProgramSheet(row)); summary.className = 'program-row-summary'; summary.dataset.rowToggle = '';
    summary.setAttribute('aria-haspopup', 'dialog');
    const detail = button('Dettagli', toggle); detail.classList.add('program-detail-toggle'); detail.dataset.rowToggle = '';
    for (const control of [summary, detail]) control.setAttribute('aria-expanded', 'false');
    const now = node('span', 'In corso', 'program-now'); now.hidden = true;
    const titleField = label('Momento', title);
    titleField.classList.add('program-title-field');
    row.append(day, summary, times, titleField, detail, now, legacyPlace, extra);
    const sheet = node('dialog', undefined, 'program-item-sheet');
    sheet.id = `program-item-sheet-${index}`;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', `Modifica momento: ${title.value || 'Nuovo momento'}`);
    summary.setAttribute('aria-controls', sheet.id);
    const sheetHeading = node('h3', title.value || 'Nuovo momento', 'program-item-sheet-heading');
    const sheetHeader = node('div', undefined, 'program-item-sheet-header');
    const sheetClose = button('×', () => closeProgramSheet(row));
    sheetClose.classList.add('program-sheet-close');
    sheetClose.setAttribute('aria-label', 'Chiudi');
    sheetHeader.append(sheetHeading, sheetClose);
    const sheetContent = node('div', undefined, 'program-item-sheet-content');
    const sheetActions = node('div', undefined, 'program-item-sheet-actions');
    const done = button('Fatto', () => closeProgramSheet(row));
    done.classList.add('program-sheet-done');
    sheetActions.append(done);
    sheet.append(sheetHeader, sheetContent, sheetActions);
    row.append(sheet);
    sheet.addEventListener('cancel', event => {
      event.preventDefault();
      closeProgramSheet(row);
    });
    sheet.addEventListener('click', event => {
      if (event.target === sheet) closeProgramSheet(row);
    });
    title.addEventListener('input', () => {
      const value = title.value.trim() || 'Nuovo momento';
      sheetHeading.textContent = value;
      sheet.setAttribute('aria-label', `Modifica momento: ${value}`);
    });
    time.addEventListener('change', () => {
      checkMeetingTime();
      sortProgramDay(row.closest('.activity-program-day'));
      updateProgramTimeline();
      refreshProgramOrderButtons(row);
    });
    programDay(day.value).querySelector('.activity-program-day-rows').append(row);
    sortProgramDay(programDay(day.value));
    updateProgramSummary(row);
    checkMeetingTime();
    refreshDaySelects();
    if (isNew) { setRowOpen(row, true); renderDayTabs(); }
    updateProgramTimeline();
    refreshProgramOrderButtons(row);
    return row;
  }
  function appendProgramMaterial(container, item = {}) {
    const row = node('div', undefined, 'program-material-row');
    const name = node('input'); name.type = 'text'; name.required = true; name.maxLength = 200;
    name.value = item.title || ''; name.placeholder = 'Materiale'; name.setAttribute('list', 'material-suggestions');
    name.dataset.materialName = '';
    const quantity = node('input'); quantity.type = 'number'; quantity.min = '0'; quantity.max = '1000000'; quantity.step = 'any';
    quantity.inputMode = 'decimal'; quantity.value = item.quantity ?? ''; quantity.placeholder = 'Q.tà';
    quantity.dataset.materialQuantity = '';
    const unit = node('input'); unit.type = 'text'; unit.maxLength = 32; unit.value = item.unit || '';
    unit.placeholder = 'Unità'; unit.dataset.materialUnit = ''; unit.setAttribute('list', 'material-unit-suggestions');
    const remove = button('×', () => { row.remove(); renderMaterialsSummary(); });
    remove.setAttribute('aria-label', 'Rimuovi materiale del momento');
    name.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); quantity.focus(); }
    });
    const field = (text, control) => {
      const label = node('label'); label.append(node('span', text, 'program-material-label'), control); return label;
    };
    quantity.setAttribute('aria-label', 'Quantità');
    row.append(field('Nome', name), field('Q.tà', quantity), field('Unità', unit), remove); container.append(row);
    return row;
  }
  function sortProgramDay(group) {
    if (!group) return;
    const rows = [...group.querySelector('.activity-program-day-rows').children];
    rows.sort((a, b) => {
      const first = a.querySelector('input[name^="program-time-"]').value || '99:99';
      const second = b.querySelector('input[name^="program-time-"]').value || '99:99';
      return first.localeCompare(second) ||
        a.querySelector('input[name^="program-title-"]').value.localeCompare(
          b.querySelector('input[name^="program-title-"]').value, 'it');
    }).forEach(row => group.querySelector('.activity-program-day-rows').append(row));
    for (const row of group.querySelectorAll('.activity-program-item')) updateProgramSummary(row);
  }
  function readProgram() {
    return [...$('event-program').querySelectorAll('.activity-program-item')].map(row => {
      const field = name => row.querySelector(`[name^="program-${name}-"]`).value;
      const note = field('material-note');
      const materials = row.dataset.legacyMaterials !== undefined ? row.dataset.legacyMaterials :
        [...row.querySelectorAll('.program-material-row')].map(material => ({
          title: material.querySelector('[data-material-name]').value,
          quantity: material.querySelector('[data-material-quantity]').value === '' ? null :
            Number(material.querySelector('[data-material-quantity]').value),
          unit: material.querySelector('[data-material-unit]').value,
        }));
      const olympiadToggle = row.querySelector('[data-olympiad-toggle]');
      const olympiad = olympiadToggle?.checked ? {
        scores: [...row.querySelectorAll('[data-olympiad-unit]')]
          .filter(input => input.value !== '')
          .map(input => ({ unit: input.dataset.olympiadUnit, points: Number(input.value) })),
      } : null;
      return { date: field('date'), time: field('time'), title: field('title'),
        place: field('place'), description: field('description'),
        materials, materialNote: row.dataset.legacyMaterials !== undefined && note === row.dataset.legacyMaterials ? '' : note,
        ...(olympiad ? { olympiad } : {}) };
    });
  }
  function materialSummarySources(item) {
    const sources = [];
    const program = readProgram();
    const programMaterials = program.flatMap(moment => Array.isArray(moment.materials) ? moment.materials : []);
    let activityIndex = 0;
    for (const [key, material] of materialOptions) {
      const optionOnly = material.quantity === undefined &&
        programMaterials.some(value => materialKey(value.title || '', value.unit || '') ===
          materialKey(material.title || '', material.unit || ''));
      if (!optionOnly && materialKey(material.title || '', material.unit || '') === item.key)
        sources.push({ type: 'activity', id: `activity-${activityIndex}`, key, material });
      activityIndex++;
    }
    for (const material of editingEvent?.shopping || [])
      if (materialKey(String(material.title || ''), String(material.unit || '')) === item.key) sources.push(null);
    for (const [momentIndex, moment] of [...$('event-program').querySelectorAll('.activity-program-item')].entries()) {
      const legacy = moment.dataset.legacyMaterials;
      if (legacy !== undefined) {
        if (legacy.trim() && materialKey(legacy, '') === item.key) sources.push(null);
      } else {
        for (const [materialIndex, row] of [...moment.querySelectorAll('.program-material-row')].entries()) {
          const name = row.querySelector('[data-material-name]').value;
          const unit = row.querySelector('[data-material-unit]').value;
          if (name.trim() && materialKey(name, unit) === item.key)
            sources.push({ type: 'program', id: `program-${momentIndex}-${materialIndex}`,
              titleInput: row.querySelector('[data-material-name]'),
              quantityInput: row.querySelector('[data-material-quantity]'),
              unitInput: row.querySelector('[data-material-unit]') });
        }
      }
      const note = moment.querySelector('[data-legacy-material-note]').value.trim();
      if (note && note !== legacy && materialKey(note, '') === item.key) sources.push(null);
    }
    return sources;
  }
  function mobileMaterialQuantity(item) {
    const details = item.details.filter(detail => !detail.note);
    if (!details.length || details.some(detail => detail.quantity === null)) return null;
    const quantities = details.map(detail => detail.quantity);
    return item.reused ? Math.max(...quantities) : quantities.reduce((sum, value) => sum + value, 0);
  }
  function formatMaterialQuantity(quantity, unit) {
    return `${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(quantity)}${unit ? ' ' + unit : ''}`;
  }
  function focusMobileMaterialControl(sourceId, controlName, action) {
    const controls = [...$('event-materials-mobile').querySelectorAll('[data-material-source]')];
    controls.find(control => control.dataset.materialSource === sourceId &&
      control.dataset.materialControl === controlName &&
      (action === undefined || control.dataset.materialAction === action))?.focus();
  }
  function changeMobileMaterialQuantity(source, direction) {
    const raw = source.type === 'program' ? source.quantityInput.value : source.material.quantity;
    const current = raw === '' || raw === null || raw === undefined ? null : Number(raw);
    const quantity = current === null ? direction > 0 ? 1 : 0 :
      Math.max(0, Math.min(1000000, current + direction));
    if (source.type === 'program') {
      source.quantityInput.value = String(quantity);
      source.quantityInput.dispatchEvent(new Event('input', { bubbles: true }));
      source.quantityInput.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      materialOptions.set(source.key, { ...source.material, quantity });
      renderMaterialsSummary();
    }
    focusMobileMaterialControl(source.id, 'quantity', direction > 0 ? 'increase' : 'decrease');
  }
  function changeMobileMaterialUnit(source, value) {
    const previousKey = materialKey(source.titleInput.value, source.unitInput.value);
    const previousOption = materialOptions.get(previousKey);
    source.unitInput.value = value;
    source.unitInput.dispatchEvent(new Event('input', { bubbles: true }));
    source.unitInput.dispatchEvent(new Event('change', { bubbles: true }));
    const nextKey = materialKey(source.titleInput.value, value);
    if (previousKey !== nextKey && previousOption && previousOption.quantity === undefined &&
        !readProgram().some(moment => Array.isArray(moment.materials) &&
          moment.materials.some(material => materialKey(material.title, material.unit || '') === previousKey))) {
      materialOptions.delete(previousKey);
      const existing = materialOptions.get(nextKey);
      materialOptions.set(nextKey, { ...previousOption, ...existing, title: source.titleInput.value, unit: value });
      renderMaterialsSummary();
    }
    focusMobileMaterialControl(source.id, 'unit');
  }
  function renderMobileMaterialSummary(items, visible) {
    const list = $('event-materials-mobile');
    list.replaceChildren(...visible.map(item => {
      const row = node('li', undefined, 'event-material-summary-row event-material-mobile-card');
      row.dataset.materialTitle = item.title;
      const sources = materialSummarySources(item);
      const heading = node('div', undefined, 'event-material-mobile-heading');
      heading.append(node('strong', item.title));
      const statusText = item.done ? 'Pronto' : item.shopping ? 'Da comprare' : 'Da preparare';
      const status = button(statusText, () => {
        setMaterialOption(item, { done: !item.done });
        renderMaterialsSummary();
        [...list.querySelectorAll('[data-material-ready]')].find(control =>
          control.dataset.materialReady === item.key)?.focus();
      });
      status.classList.add('event-material-status');
      status.dataset.materialReady = item.key;
      status.setAttribute('aria-pressed', String(item.done));
      status.setAttribute('aria-label', item.done ? `Segna ${item.title} come non pronto` : `Segna ${item.title} pronto`);
      heading.append(status);
      const total = mobileMaterialQuantity(item);
      row.append(heading);
      if (item.details.some(detail => !detail.note)) {
        const summary = node('div', undefined, 'event-material-mobile-total');
        summary.append(node('strong', total === null ? 'Quantità da definire' : formatMaterialQuantity(total, item.unit),
          total === null ? 'event-material-quantity-missing' : ''));
        row.append(summary);
      }

      const details = node('div', undefined, 'event-material-mobile-details');
      item.details.forEach((detail, index) => {
        const source = sources[index];
        if (detail.note) {
          const note = node('p', undefined, 'event-material-legacy-note');
          note.textContent = `${detail.moment === 'Attività' ? '' : detail.moment + ' · '}Nota: ${detail.note}`;
          details.append(note);
          return;
        }
        const detailRow = node('div', undefined, source ? 'event-material-source' : 'event-material-detail');
        const description = node('div', undefined, 'event-material-source-description');
        if (detail.moment !== 'Attività') description.append(node('strong', detail.moment));
        if (!source) description.append(node('span', detail.quantity === null ? 'Quantità da definire' :
          formatMaterialQuantity(detail.quantity, detail.unit),
        detail.quantity === null ? 'event-material-quantity-missing' : ''));
        if (description.childElementCount) detailRow.append(description);
        if (source) {
          const controls = node('div', undefined, 'event-material-source-controls');
          if (source.type === 'program') {
            const currentUnit = source.unitInput.value;
            const commonUnits = ['pezzi', 'fogli', 'kg', 'g', 'l', 'ml', 'm', 'cm', 'rotoli', 'kit'];
            const units = currentUnit
              ? [currentUnit, ...commonUnits.filter(unit => unit.toLocaleLowerCase('it') !== currentUnit.toLocaleLowerCase('it'))]
              : ['', ...commonUnits];
            const unit = node('select');
            options(unit, units.map(value => [value, value || 'Senza unità']));
            unit.value = currentUnit;
            unit.setAttribute('aria-label', `Unità di ${item.title}${detail.moment === 'Attività' ? '' : ` · ${detail.moment}`}`);
            unit.dataset.materialSource = source.id;
            unit.dataset.materialControl = 'unit';
            unit.onchange = () => changeMobileMaterialUnit(source, unit.value);
            controls.append(unit);
          }
          const quantity = detail.quantity;
          const stepper = node('div', undefined, 'event-material-stepper');
          const decrease = button('−', () => changeMobileMaterialQuantity(source, -1));
          decrease.disabled = quantity === null || quantity <= 0;
          decrease.dataset.materialSource = source.id;
          decrease.dataset.materialControl = 'quantity';
          decrease.dataset.materialAction = 'decrease';
          decrease.setAttribute('aria-label', `Diminuisci ${item.title}${detail.moment === 'Attività' ? '' : ` · ${detail.moment}`}`);
          const output = node('output', quantity === null ? '—' : formatMaterialQuantity(quantity, detail.unit));
          output.setAttribute('aria-label', `Quantità ${item.title}`);
          const increase = button('+', () => changeMobileMaterialQuantity(source, 1));
          increase.disabled = quantity !== null && quantity >= 1000000;
          increase.dataset.materialSource = source.id;
          increase.dataset.materialControl = 'quantity';
          increase.dataset.materialAction = 'increase';
          increase.setAttribute('aria-label', `Aumenta ${item.title}${detail.moment === 'Attività' ? '' : ` · ${detail.moment}`}`);
          stepper.append(decrease, output, increase);
          controls.append(stepper);
          detailRow.append(controls);
        }
        details.append(detailRow);
      });
      row.append(details);

      const controls = node('div', undefined, 'event-material-mobile-actions');
      const shopping = button(item.shopping ? 'Non da comprare' : 'Segna da comprare', () => {
        setMaterialOption(item, { shopping: !item.shopping });
        renderMaterialsSummary();
        [...list.querySelectorAll('[data-material-shopping]')].find(control =>
          control.dataset.materialShopping === item.key)?.focus();
      });
      shopping.dataset.materialShopping = item.key;
      shopping.setAttribute('aria-pressed', String(item.shopping));
      controls.append(shopping);
      const reusedLabel = node('label', 'Totale necessario', 'material-reused');
      const reused = node('select');
      options(reused, [['true', 'Riutilizzo gli stessi · massimo tra i momenti'],
        ['false', 'Occorrono per ogni momento · somma']]);
      reused.value = String(item.reused);
      reused.setAttribute('aria-label', `Totale necessario: ${item.title}`);
      reused.dataset.materialReuse = item.key;
      reused.onchange = () => {
        setMaterialOption(item, { reused: reused.value === 'true' });
        renderMaterialsSummary();
        [...list.querySelectorAll('[data-material-reuse]')].find(control =>
          control.dataset.materialReuse === item.key)?.focus();
      };
      reusedLabel.append(reused);
      if (item.details.filter(detail => !detail.note).length > 1) controls.append(reusedLabel);
      row.append(controls);
      return row;
    }));
  }
  function renderMaterialsSummary() {
    const items = AM.materialSummary(readProgram(), [...materialOptions.values()], editingEvent?.shopping || []);
    const list = $('event-materials');
    const suggestions = new Map(items.map(item => [item.title.toLocaleLowerCase('it'), item.title]));
    $('material-suggestions').replaceChildren(...[...suggestions.values()].map(title => {
      const option = node('option'); option.value = title; return option;
    }));
    for (const [id, list] of [['shopping', items.filter(item => item.shopping)], ['prepare', items.filter(item => !item.shopping)]]) {
      $('event-' + id).hidden = !list.length;
      $('event-' + id + '-list').replaceChildren(...list.map(item => {
        const quantity = item.quantity === null ? '?' :
          new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(item.quantity) + (item.unit ? ' ' + item.unit : '');
        const row = node('li');
        row.append(node('span', item.title), node('b', quantity));
        return row;
      }));
    }
    const visible = items.filter(item => materialFilter === 'all' ||
      materialFilter === 'shopping' && item.shopping || materialFilter === 'prepare' && !item.shopping);
    list.replaceChildren(...visible.map(item => {
      const row = node('li', undefined, 'event-material-summary-row');
      const details = item.details.map(detail => {
        const quantity = detail.quantity === null ? 'quantità da definire' :
          `${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(detail.quantity)}${detail.unit ? ' ' + detail.unit : ''}`;
        return `${detail.moment}: ${detail.note ? 'nota · ' + detail.note : quantity}`;
      });
      const total = item.quantity === null ? 'quantità da definire' :
        `${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(item.quantity)}${item.unit ? ' ' + item.unit : ''}`;
      row.append(node('strong', `${item.title} — ${total}`),
        node('small', details.join(' · '), 'event-material-summary-detail'));
      const controls = node('div', undefined, 'event-material-summary-controls');
      const ready = button(item.done ? 'Pronto' : 'Segna pronto', () => {
        setMaterialOption(item, { done: !item.done });
        renderMaterialsSummary();
        [...list.querySelectorAll('[data-material-ready]')].find(button => button.dataset.materialReady === item.key)?.focus();
      });
      ready.dataset.materialReady = item.key;
      const shopping = button(item.shopping ? 'Da comprare' : 'Da preparare', () => {
        setMaterialOption(item, { shopping: !item.shopping });
        renderMaterialsSummary();
        [...list.querySelectorAll('[data-material-shopping]')].find(button => button.dataset.materialShopping === item.key)?.focus();
      });
      shopping.dataset.materialShopping = item.key;
      const reusedLabel = node('label', 'Totale necessario', 'material-reused');
      const reused = node('select');
      options(reused, [['true', 'Riutilizzo gli stessi · massimo tra i momenti'],
        ['false', 'Occorrono per ogni momento · somma']]);
      reused.value = String(item.reused);
      reused.setAttribute('aria-label', `Totale necessario: ${item.title}`);
      reused.dataset.materialReuse = item.key;
      reused.onchange = () => {
        setMaterialOption(item, { reused: reused.value === 'true' }); renderMaterialsSummary();
        [...list.querySelectorAll('[data-material-reuse]')].find(control => control.dataset.materialReuse === item.key)?.focus();
      };
      reusedLabel.append(reused);
      controls.append(ready, shopping, reusedLabel); row.append(controls); return row;
    }));
    renderMobileMaterialSummary(items, visible);
    const missingQuantities = items.reduce((count, item) =>
      count + item.details.filter(detail => detail.quantity === null && !detail.note).length, 0);
    const warning = $('event-material-warning');
    warning.hidden = missingQuantities === 0;
    warning.textContent = missingQuantities === 1
      ? '1 voce senza quantità. Completa la quantità dove manca.'
      : `${missingQuantities} voci senza quantità. Completa le quantità dove mancano.`;
    $('event-materials-section').querySelector(':scope > summary').textContent =
      items.length ? `Materiali · ${items.length}` : 'Materiali';
    $('event-materials-empty').hidden = visible.length > 0;
    $('event-materials-empty').textContent = items.length
      ? 'Nessun materiale in questa vista.' : 'Nessun materiale nel programma.';
  }
  function setMaterialOption(item, changes) {
    const key = materialKey(item.title, item.unit);
    const current = materialOptions.get(key) || { title: item.title, unit: item.unit, reused: true, done: false, shopping: false };
    materialOptions.set(key, { ...current, ...changes });
  }
  function addActivityMaterial() {
    const name = $('activity-material-name'), title = name.value.trim().replace(/\s+/g, ' ');
    if (!title) { name.focus(); return; }
    const quantityInput = $('activity-material-quantity');
    if (!quantityInput.checkValidity()) { quantityInput.reportValidity(); quantityInput.focus(); return; }
    const quantity = quantityInput.value;
    const unit = $('activity-material-unit').value.trim().replace(/\s+/g, ' ');
    const key = materialKey(title, unit);
    materialOptions.set(key, { ...(materialOptions.get(key) || {}), title, unit,
      quantity: quantity === '' ? null : Number(quantity),
      reused: $('activity-material-reused').value === 'true',
      shopping: $('activity-material-shopping').checked, done: false });
    name.value = $('activity-material-quantity').value = $('activity-material-unit').value = '';
    $('activity-material-reused').value = 'true';
    $('activity-material-shopping').checked = false;
    renderMaterialsSummary(); name.focus();
  }
  function renderTournamentControls(persons, item) {
    const prior = new Map((item?.tournament?.members || []).map(person => [person.personId, person]));
    const groups = new Map();
    for (const person of orderUnitMembers(persons)) {
      const unit = person.unit || 'Senza sestiglia';
      if (!groups.has(unit)) groups.set(unit, []);
      groups.get(unit).push(person);
    }
    const presentationScores = new Map((item?.tournament?.presentations || []).map(value => [value.unit, value.score]));
    const presentationInput = unit => {
      const score = node('input'); score.type = 'number'; score.min = '0'; score.max = '5'; score.step = '1';
      score.name = 'presentation-' + unit;
      score.inputMode = 'numeric'; score.placeholder = '0–5'; score.dataset.presentation = '';
      score.setAttribute('aria-label', 'Punteggio della presentazione per la sestiglia ' + unit);
      if (presentationScores.has(unit) && presentationScores.get(unit) !== null)
        score.value = String(presentationScores.get(unit));
      return score;
    };
    const table = node('table', undefined, 'tournament-judging-table');
    const head = node('thead'), header = node('tr');
    for (const text of ['Componente', 'Puntualità', ...tournamentFields.map(([, label]) => label)]) {
      const cell = node('th', text); cell.scope = 'col'; header.append(cell);
    }
    head.append(header); table.append(head);
    for (const [unit, group] of [...groups].sort(([a], [b]) => a.localeCompare(b, 'it'))) {
      const body = node('tbody'), groupRow = node('tr', undefined, 'tournament-group-row'), groupCell = node('th', unit);
      body.dataset.unit = unit;
      groupRow.dataset.unit = unit; groupCell.scope = 'rowgroup';
      const presentationCell = node('td'); presentationCell.colSpan = 1 + tournamentFields.length;
      const presentation = node('label', undefined, 'tournament-presentation');
      presentation.append(node('span', 'Presentazione'), presentationInput(unit)); presentationCell.append(presentation);
      groupRow.append(groupCell, presentationCell); body.append(groupRow);
      const records = group.map(person => {
        const row = node('tr', undefined, 'tournament-person');
        row.dataset.personId = person.personId; row.dataset.unit = person.unit || '';
        const record = prior.get(person.personId) || {};
        const title = node('th'); title.scope = 'row';
        title.append(memberLink(person), node('small', '', 'tournament-presence-state')); row.append(title);
        const punctualCell = node('td');
        punctualCell.dataset.label = 'Puntualità';
        const punctual = node('select'); punctual.dataset.tournamentField = 'punctuality';
        punctual.name = `tournament-punctuality-${person.personId}`;
        punctual.setAttribute('aria-label', person.name + ' · Puntualità');
        options(punctual, [['', '—'], ['true', 'Puntuale'], ['false', 'In ritardo']]);
        if (typeof record.punctuality === 'boolean') punctual.value = String(record.punctuality);
        punctualCell.append(punctual); row.append(punctualCell);
        for (const [key, labelText] of tournamentFields) {
          const cell = node('td');
          cell.dataset.label = labelText;
          const score = node(key === 'huntNotebook' ? 'select' : 'input');
          if (key === 'huntNotebook') options(score, [['', 'Da indicare'], ['5', 'Portato'], ['0', 'Non portato']]);
          else { score.type = 'number'; score.min = '0'; score.max = '5'; score.step = '1'; }
          score.name = `tournament-${key}-${person.personId}`;
          if (key !== 'huntNotebook') { score.inputMode = 'numeric'; score.placeholder = '0–5'; }
          score.dataset.tournamentField = key;
          score.setAttribute('aria-label', person.name + ' · ' + labelText);
          score.value = Number.isInteger(record[key]) ? String(record[key]) : '';
          cell.append(score); row.append(cell);
        }
        return row;
      });
      body.append(...records); table.append(body);
    }
    $('tournament-members').replaceChildren(table);
    const previousMobile = $('tournament-mobile');
    if (previousMobile) previousMobile.remove();
    const mobile = node('div', undefined, 'tournament-mobile');
    mobile.id = 'tournament-mobile';
    const summary = node('p', undefined, 'members-note tournament-mobile-summary');
    summary.setAttribute('role', 'status');
    const unitTabs = node('div', undefined, 'tournament-mobile-units');
    unitTabs.setAttribute('role', 'group');
    unitTabs.setAttribute('aria-label', 'Scegli la sestiglia');
    const presentationCard = node('section', undefined, 'tournament-mobile-presentation');
    presentationCard.append(node('h4', 'Presentazione della sestiglia'));
    const presentationScale = node('div', undefined, 'tournament-mobile-scale');
    presentationCard.append(presentationScale);
    const memberCards = node('div', undefined, 'tournament-mobile-members');
    const sheet = node('dialog', undefined, 'tournament-score-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    mobile.append(summary, unitTabs, sheet);
    $('tournament-members').after(mobile);

    const units = [...table.querySelectorAll('tbody')].map(body => ({
      name: body.dataset.unit,
      body,
    }));
    let selectedUnit = units[0]?.name || '';
    let openUnit = '';
    let activeRow = null;
    let openerPersonId = '';
    const sourceField = (row, field) => row.querySelector(`[data-tournament-field="${field}"]`);
    const sourceRows = unit => units.find(item => item.name === unit)?.body.querySelectorAll('.tournament-person') || [];
    const setSourceValue = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const personName = row => row.querySelector('th[scope="row"] a')?.textContent || '';
    const scoreState = row => {
      const controls = [...row.querySelectorAll('[data-tournament-field]')];
      const completed = controls.filter(control => control.value !== '').length;
      const points = tournamentFields.reduce((sum, [field]) => sum + (Number(sourceField(row, field).value) || 0), 0);
      return { completed, points };
    };
    const refreshSheetPressed = () => {
      if (!activeRow) return;
      for (const control of sheet.querySelectorAll('[data-score-field]'))
        control.setAttribute('aria-pressed', String(sourceField(activeRow, control.dataset.scoreField).value === control.dataset.scoreValue));
      for (const control of sheet.querySelectorAll('[data-notebook-choice]'))
        control.setAttribute('aria-pressed',
          String(sourceField(activeRow, 'huntNotebook').value === control.dataset.notebookChoice));
      const punctuality = sourceField(activeRow, 'punctuality').value;
      for (const control of sheet.querySelectorAll('[data-punctuality]'))
        control.setAttribute('aria-pressed', String(punctuality === control.dataset.punctuality));
    };
    const renderMobile = focus => {
      const selected = units.find(unit => unit.name === selectedUnit) || units[0];
      const people = selected ? [...sourceRows(selected.name)] : [];
      presentationCard.style.setProperty('--unit-color', attendanceColors(selected?.name || '')[0]);
      const present = people.filter(row => !row.classList.contains('is-absent'));
      const complete = present.filter(row => scoreState(row).completed === 6).length;
      const missing = present.length - complete;
      const presentation = selected?.body.querySelector('[data-presentation]');
      const hasPresentation = !!presentation && presentation.value !== '';
      summary.textContent = openUnit && selected
        ? `Torneo · ${selected.name} · Presentazione ${hasPresentation ? 'fatta' : 'da fare'} · ${
          present.length ? missing ? `${missing} da valutare` : 'valutazioni complete' :
            people.length ? 'segna le presenze' : 'nessun socio'}`
        : units.length ? 'Seleziona una sestiglia per aprire i dettagli.' : 'Torneo · Nessuna sestiglia';
      unitTabs.hidden = units.length === 0;
      unitTabs.replaceChildren(...units.map(unit => {
        const tab = node('details', undefined, 'tournament-mobile-unit');
        tab.dataset.unit = unit.name;
        tab.style.setProperty('--unit-color', attendanceColors(unit.name)[0]);
        tab.open = unit.name === openUnit;
        tab.dataset.renderedOpen = String(tab.open);
        const heading = node('summary', undefined, 'tournament-mobile-unit-heading');
        const unitPeople = [...sourceRows(unit.name)];
        const unitPresent = unitPeople.filter(row => !row.classList.contains('is-absent'));
        const unitComplete = unitPresent.filter(row => scoreState(row).completed === 6).length;
        const unitMissing = unitPresent.length - unitComplete;
        const unitPresentation = unit.body.querySelector('[data-presentation]')?.value || '';
        const presentationStatus = node('span',
          unitPresentation !== '' ? 'Presentazione fatta' : 'Presentazione da fare',
          'tournament-mobile-unit-status');
        presentationStatus.dataset.state = unitPresentation !== '' ? 'done' : 'todo';
        const unitSummary = unitPeople.length === 0
          ? 'Nessuna persona assegnata'
          : unitPresent.length === 0
            ? `Presenti 0/${unitPeople.length} · segna le presenze`
            : unitMissing
              ? `Presenti ${unitPresent.length}/${unitPeople.length} · ${unitMissing} ${unitMissing === 1 ? 'valutazione mancante' : 'valutazioni mancanti'}`
              : `Presenti ${unitPresent.length}/${unitPeople.length} · valutazioni complete`;
        const label = node('span', unit.name, 'tournament-mobile-unit-name');
        const details = node('span', unitSummary, 'tournament-mobile-unit-summary');
        heading.append(label, presentationStatus, details);
        heading.setAttribute('aria-label', `${unit.name}. ${presentationStatus.textContent}. ${unitSummary}.`);
        tab.append(heading);
        const content = node('div', undefined, 'tournament-mobile-unit-details');
        if (tab.open) content.append(presentationCard, memberCards);
        tab.append(content);
        tab.addEventListener('toggle', () => {
          if (!tab.isConnected || tab.dataset.renderedOpen === String(tab.open)) return;
          tab.dataset.renderedOpen = String(tab.open);
          selectedUnit = unit.name;
          openUnit = tab.open ? unit.name : '';
          renderMobile({ type: 'unit', value: unit.name });
        });
        return tab;
      }));
      presentationScale.replaceChildren(...Array.from({ length: 6 }, (_, value) => {
        const option = button(String(value), () => {
          setSourceValue(presentation, String(value));
          renderMobile({ type: 'presentation', value: String(value) });
        });
        option.dataset.presentationValue = String(value);
        option.setAttribute('aria-label', `Presentazione della sestiglia ${selected?.name}: ${value}`);
        option.setAttribute('aria-pressed', String(presentation?.value === String(value)));
        return option;
      }));
      memberCards.replaceChildren(...people.map(row => {
        const name = personName(row);
        const { completed, points } = scoreState(row);
        if (row.classList.contains('is-absent')) {
          const card = node('article', undefined, 'tournament-mobile-person is-absent');
          const heading = node('div', undefined, 'tournament-mobile-person-heading');
          heading.append(node('strong', name), node('span', 'Non presente'));
          card.append(heading);
          const attendanceLink = button('Apri presenze', () => {
            setEventView('presenze');
            $('event-view-nav').querySelector('[data-event-view="presenze"]').focus();
          });
          attendanceLink.classList.add('tournament-mobile-attendance-link');
          card.append(attendanceLink);
          return card;
        }
        const state = completed === 6 ? 'Completo' : completed ? `${completed}/6` : 'Da valutare';
        const card = button('', () => openSheet(row));
        card.classList.add('tournament-mobile-person');
        card.dataset.personId = row.dataset.personId;
        card.setAttribute('aria-label', `${name}, ${state}, ${completed} di 6 criteri compilati, totale ${points} su 25 punti. Apri valutazione.`);
        const heading = node('span', undefined, 'tournament-mobile-person-heading');
        heading.append(node('strong', name), node('span', state));
        const progress = node('progress', undefined, 'tournament-mobile-progress');
        progress.max = 6;
        progress.value = completed;
        progress.setAttribute('aria-label', `${name}: ${completed} di 6 criteri compilati`);
        card.append(heading, progress, node('span', `Totale ${points}/25 punti`, 'tournament-mobile-points'));
        return card;
      }));
      refreshSheetPressed();
      if (focus?.type === 'unit')
        [...unitTabs.querySelectorAll('.tournament-mobile-unit')].find(tab => tab.dataset.unit === focus.value)
          ?.querySelector('.tournament-mobile-unit-heading')?.focus();
      if (focus?.type === 'presentation')
        presentationScale.querySelector(`[data-presentation-value="${focus.value}"]`)?.focus();
    };
    const closeSheet = restoreFocus => {
      const personId = openerPersonId;
      if (sheet.open) sheet.close();
      activeRow = null;
      openerPersonId = '';
      if (restoreFocus && personId)
        memberCards.querySelector(`[data-person-id="${personId}"]`)?.focus();
    };
    const renderSheet = (row, focusSelector) => {
      activeRow = row;
      const name = personName(row);
      const [unitColor] = attendanceColors(row.closest('tbody')?.dataset.unit || '');
      sheet.style.setProperty('--unit-color', unitColor);
      sheet.setAttribute('aria-label', `Valutazione di ${name}`);
      const heading = node('header', undefined, 'tournament-sheet-heading');
      heading.append(node('h3', name));
      const sourceLink = row.querySelector('th[scope="row"] a');
      if (sourceLink) {
        const profile = node('a', 'Scheda socio', 'tournament-sheet-profile');
        profile.href = sourceLink.href;
        heading.append(profile);
      }
      const close = button('Fatto', () => closeSheet(true));
      close.classList.add('tournament-sheet-close');
      heading.append(close);
      const punctualityControl = sourceField(row, 'punctuality');
      const punctuality = node('fieldset', undefined, 'tournament-sheet-field');
      punctuality.append(node('legend', 'Puntualità'));
      const punctualityChoices = node('div', undefined, 'tournament-sheet-choices');
      for (const [value, labelText] of [['true', 'Puntuale'], ['false', 'In ritardo']]) {
        const choice = button(labelText, () => {
          setSourceValue(punctualityControl, punctualityControl.value === value ? '' : value);
          renderMobile();
          renderSheet(row, `[data-punctuality="${value}"]`);
        });
        choice.dataset.punctuality = value;
        choice.setAttribute('aria-pressed', String(punctualityControl.value === value));
        punctualityChoices.append(choice);
      }
      punctuality.append(punctualityChoices);
      const criteria = tournamentSheetFieldOrder.map(field => {
        const [, labelText] = tournamentFields.find(([key]) => key === field);
        const control = sourceField(row, field);
        const group = node('fieldset', undefined, 'tournament-sheet-field');
        group.append(node('legend', labelText));
        if (field === 'huntNotebook') {
          const choices = node('div', undefined, 'tournament-sheet-choices');
          for (const [value, label] of [['5', 'Portato'], ['0', 'Non portato']]) {
            const option = button(label, () => {
              setSourceValue(control, control.value === value ? '' : value);
              renderMobile();
              renderSheet(row, `[data-notebook-choice="${value}"]`);
            });
            option.dataset.notebookChoice = value;
            option.setAttribute('aria-pressed', String(control.value === value));
            choices.append(option);
          }
          group.append(choices);
          return group;
        }
        const scale = node('div', undefined, 'tournament-mobile-scale');
        for (let value = 0; value <= 5; value++) {
          const option = button(String(value), () => {
            setSourceValue(control, String(value));
            renderMobile();
            renderSheet(row, `[data-score-field="${field}"][data-score-value="${value}"]`);
          });
          option.dataset.scoreField = field;
          option.dataset.scoreValue = String(value);
          option.setAttribute('aria-label', `${labelText}: ${value}`);
          option.setAttribute('aria-pressed', String(control.value === String(value)));
          scale.append(option);
        }
        group.append(scale);
        return group;
      });
      const navigation = node('div', undefined, 'tournament-sheet-navigation');
      const presentRows = [...sourceRows(selectedUnit)].filter(person => !person.classList.contains('is-absent'));
      const currentIndex = presentRows.indexOf(row);
      const previous = button('Precedente', () => {
        const target = presentRows[currentIndex - 1];
        if (target) { openerPersonId = target.dataset.personId; renderSheet(target); }
      });
      previous.disabled = currentIndex <= 0;
      const next = button('Successivo', () => {
        const target = presentRows[currentIndex + 1];
        if (target) { openerPersonId = target.dataset.personId; renderSheet(target); }
      });
      next.disabled = currentIndex < 0 || currentIndex >= presentRows.length - 1;
      navigation.append(previous, next);
      sheet.replaceChildren(heading, punctuality, ...criteria, navigation);
      if (focusSelector) sheet.querySelector(focusSelector)?.focus();
      else close.focus();
    };
    const openSheet = row => {
      if (row.classList.contains('is-absent')) return;
      openerPersonId = row.dataset.personId;
      renderSheet(row);
      sheet.showModal();
    };
    sheet.addEventListener('cancel', event => {
      event.preventDefault();
      closeSheet(true);
    });
    sheet.addEventListener('click', event => {
      if (event.target === sheet) closeSheet(true);
    });
    syncTournamentMobile = renderMobile;
    renderMobile();
    updateTournamentAvailability();
  }
  function updateTournamentAvailability() {
    for (const row of $('tournament-members').querySelectorAll('.tournament-person')) {
      const attendance = [...$('event-attendance').querySelectorAll('.activity-person')]
        .find(person => Number(person.dataset.personId) === Number(row.dataset.personId));
      const present = attendance?.querySelector('select').value === 'presente';
      row.classList.toggle('is-absent', !present);
      row.querySelector('.tournament-presence-state').textContent = present ? '' : 'Non presente';
      row.querySelectorAll('select, input').forEach(control => { control.disabled = !present; });
    }
    syncTournamentMobile();
  }
  function readTournament() {
    const memberRows = [...$('tournament-members').querySelectorAll('.tournament-person')];
    const members = memberRows.map(row => {
      const values = Object.fromEntries([...row.querySelectorAll('[data-tournament-field]')].map(control => {
        const key = control.dataset.tournamentField;
        return [key, key === 'punctuality' ? (control.value === '' ? null : control.value === 'true') :
          control.value === '' ? null : Number(control.value)];
      }));
      return { personId: Number(row.dataset.personId), unit: row.dataset.unit, ...values };
    });
    const presentations = [...$('event-tournament').querySelectorAll('[data-presentation]')].map(control => ({
      unit: control.closest('[data-unit]').dataset.unit, score: control.value === '' ? null : Number(control.value),
    }));
    return { members, presentations };
  }
  function updateTournamentSeasonSelect(years) {
    const select = $('tournament-season');
    const currentSeason = TM.scoutingSeasonStartYear(AM.clock().date);
    const seasons = [...new Set([currentSeason, ...years.map(Number).filter(Number.isInteger)])]
      .sort((a, b) => b - a);
    const previous = Number(select.value);
    const selected = seasons.includes(previous) ? previous : currentSeason;
    select.replaceChildren(...seasons.map(year => {
      const option = node('option', TM.scoutingSeasonLabel(year));
      option.value = String(year);
      return option;
    }));
    select.value = String(selected);
    return selected;
  }
  function renderOlympiad() {
    const units = [...new Set(roster().map(member => member.unit).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'it'));
    const events = data.events.filter(item => item.branch === 'E/G');
    const allGames = TM.olympiadStandings(events, units).games;
    const selectedSeason = updateTournamentSeasonSelect(allGames
      .map(game => TM.scoutingSeasonStartYear(game.date)).filter(Number.isInteger));
    const result = TM.olympiadStandings(events, units, selectedSeason);
    const overall = node('section', undefined, 'tournament-category-ranking olympiad-overall');
    const heading = node('div', undefined, 'olympiad-board-heading');
    heading.append(node('h3', 'Classifica generale'),
      node('span', `${result.games.length} giochi classificati`, 'olympiad-game-count'));
    overall.append(heading);
    if (!result.games.length) {
      overall.append(node('p', 'La classifica comparirà quando almeno due squadriglie avranno punti in un gioco.', 'members-note'));
    } else {
      const list = node('ol', undefined, 'tournament-category-list olympiad-ranking');
      for (const entry of result.standings) {
        const [color] = attendanceColors(entry.unit);
        const item = node('li', undefined, 'tournament-category-entry olympiad-ranking-entry');
        item.dataset.unit = entry.unit;
        item.dataset.rank = String(entry.rank);
        item.style.setProperty('--unit-color', color);
        const position = node('span', `#${entry.rank}`, 'tournament-category-position');
        const marker = node('span', undefined, 'tournament-unit-color');
        marker.setAttribute('aria-hidden', 'true');
        const points = node('strong', `${entry.points.toLocaleString('it-IT')} pt`, 'tournament-category-score olympiad-points');
        points.setAttribute('aria-label',
          `${entry.unit}: ${entry.points.toLocaleString('it-IT')} punti in ${entry.games} giochi`);
        item.append(position, marker, node('span', entry.unit, 'tournament-unit-name'), points);
        list.append(item);
      }
      overall.append(list);
    }
    $('tournament-rankings').replaceChildren(overall);
    const games = result.games.slice().sort((a, b) =>
      b.date.localeCompare(a.date) || b.time.localeCompare(a.time) || (b.eventId || 0) - (a.eventId || 0));
    const cards = games.map(game => {
      const card = node('article', undefined, 'tournament-current olympiad-game');
      card.dataset.eventId = String(game.eventId);
      const header = node('div', undefined, 'olympiad-game-heading');
      const when = `${dateShort(game.date)}${game.time ? ` · ${game.time}` : ''}`;
      const title = node('div', undefined, 'olympiad-game-title');
      title.append(node('h4', game.title || 'Gioco'), node('p', `${game.eventTitle} · ${when}`));
      header.append(title);
      const list = node('ol', undefined, 'tournament-category-list olympiad-game-ranking');
      for (const entry of game.entries) {
        const [color] = attendanceColors(entry.unit);
        const item = node('li', undefined, 'tournament-category-entry olympiad-game-entry');
        item.dataset.unit = entry.unit;
        item.dataset.rank = String(entry.rank);
        item.style.setProperty('--unit-color', color);
        const marker = node('span', undefined, 'tournament-unit-color');
        marker.setAttribute('aria-hidden', 'true');
        item.append(node('span', `#${entry.rank}`, 'tournament-category-position'), marker,
          node('span', entry.unit, 'tournament-unit-name'),
          node('strong', `${entry.points.toLocaleString('it-IT')} pt`, 'tournament-category-score olympiad-points'));
        list.append(item);
      }
      card.append(header, list);
      return card;
    });
    $('tournament-events').replaceChildren(...(cards.length ? cards :
      [node('p', 'Nessun gioco con classifica registrato.', 'members-note')]));
  }
  $('tournament-season').addEventListener('change', renderTournament);
  function renderTournament() {
    if (branch() === 'E/G') {
      renderOlympiad();
      return;
    }
    if (branch() !== 'L/C') return;
    const events = data.events.filter(item => item.branch === 'L/C' && tournamentEvent(item.kind))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    const selectedSeason = updateTournamentSeasonSelect(events.filter(item => item.tournament)
      .map(event => TM.scoutingSeasonStartYear(event.date)).filter(Number.isInteger));
    const seasonEvents = TM.eventsForScoutingSeason(events, selectedSeason);
    const activeMemberIds = new Set(roster().map(member => member.id));
    const rows = new Map();
    for (const event of seasonEvents) {
      if (!event.tournament) continue;
      const members = event.tournament.members.filter(person => activeMemberIds.has(person.personId));
      for (const score of TM.standings(members, event.attendance, event.tournament.presentations)) {
        if (!rows.has(score.unit)) rows.set(score.unit, {
          unit: score.unit,
          values: Object.fromEntries(TM.categories.map(item => [item.key, []])),
        });
        const unitScores = rows.get(score.unit);
        for (const item of TM.categories) if (score.values[item.key] !== null) unitScores.values[item.key].push(score.values[item.key]);
      }
    }
    const scores = [...rows.values()].map(item => ({
      ...item,
      values: Object.fromEntries(Object.entries(item.values).map(([key, values]) =>
        [key, values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null])),
    }));
    const rankings = node('div', undefined, 'tournament-category-grid');
    for (const { key, label } of TM.categories) {
      const ranked = scores.slice().sort((a, b) => {
        if (a.values[key] === null) return b.values[key] === null ? a.unit.localeCompare(b.unit, 'it') : 1;
        if (b.values[key] === null) return -1;
        return b.values[key] - a.values[key] || a.unit.localeCompare(b.unit, 'it');
      });
      const section = node('section', undefined, 'tournament-category-ranking');
      section.dataset.category = key;
      const list = node('ol', undefined, 'tournament-category-list');
      list.id = `tournament-ranking-${key}`;
      list.setAttribute('aria-label', `Classifica ${label}`);
      const heading = node('button', undefined, 'tournament-category-heading');
      heading.type = 'button';
      heading.setAttribute('aria-expanded', 'false');
      heading.setAttribute('aria-controls', list.id);
      heading.append(node('h3', label), node('span', `${ranked.length} sestiglie`, 'tournament-category-count'));
      const firstPlace = ranked.find(item => item.values[key] !== null);
      if (firstPlace) {
        const [unitColor] = attendanceColors(firstPlace.unit);
        const winner = node('span', undefined, 'tournament-category-winner');
        const position = node('span', '#1', 'tournament-category-winner-position');
        const marker = node('span', undefined, 'tournament-category-winner-color');
        marker.style.setProperty('--unit-color', unitColor);
        marker.setAttribute('aria-hidden', 'true');
        winner.append(position, marker, node('span', firstPlace.unit, 'tournament-category-winner-name'));
        heading.append(winner);
      }
      list.hidden = true;
      heading.addEventListener('click', () => {
        const expanded = heading.getAttribute('aria-expanded') === 'true';
        heading.setAttribute('aria-expanded', String(!expanded));
        list.hidden = expanded;
      });
      for (const item of ranked) {
        const score = item.values[key];
        const rank = score === null ? '—' :
          String(ranked.filter(other => other.values[key] !== null && other.values[key] > score).length + 1);
        const [unitColor] = attendanceColors(item.unit);
        const entry = node('li', undefined, 'tournament-category-entry');
        entry.dataset.unit = item.unit;
        entry.dataset.rank = rank;
        entry.style.setProperty('--unit-color', unitColor);
        const position = node('span', rank === '—' ? '—' : '#' + rank, 'tournament-category-position');
        position.setAttribute('aria-label', rank === '—' ? 'Non classificata' : 'Posizione ' + rank);
        const marker = node('span', undefined, 'tournament-unit-color');
        marker.setAttribute('aria-hidden', 'true');
        const name = node('span', item.unit, 'tournament-unit-name');
        const value = node('strong', score === null ? '—' : score.toFixed(1) + '%', 'tournament-category-score');
        if (score === null) entry.dataset.scored = 'false';
        entry.append(position, marker, name, value);
        list.append(entry);
      }
      section.append(heading, list);
      rankings.append(section);
    }
    $('tournament-rankings').replaceChildren(...(scores.length
      ? [rankings]
      : [node('p', 'Le classifiche compariranno quando saranno salvati i primi punteggi.', 'members-note')]));
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    const current = seasonEvents.find(event => AM.liveProgram(event).active) ||
      seasonEvents.filter(event => event.date > today).at(-1) || seasonEvents[0];
    const meeting = (event, primary) => {
      const card = node('article', undefined, 'tournament-meeting' + (primary ? ' tournament-current' : ''));
      const tournament = event.tournament;
      const scored = new Set((tournament?.members || []).filter(person =>
        person.punctuality !== null || tournamentFields.some(([key]) => person[key] !== null)).map(person => person.personId));
      const present = event.attendance.filter(person => person.status === 'presente');
      const done = present.filter(person => scored.has(person.personId)).length;
      const unitOf = new Map((tournament?.members || []).map(person => [person.personId, person.unit || 'Senza sestiglia']));
      const units = new Set(present.map(person => unitOf.get(person.personId) || roster().find(member => member.id === person.personId)?.unit || 'Senza sestiglia'));
      const presented = (tournament?.presentations || []).filter(item => item.score !== null).length;
      const total = present.length, complete = total > 0 && done >= total && presented >= units.size;
      const state = !total ? 'empty' : complete ? 'done' : done || presented ? 'partial' : 'todo';
      const label = { empty: 'Presenze da registrare', done: 'Completa', partial: 'Incompleta', todo: 'Da valutare' }[state];
      card.dataset.state = state;
      const head = node('div', undefined, 'tournament-meeting-head');
      head.append(node(primary ? 'h4' : 'h5', event.title), node('span', dateRange(event), 'tournament-meeting-date'),
        node('b', label, 'tournament-state'));
      const bar = node('div', undefined, 'tournament-progress'); bar.setAttribute('aria-hidden', 'true');
      const fill = node('i'); fill.style.width = (total ? Math.round(done / total * 100) : 0) + '%'; bar.append(fill);
      const detail = !total ? 'Nessun presente: segna prima le presenze.' :
        `Schede ${done}/${total}` + (done < total ? ` · mancano ${total - done}` : '') +
        ` · Presentazioni ${Math.min(presented, units.size)}/${units.size}` +
        (presented < units.size ? ` · mancano ${units.size - presented}` : '');
      const action = button(complete ? 'Rivedi' : done || presented ? 'Completa valutazione' : 'Valuta attività',
        () => openEvent(event, false, true));
      if (primary && !complete) action.className = 'button button-primary';
      card.append(head, bar, node('p', detail, 'tournament-detail'), action);
      return card;
    };
    $('tournament-events').replaceChildren(...(current ? [meeting(current, true),
      ...seasonEvents.filter(event => event !== current).map(event => meeting(event, false))] : []));
    if (!seasonEvents.length) $('tournament-events').append(node('p',
      'Nessuna riunione o caccia L/C registrata in questa stagione scout.', 'members-note'));
  }
  function readAttendance() {
    return [...$('event-attendance').querySelectorAll('.activity-person')].map(row => ({
      personId: Number(row.dataset.personId), status: row.querySelector('select').value,
      paidCents: AM.cents(row.querySelector('[data-paid]').value),
    }));
  }
  function updateAttendance() {
    let attendance, feeCents;
    try {
      feeCents = AM.cents(eventForm.elements.fee.value);
      attendance = readAttendance();
    } catch (error) {
      $('event-totals').textContent = error.message;
      return;
    }
    totals($('event-totals'), { feeCents, attendance });
    const hasMoney = feeCents > 0;
    $('event-view-nav').querySelector('[data-event-view="quote"]').hidden = !hasMoney;
    $('event-totals').hidden = !hasMoney || eventView !== 'quote';
    if (!hasMoney && eventView === 'quote') { setEventView('presenze'); return; }
    if (!hasMoney && ['unpaid', 'paid'].includes(memberFilter)) memberFilter = '';
    for (const filter of $('event-filters').querySelectorAll('[data-member-filter]')) {
      const needsMoney = ['unpaid', 'paid'].includes(filter.dataset.memberFilter);
      filter.hidden = filter.disabled = needsMoney && !hasMoney;
      filter.setAttribute('aria-pressed', String(filter.dataset.memberFilter === memberFilter));
    }
    const query = $('event-member-search').value.trim().toLocaleLowerCase('it');
    [...$('event-attendance').querySelectorAll('.activity-person')].forEach((row, index) => {
      const person = attendance[index], expected = person.status === 'presente' ? feeCents : 0;
      const remaining = Math.max(0, expected - person.paidCents);
      const excess = Math.max(0, person.paidCents - expected);
      const noFeeDue = ['assente', 'giustificato'].includes(person.status);
      row.dataset.status = person.status;
      row.dataset.balanceState = noFeeDue ? 'no-fee' : remaining ? 'unpaid' : excess ? 'excess' : 'paid';
      row.querySelector('[data-person-status]').textContent = eventView === 'quote'
        ? noFeeDue ? person.status[0].toLocaleUpperCase('it') + person.status.slice(1) + ' · nessuna quota'
          : !person.status ? 'Da registrare'
            : remaining ? person.status === 'presente'
              ? `Presente · mancano ${AM.money(remaining)}` : AM.money(remaining) + ' da ricevere'
              : excess ? AM.money(excess) + ' in più'
              : feeCents > 0 ? 'Presenza e quota' : 'Saldato'
        : person.status === 'presente' ? feeCents > 0
          ? person.paidCents >= feeCents ? 'Presente · quota pagata'
            : person.paidCents > 0 ? `Presente · mancano ${AM.money(remaining)}` : 'Presente · quota non inserita'
          : '✓ Presente'
          : person.status ? (person.status === 'assente' ? '− ' : '') +
            person.status[0].toUpperCase() + person.status.slice(1) : '○ Da registrare';
      const options = row.querySelector('.activity-presence-options');
      const hasMoney = feeCents > 0;
      row.querySelector('.activity-paid-label').hidden = eventView !== 'quote' || !hasMoney;
      row.querySelector('[data-balance]').hidden = eventView !== 'quote' || !hasMoney;
      const nextAction = !hasMoney
        ? person.status === 'presente' ? 'Assente' : 'Presente'
        : person.status === 'presente' ? 'Assente'
          : 'Presente';
      row.dataset.cardAction = eventView === 'presenze' ? 'cycle' : eventView === 'quote' ? 'settle' : '';
      row.tabIndex = ['presenze', 'quote'].includes(eventView) ? 0 : -1;
      const currentStatus = row.querySelector('[data-person-status]').textContent;
      row.setAttribute('aria-label', eventView === 'presenze'
        ? `${row.dataset.memberName}: ${currentStatus}. Premi Invio o spazio per ${nextAction}.`
        : eventView === 'quote'
          ? `${row.dataset.memberName}: ${currentStatus}. Premi Invio o spazio per registrare la presenza e saldare la quota. Per inserire un acconto, apri il menu con tre puntini.`
          : `${row.dataset.memberName}: ${currentStatus}.`);
      row.querySelector('[data-balance]').replaceChildren(
        ...[['Atteso', expected], ['Ricevuto', person.paidCents], ['Da ricevere', remaining], ['Versato in più', excess]]
          .map(([label, amount]) => {
            const value = node('span', label + ': ');
            value.append(node('strong', AM.money(amount)));
            return value;
          }));
      const quoteSummary = row.querySelector('[data-quote-summary]');
      quoteSummary.hidden = eventView !== 'quote';
      quoteSummary.textContent = noFeeDue
        ? `${person.status[0].toLocaleUpperCase('it') + person.status.slice(1)} · nessuna quota`
        : !person.status ? `Presenza da registrare · tocca per segnare presente e saldare ${AM.money(feeCents)}`
          : remaining ? `Da saldare ${AM.money(remaining)} · versato ${AM.money(person.paidCents)}`
            : excess ? `Saldato · ${AM.money(excess)} in più`
              : 'Saldato';
      options.dataset.paymentEditor = eventView === 'quote' && hasMoney ? 'true' : 'false';
      row.hidden = !row.dataset.name.includes(query) ||
        (memberFilter === 'presente' && person.status !== 'presente') ||
        (memberFilter === 'unpaid' && !remaining) ||
        (memberFilter === 'paid' && !person.paidCents);
    });
    for (const group of $('event-attendance').querySelectorAll('.activity-attendance-group')) {
      const rows = [...group.querySelectorAll('.activity-person')];
      group.hidden = rows.every(row => row.hidden);
      group.querySelector('.activity-attendance-unit-label').textContent =
        `${group.dataset.unit} · ${rows.filter(row => row.dataset.status === 'presente').length}/${rows.length} presenti`;
    }
    $('event-attendance-count').textContent =
      `${attendance.filter(person => person.status === 'presente').length} su ${attendance.length} presenti`;
    updateTournamentAvailability();
  }
  function filterAttendance() {
    updateAttendance();
    for (const group of $('event-attendance').querySelectorAll('.activity-attendance-group'))
      if (!group.hidden) group.open = true;
  }
  function setAttendanceFiltersOpen(open) {
    $('event-filters-panel').hidden = !open;
    const toggle = $('event-filters-toggle');
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Nascondi i filtri soci' : 'Mostra i filtri soci');
  }
  function renderLiveMaterials(moment) {
    const section = $('event-live-materials'), list = $('event-live-material-list');
    const items = moment && Array.isArray(moment.materials)
      ? AM.materialSummary([moment]).filter(item =>
        item.details.some(detail => !detail.note && detail.moment === moment.title))
      : [];
    list.replaceChildren(...items.map(item => {
      const option = materialOptions.get(materialKey(item.title, item.unit));
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = typeof option?.done === 'boolean' ? option.done : item.done;
      const quantity = item.quantity === null ? 'Quantità da definire'
        : `${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(item.quantity)}${item.unit ? ` ${item.unit}` : ''}`;
      checkbox.setAttribute('aria-label', `${item.title}: ${quantity}`);
      checkbox.onchange = () => {
        setMaterialOption(item, {
          done: checkbox.checked,
          reused: item.reused,
          shopping: item.shopping,
        });
        renderMaterialsSummary();
        updateEventSaveState();
      };
      const label = node('label', undefined, 'event-live-material-item');
      label.append(node('span', item.title), node('span', quantity, 'event-live-material-quantity'), checkbox);
      return label;
    }));
    section.hidden = !items.length;
  }
  function renderLiveProgram() {
    const panel = $('event-live');
    panel.dataset.branch = branch();
    const live = AM.liveProgram({ date: eventForm.elements.date.value,
      endDate: eventForm.elements.endDate.value, kind: eventForm.elements.kind.value,
      startTime: eventForm.elements.startTime.value, endTime: eventForm.elements.endTime.value,
      program: readProgram() });
    panel.hidden = eventView !== 'ora';
    const nowButton = $('event-view-nav').querySelector('[data-event-view="ora"]');
    nowButton.hidden = isMassEvent() || !live.active;
    updateProgramTimeline();
    if (eventView !== 'ora') return;
    if (!live.active) {
      $('event-live-clock').textContent = live.finished ? 'Riunione conclusa' : 'Fuori dai giorni dell’attività';
      $('event-live-moment').replaceChildren(node('p', live.finished
        ? 'L’orario della riunione è terminato.' : 'Il programma di oggi non è attivo. Apri Programma per preparare i prossimi momenti.'));
      renderLiveMaterials(null);
      return;
    }
    $('event-live-clock').textContent = 'Oggi · ' + dateLabel(live.date) + ' · ' + live.time + ' · ora italiana';
    const content = $('event-live-moment');
    const hasTimedMoments = readProgram().some(item => item.date === live.date && item.time);
    const meetingRange = isTimedMeetingEvent() &&
      eventForm.elements.startTime.value && eventForm.elements.endTime.value
      ? `${eventForm.elements.startTime.value}–${eventForm.elements.endTime.value}` : '';
    const noMoment = hasTimedMoments ? 'Programma di oggi concluso'
      : meetingRange ? `Riunione · ${meetingRange}` : 'Nessun momento con orario per oggi';
    const renderMoment = (label, item, fallback) => {
      const card = node('section', undefined, `event-live-card${label === 'Dopo' ? ' event-live-next' : ''}`);
      card.append(node('p', label, 'event-live-period'));
      if (!item) {
        card.append(node('h4', fallback));
        card.append(node('p', noMoment === 'Programma di oggi concluso'
          ? 'Nessun altro momento con orario è previsto oggi.'
          : meetingRange && !hasTimedMoments ? 'Orario della riunione.'
            : live.next ? 'Il momento successivo deve ancora iniziare.'
              : 'Completa il programma indicando giorno e ora: non viene ipotizzata un’attività in corso.'));
        return card;
      }
      const endLabel = item.endTime
        ? `${item.endTime}${item.endDate && item.endDate !== item.date ? ' · ' + dateShort(item.endDate) : ''}` : '';
      card.append(node('h4', `${item.time}${endLabel ? '–' + endLabel : ''} · ${item.title}`));
      if (item.place) card.append(node('p', 'Dove: ' + item.place));
      if (item.description) card.append(node('p', item.description));
      if (label === 'Dopo' && Array.isArray(item.materials) && item.materials.length)
        card.append(node('p', 'Materiali: ' + item.materials.map(material =>
          `${material.title}${material.quantity == null ? '' : ` · ${material.quantity}${material.unit ? ' ' + material.unit : ''}`}`).join(', ')));
      if (item.materialNote || typeof item.materials === 'string' && item.materials)
        card.append(node('p', 'Nota materiali: ' + (item.materialNote || item.materials)));
      return card;
    };
    content.replaceChildren(renderMoment('Adesso', live.current,
      live.next ? 'In attesa del prossimo momento' : noMoment));
    if (live.next) content.append(renderMoment('Dopo', live.next));
    else if (live.current) content.append(node('p', 'Ultimo momento con orario previsto per oggi.'));
    for (const item of live.unscheduled) content.append(node('p', 'Oggi, senza orario · ' + item.title));
    renderLiveMaterials(live.current);
  }
  $('event-live-attendance').onclick = () => {
    setEventView('presenze');
    [...$('event-attendance').querySelectorAll('.activity-person')].find(row => !row.hidden)?.focus();
  };
  window.setInterval(() => { if ($('event-dialog').open) renderLiveProgram(); }, 30000);
  window.addEventListener('focus', () => { if ($('event-dialog').open) renderLiveProgram(); });
  async function openEvent(item, focusAttendance = false, focusTournament = false, starter = '') {
    if (item) {
      try { await acquireEditLock('events', item.id); }
      catch (error) {
        try { await openActivityWatch('events', item); }
        catch (watchError) {
          $('activities-status').textContent = watchError.message || error.message;
          $('activities-status').dataset.tone = 'error';
        }
        return;
      }
    }
    editingEvent = item || null; eventForm.reset(); $('event-error').textContent = '';
    activityPlaceChanged = false;
    const places = [...new Set((item?.program || []).map(moment => moment.place || ''))];
    const mixedPlaces = places.length > 1;
    $('event-place').value = mixedPlaces ? '' : places[0] || '';
    $('event-place').placeholder = mixedPlaces ? 'Più luoghi esistenti · lascia vuoto per conservarli' : 'Luogo o punto di ritrovo';
    $('event-place-note').hidden = !mixedPlaces;
    $('event-place-note').dataset.mixed = mixedPlaces ? 'true' : '';
    $('event-place-note').textContent = mixedPlaces
      ? 'Luoghi esistenti: ' + places.map(place => place || 'non indicato').join(' · ') +
        '. Sono conservati per ogni momento. Modificando questo campo imposti un luogo unico per tutti.' : '';
    materialOptions.clear(); materialFilter = 'all';
    for (const material of item?.kind === 'messa' ? [] : item?.materials || []) {
      const saved = { ...material, reused: material.reused !== false, shopping: !!material.shopping };
      materialOptions.set(materialKey(saved.title, saved.unit || ''), saved);
    }
    $('event-heading').textContent = item ? item.title : 'Nuova attività';
    setEventSettingsCollapsed(!!item);
    $('event-draft-banner').hidden = !!item;
    $('event-mobile-draft').hidden = !!item;
    memberFilter = '';
    $('event-member-search').value = '';
    setAttendanceFiltersOpen(false);
    $('event-program-section').open = true;
    $('event-materials-section').open = matchMedia('(min-width: 1100px)').matches;
    programIndex = 0;
    options(eventForm.elements.kind, kinds[branch()].map(value => [value, value[0].toUpperCase() + value.slice(1)]));
    const winterCamp = starter === 'winter-camp';
    eventForm.elements.kind.value = item?.kind || (winterCamp ? 'uscita' : 'riunione');
    eventForm.dataset.previousKind = eventForm.elements.kind.value;
    eventForm.elements.kind.disabled = !!item?.tournament || item?.kind === 'messa';
    eventForm.elements.title.value = item?.title || '';
    eventForm.elements.fee.value = ((item?.feeCents || 0) / 100).toFixed(2);
    $('event-member-search').value = '';
    const todayText = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
    eventForm.elements.date.value = item?.date || (winterCamp ? '2027-01-02' : todayText);
    eventForm.elements.endDate.value = item?.endDate || item?.date || (winterCamp ? '2027-01-05' : todayText);
    const timedMoments = (item?.program || []).filter(moment => moment.time)
      .slice().sort((a, b) => a.time.localeCompare(b.time));
    eventForm.elements.startTime.value = item?.startTime || timedMoments[0]?.time || '';
    eventForm.elements.endTime.value = item?.endTime || timedMoments.at(-1)?.endTime || '';
    previousStartDate = eventForm.elements.date.value;
    syncEventKindFields();
    checkMeetingTime();
    if (winterCamp) eventForm.elements.title.value = 'Campo invernale';
    updateEventContext();
    const attendance = (item?.attendance || []).map(person => ({
      ...person, status: person.status || 'assente',
    }));
    const savedUnits = new Map((item?.tournament?.members || []).map(person => [person.personId, person.unit]));
    const person = entry => {
      const current = data.members.find(member => member.id === entry.personId);
      return { ...entry, unit: savedUnits.get(entry.personId) ?? current?.unit ?? entry.unit ?? '',
        role: current?.role ?? entry.role ?? '' };
    };
    const persons = [...attendance.map(person), ...roster().filter(member => !attendance.some(entry => entry.personId === member.id))
      .map(member => ({ personId: member.id, name: member.name, status: 'assente', unit: member.unit, role: member.role }))];
    const grouped = branch() === 'R/S' ? [['', persons]] : [...persons.reduce((groups, person) => {
      const unit = person.unit || (branch() === 'L/C' ? 'Senza sestiglia' : 'Senza squadriglia');
      if (!groups.has(unit)) groups.set(unit, []);
      groups.get(unit).push(person);
      return groups;
    }, new Map()).entries()].sort(([a], [b]) => a.localeCompare(b, 'it'));
    $('event-search-label').hidden = persons.length <= 12;
    $('event-attendance').replaceChildren(...grouped.map(([unit, group]) => {
      const container = node('details', undefined, 'activity-attendance-group');
      container.dataset.unit = unit || 'Soci'; container.open = true;
      container.dataset.branch = branch();
      const [color, color2] = attendanceColors(unit);
      container.style.setProperty('--unit-color', color);
      container.style.setProperty('--unit-color-secondary', color2);
      const groupSummary = node('summary');
      if (branch() === 'E/G') groupSummary.append(window.SOCI_UNIT_SYMBOL({
        branch: branch(), name: unit, color, color2,
      }));
      const groupLabel = node('span', unit || 'Soci', 'activity-attendance-unit-label');
      groupSummary.append(groupLabel);
      container.append(groupSummary);
      const createPersonRow = person => {
        const row = node('section', undefined, 'activity-person');
        row.dataset.personId = person.personId;
        row.dataset.name = person.name.toLocaleLowerCase('it');
        row.dataset.memberName = person.name;
        row.dataset.unit = person.unit || '';
        row.dataset.role = person.role || '';
        const cycleAttendance = () => {
          try {
            const previous = AM.cents(paid.value);
            let status, received = previous;
            status = select.value === 'presente' ? 'assente' : 'presente';
            if (status === 'assente' && previous > 0) {
              if (!confirm(`Segnare ${person.name} assente e azzerare il versato di ${AM.money(previous)}?`)) return;
              received = 0;
            }
            select.value = status;
            paid.value = (received / 100).toFixed(2);
            paid.dataset.edited = 'manual';
            $('event-error').textContent = '';
            updateAttendance();
            updateEventSaveState();
          } catch (error) {
            $('event-error').textContent = error.message;
          }
        };
        const summary = node('div', undefined, 'activity-person-summary');
        const status = node('span', undefined, 'activity-person-status');
        status.dataset.personStatus = '';
        const roleBadge = branch() === 'E/G' ? unitRoleBadge(person) : null;
        if (roleBadge) summary.append(roleBadge);
        else if (branch() === 'E/G') {
          const roleSlot = node('span', undefined, 'activity-role-badge-placeholder');
          roleSlot.setAttribute('aria-hidden', 'true');
          summary.append(roleSlot);
        }
        summary.append(node('strong', person.name), status);
        const label = node('label', 'Presenza'), select = node('select');
        select.name = 'attendance-' + person.personId; select.dataset.personId = person.personId;
        options(select, [['', 'Da registrare'], ['presente', 'Presente'], ['assente', 'Assente'], ['giustificato', 'Giustificato']]);
        select.value = person.status; label.append(select);
        const paidLabel = node('label', 'Versato totale (€)'), paid = node('input');
        paidLabel.className = 'activity-paid-label';
        paid.type = 'number'; paid.name = 'paid-' + person.personId; paid.dataset.paid = '';
        paid.min = '0'; paid.max = String(AM.maxCents / 100); paid.step = '0.01'; paid.inputMode = 'decimal'; paid.required = true;
        paid.value = ((person.paidCents || 0) / 100).toFixed(2);
        paid.oninput = () => {
          paid.dataset.edited = 'manual';
          try {
            if (AM.cents(paid.value) > 0) select.value = 'presente';
          } catch (error) {
            updateAttendance();
            return;
          }
          updateAttendance();
        };
        select.onchange = () => {
          try {
            if (['assente', 'giustificato'].includes(select.value) && AM.cents(paid.value) > 0) {
              select.value = 'presente';
              $('event-error').textContent = 'Azzera prima il versato per registrare un’assenza.';
            }
          } catch (error) {
            $('event-error').textContent = error.message;
          }
          updateAttendance();
        };
        paidLabel.append(paid);
        const controls = node('details', undefined, 'activity-presence-options');
        const more = node('summary', '⋯'); more.setAttribute('aria-label', 'Presenza e versamento: ' + person.name);
        const profile = memberLink(person); profile.textContent = 'Scheda socio →';
        profile.className = 'activity-person-profile';
        controls.append(more, label, paidLabel, profile);
        const balance = node('div', undefined, 'activity-fee-balance'); balance.dataset.balance = '';
        controls.append(balance, node('p', 'Il versato è il totale ricevuto, acconti inclusi.', 'members-note'));
        const quoteSummary = node('p', undefined, 'activity-quote-summary');
        quoteSummary.dataset.quoteSummary = '';
        const settleQuota = () => {
          try {
            const fee = AM.cents(eventForm.elements.fee.value);
            if (!fee) return;
            const received = AM.cents(paid.value);
            if (select.value === 'presente' && received >= fee) return;
            paid.value = (Math.max(received, fee) / 100).toFixed(2);
            paid.dataset.edited = 'manual';
            select.value = 'presente';
            $('event-error').textContent = '';
            updateAttendance();
            updateEventSaveState();
          } catch (error) {
            $('event-error').textContent = error.message;
          }
        };
        row.setAttribute('role', 'group');
        row.setAttribute('aria-keyshortcuts', 'Enter Space');
        row.addEventListener('click', event => {
          const control = event.target.closest('a,button,input,select,textarea,summary,details');
          if (control && row.contains(control)) return;
          if (eventView === 'presenze') cycleAttendance();
          else if (eventView === 'quote') settleQuota();
        });
        row.addEventListener('keydown', event => {
          if (!['presenze', 'quote'].includes(eventView) || event.target !== row ||
              !['Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          if (eventView === 'presenze') cycleAttendance();
          else settleQuota();
        });
        row.append(summary, quoteSummary, controls);
        return row;
      };
      const orderedGroup = orderUnitMembers(group);
      container.append(...orderedGroup.map(createPersonRow));
      return container;
    }));
    if (!persons.length) $('event-attendance').append(node('p', 'Nessun socio disponibile: aggiungilo dal Libro soci.', 'members-note'));
    $('event-tasks').replaceChildren();
    for (const task of item?.kind === 'messa' ? [] : item?.tasks || []) appendStep($('event-tasks'), task);
    $('event-program').replaceChildren();
    for (const programItem of item?.kind === 'messa' ? [] : item?.program || []) appendProgram(programItem);
    prepareProgramDays();
    checkMeetingTime();
    updateProgramTimeline();
    renderMaterialsSummary();
    for (const filter of $('event-program-view').querySelectorAll('[data-material-filter]'))
      filter.setAttribute('aria-pressed', String(filter.dataset.materialFilter === materialFilter));
    const tournamentEnabled = tournamentEvent(eventForm.elements.kind.value);
    $('event-tournament').hidden = !tournamentEnabled;
    if (tournamentEnabled) renderTournamentControls(persons.map(person), item);
    setEventView(focusTournament ? 'torneo' : focusAttendance ? 'presenze' : eventViews.get(item?.id) || 'programma');
    updateAttendance();
    openDialog('event-dialog', eventForm);
    if (eventView === 'programma') queueMicrotask(scrollToCurrentProgram);
    queueCurrentEventDraft();
    if (focusAttendance) queueMicrotask(() =>
      [...$('event-attendance').querySelectorAll('.activity-person')].find(row => !row.hidden)?.focus());
    if (focusTournament) queueMicrotask(() => {
      const target = matchMedia('(max-width: 800px)').matches
        ? $('tournament-mobile').querySelector('.tournament-mobile-unit-heading')
        : $('event-tournament').querySelector('[data-presentation]');
      target?.focus();
    });
  }
  function guidance(current = pathTitle()) {
    const kind = pathForm.elements.kind.value, hunt = kind === 'hunt';
    $('path-steps-title').textContent = hunt ? 'Prede scelte dal lupetto' : 'Tappe concordate con i capi';
    $('add-path-step').textContent = hunt ? '+ Aggiungi preda' : '+ Aggiungi tappa';
    $('path-closure').hidden = !hunt;
    $('path-guidance').textContent = hunt
      ? 'La caccia si conclude solo dopo tutte le prede, con una scelta esplicita.'
      : 'Le tappe si possono spuntare anche dalla scheda del percorso.';
    renderPathTitle(current);
    closure();
  }
  const titleKey = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');
  function pathTitle() {
    const choice = pathForm.elements.choice;
    return choice.disabled ? pathForm.elements.title.value : choice.value;
  }
  function renderPathTitle(current) {
    const kind = pathForm.elements.kind.value, choice = pathForm.elements.choice;
    const catalog = kind === 'badge' ? M.competencyBadges : kind === 'specialty' ? M.specialtyCatalogs[branch()] || [] : [];
    const choose = catalog.length > 0;
    $('path-title-field').hidden = pathForm.elements.title.disabled = choose;
    $('path-choice-field').hidden = choice.disabled = !choose;
    if (!choose) return;
    $('path-choice-label').textContent = kind === 'badge' ? 'Brevetto' : 'Specialità';
    const personId = Number(pathForm.elements.personId.value);
    const used = new Set(data.paths.map(path => pathDrafts.get(path.id) || path)
      .filter(path => path.branch === branch() && path.personId === personId && path.kind === kind && path.id !== editingPath?.id)
      .map(path => titleKey(path.title)));
    const selected = catalog.find(value => titleKey(value) === titleKey(current)) || String(current || '').trim();
    const placeholder = node('option', kind === 'badge' ? 'Scegli un brevetto…' : 'Scegli una specialità…');
    placeholder.value = '';
    const legacy = selected && !catalog.includes(selected) ? [selected] : [];
    choice.replaceChildren(placeholder, ...[...legacy, ...catalog].map(value => {
      const taken = used.has(titleKey(value)) && value !== selected;
      const option = node('option', value + (legacy.includes(value) ? ' · titolo attuale' : taken ? ' · già nei percorsi' : ''));
      option.value = value; option.disabled = taken;
      return option;
    }));
    choice.value = selected;
  }
  function closure() {
    const steps = readSteps($('path-steps')), closed = pathForm.elements.closed;
    const complete = steps.length > 0 && steps.every(step => step.done);
    $('path-closure').hidden = pathForm.elements.kind.value !== 'hunt' || (!complete && !closed.checked);
    closed.disabled = !complete && !closed.checked;
    closed.setCustomValidity(closed.checked && !complete ? 'Conquista tutte le prede o riapri la stagione togliendo la spunta.' : '');
  }
  async function openPath(item) {
    const selectedMember = pathMember();
    if (!selectedMember || item && (item.personId !== selectedMember.id || item.branch !== branch())) return;
    item = item && (pathDrafts.get(item.id) || item);
    if (item) {
      try { await acquireEditLock('paths', item.id); }
      catch (error) {
        try { await openActivityWatch('paths', item); }
        catch (watchError) {
          $('activities-status').textContent = watchError.message || error.message;
          $('activities-status').dataset.tone = 'error';
        }
        return;
      }
    }
    editingPath = item || null; pathForm.reset(); $('path-error').textContent = '';
    $('path-heading').textContent = item ? 'Gestisci percorso' : 'Nuovo percorso';
    const types = branch() === 'L/C' ? ['hunt', 'specialty'] : ['specialty', 'badge'];
    options(pathForm.elements.kind, types.map(value => [value, pathLabels[value]]));
    pathForm.elements.kind.value = item?.kind || types[0];
    pathForm.elements.kind.disabled = !!item;
    const members = [[String(selectedMember.id), selectedMember.name]];
    options(pathForm.elements.personId, members);
    if (item) pathForm.elements.personId.value = String(item.personId);
    pathForm.elements.personId.disabled = !!item;
    pathForm.elements.title.value = item?.title || (branch() === 'L/C' ? 'Stagione di caccia ' + new Date().getFullYear() : '');
    $('path-steps').replaceChildren();
    for (const step of item?.steps || []) appendStep($('path-steps'), step);
    pathForm.elements.closed.checked = !!item?.closed;
    $('delete-path').hidden = !item;
    guidance(pathForm.elements.title.value); openDialog('path-dialog', pathForm);
    queueCurrentPathDraft();
  }
  async function save(category, form, existing, payload, errorId, dialogId) {
    if (busy) return;
    busy = true; form.inert = true; form.setAttribute('aria-busy', 'true');
    $(errorId).textContent = 'Salvataggio in corso…';
    if (dialogId === 'event-dialog') {
      $('event-save-state').dataset.state = 'saving';
      $('event-save-state').textContent = 'Salvataggio in corso…';
    }
    try {
      const saved = await A.request('activities/' + category + (existing ? '/' + existing.id : ''),
        existing ? 'PATCH' : 'POST', { ...payload, branch: branch(), ...(existing ? { revision: existing.revision } : {}) });
      data[category] = [saved, ...data[category].filter(item => item.id !== saved.id)];
      if (existing) await releaseEditLock(category, existing.id);
      if (dialogId === 'event-dialog') {
        editingEvent = saved;
        originalForm = snapshot(form);
      }
      $(dialogId).close(); render();
      $('activities-status').textContent = dialogId === 'event-dialog' ? 'Attività salvata.' : 'Salvato.';
      $('activities-status').dataset.tone = 'success';
    } catch (error) {
      $(errorId).textContent = error.message;
      if (!window.NAS?.user) {
        $(dialogId).close(); $('activities-app').hidden = $('activities-search-label').hidden = true; $('activities-login').hidden = false;
        $('activities-status').textContent = error.message; data = null;
        $('events-list').replaceChildren(); $('paths-list').replaceChildren();
      }
    } finally {
      busy = false; form.inert = false; form.setAttribute('aria-busy', 'false');
      if (dialogId === 'event-dialog') updateEventSaveState();
    }
  }
  function showEventSaveSummary(payload, existing) {
    const items = [];
    const add = (label, detail) => {
      const item = node('li', undefined, 'event-confirm-item');
      item.append(node('strong', label, 'event-confirm-label'), node('span', detail, 'event-confirm-detail'));
      items.push(item);
    };
    if (existing) {
      const changed = (before, after) => JSON.stringify(before) !== JSON.stringify(after);
      const scalarFields = [
        ['Titolo', 'title', value => value || '—'],
        ['Tipo', 'kind', value => value || '—'],
        ['Data', 'date', dateLabel],
        ['Data finale', 'endDate', dateLabel],
        ['Inizio', 'startTime', value => value || '—'],
        ['Fine', 'endTime', value => value || '—'],
        ['Quota per socio', 'feeCents', value => AM.money(value || 0)],
      ];
      for (const [label, key, format] of scalarFields) {
        if (changed(existing[key] ?? '', payload[key] ?? ''))
          add(label, `${format(existing[key])} → ${format(payload[key])}`);
      }
      const memberName = id => data.members.find(member => member.id === id)?.name || `Socio ${id}`;
      const oldAttendance = new Map((existing.attendance || []).map(person => [person.personId, person]));
      for (const person of payload.attendance) {
        const before = oldAttendance.get(person.personId);
        if (!before) continue;
        const oldStatus = before.status || 'assente', nextStatus = person.status || 'assente';
        if (oldStatus !== nextStatus)
          add(`Presenza · ${memberName(person.personId)}`, `${oldStatus} → ${nextStatus}`);
        if ((before.paidCents || 0) !== (person.paidCents || 0))
          add(`Versamento · ${memberName(person.personId)}`,
            `${AM.money(before.paidCents || 0)} → ${AM.money(person.paidCents || 0)}`);
      }
      const sections = [
        ['Programma', existing.program || [], payload.program || [], item =>
          `${dateLabel(item.date)}${item.time ? ' ' + item.time : ''} · ${item.title}`],
        ['Cose da fare', existing.tasks || [], payload.tasks || [], item =>
          `${item.done ? 'Completata' : 'Da fare'} · ${item.title}`],
        ['Materiali', existing.materials || [], payload.materials || [], item =>
          `${item.title}${item.quantity != null ? ` · ${item.quantity} ${item.unit || ''}` : ''}${item.shopping ? ' · da comprare' : ''}`],
        ['Lista della spesa', existing.shopping || [], payload.shopping || [], item =>
          `${item.title}${item.quantity ? ` · ${item.quantity}` : ''}`],
        ['Torneo', existing.tournament || null, payload.tournament || null,
          value => value ? `${value.members.length} partecipanti, ${value.presentations.length} presentazioni` : 'nessun dato'],
      ];
      for (const [label, before, after, format] of sections) {
        if (payload.kind === 'messa' || !changed(before, after)) continue;
        if (label === 'Torneo') {
          const previousMembers = new Map((before?.members || []).map(person => [person.personId, person]));
          const fieldLabels = new Map([['punctuality', 'Puntualità'], ...tournamentFields]);
          const formatValue = (field, value) => {
            if (value == null) return '—';
            if (field === 'punctuality') return value ? 'Puntuale' : 'In ritardo';
            if (field === 'huntNotebook') return Number(value) === 5 ? 'Portato' : 'Non portato';
            return String(value);
          };
          for (const person of after?.members || []) {
            const previous = previousMembers.get(person.personId);
            const changes = ['punctuality', ...tournamentFields.map(([field]) => field)]
              .filter(field => (previous?.[field] ?? null) !== (person[field] ?? null))
              .map(field => `${fieldLabels.get(field)}: ${formatValue(field, previous?.[field])} → ${formatValue(field, person[field])}`);
            if (!previous && !changes.length) changes.push('Scheda di valutazione aggiunta.');
            if (changes.length) add(memberName(person.personId), changes.join(' · '));
          }
          const nextMemberIds = new Set((after?.members || []).map(person => person.personId));
          for (const person of before?.members || [])
            if (!nextMemberIds.has(person.personId)) add(memberName(person.personId), 'Scheda di valutazione rimossa.');
          const previousPresentations = new Map((before?.presentations || []).map(item => [item.unit, item.score]));
          const nextUnits = new Set((after?.presentations || []).map(item => item.unit));
          for (const item of after?.presentations || []) {
            const previous = previousPresentations.get(item.unit);
            if ((previous ?? null) !== (item.score ?? null))
              add(`Presentazione · ${item.unit}`, `${previous ?? '—'} → ${item.score ?? '—'}`);
          }
          for (const item of before?.presentations || [])
            if (!nextUnits.has(item.unit)) add(`Presentazione · ${item.unit}`, `${item.score ?? '—'} → rimossa`);
          continue;
        }
        const differences = [];
        for (let index = 0; index < Math.max(before.length, after.length); index++) {
          const previous = before[index], next = after[index];
          if (changed(previous, next))
            differences.push(`${previous ? format(previous) : 'nuovo'} → ${next ? format(next) : 'rimosso'}`);
        }
        add(label, differences.join('; '));
      }
      if (items.length === 1) add('Nessuna variazione', 'La scheda è già aggiornata.');
      $('event-confirm-summary').replaceChildren(...items);
      pendingEventSave = { payload, existing };
      $('event-confirm-dialog').showModal();
      return;
    }
    add('Attività', `${payload.title} · ${payload.kind}`);
    add('Branca', branch());
    const date = payload.endDate && payload.endDate !== payload.date
      ? `${dateLabel(payload.date)} – ${dateLabel(payload.endDate)}` : dateLabel(payload.date);
    add('Quando', `${date}${payload.startTime ? ` · ${payload.startTime}–${payload.endTime}` : ''}`);
    const labels = [['presente', 'Presenti'], ['assente', 'Assenti'],
      ['giustificato', 'Giustificati'], ['', 'Da registrare']];
    for (const [status, label] of labels) {
      const names = payload.attendance.filter(person => person.status === status)
        .map(person => data.members.find(member => member.id === person.personId)?.name || `Socio ${person.personId}`);
      if (names.length) add(`${label} · ${names.length}`,
        names.slice(0, 5).join(', ') + (names.length > 5 ? ` e altri ${names.length - 5}` : ''));
    }
    if (payload.kind === 'messa') {
      add('Dettagli Messa', 'Solo presenze; nessuna quota, programma o lista materiali.');
      if (existing?.kind === 'messa' &&
          (existing.program?.length || existing.tasks?.length || existing.materials?.length || existing.shopping?.length))
        add('Dati storici', 'I dettagli precedenti vengono conservati e non mostrati nella scheda Messa.');
    } else {
      add('Quota per socio', AM.money(payload.feeCents));
      const sums = AM.totals({ feeCents: payload.feeCents, attendance: payload.attendance });
      add('Quote', `Atteso ${AM.money(sums.expected)} · ricevuto ${AM.money(sums.paid)} · residuo ${AM.money(sums.remaining)}.`);
      const describeList = (values, describe, empty) => values.length
        ? values.slice(0, 5).map(describe).join('; ') + (values.length > 5 ? `; e altri ${values.length - 5}` : '')
        : empty;
      add(`Programma · ${payload.program.length}`,
        describeList(payload.program, moment => `${dateLabel(moment.date)}${moment.time ? ` ${moment.time}` : ''} · ${moment.title}`, 'Nessun momento.'));
      add(`Cose da fare · ${payload.tasks.length}`,
        describeList(payload.tasks, task => `${task.done ? 'Completata' : 'Da fare'} · ${task.title}`, 'Nessuna.'));
      add(`Materiali · ${payload.materials.length}`,
        describeList(payload.materials, item => `${item.title}${item.quantity != null ? ` · ${item.quantity} ${item.unit || ''}` : ''}${item.shopping ? ' · da comprare' : ''}`, 'Nessuno.'));
      add(`Lista della spesa · ${payload.shopping.length}`,
        describeList(payload.shopping, item => `${item.title}${item.quantity ? ` · ${item.quantity}` : ''}`, 'Vuota.'));
      if (payload.tournament)
        add('Torneo', `${payload.tournament.members.length} partecipanti · ${payload.tournament.presentations.length} presentazioni di sestiglia.`);
    }
    $('event-confirm-summary').replaceChildren(...items);
    pendingEventSave = { payload, existing };
    $('event-confirm-dialog').showModal();
  }
  $('event-confirm-cancel').onclick = () => {
    pendingEventSave = null;
    $('event-confirm-dialog').close();
  };
  $('event-confirm-dialog').addEventListener('cancel', event => {
    event.preventDefault();
    pendingEventSave = null;
    $('event-confirm-dialog').close();
  });
  $('event-confirm-save').onclick = () => {
    if (!pendingEventSave || busy) return;
    const pending = pendingEventSave;
    pendingEventSave = null;
    $('event-confirm-dialog').close();
    save('events', eventForm, pending.existing, pending.payload, 'event-error', 'event-dialog');
  };
  eventForm.onsubmit = event => {
    event.preventDefault();
    if (pendingEventSave || busy) return;
    if (!isMassEvent() && $('event-place').value.trim() && !$('event-program').querySelector('.activity-program-item')) {
      $('event-error').textContent = 'Aggiungi un momento al programma per salvare il luogo.';
      setEventView('programma');
      $('event-program-section').open = true;
      document.querySelector('#event-program .activity-program-day-add')?.focus();
      return;
    }
    let feeCents, attendance;
    try { feeCents = isMassEvent() ? 0 : AM.cents(eventForm.elements.fee.value); attendance = readAttendance(); }
    catch (error) { $('event-error').textContent = error.message; return; }
    const mass = isMassEvent();
    const payload = {
      kind: eventForm.elements.kind.value, title: mass ? 'Messa' : eventForm.elements.title.value, date: eventForm.elements.date.value,
      endDate: eventForm.elements.endDate.value, feeCents, attendance,
      ...(isTimedMeetingEvent() ? { startTime: eventForm.elements.startTime.value, endTime: eventForm.elements.endTime.value } : {}),
      tasks: mass ? [] : readSteps($('event-tasks')),
      program: mass ? [] : readProgram(),
      materials: mass ? [] : [...materialOptions.values()],
      shopping: mass ? [] : editingEvent?.shopping || [],
      ...(tournamentEvent(eventForm.elements.kind.value) ? { tournament: readTournament() } : {}),
    };
    showEventSaveSummary(payload, editingEvent);
  };
  pathForm.onsubmit = async event => {
    event.preventDefault();
    if (busy || pathSaving) return;
    const personId = Number(pathForm.elements.personId.value);
    if (!pathMember() || personId !== pathMember().id) {
      $('path-error').textContent = 'Scegli un socio della branca visibile.'; return;
    }
    const payload = {
      kind: pathForm.elements.kind.value, personId: Number(pathForm.elements.personId.value),
      title: pathTitle(), steps: readSteps($('path-steps')),
      closed: pathForm.elements.kind.value === 'hunt' && pathForm.elements.closed.checked,
    };
    if (payload.closed && (!payload.steps.length || !payload.steps.every(step => step.done))) {
      $('path-error').textContent = 'Completa tutte le prede prima di concludere la stagione.'; return;
    }
    if (editingPath) retainPathDraft({ ...editingPath, ...payload });
    busy = pathSaving = true; pathForm.inert = true;
    $('path-error').textContent = 'Salvataggio…'; pathForm.setAttribute('aria-busy', 'true');
    try {
      const saved = await persistPath(editingPath, payload);
      data.paths = [saved, ...data.paths.filter(item => item.id !== saved.id)];
      if (editingPath) editLocks.delete(lockKey('paths', editingPath.id));
      pathDrafts.delete(saved.id); pathSaveError = '';
      $('path-dialog').close();
      $('activities-status').textContent = 'Percorso salvato.';
    } catch (error) {
      pathSaveError = error.message + ' · Modifiche conservate; riprova senza chiudere la pagina.';
      $('path-error').textContent = pathSaveError;
    } finally {
      busy = pathSaving = false; pathForm.inert = false; pathForm.setAttribute('aria-busy', 'false'); render();
    }
  };
  $('new-event').onclick = () => openEvent();
  $('new-winter-camp').onclick = () => openEvent(null, false, false, 'winter-camp');
  $('new-path').onclick = () => openPath();
  $('delete-path').onclick = async () => {
    const saved = editingPath && data.paths.find(item => item.id === editingPath.id);
    if (!saved || busy || pathSaving) return;
    const what = { hunt: 'la stagione di caccia', specialty: 'la specialità', badge: 'il brevetto' }[saved.kind] || 'il percorso';
    if (!confirm(`Eliminare ${what} «${saved.title}» di ${saved.memberName}?\n\nTappe e prede registrate andranno perse.`)) return;
    busy = pathSaving = true; pathForm.inert = true; pathForm.setAttribute('aria-busy', 'true');
    $('path-error').textContent = 'Eliminazione in corso…';
    try {
      await A.request('activities/paths/' + saved.id, 'DELETE', { revision: saved.revision });
      editLocks.delete(lockKey('paths', saved.id));
      data.paths = data.paths.filter(item => item.id !== saved.id);
      pathDrafts.delete(saved.id); pathSaveError = ''; editingPath = null;
      $('path-dialog').close();
      $('activities-status').textContent = 'Percorso eliminato.';
    } catch (error) {
      $('path-error').textContent = 'Percorso non eliminato: ' + error.message;
    } finally {
      busy = pathSaving = false; pathForm.inert = false; pathForm.setAttribute('aria-busy', 'false'); render();
    }
  };
  $('add-event-task').onclick = () => appendStep($('event-tasks')).focus();
  $('add-event-material').onclick = addActivityMaterial;
  $('add-path-step').onclick = () => { appendStep($('path-steps')).focus(); closure(); };
  eventForm.elements.kind.onchange = () => {
    const previousKind = eventForm.dataset.previousKind;
    syncEventKindFields();
    if (isMassEvent()) setEventView('presenze');
    else if (previousKind === 'messa') setEventView('programma');
    prepareProgramDays();
    const enabled = tournamentEvent(eventForm.elements.kind.value);
    $('event-tournament').hidden = !enabled;
    if (enabled && !$('event-tournament').querySelector('.tournament-person')) {
      const attendance = readAttendance().map(person => {
        const member = data.members.find(item => item.id === person.personId);
        return { ...person, name: member?.name || '', unit: member?.unit || '' };
      });
      renderTournamentControls(attendance, null);
    }
    setEventView(eventView);
  };
  eventForm.elements.date.oninput = () => {
    if (!isMeetingEvent() && (!eventForm.elements.endDate.value || eventForm.elements.endDate.value === previousStartDate ||
        eventForm.elements.endDate.value < eventForm.elements.date.value))
      eventForm.elements.endDate.value = eventForm.elements.date.value;
    previousStartDate = eventForm.elements.date.value;
    if (isTimedMeetingEvent()) syncEventKindFields();
    else for (const date of $('event-program').querySelectorAll('input[name^="program-date-"]'))
      if (date.value < eventForm.elements.date.value || date.value > eventForm.elements.endDate.value)
        date.value = eventForm.elements.date.value;
    prepareProgramDays();
    updateEventContext();
  };
  eventForm.elements.endDate.oninput = () => {
    if (isMeetingEvent()) return;
    for (const date of $('event-program').querySelectorAll('input[name^="program-date-"]'))
      if (date.value < eventForm.elements.date.value || date.value > eventForm.elements.endDate.value)
        date.value = eventForm.elements.endDate.value;
    prepareProgramDays();
    updateEventContext();
  };
  pathForm.elements.kind.onchange = () => {
    pathForm.elements.closed.checked = false;
    pathForm.elements.title.value = pathForm.elements.kind.value === 'hunt' ? 'Stagione di caccia ' + new Date().getFullYear() : '';
    guidance(pathForm.elements.title.value);
  };
  pathForm.elements.personId.onchange = () => guidance();
  pathForm.elements.closed.onchange = closure;
  const eventTasks = $('event-tasks').closest('details');
  eventTasks.open = true; eventTasks.classList.add('event-fixed-section');
  eventTasks.querySelector(':scope > summary').addEventListener('click', event => event.preventDefault());
  $('activities-branch').onchange = () => { pathFilter.state = ''; pathFilter.kind = ''; render(); };
  $('activities-search').oninput = render;
  $('event-settings-toggle').onclick = () =>
    setEventSettingsCollapsed($('event-settings').dataset.collapsed !== 'true');
  eventForm.addEventListener('invalid', event => {
    if (event.target.closest('#event-settings')) setEventSettingsCollapsed(false);
    if (event.target.closest('#event-program-view')) setEventView('programma');
    else if (event.target.closest('#event-tournament')) setEventView('torneo');
    else if (event.target.closest('#event-people-view')) {
      $('event-member-search').value = '';
      memberFilter = '';
      setAttendanceFiltersOpen(false);
      setEventView(eventForm.elements.fee.valueAsNumber > 0 ? 'quote' : 'presenze');
    }
    let parent = event.target.parentElement;
    while (parent && parent !== eventForm) {
      if (parent.tagName === 'DETAILS') parent.open = true;
      parent = parent.parentElement;
    }
    const invalidRow = event.target.closest('.activity-program-item');
    if (invalidRow) {
      setRowOpen(invalidRow, true);
      renderDayTabs();
      if (matchMedia('(max-width: 760px)').matches && !invalidProgramSheetQueued) {
        invalidProgramSheetQueued = true;
        const invalidControl = event.target;
        queueMicrotask(() => {
          invalidProgramSheetQueued = false;
          if (invalidControl.isConnected && invalidRow.isConnected)
            openProgramSheet(invalidRow, invalidRow.querySelector('.program-row-summary'), invalidControl);
        });
      }
    }
  }, true);
  for (const control of $('event-view-nav').querySelectorAll('[data-event-view]'))
    control.onclick = () => setEventView(control.dataset.eventView);
  eventForm.elements.title.addEventListener('input', updateEventContext);
  eventForm.elements.fee.oninput = () => {
    updateAttendance();
    updateEventContext();
  };
  $('event-place').oninput = () => {
    activityPlaceChanged = true;
    for (const place of $('event-program').querySelectorAll('input[name^="program-place-"]'))
      place.value = $('event-place').value;
    for (const label of $('event-program').querySelectorAll('.program-legacy-place')) label.hidden = true;
    $('event-place-note').hidden = true; $('event-place-note').dataset.mixed = '';
  };
  eventForm.addEventListener('input', updateEventSaveState);
  eventForm.addEventListener('input', event => {
    updateProgramTimeline();
    if (event.target.matches('[data-material-name], [data-material-quantity], [data-material-unit]'))
      renderMaterialsSummary();
    if (event.target.matches('#tournament-members [data-tournament-field], #tournament-members [data-presentation]'))
      syncTournamentMobile();
  });
  eventForm.addEventListener('change', updateEventSaveState);
  eventForm.addEventListener('change', event => {
    if (event.target.matches('#tournament-members [data-tournament-field], #tournament-members [data-presentation]'))
      syncTournamentMobile();
  });
  eventForm.addEventListener('click', () => queueMicrotask(updateEventSaveState));
  $('event-member-search').oninput = filterAttendance;
  $('event-filters-toggle').onclick = () =>
    setAttendanceFiltersOpen($('event-filters-panel').hidden);
  $('event-filters').querySelectorAll('[data-member-filter]').forEach(filter => {
    filter.onclick = () => {
      memberFilter = filter.dataset.memberFilter;
      filterAttendance();
    };
  });
  $('event-filters-panel').onkeydown = event => {
    if (event.key !== 'Escape') return;
    setAttendanceFiltersOpen(false);
    $('event-filters-toggle').focus();
  };
  $('activity-material-name').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); $('activity-material-quantity').focus(); }
  });
  $('activity-material-quantity').addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); $('activity-material-unit').focus(); }
  });
  for (const filter of $('event-program-view').querySelectorAll('[data-material-filter]'))
    filter.onclick = () => {
      materialFilter = filter.dataset.materialFilter;
      for (const option of $('event-program-view').querySelectorAll('[data-material-filter]'))
        option.setAttribute('aria-pressed', String(option === filter));
      renderMaterialsSummary();
      filter.focus();
    };
  function selectLinkedSection() {
    if (!data) return;
    const section = location.hash.slice(1);
    if (!['events-panel', 'paths-panel', 'tournament-panel'].includes(section)) return;
    const tab = document.querySelector(`[data-section-target="${section}"]`);
    if (!tab.hidden) tab.click();
  }
  window.addEventListener('hashchange', selectLinkedSection);
  async function load() {
    $('activities-retry').hidden = true;
    $('activities-status').textContent = 'Caricamento…';
    try {
      const [activities, members] = await Promise.all([
        A.request('activities'), A.request('members'),
      ]);
      data = activities; attendanceUnits = members?.units || [];
      options($('activities-branch'), data.branches.map(branch => [branch, branch]));
      const singleBranch = data.branches.length === 1;
      const linkedMember = data.members.find(member => String(member.id) === linkedMemberId &&
        data.branches.includes(member.branch));
      if (linkedMember) $('activities-branch').value = linkedMember.branch;
      $('activities-branch').closest('label').hidden = singleBranch;
      $('activities-app').hidden = $('activities-search-label').hidden = false; render(); $('activities-status').textContent = '';
      const params = new URLSearchParams(location.search), eventId = params.get('event');
      selectLinkedSection();
      if (eventId) {
        const event = data.events.find(item => String(item.id) === eventId);
        if (event) {
          $('activities-branch').value = event.branch; render();
          await openEvent(event, params.get('presenze') === '1', params.get('vista') === 'torneo');
          const view = params.get('ora') === '1' ? 'ora' : params.get('vista') ||
            (params.get('presenze') === '1' ? 'presenze' : 'programma');
          setEventView(view);
          if (view === 'ora') queueMicrotask(() => $('event-live').focus());
          if (params.get('filtro') === 'unpaid') {
            memberFilter = 'unpaid'; setAttendanceFiltersOpen(true); filterAttendance();
          }
        }
        else {
          $('activities-status').textContent = 'Attività non disponibile o fuori dalla tua branca.';
          $('activities-status').dataset.tone = 'error';
        }
      } else if (new URLSearchParams(location.search).get('new') === 'campo-invernale' &&
          data.branches.includes('E/G')) {
        $('activities-branch').value = 'E/G'; render(); openEvent(null, false, false, 'winter-camp');
      }
    } catch (error) {
      $('activities-status').textContent = error.message; $('activities-status').dataset.tone = 'error';
      $('activities-retry').hidden = !window.NAS?.user; $('activities-login').hidden = !!window.NAS?.user;
    }
  }
  $('activities-retry').onclick = load;
  if (window.NAS?.user && (window.NAS.user.admin || kinds[window.NAS.user.serviceBranch])) load();
  else $('activities-login').hidden = false;
  pathFilterToggle.onclick = () => setPathFiltersOpen($('paths-filter-panel').hidden);
  $('paths-filter-panel').onkeydown = event => {
    if (event.key !== 'Escape' || !compactPathFilters.matches) return;
    setPathFiltersOpen(false);
    pathFilterToggle.focus();
  };
})();
