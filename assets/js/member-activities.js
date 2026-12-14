(function () {
  'use strict';
  const $ = id => document.getElementById(id), AM = window.ACTIVITIES_MODEL;
  const panel = $('member-activities'), list = $('member-activities-list'), feedback = $('member-activities-status');
  const summary = $('member-attendance-summary');
  const overview = $('member-attendance'), grid = $('member-attendance-grid'), detail = $('member-attendance-detail');
  const toolbar = $('member-history-toolbar'), dues = $('member-activities-dues');
  const symbols = { presente: '✓', assente: '×', giustificato: '~' };
  let generation = 0, events = [];
  const expectedFee = event => event.status === 'presente' ? Math.max(0, event.feeCents || 0) : 0;
  const residual = event => Math.max(0, expectedFee(event) - (event.paidCents || 0));
  function node(tag, text) {
    const element = document.createElement(tag); element.textContent = text; return element;
  }
  function renderSummary() {
    const groups = [
      ['presente', 'Presenze'], ['assente', 'Assenze'], ['giustificato', 'Giustificate'],
    ];
    summary.replaceChildren(...groups.flatMap(([status, label]) => {
      const count = events.filter(event => event.status === status).length;
      if (status === 'giustificato' && !count) return [];
      const item = node('li', label);
      item.prepend(node('strong', count));
      return [item];
    }));
    summary.hidden = !events.length;
  }
  const dateLabel = date => new Date(date + 'T12:00:00').toLocaleDateString('it-IT');
  const dates = event => dateLabel(event.date) +
    (event.endDate && event.endDate !== event.date ? ' – ' + dateLabel(event.endDate) : '');
  function renderOverview() {
    grid.replaceChildren();
    detail.textContent = 'Seleziona un’attività per vederne il dettaglio.';
    for (const event of events.slice(0, 12)) {
      const label = `${event.kind || 'Attività'} · ${dates(event)} · ${event.status}`;
      const button = node('button', symbols[event.status] + ' ' + dateLabel(event.date).split('/').slice(0, 2).join('/'));
      button.type = 'button';
      button.dataset.kind = event.kind;
      button.setAttribute('aria-label', `${event.title} · ${label}`);
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => {
        grid.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-pressed', 'true');
        const link = node('a', event.title);
        link.href = 'attivita.html?event=' + event.id;
        detail.replaceChildren(link, document.createTextNode(' · ' + label +
          (residual(event) ? ' · Da ricevere ' + AM.money(residual(event)) : '')));
      };
      grid.append(button);
    }
    overview.hidden = !events.length;
  }
  function render() {
    const visible = dues.checked ? events.filter(event => residual(event) > 0) : events;
    $('member-history-count').textContent = dues.checked ? `${visible.length} di ${events.length} attività`
      : `${events.length} ${events.length === 1 ? 'attività registrata' : 'attività registrate'}`;
    list.replaceChildren(...visible.map(event => {
      const card = document.createElement('li');
      card.className = 'member-history-row';
      const marker = node('span', '');
      marker.className = 'member-history-marker';
      marker.dataset.status = event.status;
      marker.setAttribute('aria-hidden', 'true');
      const content = document.createElement('div');
      content.className = 'member-history-content';
      const heading = document.createElement('div');
      heading.className = 'member-history-heading';
      const kind = node('span', event.kind || 'Attività');
      kind.className = 'member-history-kind';
      const link = node('a', event.title);
      link.href = 'attivita.html?event=' + event.id;
      const title = document.createElement('h4'); title.append(link);
      const time = node('time', dates(event)); time.dateTime = event.date;
      const status = node('span', event.status);
      status.className = 'member-history-status'; status.dataset.status = event.status;
      const meta = document.createElement('p');
      meta.className = 'member-history-meta';
      if (event.branch) meta.append(node('span', event.branch));
      meta.append(kind, status);
      heading.append(title, time);
      content.append(heading, meta);
      const expected = expectedFee(event);
      const paid = Math.max(0, event.paidCents || 0);
      const outstanding = Math.max(0, expected - paid);
      const feeDetails = [];
      if (expected) feeDetails.push('Quota ' + AM.money(expected));
      if (paid) feeDetails.push('Versato ' + AM.money(paid));
      if (outstanding) feeDetails.push('Da ricevere ' + AM.money(outstanding));
      if (paid > expected) feeDetails.push('In più ' + AM.money(paid - expected));
      if (feeDetails.length) {
        const fee = node('p', feeDetails.join(' · '));
        fee.className = 'member-history-fee';
        content.append(fee);
      }
      card.append(marker, content);
      return card;
    }));
    if (!visible.length) list.append(node('li', dues.checked
      ? 'Nessuna quota da ricevere.'
      : 'Nessuna attività registrata per questo socio nelle branche accessibili.'));
  }
  window.MEMBER_ACTIVITIES = {
    async load(member) {
      const token = ++generation;
      panel.hidden = !member || window.SOCI_MODEL.isAdult(member);
      panel.open = true; list.replaceChildren(); feedback.textContent = ''; events = [];
      summary.hidden = true;
      overview.hidden = true; overview.open = window.matchMedia('(min-width: 901px) and (min-height: 501px)').matches;
      const balance = $('member-outstanding');
      $('member-dues').hidden = true;
      balance.hidden = panel.hidden; balance.textContent = panel.hidden ? '' : 'Saldo attività · caricamento…';
      dues.checked = false;
      $('member-activities-summary').textContent = 'Attività e quote';
      $('member-activities-retry').hidden = true;
      toolbar.hidden = true;
      if (panel.hidden) return;
      feedback.textContent = 'Caricamento partecipazioni…';
      try {
        const result = await window.ACCESSO.request('activities/members/' + member.id);
        if (token !== generation) return;
        if (!Array.isArray(result.events)) throw new Error('Storico attività non valido');
        const now = AM.clock();
        events = result.events.filter(event => Object.hasOwn(symbols, event.status) &&
          (event.date < now.date || event.date === now.date && (!event.startTime || event.startTime <= now.time)))
          .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
        const remaining = events.reduce((sum, event) => sum + residual(event), 0);
        balance.hidden = true;
        $('member-dues-amount').textContent = AM.money(remaining);
        $('member-dues').hidden = remaining === 0;
        $('member-activities-summary').textContent = 'Storico attività';
        feedback.textContent = '';
        toolbar.hidden = events.length === 0;
        renderSummary();
        renderOverview();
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
    showDues() {
      panel.open = true;
      dues.checked = true;
      render();
      dues.focus();
    },
  };
  dues.onchange = render;
})();
