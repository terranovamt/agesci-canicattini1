const assert = require("node:assert/strict");
const { test } = require("node:test");
const M = require("../assets/js/activities-model.js");

test("euro input uses exact cents and rejects negative, fractional or non-finite amounts", () => {
  for (const [input, expected] of [["0", 0], ["0,10", 10], ["10.25", 1025], ["123.4", 12340], ["1000000", 100000000]])
    assert.equal(M.cents(input), expected);
  for (const input of ["", "-1", "1.001", "1,002", "NaN", "Infinity", "1e2", "1000000.01", "12 34"])
    assert.throws(() => M.cents(input), Error, input);
});

test("fees and received amounts are counted only for present members", () => {
  assert.deepEqual(M.totals({ feeCents: 1025, attendance: [
    { status: "presente", due: true, paidCents: 500 },
    { status: "presente", due: true, paidCents: 1500 },
    { status: "assente", due: false, paidCents: 100 },
    { status: "presente", due: true, paidCents: 0 },
    { status: "", due: false, paidCents: 250 },
  ] }), { expected: 3075, paid: 2000, remaining: 1550, excess: 475, advance: 0 });
  assert.deepEqual(M.totals({ feeCents: 0, attendance: [{ status: "assente", due: true, paidCents: 250 }] }),
    { expected: 0, paid: 0, remaining: 0, excess: 0, advance: 0 });
});

test("material totals normalize names, use the maximum for reused items and the sum otherwise", () => {
  const result = M.materialSummary([
    { title: "Gioco 1", materials: [{ title: "  Cerchi ", quantity: 6, unit: "pezzi" }] },
    { title: "Gioco 2", materials: [{ title: "CERCHI", quantity: 4, unit: "PEZZI" }] },
  ]);
  assert.equal(result.length, 1);
  assert.equal(result[0].title, "Cerchi");
  assert.equal(result[0].quantity, 6);
  assert.deepEqual(result[0].details.map(detail => detail.moment), ["Gioco 1", "Gioco 2"]);

  const notReused = M.materialSummary([
    { title: "Gioco 1", materials: [{ title: "Cerchi", quantity: 6, unit: "pezzi" }] },
    { title: "Gioco 2", materials: [{ title: "cerchi", quantity: 4, unit: "pezzi" }] },
  ], [{ title: "CERCHI", unit: "PEZZI", reused: false }]);
  assert.equal(notReused[0].quantity, 10);
});

test("material totals stay undefined when a moment quantity is missing", () => {
  const result = M.materialSummary([
    { title: "Gioco 1", materials: [{ title: "Corde" }] },
    { title: "Gioco 2", materials: [{ title: " corde ", quantity: 3 }] },
  ]);
  assert.equal(result[0].quantity, null);
  assert.deepEqual(result[0].details.map(detail => detail.quantity), [null, 3]);
});

test("live program uses Rome time, includes the last camp day and switches at exact start times", () => {
  const event = { id: 1, date: "2027-01-02", endDate: "2027-01-05", program: [
    { date: "2027-01-04", time: "22:00", title: "Veglia di ieri" },
    { date: "2027-01-05", time: "12:00", title: "Pranzo" },
    { date: "2027-01-05", time: "08:00", title: "Lancio" },
    { date: "2027-01-05", title: "Riordino senza orario" },
  ] };
  const before = M.liveProgram(event, new Date("2027-01-05T06:59:00Z"));
  assert.equal(before.active, true);
  assert.equal(before.current, null);
  assert.equal(before.next.title, "Lancio");
  assert.equal(before.unscheduled.length, 1);
  const during = M.liveProgram(event, new Date("2027-01-05T07:00:00Z"));
  assert.equal(during.time, "08:00");
  assert.equal(during.current.title, "Lancio");
  assert.equal(during.next.title, "Pranzo");
  const last = M.liveProgram(event, new Date("2027-01-05T11:00:00Z"));
  assert.equal(last.current.title, "Pranzo");
  assert.equal(last.next, null);
  const after = M.liveProgram(event, new Date("2027-01-05T23:00:00Z"));
  assert.equal(after.active, false);
  assert.equal(after.current, null);
  assert.equal(after.next, null);
  assert.equal(M.clock(new Date("2027-07-05T08:00:00Z")).time, "10:00", "summer time");
});

test("Messa is available from the eve of Sundays and fixed solemnities at 17:00 Rome time", () => {
  assert.equal(M.massWindow(new Date("2026-12-12T15:59:00Z")), false);
  assert.equal(M.massWindow(new Date("2026-12-12T16:00:00Z")), true);
  assert.equal(M.massWindow(new Date("2026-12-12T23:30:00Z")), true);
  assert.equal(M.massWindow(new Date("2026-12-13T22:59:00Z")), true);
  assert.equal(M.massWindow(new Date("2026-12-13T23:00:00Z")), false);
  assert.equal(M.massWindow(new Date("2026-12-24T15:59:00Z")), false);
  assert.equal(M.massWindow(new Date("2026-12-24T16:00:00Z")), true);
  assert.equal(M.massWindow(new Date("2026-12-25T10:00:00Z")), true);
});

test("nextSunday selects today when today is Sunday and otherwise the next Sunday", () => {
  assert.equal(M.nextSunday("2026-12-11"), "2026-12-13");
  assert.equal(M.nextSunday("2026-12-13"), "2026-12-13");
  assert.equal(M.nextSunday("2026-12-14"), "2026-12-20");
  assert.equal(M.nextSunday("2026-12-19"), "2026-12-20");
  assert.equal(M.nextSunday("2026-12-20"), "2026-12-20");
  assert.equal(M.nextSunday("not-a-date"), null);
});

test("nextMassDay selects the nearest Sunday or major fixed solemnity", () => {
  assert.equal(M.nextMassDay("2026-12-21"), "2026-12-25");
  assert.equal(M.nextMassDay("2026-12-25"), "2026-12-25");
  assert.equal(M.nextMassDay("2026-12-26"), "2026-12-27");
  assert.equal(M.nextMassDay("2026-12-28"), "2027-01-01");
  assert.equal(M.nextMassDay("2026-12-27"), "2026-12-27");
  assert.equal(M.nextMassDay("not-a-date"), null);
});

test("live program derives moment ends from the next start and meeting end", () => {
  const event = { kind: "riunione", date: "2027-01-05", endDate: "2027-01-05",
    startTime: "08:00", endTime: "10:00", program: [
    { date: "2027-01-05", time: "08:00", endTime: "09:00", title: "Lancio" },
    { date: "2027-01-05", time: "09:30", endTime: "10:00", title: "Gioco" },
  ] };
  assert.equal(M.liveProgram(event, new Date("2027-01-05T06:59:00Z")).next.title, "Lancio");
  assert.equal(M.liveProgram(event, new Date("2027-01-05T07:00:00Z")).current.title, "Lancio");
  assert.equal(M.liveProgram(event, new Date("2027-01-05T07:59:00Z")).current.title, "Lancio");
  const between = M.liveProgram(event, new Date("2027-01-05T08:00:00Z"));
  assert.equal(between.current.title, "Lancio", "a moment lasts until the next moment starts");
  assert.equal(between.current.endTime, "09:30");
  const second = M.liveProgram(event, new Date("2027-01-05T08:30:00Z"));
  assert.equal(second.current.title, "Gioco");
  assert.equal(second.current.endTime, "10:00", "the last meeting moment ends with the meeting");
  const finished = M.liveProgram(event, new Date("2027-01-05T09:00:00Z"));
  assert.equal(finished.finished, true);
  assert.equal(finished.active, false);
  assert.equal(finished.current, null);
  assert.equal(finished.next, null);
  const oldOuting = M.liveProgram({ date: "2027-01-05", program: [
    { date: "2027-01-05", time: "08:00", endTime: "09:00", title: "Partenza" },
  ] }, new Date("2027-01-05T08:30:00Z"));
  assert.equal(oldOuting.current.title, "Partenza", "legacy endTime values do not shorten outdoor moments");
  const overnight = M.liveProgram({ date: "2027-01-05", endDate: "2027-01-06", program: [
    { date: "2027-01-05", time: "22:00", title: "Veglia" },
    { date: "2027-01-06", time: "08:00", title: "Colazione" },
  ] }, new Date("2027-01-05T22:30:00Z"));
  assert.equal(overnight.current.title, "Veglia");
  assert.equal(overnight.current.endDate, "2027-01-06");
  assert.equal(overnight.current.endTime, "08:00");
});

test("agenda excludes expired events and prioritizes ongoing camps over future meetings", () => {
  const now = new Date("2027-01-05T09:00:00Z");
  const events = [
    { id: 1, date: "2027-01-01" },
    { id: 2, date: "2027-01-06" },
    { id: 3, date: "2027-01-02", endDate: "2027-01-05" },
  ];
  assert.equal(M.nextEvent(events, now).id, 3);
  assert.equal(M.nextEvent(events, new Date("2027-01-06T09:00:00Z")).id, 2);
  assert.equal(M.nextEvent(events, new Date("2027-01-07T09:00:00Z")), null);
  const endedMeeting = { id: 4, kind: "riunione", date: "2027-01-05", endDate: "2027-01-05",
    startTime: "08:00", endTime: "09:00", program: [] };
  assert.equal(M.nextEvent([endedMeeting, events[1]], new Date("2027-01-05T08:00:00Z")).id, 2,
    "a finished meeting is not treated as the current event");
  const untimed = M.liveProgram({ date: "2027-01-05", program: [
    { date: "2027-01-04", time: "08:00", title: "Ieri" }, { date: "2027-01-05", title: "Senza orario" },
  ] }, now);
  assert.equal(untimed.current, null);
  assert.equal(untimed.next, null);
  assert.equal(untimed.unscheduled.length, 1);
});

test("several activities today prioritize the most recently started program, not the first record", () => {
  const events = [
    { id: 1, date: "2027-01-05", program: [{ date: "2027-01-05", time: "09:00", title: "Mattina" }] },
    { id: 2, date: "2027-01-05", program: [{ date: "2027-01-05", time: "14:00", title: "Pomeriggio" }] },
    { id: 3, date: "2027-01-05", program: [] },
  ];
  assert.equal(M.nextEvent(events, new Date("2027-01-05T07:00:00Z")).id, 1, "nearest start before the day begins");
  assert.equal(M.nextEvent(events, new Date("2027-01-05T09:00:00Z")).id, 1);
  assert.equal(M.nextEvent(events, new Date("2027-01-05T13:00:00Z")).id, 2, "switch at the afternoon start");
});
