const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  categories, standings, olympiadStandings, scoutingSeasonStartYear,
  scoutingSeasonLabel, inScoutingSeason, eventsForScoutingSeason,
} = require("../assets/js/tournament-model.js");

test("LC tournament percentages normalize by category and sestiglia membership", () => {
  const members = [
    ...Array.from({ length: 7 }, (_, index) => ({
      personId: index + 1, unit: "Bianchi",
      punctuality: index < 5 ? true : null,
      loyalty: index < 5 ? 5 : null,
      balooRules: index < 5 ? 5 : null,
      huntNotebook: index < 5 ? 5 : null,
      style: index < 5 ? 5 : null,
      behavior: index < 5 ? 2 : null,
      eye: index < 5 ? 5 : null,
    })),
    ...Array.from({ length: 4 }, (_, index) => ({
      personId: index + 8, unit: "Rossi",
      punctuality: index < 2 ? true : null,
      loyalty: index < 2 ? 5 : null,
      balooRules: index < 2 ? 5 : null,
      huntNotebook: index < 2 ? 5 : null,
      style: index < 2 ? 5 : null,
      behavior: index < 2 ? 2 : null,
      eye: index < 2 ? 5 : null,
    })),
  ];
  const attendance = members.map(person => ({
    personId: person.personId,
    status: person.personId <= 5 || person.personId >= 8 && person.personId <= 9 ? "presente" : "assente",
  }));
  const results = standings(members, attendance, [
    { unit: "Bianchi", score: 5 }, { unit: "Rossi", score: 5 },
  ]);
  const bianchi = results.find(item => item.unit === "Bianchi");
  const rossi = results.find(item => item.unit === "Rossi");
  assert.equal(bianchi.members, 7);
  assert.equal(bianchi.present, 5);
  assert.equal(bianchi.values.presence, 5 / 7 * 100);
  assert.equal(bianchi.values.punctuality, 100,
    "five punctual attendees out of seven roster members still score 100% in punctuality");
  assert.equal(bianchi.values.loyalty, 100);
  assert.equal(bianchi.values.style, 100);
  assert.equal(bianchi.values.behavior, 40);
  assert.equal(Object.hasOwn(bianchi.values, "eye"), false, "legacy eye scores are not tournament parameters");
  assert.equal(bianchi.values.presentation, 100);
  assert.equal(rossi.values.punctuality, 100);
  assert.equal(rossi.values.loyalty, 100);
  assert.equal(categories.length, 8);
  assert.equal(Object.hasOwn(bianchi.values, "total"), false);
});

test("unrecorded tournament scores are excluded instead of silently counting as zero", () => {
  const result = standings([
    { personId: 1, unit: "Verdi", punctuality: null, loyalty: null },
    { personId: 2, unit: "Verdi", punctuality: null, loyalty: null },
  ], [
    { personId: 1, status: "presente" },
    { personId: 2, status: "assente" },
  ], []);
  assert.equal(result[0].values.presence, 50);
  assert.equal(result[0].values.punctuality, null);
  assert.equal(result[0].values.loyalty, null);
  assert.equal(Object.hasOwn(result[0].values, "total"), false);
});

test("style and behavior remain separate, independently ranked categories", () => {
  const result = standings([
    { personId: 1, unit: "Lupi", style: 5, behavior: null, loyalty: 5 },
  ], [{ personId: 1, status: "presente" }], []);
  assert.equal(result[0].values.style, 100);
  assert.equal(result[0].values.behavior, null);
});

test("scouting seasons switch at the October 1 boundary for both tournament branches", () => {
  assert.equal(scoutingSeasonStartYear("2026-09-30"), 2025);
  assert.equal(scoutingSeasonStartYear("2026-10-01"), 2026);
  assert.equal(scoutingSeasonStartYear("2027-09-30"), 2026);
  assert.equal(scoutingSeasonStartYear("not-a-date"), null);
  assert.equal(scoutingSeasonLabel(2026), "2026/27");
  assert.equal(inScoutingSeason("2026-09-30", 2025), true);
  assert.equal(inScoutingSeason("2026-10-01", 2025), false);
  assert.deepEqual(eventsForScoutingSeason([
    { date: "2026-09-30", title: "Ultimo giorno" },
    { date: "2026-10-01", title: "Nuovo anno scout" },
  ], 2026).map(event => event.title), ["Nuovo anno scout"]);
});

test("E/G games on September 30 and October 1 belong to different scouting seasons", () => {
  const events = [{ id: 1, date: "2026-10-01", program: [
    { date: "2026-09-30", title: "Ultimo gioco", olympiad: { scores: [
      { unit: "Aquile", points: 3 }, { unit: "Lupi", points: 1 },
    ] } },
    { date: "2026-10-01", title: "Primo gioco", olympiad: { scores: [
      { unit: "Aquile", points: 7 }, { unit: "Lupi", points: 2 },
    ] } },
  ] }];
  const previousSeason = olympiadStandings(events, [], 2025);
  const currentSeason = olympiadStandings(events, [], 2026);
  assert.deepEqual(previousSeason.games.map(game => game.title), ["Ultimo gioco"]);
  assert.deepEqual(currentSeason.games.map(game => game.title), ["Primo gioco"]);
});

test("E/G Olympics total classified game points per scouting season and keep ties", () => {
  const result = olympiadStandings([
    { id: 1, title: "Uscita", date: "2026-12-01", program: [
      { title: "Staffetta", olympiad: { scores: [
        { unit: "Aquile", points: 4 }, { unit: "Lupi", points: 2 }, { unit: "Leoni", points: 0 },
      ] } },
      { title: "Gioco non classificato", olympiad: { scores: [{ unit: "Aquile", points: 100 }] } },
    ] },
    { id: 2, title: "Riunione", date: "2026-12-08", program: [
      { title: "Percorso", olympiad: { scores: [
        { unit: "Aquile", points: 5 }, { unit: "Lupi", points: 5 }, { unit: "Leoni", points: 1 },
      ] } },
    ] },
    { id: 3, title: "Giochi anno precedente", date: "2025-12-01", program: [
      { title: "Gioco precedente", olympiad: { scores: [
        { unit: "Aquile", points: 100 }, { unit: "Lupi", points: 50 }, { unit: "Leoni", points: 0 },
      ] } },
    ] },
  ], ["Aquile", "Lupi", "Leoni", "Volpi"], "2026");
  assert.deepEqual(result.standings, [
    { unit: "Aquile", points: 9, games: 2, rank: 1 },
    { unit: "Lupi", points: 7, games: 2, rank: 2 },
    { unit: "Leoni", points: 1, games: 2, rank: 3 },
    { unit: "Volpi", points: 0, games: 0, rank: 4 },
  ]);
  assert.equal(result.games.length, 2);
  assert.deepEqual(result.games[1].entries.map(entry => [entry.unit, entry.rank]), [
    ["Aquile", 1], ["Lupi", 1], ["Leoni", 3],
  ]);
  const previousYear = olympiadStandings([
    { id: 3, title: "Giochi anno precedente", date: "2025-12-01", program: [
      { title: "Gioco precedente", olympiad: { scores: [
        { unit: "Aquile", points: 100 }, { unit: "Lupi", points: 50 }, { unit: "Leoni", points: 0 },
      ] } },
    ] },
  ], ["Aquile", "Lupi", "Leoni", "Volpi"], "2025");
  assert.deepEqual(previousYear.standings.map(entry => [entry.unit, entry.points]), [
    ["Aquile", 100], ["Lupi", 50], ["Leoni", 0], ["Volpi", 0],
  ]);
});
