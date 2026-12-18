(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.TOURNAMENT_MODEL = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const categories = [
    { key: 'presentation', label: 'Presentazione', type: 'group' },
    { key: 'presence', label: 'Presenza', type: 'attendance' },
    { key: 'punctuality', label: 'Puntualità', type: 'boolean' },
    { key: 'loyalty', label: 'Lealtà', type: 'points' },
    { key: 'balooRules', label: 'Regole di Baloo', type: 'points' },
    { key: 'huntNotebook', label: 'Quaderno di caccia', type: 'points' },
    { key: 'style', label: 'Stile', type: 'points' },
    { key: 'behavior', label: 'Comportamento', type: 'points' },
  ];
  const score = value => Number.isInteger(value) && value >= 0 && value <= 5 ? value * 20 : null;
  function scoutingSeasonStartYear(date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(date || ''));
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth) return null;
    return month >= 10 ? year : year - 1;
  }
  function scoutingSeasonLabel(startYear) {
    const year = Number(startYear);
    return Number.isInteger(year) ? `${year}/${String(year + 1).slice(-2).padStart(2, '0')}` : '';
  }
  function inScoutingSeason(date, startYear) {
    const year = Number(startYear);
    return Number.isInteger(year) && scoutingSeasonStartYear(date) === year;
  }
  function eventsForScoutingSeason(events, startYear) {
    return events.filter(event => inScoutingSeason(event.date, startYear));
  }
  function standings(members, attendance, presentationScores) {
    const presence = new Map(attendance.map(person => [person.personId, person.status === 'presente']));
    const groups = new Map();
    for (const member of members) {
      const unit = member.unit || 'Senza sestiglia';
      if (!groups.has(unit)) groups.set(unit, []);
      groups.get(unit).push(member);
    }
    return [...groups].map(([unit, people]) => {
      const values = {};
      const present = people.filter(person => presence.get(person.personId));
      values.presence = people.length ? present.length / people.length * 100 : null;
      values.presentation = score(presentationScores.find(item => item.unit === unit)?.score);
      const punctual = present.filter(person => typeof person.punctuality === 'boolean');
      values.punctuality = punctual.length
        ? punctual.filter(person => person.punctuality).length / punctual.length * 100 : null;
      for (const key of ['loyalty', 'balooRules', 'huntNotebook', 'style', 'behavior']) {
        const rated = present.map(person => score(person[key])).filter(value => value !== null);
        values[key] = rated.length ? rated.reduce((sum, value) => sum + value, 0) / rated.length : null;
      }
      return { unit, members: people.length, present: present.length, values };
    }).sort((a, b) => a.unit.localeCompare(b.unit, 'it'));
  }
  function olympiadStandings(events, units = [], seasonStartYear = '') {
    const totals = new Map(units.filter(unit => typeof unit === 'string' && unit.trim()).map(unit =>
      [unit, { unit, points: 0, games: 0 }]));
    const games = [];
    for (const event of events) {
      for (const moment of event.program || []) {
        if (seasonStartYear !== '' && !inScoutingSeason(moment.date || event.date, seasonStartYear)) continue;
        const scores = new Map();
        for (const entry of moment.olympiad?.scores || []) {
          if (typeof entry.unit === 'string' && Number.isInteger(entry.points) && entry.points >= 0)
            scores.set(entry.unit, entry.points);
        }
        if (scores.size < 2) continue;
        const sorted = [...scores].map(([unit, points]) => ({ unit, points }))
          .sort((a, b) => b.points - a.points || a.unit.localeCompare(b.unit, 'it'));
        let previousPoints = null, rank = 0;
        const entries = sorted.map((entry, index) => {
          if (entry.points !== previousPoints) rank = index + 1;
          previousPoints = entry.points;
          const total = totals.get(entry.unit) || { unit: entry.unit, points: 0, games: 0 };
          total.points += entry.points;
          total.games++;
          totals.set(entry.unit, total);
          return { ...entry, rank };
        });
        games.push({
          eventId: event.id, eventTitle: event.title,
          date: moment.date || event.date, time: moment.time || '', title: moment.title,
          entries,
        });
      }
    }
    const standings = [...totals.values()].sort((a, b) =>
      b.points - a.points || a.unit.localeCompare(b.unit, 'it'));
    let previousPoints = null, rank = 0;
    standings.forEach((entry, index) => {
      if (entry.points !== previousPoints) rank = index + 1;
      previousPoints = entry.points;
      entry.rank = rank;
    });
    return { standings, games };
  }
  return {
    categories, standings, olympiadStandings,
    scoutingSeasonStartYear, scoutingSeasonLabel, inScoutingSeason, eventsForScoutingSeason,
  };
});
