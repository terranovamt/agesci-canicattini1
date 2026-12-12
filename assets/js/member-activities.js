(function () {
  'use strict';
  const $ = id => document.getElementById(id), AM = window.ACTIVITIES_MODEL;
  const panel = $('member-activities'), list = $('member-activities-list'), feedback = $('member-activities-status');
  let generation = 0, events = [];
  function node(tag, text) {
    const element = document.createElement(tag); element.textContent = text; return element;
  }
  function render() {
    const showAll = $('member-activities-all').checked;
    const onlyOutstanding = $('member-activities-dues').checked;
    const visible = events.filter(event => (showAll || event.status === 'presente') &&
      (!onlyOutstanding || event.feeCents > event.paidCents));
    list.replaceChildren(...visible.map(event => {
      const card = document.createElement('li');
      card.className = 'member-history-row';
      const marker = node('span', '');
      marker.className = 'member-history-marker';
      marker.dataset.status = event.status || 'da registrare';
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
      const date = new Date(event.date + 'T12:00:00').toLocaleDateString('it-IT');
      const time = node('time', date); time.dateTime = event.date;
      const status = node('span', event.status || 'Da registrare');
      status.className = 'member-history-status'; status.dataset.status = event.status || '';
      const meta = document.createElement('p');
      meta.className = 'member-history-meta';
      if (event.branch) meta.append(node('span', event.branch));
      meta.append(status);
      heading.append(kind, title, time);
      content.append(heading, meta);
      const expected = Math.max(0, event.feeCents || 0);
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
        events = [...result.events].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
        const remaining = events.reduce((sum, event) =>
          sum + Math.max(0, event.feeCents - event.paidCents), 0);
        balance.textContent = 'Da ricevere · ' + AM.money(remaining);
        balance.dataset.outstanding = remaining ? 'yes' : 'no';
        const count = events.filter(event => event.status === 'presente').length;
        $('member-activities-summary').textContent = 'Storico attività · ' +
          count + (count === 1 ? ' partecipazione' : ' partecipazioni');
        feedback.textContent = '';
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
