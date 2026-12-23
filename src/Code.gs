/**
 * Inbox to Calendar
 * Reads your Gmail every 15 minutes and puts meetings and important dates into Google Calendar,
 * with reminders 1 day and 1 hour before. Runs in your own Google account; nothing is sent elsewhere.
 *
 * First time: choose `setup` in the toolbar and press Run, then deploy the dashboard (see README).
 */

var DEFAULTS = {
  lookbackDays: 14,            // how far back the first scan (and "Rescan") looks
  reminderMinutes: [1440, 60], // 1 day and 1 hour before
  defaultDurationMin: 60,      // meetings without an end time
  specialDateTime: '09:00',    // date-only items (deadlines, birthdays) become a short event at this time…
  specialDatesAllDay: false,   // …or set true to create all-day events instead
  dateOrder: 'DMY',            // how to read 05/01/2027: 'DMY' = 5 January, 'MDY' = May 1
  calendarId: '',              // empty = your main calendar; or a shared calendar's ID
  onlyAddresses: '',           // optional: comma-separated addresses to watch, e.g. "me@gmail.com, work@company.com"
  skipPromotions: true,        // ignore the Promotions, Social and Forums tabs
  includeSent: true,           // also read emails you sent ("see you Friday at 3pm")
  notify: true,                // email you a short summary when new events are added
  colorize: true,              // colour added events so you can spot them
  paused: false,
};

var TAG = 'inbox2cal';
var TAG_MSG = 'inbox2cal_msg';
var LABEL = 'Added to Calendar';
var MAX_LOG = 40;

/* ---------- setup & triggers ---------- */

/** Run once from the editor: installs the 15-minute schedule and scans recent mail. */
function setup() {
  installTrigger_();
  getLabel_();
  var r = scanInbox({ backfill: true, manual: true });
  Logger.log('Inbox to Calendar is running. First scan: ' + JSON.stringify(r));
}

function installTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'scanInbox') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('scanInbox').timeBased().everyMinutes(15).create();
}

function isScheduled_() {
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'scanInbox'; });
}

/** Removes the schedule (the dashboard's "Turn off"). Events already added stay. */
function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

/* ---------- settings & log ---------- */

function props_() { return PropertiesService.getUserProperties(); }

function getSettings_() {
  var raw = props_().getProperty('settings');
  var s = Object.assign({}, DEFAULTS, raw ? JSON.parse(raw) : {});
  if (!Array.isArray(s.reminderMinutes)) s.reminderMinutes = DEFAULTS.reminderMinutes;
  return s;
}

function saveSettings_(s) { props_().setProperty('settings', JSON.stringify(s)); }

function log_(kind, text) {
  var p = props_();
  var log = JSON.parse(p.getProperty('log') || '[]');
  log.unshift({ t: Date.now(), kind: kind, text: String(text).slice(0, 200) });
  p.setProperty('log', JSON.stringify(log.slice(0, MAX_LOG)));
}

/* ---------- time helpers ---------- */

function tzOffsetMin_(date, tz) {
  var z = Utilities.formatDate(date, tz, 'Z'); // e.g. +0530
  var sign = z.charAt(0) === '-' ? -1 : 1;
  return sign * (parseInt(z.substr(1, 2), 10) * 60 + parseInt(z.substr(3, 2), 10));
}

/** A Date for a wall-clock time in a time zone (or at a fixed UTC offset in minutes). */
function makeDate_(p, h, min, tz, offsetMin) {
  var guess = Date.UTC(p.y, p.m - 1, p.d, h || 0, min || 0);
  if (offsetMin !== null && offsetMin !== undefined) return new Date(guess - offsetMin * 60000);
  var off = tzOffsetMin_(new Date(guess), tz);
  var t = guess - off * 60000;
  var off2 = tzOffsetMin_(new Date(t), tz);
  if (off2 !== off) t = guess - off2 * 60000;
  return new Date(t);
}

function localParts_(date, tz) {
  var s = Utilities.formatDate(date, tz, 'yyyy-MM-dd-u').split('-'); // u: 1 = Monday … 7 = Sunday
  return { y: +s[0], m: +s[1], d: +s[2], wd: +s[3] % 7 };
}

/* ---------- main scan ---------- */

/**
 * Called every 15 minutes by the trigger, and by the dashboard.
 * @param {{backfill?: boolean, days?: number, manual?: boolean}} opts
 */
function scanInbox(opts) {
  opts = opts && typeof opts === 'object' && !opts.triggerUid ? opts : {};
  var lock = LockService.getUserLock();
  if (!lock.tryLock(10000)) return { busy: true };
  try {
    var s = getSettings_();
    if (s.paused && !opts.manual) return { paused: true };
    var p = props_();
    var last = Number(p.getProperty('lastRun') || 0);
    var backfill = opts.backfill === true || !last;
    var days = Math.min(90, Math.max(1, Number(opts.days) || s.lookbackDays));
    var since = backfill ? Date.now() - days * 86400000 : last - 10 * 60000;

    var q = (backfill ? 'newer_than:' + days + 'd' : 'after:' + Math.floor(since / 1000))
      + ' -in:chats -in:spam -in:trash -in:drafts'
      + (s.includeSent ? '' : ' -in:sent')
      + (s.skipPromotions ? ' -category:promotions -category:social -category:forums' : '');
    var addrs = String(s.onlyAddresses || '').split(/[\s,;]+/).filter(function (a) { return /@/.test(a); });
    if (addrs.length) {
      q += ' {' + addrs.map(function (a) { return 'deliveredto:' + a + ' from:' + a; }).join(' ') + '}';
    }

    var cal = getCalendar_(s);
    var tz = cal.getTimeZone();
    var res = { scanned: 0, created: [], updated: [], cancelled: [], errors: 0 };
    var started = Date.now();
    var label = getLabel_();

    for (var page = 0; page < 3; page++) {
      var threads = GmailApp.search(q, page * 100, 100);
      for (var i = 0; i < threads.length; i++) {
        if (Date.now() - started > 4.5 * 60000) break; // stay inside Apps Script's 6-minute limit
        var thread = threads[i];
        var msgs = thread.getMessages();
        var added = false;
        for (var j = 0; j < msgs.length; j++) {
          var msg = msgs[j];
          if (msg.getDate().getTime() < since || msg.isDraft()) continue;
          res.scanned++;
          try {
            if (handleMessage_(msg, thread, cal, tz, s, res)) added = true;
          } catch (err) {
            res.errors++;
            log_('error', 'Could not process “' + msg.getSubject() + '”: ' + err.message);
          }
        }
        if (added) thread.addLabel(label);
      }
      if (threads.length < 100) break;
    }

    p.setProperty('lastRun', String(Date.now()));
    var summary = {
      at: Date.now(), scanned: res.scanned, created: res.created.length,
      updated: res.updated.length, cancelled: res.cancelled.length, errors: res.errors,
    };
    p.setProperty('lastResult', JSON.stringify(summary));
    if (s.notify && (res.created.length || res.cancelled.length)) sendDigest_(res, tz);
    return summary;
  } finally {
    lock.releaseLock();
  }
}

function getCalendar_(s) {
  if (s.calendarId) {
    var c = CalendarApp.getCalendarById(s.calendarId);
    if (c) return c;
    log_('error', 'Calendar "' + s.calendarId + '" was not found, so your main calendar was used.');
  }
  return CalendarApp.getDefaultCalendar();
}

function getLabel_() {
  return GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
}

/** @returns {boolean} true if an event was added for this message */
function handleMessage_(msg, thread, cal, tz, s, res) {
  var invites = msg.getAttachments({ includeInlineImages: false }).filter(function (a) {
    return /text\/calendar|application\/ics/i.test(a.getContentType()) || /\.ics$/i.test(a.getName());
  });
  if (invites.length) {
    var any = false;
    invites.forEach(function (a) {
      parseICS_(a.getDataAsString()).forEach(function (ev) {
        if (handleInvite_(ev, msg, thread, cal, tz, s, res)) any = true;
      });
    });
    return any;
  }

  var p = parseEmail_({ subject: msg.getSubject(), body: msg.getPlainBody() }, localParts_(msg.getDate(), tz), {
    dateOrder: s.dateOrder, defaultMinutes: s.defaultDurationMin,
  });
  if (!p) return false;
  var w = eventTimes_(p, tz, s);
  if (w.end.getTime() < Date.now()) return false; // already over

  var info = { title: p.title, start: w.start, end: w.end, allDay: w.allDay, link: p.link, msg: msg, thread: thread };
  if (p.cancelled) return cancelMatching_(cal, info, res);
  return upsert_(cal, info, s, res);
}

function eventTimes_(p, tz, s) {
  if (p.time) {
    var start = makeDate_(p.date, p.time.h, p.time.min, tz, p.time.offset);
    return { start: start, end: new Date(start.getTime() + p.durationMin * 60000), allDay: false };
  }
  if (s.specialDatesAllDay) {
    var day = makeDate_(p.date, 0, 0, tz);
    return { start: day, end: new Date(day.getTime() + 86400000), allDay: true };
  }
  var hm = String(s.specialDateTime || '09:00').split(':');
  var st = makeDate_(p.date, +hm[0] || 9, +hm[1] || 0, tz);
  return { start: st, end: new Date(st.getTime() + 30 * 60000), allDay: false };
}

function icsDate_(d, tz) {
  if (!d) return null;
  if (d.utc) return new Date(Date.UTC(d.y, d.m - 1, d.d, d.h, d.min));
  var zone = d.tzid && d.tzid.indexOf('/') > 0 ? d.tzid : tz;
  try {
    return makeDate_(d, d.dateOnly ? 0 : d.h, d.dateOnly ? 0 : d.min, zone);
  } catch (e) {
    return makeDate_(d, d.h, d.min, tz); // unknown time zone name: fall back to the calendar's
  }
}

function handleInvite_(ev, msg, thread, cal, tz, s, res) {
  if (!ev.start) return false;
  var start = icsDate_(ev.start, tz);
  var end = icsDate_(ev.end, tz) || new Date(start.getTime() + (ev.start.dateOnly ? 86400000 : s.defaultDurationMin * 60000));
  if (end.getTime() < Date.now()) return false;
  var info = {
    title: ev.summary || cleanSubject_(msg.getSubject()) || 'Meeting', start: start, end: end,
    allDay: !!ev.start.dateOnly, link: (ev.url || '') || null, location: ev.location || '', msg: msg, thread: thread,
  };
  var match = (String(ev.description || '') + ' ' + String(ev.location || '')).match(LINK_RE_);
  if (match) info.link = match[0];

  var existing = null;
  if (ev.uid) {
    try { existing = cal.getEventById(ev.uid) || CalendarApp.getEventById(ev.uid); } catch (e) { existing = null; }
  }
  if (ev.method === 'CANCEL' || ev.status === 'CANCELLED') return cancelMatching_(cal, info, res, existing);
  if (existing) {
    // Gmail already put this invitation in your calendar; just make sure the reminders are there.
    if (ensureReminders_(existing, s, info.allDay)) {
      res.updated.push(info.title);
      log_('updated', 'Added reminders to “' + info.title + '”');
    }
    return false;
  }
  return upsert_(cal, info, s, res);
}

/* ---------- calendar ---------- */

function normTitle_(t) {
  return String(t || '').toLowerCase().replace(/^(cancell?ed|updated|invitation)\s*:\s*/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function similar_(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return Math.min(a.length, b.length) >= 4 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0);
}

function findExisting_(cal, info) {
  var events = cal.getEvents(new Date(info.start.getTime() - 3600000), new Date(info.end.getTime() + 3600000));
  var id = info.msg.getId();
  var norm = normTitle_(info.title);
  for (var i = 0; i < events.length; i++) if (events[i].getTag(TAG_MSG) === id) return events[i];
  for (var k = 0; k < events.length; k++) {
    var ev = events[k];
    var sameTime = info.allDay ? ev.isAllDayEvent() : Math.abs(ev.getStartTime().getTime() - info.start.getTime()) < 60000;
    if (sameTime && similar_(normTitle_(ev.getTitle()), norm)) return ev;
  }
  return null;
}

function reminderList_(s, allDay) {
  // All-day events start at midnight, so "1 hour before" would mean 11 pm the night before.
  // For them the reminder is 9 am the day before instead.
  return allDay ? [900] : s.reminderMinutes.slice(0, 5);
}

/** Adds any missing reminders. Returns true if something changed. */
function ensureReminders_(ev, s, allDay) {
  try {
    var have = ev.getPopupReminders();
    var want = reminderList_(s, allDay);
    var missing = want.filter(function (m) { return have.indexOf(m) < 0; });
    if (!missing.length) return false;
    if (have.length + missing.length > 5) ev.removeAllReminders();
    missing.forEach(function (m) { ev.addPopupReminder(m); });
    return true;
  } catch (e) {
    return false; // e.g. an event you can't edit
  }
}

function describe_(info) {
  var m = info.msg;
  var lines = ['Added automatically by Inbox to Calendar from this email:', '',
    'From: ' + m.getFrom(), 'Subject: ' + m.getSubject(), 'Received: ' + m.getDate()];
  if (info.link) lines.push('Join: ' + info.link);
  lines.push('Open email: ' + info.thread.getPermalink(), '');
  var body = stripQuoted_(m.getPlainBody()).replace(/\n{3,}/g, '\n\n').trim();
  if (body) lines.push(body.slice(0, 1200) + (body.length > 1200 ? '…' : ''));
  return lines.join('\n');
}

function upsert_(cal, info, s, res) {
  var existing = findExisting_(cal, info);
  if (existing) {
    if (ensureReminders_(existing, s, info.allDay)) {
      res.updated.push(info.title);
      log_('updated', 'Added reminders to “' + info.title + '”');
    }
    return false;
  }
  var options = { description: describe_(info), location: info.location || info.link || '' };
  var ev = info.allDay
    ? cal.createAllDayEvent(info.title, info.start, options)
    : cal.createEvent(info.title, info.start, info.end, options);
  ev.setTag(TAG, '1');
  ev.setTag(TAG_MSG, info.msg.getId());
  ev.removeAllReminders();
  reminderList_(s, info.allDay).forEach(function (m) { ev.addPopupReminder(m); });
  if (s.colorize) ev.setColor(CalendarApp.EventColor.PALE_BLUE);
  res.created.push({ title: info.title, start: info.start.getTime(), allDay: info.allDay, link: info.thread.getPermalink() });
  log_('added', '“' + info.title + '” on ' + Utilities.formatDate(info.start, cal.getTimeZone(), info.allDay ? 'EEE d MMM yyyy' : 'EEE d MMM yyyy, HH:mm'));
  return true;
}

/** Marks a matching event as cancelled. Events created by others are only changed if this tool created them. */
function cancelMatching_(cal, info, res, known) {
  var ev = known || findExisting_(cal, info);
  if (!ev || ev.getTag(TAG) !== '1') return false;
  if (!/^Cancelled:/i.test(ev.getTitle())) ev.setTitle('Cancelled: ' + ev.getTitle());
  ev.removeAllReminders();
  ev.setColor(CalendarApp.EventColor.GRAY);
  res.cancelled.push(info.title);
  log_('cancelled', '“' + info.title + '” was cancelled, so its reminders were removed');
  return false;
}

function sendDigest_(res, tz) {
  var me = Session.getActiveUser().getEmail();
  if (!me) return;
  var lines = [];
  res.created.forEach(function (c) {
    lines.push('• ' + c.title + ': ' + Utilities.formatDate(new Date(c.start), tz, c.allDay ? 'EEE d MMM yyyy' : 'EEE d MMM yyyy, HH:mm') + '\n  ' + c.link);
  });
  res.cancelled.forEach(function (t) { lines.push('• Cancelled: ' + t); });
  var n = res.created.length;
  MailApp.sendEmail({
    to: me,
    subject: '📅 ' + (n ? n + ' new ' + (n === 1 ? 'event' : 'events') + ' added to your calendar' : 'Calendar update'),
    body: 'Inbox to Calendar found these in your email and set reminders 1 day and 1 hour before:\n\n'
      + lines.join('\n') + '\n\nChange settings or turn off these summaries in your Inbox to Calendar dashboard.',
  });
}

/* ---------- dashboard (web app, only you can open it) ---------- */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('Inbox to Calendar')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getDashboard() {
  var s = getSettings_();
  var cal = getCalendar_(s);
  var tz = cal.getTimeZone();
  var now = new Date();
  var upcoming = cal.getEvents(now, new Date(now.getTime() + 60 * 86400000))
    .filter(function (e) { return e.getTag(TAG) === '1'; })
    .slice(0, 50)
    .map(function (e) {
      return {
        title: e.getTitle(), allDay: e.isAllDayEvent(),
        when: Utilities.formatDate(e.getStartTime(), tz, e.isAllDayEvent() ? 'EEE d MMM yyyy' : 'EEE d MMM yyyy, HH:mm'),
        reminders: e.getPopupReminders(),
      };
    });
  var p = props_();
  return {
    email: Session.getActiveUser().getEmail(),
    calendar: cal.getName(),
    timeZone: tz,
    scheduled: isScheduled_(),
    settings: s,
    lastRun: Number(p.getProperty('lastRun') || 0),
    lastResult: JSON.parse(p.getProperty('lastResult') || 'null'),
    log: JSON.parse(p.getProperty('log') || '[]'),
    upcoming: upcoming,
  };
}

function apiScanNow() { return scanInbox({ manual: true }); }
function apiRescan(days) { return scanInbox({ backfill: true, days: days, manual: true }); }
function apiTurnOn() { installTrigger_(); var s = getSettings_(); s.paused = false; saveSettings_(s); return true; }
function apiTurnOff() { uninstall(); return true; }

function apiSaveSettings(input) {
  var s = getSettings_();
  var clean = function (n, lo, hi, dflt) { n = Math.round(Number(n)); return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
  s.lookbackDays = clean(input.lookbackDays, 1, 90, s.lookbackDays);
  s.reminderMinutes = String(input.reminderMinutes || '').split(/[\s,]+/).map(Number)
    .filter(function (n) { return n > 0 && n <= 40320; }).slice(0, 5);
  if (!s.reminderMinutes.length) s.reminderMinutes = DEFAULTS.reminderMinutes;
  s.defaultDurationMin = clean(input.defaultDurationMin, 5, 24 * 60, s.defaultDurationMin);
  s.specialDateTime = /^\d{1,2}:\d{2}$/.test(input.specialDateTime) ? input.specialDateTime : s.specialDateTime;
  s.specialDatesAllDay = !!input.specialDatesAllDay;
  s.dateOrder = input.dateOrder === 'MDY' ? 'MDY' : 'DMY';
  s.calendarId = String(input.calendarId || '').trim();
  s.onlyAddresses = String(input.onlyAddresses || '').trim().slice(0, 500);
  s.skipPromotions = !!input.skipPromotions;
  s.includeSent = !!input.includeSent;
  s.notify = !!input.notify;
  s.colorize = !!input.colorize;
  saveSettings_(s);
  return s;
}
