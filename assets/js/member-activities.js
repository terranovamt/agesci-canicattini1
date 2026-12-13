(function () {
  'use strict';
  const $ = id => document.getElementById(id), AM = window.ACTIVITIES_MODEL;
  const panel = $('member-activities'), list = $('member-activities-list'), feedback = $('member-activities-status');
  const defaultDetail = 'Tocca un quadratino per vedere data e dettagli.';
  let generation = 0, events = [], currentMember = null, selectedDay = null;
  function node(tag, text) {
    const element = document.createElement(tag); element.textContent = text; return element;
  }
  function eventKind(event) {
    const kind = String(event.kind || '').toLocaleLowerCase('it');
    if (kind === 'caccia' || kind === 'route') return 'uscita';
    return ['riunione', 'messa', 'uscita'].includes(kind) ? kind : 'riunione';
  }
  function kindLabel(event) {
    const kind = eventKind(event);
    if (kind === 'riunione') return 'Riunione';
    if (kind === 'messa') return 'Messa';
    return ({ 'L/C': 'Caccia', 'E/G': 'Uscita', 'R/S': 'Route', Adulti: 'Uscita' })[event.branch] || 'Uscita';
  }
  function statusLabel(status) {
    return ['presente', 'assente', 'giustificato'].includes(status) ? status : 'da registrare';
  }
  function visualStatus(status) {
    return status === 'presente' ? 'presente' :
      status === 'assente' || status === 'giustificato' ? 'assente' : 'da registrare';
  }
  function parseDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    return date.getFullYear() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 &&
      date.getDate() === Number(match[3]) ? date : null;
  }
  function eventRange(event) {
    const start = parseDate(event.date), end = parseDate(event.endDate || event.date);
    if (!start || !end || end < start) return [];
    const days = [];
    for (const date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
      days.push({ event, date: new Date(date), day: days.length + 1, total: 0 });
    }
    for (const day of days) day.total = days.length;
    return days;
  }
  function formatDate(date, options) {
    return date.toLocaleDateString('it-IT', options);
  }
  function dayKey(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' +
      String(date.getDate()).padStart(2, '0');
  }
  function isOutstanding(event) {
    return event.due === true || event.due === undefined &&
      event.status === 'presente' && (event.feeCents || 0) > (event.paidCents || 0);
  }
  function historyDate(event) {
    const days = eventRange(event);
    if (days.length < 2) return parseDate(event.date)?.toLocaleDateString('it-IT') || event.date;
    const start = days[0].date, end = days[days.length - 1].date;
    const startLabel = formatDate(start, { day: '2-digit', month: '2-digit' });
    const endLabel = formatDate(end, {
      day: '2-digit', month: '2-digit',
      ...(start.getFullYear() !== end.getFullYear() ? { year: 'numeric' } : {}),
    });
    return startLabel + ' – ' + endLabel + ' · ' + days.length + ' giorni';
  }
  function renderOverview() {
    const counts = $('member-activities-counts');
    const present = events.filter(event => event.status === 'presente').length;
    const absent = events.filter(event => ['assente', 'giustificato'].includes(event.status)).length;
    const pending = events.filter(event => !['presente', 'assente', 'giustificato'].includes(event.status)).length;
    counts.replaceChildren(...[
      ['Presenze', present],
      ['Assenze', absent],
      ['Da registrare', pending],
    ].map(([label, count]) => {
      const item = document.createElement('li');
      const value = node('strong', String(count));
      item.append(value, node('span', label));
      return item;
    }));

    const legend = $('member-activities-kind-legend');
    legend.replaceChildren(...['riunione', 'messa', 'uscita'].map(kind => {
      const item = document.createElement('li');
      const dot = node('i', '');
      dot.className = 'member-activities-kind-dot';
      dot.dataset.kind = kind;
      dot.setAttribute('aria-hidden', 'true');
      item.append(dot, node('span', kindLabel({ kind, branch: currentMember?.branch })));
      return item;
    }));
  }
  function renderDetail(day) {
    const detail = $('member-activities-detail');
    if (!day) {
      detail.textContent = defaultDetail;
      return;
    }
    const { event, date, day: dayNumber, total } = day;
    const dot = node('i', '');
    dot.className = 'member-activities-kind-dot';
    dot.dataset.kind = eventKind(event);
    dot.setAttribute('aria-hidden', 'true');
    const title = node('strong', event.title);
    const badge = node('span', statusLabel(event.status));
    badge.className = 'member-activities-status-badge';
    badge.dataset.status = visualStatus(event.status);
    const summary = node('p', kindLabel(event) + ' · ' +
      formatDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
    const content = [dot, title, badge, summary];
    if (total > 1) content.push(node('p', 'giorno ' + dayNumber + ' di ' + total));
    const feeCents = Math.max(0, event.feeCents || 0);
    const paidCents = Math.max(0, event.paidCents || 0);
    const amounts = [];
    if (feeCents) amounts.push('Quota ' + AM.money(feeCents));
    if (feeCents || paidCents) amounts.push('Versato ' + AM.money(paidCents));
    if (amounts.length) content.push(node('p', amounts.join(' · ')));
    detail.replaceChildren(...content);
  }
  function renderGrid() {
    const grid = $('member-activities-grid');
    const days = events.flatMap(event => eventRange(event)).sort((a, b) =>
      dayKey(b.date).localeCompare(dayKey(a.date)) ||
      b.event.date.localeCompare(a.event.date) || Number(b.event.id) - Number(a.event.id));
    const today = dayKey(new Date());
    grid.replaceChildren(...days.map(day => {
      const { event, date } = day;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'member-activities-day';
      const kind = eventKind(event), status = statusLabel(event.status);
      button.dataset.kind = kind;
      button.dataset.status = visualStatus(event.status);
      if (dayKey(date) === today) button.classList.add('is-today');
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label',
        formatDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) +
        ': ' + kindLabel(event) + ', ' + status);
      button.addEventListener('click', () => {
        if (selectedDay === button) {
          button.setAttribute('aria-pressed', 'false');
          selectedDay = null;
          renderDetail(null);
          return;
        }
        selectedDay?.setAttribute('aria-pressed', 'false');
        selectedDay = button;
        button.setAttribute('aria-pressed', 'true');
        renderDetail(day);
      });
      return button;
    }));
    $('member-activities-grid-empty').hidden = days.length > 0;
  }
  function render() {
    const showAll = $('member-activities-all').checked;
    const onlyOutstanding = $('member-activities-dues').checked;
    const visible = events.filter(event => (showAll || event.status === 'presente') &&
      (!onlyOutstanding || isOutstanding(event)));
    list.replaceChildren(...visible.map(event => {
      const card = document.createElement('li');
      card.className = 'member-history-row';
      const marker = node('i', '');
      marker.className = 'member-activities-kind-dot';
      marker.dataset.kind = eventKind(event);
      marker.setAttribute('aria-hidden', 'true');
      const content = document.createElement('div');
      content.className = 'member-history-content';
      const link = node('a', event.title);
      link.href = 'attivita.html?event=' + event.id;
      const title = document.createElement('h4'); title.append(link);
      const summary = node('p', kindLabel(event) + (event.branch ? ' · ' + event.branch : '') +
        ' · ' + historyDate(event) +
        (event.status === 'presente' ? '' : ' · ' + statusLabel(event.status)));
      summary.className = 'member-history-meta';
      content.append(title, summary);
      const expected = Math.max(0, event.feeCents || 0);
      const paid = Math.max(0, event.paidCents || 0);
      const outstanding = Math.max(0, expected - paid);
      if (expected || paid) {
        const fee = document.createElement('p');
        fee.className = 'member-history-fee';
        if (isOutstanding(event)) fee.classList.add('has-outstanding');
        const feeDetails = [];
        if (expected) feeDetails.push('Quota ' + AM.money(expected));
        if (expected || paid) feeDetails.push('Versato ' + AM.money(paid));
        if (isOutstanding(event)) feeDetails.push('Da ricevere ' + AM.money(outstanding));
        if (paid > expected) feeDetails.push('In più ' + AM.money(paid - expected));
        fee.textContent = feeDetails.join(' · ');
        content.append(fee);
      }
      card.append(marker, content);
      return card;
    }));
    if (!visible.length) list.append(node('li', onlyOutstanding
      ? 'Nessuna quota da ricevere.'
      : showAll ? 'Nessuna attività registrata per questo socio nelle branche accessibili.'
        : 'Nessuna presenza confermata. Attiva «Anche assenze e da registrare» per vedere tutto.'));
  }
  window.MEMBER_ACTIVITIES = {
    async load(member) {
      const token = ++generation;
      panel.hidden = !member || window.SOCI_MODEL.isAdult(member);
      panel.open = true; list.replaceChildren(); feedback.textContent = ''; events = [];
      selectedDay = null;
      renderDetail(null);
      $('member-activities-grid').replaceChildren();
      $('member-activities-grid-empty').hidden = true;
      $('member-activities-counts').replaceChildren();
      $('member-activities-kind-legend').replaceChildren();
      const balance = $('member-outstanding');
      balance.hidden = panel.hidden; balance.textContent = panel.hidden ? '' : 'Saldo attività · caricamento…';
      balance.dataset.outstanding = '';
      $('member-activities-all').checked = false;
      $('member-activities-dues').checked = false;
      $('member-activities-summary').textContent = 'Attività e quote';
      $('member-activities-retry').hidden = true;
      if (panel.hidden) return;
      feedback.textContent = 'Caricamento partecipazioni…';
      try {
        const result = await window.ACCESSO.request('activities/members/' + member.id);
        if (token !== generation) return;
        if (!Array.isArray(result.events)) throw new Error('Storico attività non valido');
        currentMember = member;
        events = [...result.events].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
        const remaining = events.reduce((sum, event) => sum +
          (isOutstanding(event) ? Math.max(0, event.feeCents - event.paidCents) : 0), 0);
        balance.textContent = 'Da ricevere · ' + AM.money(remaining);
        balance.dataset.outstanding = remaining ? 'yes' : 'no';
        const count = events.filter(event => event.status === 'presente').length;
        $('member-activities-summary').textContent = 'Storico attività · ' +
          count + (count === 1 ? ' partecipazione' : ' partecipazioni');
        feedback.textContent = '';
        renderOverview();
        renderGrid();
        render();
      } catch (error) {
        if (token !== generation) return;
        list.replaceChildren();
        balance.textContent = 'Saldo attività non disponibile';
        feedback.textContent = 'Storico non disponibile: ' + error.message;
        $('member-activities-retry').hidden = false;
        $('member-activities-retry').onclick = () => { window.MEMBER_ACTIVITIES.load(member).then(() => { panel.open = true; }); };
      }
    },
  };
  $('member-activities-all').onchange = render;
  $('member-activities-dues').onchange = render;
})();
