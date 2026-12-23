// End-to-end test of Code.gs with in-memory stand-ins for Gmail, Calendar and the other Apps Script services.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TZ = 'Asia/Colombo'; // UTC+05:30, no daylight saving
const NOW = Date.UTC(2026, 11, 23, 4, 30); // Wed 23 Dec 2026, 10:00 in Colombo

function formatDate(date, tz, pattern) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    weekday: 'short', hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  if (pattern === 'Z') {
    const m = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(parts.timeZoneName);
    return m[1] ? `${m[1]}${m[2]}${m[3]}` : '+0000';
  }
  if (pattern === 'yyyy-MM-dd-u') {
    const u = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[parts.weekday];
    return `${parts.year}-${parts.month}-${parts.day}-${u}`;
  }
  return `${parts.weekday} ${+parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`;
}

function makeWorld() {
  const events = [];
  const props = new Map();
  const triggers = [];
  const sent = [];
  let inbox = [];
  class Ev {
    constructor(title, start, end, allDay, opts = {}) {
      Object.assign(this, { title, start, end, allDay, description: opts.description, location: opts.location, tags: {}, reminders: [], color: null, id: opts.id || `ev${events.length}` });
    }
    getTitle() { return this.title; } setTitle(t) { this.title = t; }
    getStartTime() { return this.start; } isAllDayEvent() { return this.allDay; }
    getTag(k) { return this.tags[k] ?? null; } setTag(k, v) { this.tags[k] = v; }
    getPopupReminders() { return [...this.reminders]; } addPopupReminder(m) { this.reminders.push(m); }
    removeAllReminders() { this.reminders = []; } setColor(c) { this.color = c; }
  }
  const cal = {
    getTimeZone: () => TZ, getName: () => 'Main',
    getEvents: (a, b) => events.filter((e) => e.start < b && e.end > a),
    createEvent: (t, s, e, o) => { const ev = new Ev(t, s, e, false, o); events.push(ev); return ev; },
    createAllDayEvent: (t, s, o) => { const ev = new Ev(t, s, new Date(s.getTime() + 864e5), true, o); events.push(ev); return ev; },
    getEventById: (id) => events.find((e) => e.id === id) || null,
  };
  const msg = (o) => ({
    getId: () => o.id, getSubject: () => o.subject, getPlainBody: () => o.body || '', getDate: () => new Date(o.date),
    getFrom: () => o.from || 'Ann <ann@example.com>', isDraft: () => false,
    getAttachments: () => (o.ics ? [{ getContentType: () => 'text/calendar', getName: () => 'invite.ics', getDataAsString: () => o.ics }] : []),
  });
  const labels = [];
  const ctx = {
    console, Date, Math, JSON, Object, Array, String, Number, RegExp, isFinite,
    Utilities: { formatDate },
    Logger: { log() {} },
    Session: { getActiveUser: () => ({ getEmail: () => 'me@gmail.com' }) },
    PropertiesService: { getUserProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getUserLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: {
      getProjectTriggers: () => [...triggers],
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => triggers.push({ getHandlerFunction: () => fn }) }) }) }),
    },
    MailApp: { sendEmail: (m) => sent.push(m) },
    CalendarApp: { getDefaultCalendar: () => cal, getCalendarById: () => null, getEventById: cal.getEventById, EventColor: { PALE_BLUE: '1', GRAY: '8' } },
    GmailApp: {
      search: (q, start) => (start ? [] : inbox.map((m) => ({ getMessages: () => [msg(m)], getPermalink: () => `https://mail.google.com/mail/#all/${m.id}`, addLabel: (l) => labels.push([m.id, l]) }))),
      getUserLabelByName: () => null, createLabel: (n) => n,
    },
  };
  vm.createContext(ctx);
  for (const f of ['Parser.gs', 'Code.gs']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, { filename: f });
  return { ctx, events, sent, triggers, labels, setInbox: (m) => { inbox = m; } };
}

const realNow = Date.now;
test.before(() => { Date.now = () => NOW; });
test.after(() => { Date.now = realNow; });

const RECEIVED = Date.UTC(2026, 11, 22, 3, 0); // yesterday

test('setup schedules checks and turns emails into events with 1-day and 1-hour reminders', () => {
  const w = makeWorld();
  w.setInbox([
    { id: 'm1', date: RECEIVED, subject: 'Project kickoff meeting', body: 'Kickoff meeting on Monday, January 5, 2027 at 10:30 AM. Join: https://meet.google.com/abc-defg-hij' },
    { id: 'm2', date: RECEIVED, subject: 'Assignment 3', body: 'Submission deadline is 10 January 2027.' },
    { id: 'm3', date: RECEIVED, subject: 'Lunch?', body: 'Thanks for lunch!' },
    { id: 'm4', date: RECEIVED, subject: 'Old meeting', body: 'Meeting on 20 December 2026 at 3pm' },
  ]);
  w.ctx.setup();
  assert.equal(w.triggers.length, 1);
  assert.equal(w.events.length, 2, 'past meeting and chit-chat are skipped');
  const kickoff = w.events.find((e) => e.title === 'Project kickoff meeting');
  assert.equal(kickoff.start.toISOString(), '2027-01-05T05:00:00.000Z', '10:30 in Colombo');
  assert.equal(kickoff.end.getTime() - kickoff.start.getTime(), 3600000);
  assert.deepEqual(kickoff.reminders, [1440, 60]);
  assert.equal(kickoff.location, 'https://meet.google.com/abc-defg-hij');
  assert.match(kickoff.description, /Open email: https:\/\/mail\.google\.com/);
  const deadline = w.events.find((e) => e.title === 'Assignment 3');
  assert.equal(deadline.start.toISOString(), '2027-01-10T03:30:00.000Z', 'date-only items go in at 09:00');
  assert.deepEqual(deadline.reminders, [1440, 60]);
  assert.equal(w.sent.length, 1, 'summary email sent');
  assert.match(w.sent[0].subject, /2 new events/);
  assert.equal(w.labels.length, 2);
});

test('running again does not create duplicates', () => {
  const w = makeWorld();
  w.setInbox([{ id: 'm1', date: RECEIVED, subject: 'Team sync', body: 'Team sync tomorrow at 4pm' }]);
  w.ctx.scanInbox({ backfill: true, manual: true });
  w.ctx.scanInbox({ backfill: true, manual: true });
  w.setInbox([{ id: 'm9', date: RECEIVED, subject: 'Re: Team sync', body: 'Confirming the team sync tomorrow at 4pm.' }]);
  w.ctx.scanInbox({ backfill: true, manual: true });
  assert.equal(w.events.length, 1);
  assert.equal(w.events[0].start.toISOString(), '2026-12-23T10:30:00.000Z');
});

test('invitations already in the calendar only get reminders added', () => {
  const w = makeWorld();
  w.ctx.CalendarApp.getDefaultCalendar().createEvent('Design review', new Date('2027-01-04T04:30:00Z'), new Date('2027-01-04T05:30:00Z'), { id: 'uid-1@google.com' });
  w.events[0].reminders = [10];
  const ics = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:uid-1@google.com\r\nDTSTART:20270104T043000Z\r\nDTEND:20270104T053000Z\r\nSUMMARY:Design review\r\nEND:VEVENT\r\nEND:VCALENDAR';
  w.setInbox([{ id: 'm1', date: RECEIVED, subject: 'Invitation: Design review @ Mon Jan 4, 2027 10am', body: 'invite', ics }]);
  const r = w.ctx.scanInbox({ backfill: true, manual: true });
  assert.equal(w.events.length, 1);
  assert.deepEqual(w.events[0].reminders, [10, 1440, 60]);
  assert.equal(r.updated, 1);
});

test('new invitations are created from the .ics file', () => {
  const w = makeWorld();
  const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:zz@outlook.com\nDTSTART;TZID=Asia/Colombo:20270108T150000\nDTEND;TZID=Asia/Colombo:20270108T153000\nSUMMARY:Bank appointment\nLOCATION:Main branch\nEND:VEVENT\nEND:VCALENDAR';
  w.setInbox([{ id: 'm1', date: RECEIVED, subject: 'Your appointment', body: '', ics }]);
  w.ctx.scanInbox({ backfill: true, manual: true });
  assert.equal(w.events.length, 1);
  assert.equal(w.events[0].start.toISOString(), '2027-01-08T09:30:00.000Z');
  assert.equal(w.events[0].location, 'Main branch');
});

test('cancellation emails mark the event and remove its reminders', () => {
  const w = makeWorld();
  w.setInbox([{ id: 'm1', date: RECEIVED, subject: 'Team sync', body: 'Team sync on 5 Jan at 10am' }]);
  w.ctx.scanInbox({ backfill: true, manual: true });
  w.setInbox([{ id: 'm2', date: RECEIVED, subject: 'Cancelled: Team sync', body: 'The team sync on 5 Jan at 10am is cancelled.' }]);
  w.ctx.scanInbox({ backfill: true, manual: true });
  assert.equal(w.events.length, 1);
  assert.equal(w.events[0].title, 'Cancelled: Team sync');
  assert.deepEqual(w.events[0].reminders, []);
});

test('paused stops scheduled runs but not manual ones', () => {
  const w = makeWorld();
  w.ctx.apiSaveSettings({ reminderMinutes: '2880, 30', notify: false, skipPromotions: true, includeSent: true, colorize: true, dateOrder: 'DMY' });
  const s = JSON.parse(w.ctx.PropertiesService.getUserProperties().getProperty('settings'));
  assert.deepEqual(s.reminderMinutes, [2880, 30]);
  s.paused = true;
  w.ctx.PropertiesService.getUserProperties().setProperty('settings', JSON.stringify(s));
  assert.equal(w.ctx.scanInbox({ triggerUid: 'x' }).paused, true);
  w.setInbox([{ id: 'm1', date: RECEIVED, subject: 'Call', body: 'Quick call tomorrow at 9am' }]);
  w.ctx.scanInbox({ manual: true, backfill: true });
  assert.deepEqual(w.events[0].reminders, [2880, 30]);
  assert.equal(w.sent.length, 0, 'summary turned off');
});
