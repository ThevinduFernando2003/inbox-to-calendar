/**
 * Parser.gs: finds meetings and important dates in email text and calendar invites.
 * Pure JavaScript with no Google services, so it is unit-tested in Node (tests/parser.test.js).
 *
 * Dates are returned as calendar parts {y, m, d} and times as {h, min}. Code.gs turns them
 * into real Date objects in the calendar's time zone.
 */

var MONTHS_ = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11,
  november: 11, dec: 12, december: 12,
};
var WEEKDAYS_ = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4,
  thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
var MONTH_RE_ = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
var WEEKDAY_RE_ = 'mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rsday|rs|r)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?';

var SPANISH_MONTHS_ = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};
var SPANISH_WEEKDAYS_ = { domingo: 0, lunes: 1, martes: 2, miércoles: 3, jueves: 4, viernes: 5, sábado: 6 };

/** Words that suggest an email is about something to attend or remember. */
var EVENT_WORDS_ = [
  'meeting', 'meet', 'call', 'interview', 'appointment', 'webinar', 'conference', 'session', 'workshop',
  'seminar', 'class', 'lecture', 'exam', 'deadline', 'due', 'submission', 'submit by', 'reservation',
  'booking', 'booked', 'flight', 'check-in', 'event', 'invite', 'invitation', 'invited', 'schedule',
  'scheduled', 'rescheduled', 'reminder', 'demo', 'sync', 'standup', 'stand-up', 'one-on-one', '1:1',
  'catch up', 'catch-up', 'birthday', 'anniversary', 'wedding', 'party', 'ceremony', 'orientation',
  'training', 'hearing', 'consultation', 'visit', 'viva', 'presentation', 'launch', 'hackathon',
  'reunión', 'entrevista', 'cita', 'taller', 'recordatorio', 'fecha límite',
  'zoom', 'google meet', 'microsoft teams', 'teams meeting', 'deliver', 'delivery', 'pickup', 'pick up',
];
var DEADLINE_WORDS_ = /\b(deadline|due|submit by|submission|expires?|last day|fecha límite)\b/;

var TZ_ABBR_ = {
  utc: 0, gmt: 0, bst: 60, cet: 60, cest: 120, eet: 120, eest: 180, ist: 330, pkt: 300, sgt: 480,
  hkt: 480, jst: 540, kst: 540, aest: 600, aedt: 660, nzst: 720, gst: 240, est: -300, edt: -240,
  cst: -360, cdt: -300, mst: -420, mdt: -360, pst: -480, pdt: -420, sast: 120, eat: 180, wat: 60,
};

function dayNum_(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / 86400000); }
function fromDayNum_(n) {
  var dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function validYMD_(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1)) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}
/** A date without a year means the next time it occurs from the reference day. */
function inferYear_(m, d, ref) {
  var y = ref.y;
  if (validYMD_(y, m, d) && dayNum_(y, m, d) < dayNum_(ref.y, ref.m, ref.d) - 1) y += 1;
  return y;
}

/** Remove quoted replies so old dates in the conversation are not picked up. Forwarded content is kept. */
function stripQuoted_(text) {
  var lines = String(text || '').replace(/\r/g, '').split('\n');
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^\s*>/.test(l)) continue;
    if (/^\s*On\b.{4,200}\bwrote:\s*$/i.test(l) || /^\s*El\b.{4,200}\bescribió:\s*$/i.test(l.normalize('NFC'))) break;
    if (/^-{2,}\s*Original Message/i.test(l)) break;
    if (/^\s*From:\s.+/i.test(l) && /^\s*Sent:\s/i.test(lines[i + 1] || '') && out.length > 2) break;
    out.push(l);
  }
  return out.join('\n');
}

function findKeywords_(lower) {
  var found = [];
  EVENT_WORDS_.forEach(function (w) {
    var re = new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z])', 'g');
    var mt;
    while ((mt = re.exec(lower))) found.push({ word: w, index: mt.index + mt[1].length });
  });
  return found;
}

/**
 * All date mentions in the text.
 * @param {string} lower lower-cased text
 * @param {{y,m,d,wd}} ref the day the email was received (wd: 0 = Sunday)
 * @param {{dateOrder?: 'DMY'|'MDY'}} opts
 */
function findDates_(lower, ref, opts) {
  opts = opts || {};
  var cands = [];
  var taken = [];
  function overlaps(i, len) {
    for (var k = 0; k < taken.length; k++) if (i < taken[k][1] && i + len > taken[k][0]) return true;
    return false;
  }
  function add(y, m, d, i, len, weak) {
    if (!validYMD_(y, m, d) || overlaps(i, len)) return;
    taken.push([i, i + len]);
    cands.push({ y: y, m: m, d: d, index: i, len: len, weak: !!weak });
  }
  var re, mt;

  re = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g;
  while ((mt = re.exec(lower))) add(+mt[1], +mt[2], +mt[3], mt.index, mt[0].length);

  re = new RegExp('\\b(?:(' + WEEKDAY_RE_ + ')\\.?,?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(' + MONTH_RE_ + ')\\b\\.?,?(?:\\s+(\\d{4}))?', 'g');
  while ((mt = re.exec(lower))) {
    var m1 = MONTHS_[mt[3]];
    add(mt[4] ? +mt[4] : inferYear_(m1, +mt[2], ref), m1, +mt[2], mt.index, mt[0].length);
  }

  re = new RegExp('\\b(?:(' + WEEKDAY_RE_ + ')\\.?,?\\s+)?(' + MONTH_RE_ + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,?\\s+(\\d{4}))?', 'g');
  while ((mt = re.exec(lower))) {
    var m2 = MONTHS_[mt[2]];
    add(mt[4] ? +mt[4] : inferYear_(m2, +mt[3], ref), m2, +mt[3], mt.index, mt[0].length);
  }

  re = new RegExp('\\b(\\d{1,2})[ \\t]+de[ \\t]+(' + Object.keys(SPANISH_MONTHS_).join('|') +
    ')\\b(?:[ \\t]+(?:de|del)[ \\t]+(\\d{4})\\b)?', 'g');
  while ((mt = re.exec(lower))) {
    var spanishMonth = SPANISH_MONTHS_[mt[2]];
    add(mt[3] ? +mt[3] : inferYear_(spanishMonth, +mt[1], ref), spanishMonth, +mt[1], mt.index, mt[0].length);
  }

  re = /\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{4}|\d{2})\b/g;
  while ((mt = re.exec(lower))) {
    var a = +mt[1];
    var b = +mt[2];
    var y = +mt[3] < 100 ? 2000 + +mt[3] : +mt[3];
    var mdy = a <= 12 && b > 12 ? true : a > 12 ? false : opts.dateOrder === 'MDY';
    add(y, mdy ? a : b, mdy ? b : a, mt.index, mt[0].length);
  }

  var base = dayNum_(ref.y, ref.m, ref.d);
  re = /\bend of (?:the |this )?month\b/g;
  while ((mt = re.exec(lower))) {
    var lastDay = new Date(Date.UTC(ref.y, ref.m, 0)).getUTCDate();
    add(ref.y, ref.m, lastDay, mt.index, mt[0].length);
  }
  re = /\bin[ \t]+(\d{1,3})[ \t]+days?\b/g;
  while ((mt = re.exec(lower))) {
    var daysLater = fromDayNum_(base + +mt[1]);
    add(daysLater.y, daysLater.m, daysLater.d, mt.index, mt[0].length);
  }
  re = /\bday after tomorrow\b/g;
  while ((mt = re.exec(lower))) { var p2 = fromDayNum_(base + 2); add(p2.y, p2.m, p2.d, mt.index, mt[0].length); }
  re = /\btomorrow\b/g;
  while ((mt = re.exec(lower))) { var p1 = fromDayNum_(base + 1); add(p1.y, p1.m, p1.d, mt.index, mt[0].length); }
  re = /\b(today|tonight|this (?:morning|afternoon|evening))\b/g;
  while ((mt = re.exec(lower))) add(ref.y, ref.m, ref.d, mt.index, mt[0].length);

  re = new RegExp('\\b(?:(this|next|coming|on)\\s+)?(' + WEEKDAY_RE_ + ')\\b', 'g');
  while ((mt = re.exec(lower))) {
    var word = mt[2];
    if (!mt[1] && word.length <= 3) continue; // a bare "sun", "wed" or "sat" is too ambiguous
    var wd = WEEKDAYS_[word];
    if (wd === undefined) continue;
    var diff = (wd - ref.wd + 7) % 7;
    if (mt[1] === 'next' && diff === 0) diff = 7;
    var pw = fromDayNum_(base + diff);
    add(pw.y, pw.m, pw.d, mt.index, mt[0].length, true);
  }
  re = new RegExp('\\b(?:(?:el[ \\t]+)?próximo|este|el)[ \\t]+(' +
    Object.keys(SPANISH_WEEKDAYS_).join('|') + ')\\b', 'g');
  while ((mt = re.exec(lower))) {
    // An explicit date, as in "el viernes 5 de enero", supplies the date itself.
    if (/^[ \t]*,?[ \t]+\d/.test(lower.slice(re.lastIndex))) continue;
    var spanishDiff = (SPANISH_WEEKDAYS_[mt[1]] - ref.wd + 7) % 7;
    if (spanishDiff === 0 && mt[0].indexOf('próximo') !== -1) spanishDiff = 7;
    var spanishDay = fromDayNum_(base + spanishDiff);
    add(spanishDay.y, spanishDay.m, spanishDay.d, mt.index, mt[0].length, true);
  }
  return cands.sort(function (x, y2) { return x.index - y2.index; });
}

function to24_(h, ap) {
  if (!ap) return h;
  ap = ap.charAt(0);
  if (ap === 'p' && h < 12) return h + 12;
  if (ap === 'a' && h === 12) return 0;
  return h;
}

/**
 * A time with no am/pm: hours 1-6 almost always mean the afternoon ("half past two", "3:30"),
 * since meetings are rarely between 1 and 6 in the morning. Written with a leading zero ("02:30")
 * it is clearly 24-hour time and stays as it is.
 */
function guessPm_(h, raw) {
  return h >= 1 && h <= 6 && !/^0/.test(String(raw || '')) ? h + 12 : h;
}

function tzAfter_(lower, end) {
  var tail = lower.slice(end, end + 24);
  var mt = /^\s*\(?\s*(?:gmt|utc)\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?/.exec(tail);
  if (mt) return (mt[1] === '+' ? 1 : -1) * (+mt[2] * 60 + (+mt[3] || 0));
  mt = /^\s*\(?\s*([a-z]{2,4})\b/.exec(tail);
  if (mt && TZ_ABBR_.hasOwnProperty(mt[1])) return TZ_ABBR_[mt[1]];
  return null;
}

/** All time mentions: single times and ranges such as "2-3pm" or "10:00 to 11:30". */
function findTimes_(lower) {
  var out = [];
  var taken = [];
  var AP = '(a\\.?m\\.?|p\\.?m\\.?)';
  var re = new RegExp('\\b(\\d{1,2})(?::(\\d{2}))?\\s*' + AP + '?\\s*(?:-|–|—|to|until|till)\\s*(\\d{1,2})(?::(\\d{2}))?\\s*' + AP + '?(?![\\d:])', 'g');
  var mt;
  while ((mt = re.exec(lower))) {
    if (!mt[3] && !mt[6] && !(mt[2] && mt[5])) continue; // "5-6 people" is not a time
    var h1 = +mt[1];
    var h2 = +mt[4];
    var ap2 = mt[6];
    var ap1 = mt[3] || (ap2 ? (h1 > h2 && h1 !== 12 && ap2.charAt(0) === 'p' ? 'am' : ap2) : null);
    var s = { h: to24_(h1, ap1), min: +mt[2] || 0, endH: to24_(h2, ap2 || ap1), endMin: +mt[5] || 0, index: mt.index, len: mt[0].length };
    if (!ap1 && !ap2) {
      s.h = guessPm_(h1, mt[1]);
      s.endH = guessPm_(h2, mt[4]);
      if (s.endH < s.h && s.endH + 12 <= 23) s.endH += 12; // "6:30-7:30" stays in order
    }
    if (s.h > 23 || s.endH > 23 || s.min > 59 || s.endMin > 59) continue;
    s.offset = tzAfter_(lower, mt.index + mt[0].length);
    out.push(s);
    taken.push([mt.index, mt.index + mt[0].length]);
  }
  function free(i) { return !taken.some(function (t) { return i >= t[0] && i < t[1]; }); }
  var hourWords = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  re = new RegExp('\\bhalf past[ \\t]+(' + hourWords.join('|') +
    '|1[0-2]|[1-9])\\b(?!:)(?:[ \\t]*' + AP + '(?![a-z]))?', 'g');
  while ((mt = re.exec(lower))) {
    var hour = Number(mt[1]) || hourWords.indexOf(mt[1]) + 1;
    var end = re.lastIndex;
    var overlapsRange = taken.some(function (t) { return mt.index < t[1] && end > t[0]; });
    if (overlapsRange) continue;
    out.push({ h: mt[2] ? to24_(hour, mt[2]) : guessPm_(hour, mt[1]), min: 30, index: mt.index, len: end - mt.index, offset: tzAfter_(lower, end) });
    taken.push([mt.index, end]);
  }
  re = new RegExp('\\b(\\d{1,2})(?::(\\d{2}))?\\s*' + AP + '(?![a-z])', 'g');
  while ((mt = re.exec(lower))) {
    if (!free(mt.index)) continue;
    var h = to24_(+mt[1], mt[3]);
    if (+mt[1] > 12 || +mt[2] > 59) continue;
    out.push({ h: h, min: +mt[2] || 0, index: mt.index, len: mt[0].length, offset: tzAfter_(lower, mt.index + mt[0].length) });
    taken.push([mt.index, mt.index + mt[0].length]);
  }
  // A bare hour is meaningful after "a la" or "a las", but not elsewhere.
  re = /\b(a[ \t]+las?[ \t]+)(\d{1,2})(?::([0-5]\d))?(?:[ \t]*([ap])\.?[ \t]*m\.?)?(?![\d:\p{L}])/gu;
  while ((mt = re.exec(lower))) {
    var hourStart = mt.index + mt[1].length;
    var hour = +mt[2];
    if (!free(hourStart) || hour > 23 || (mt[4] && (hour < 1 || hour > 12))) continue;
    out.push({
      h: mt[4] ? to24_(hour, mt[4]) : guessPm_(hour, mt[2]), min: +mt[3] || 0, index: hourStart, len: mt[0].length - mt[1].length,
      offset: tzAfter_(lower, re.lastIndex),
    });
    taken.push([hourStart, re.lastIndex]);
  }
  re = /\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(?:a\.?m|p\.?m))/g;
  while ((mt = re.exec(lower))) {
    if (!free(mt.index)) continue;
    out.push({ h: guessPm_(+mt[1], mt[1]), min: +mt[2], index: mt.index, len: mt[0].length, offset: tzAfter_(lower, mt.index + mt[0].length) });
  }
  re = /\b(noon|midday)\b/g;
  while ((mt = re.exec(lower))) out.push({ h: 12, min: 0, index: mt.index, len: mt[0].length, offset: null });
  return out.sort(function (a, b) { return a.index - b.index; });
}

/** Turn a subject line into a clean event title, or null for calendar replies (Accepted:, Declined: …). */
function cleanSubject_(subject) {
  var s = String(subject || '').replace(/\s+/g, ' ').trim();
  if (/^(accepted|declined|tentative(ly accepted)?|tentative|aceptad[oa]|rechazad[oa]):/i.test(s)) return null;
  s = s.replace(/^((re|fw|fwd|aw|sv|wg)\s*(\[\d+\])?\s*:\s*)+/i, '');
  s = s.replace(/^(updated )?invitation( \(updated\))?:\s*/i, '');
  s = s.replace(/\s@\s.*$/, ''); // Google invites: "Title @ Mon Jan 5, 2027 10am - 11am (GMT+5:30) (me@x.com)"
  s = s.replace(/^(new event|event|reminder)\s*:\s*/i, '').trim();
  return s.slice(0, 120);
}

var LINK_RE_ = /https?:\/\/(?:[\w-]+\.)*(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|gotomeeting\.com|meet\.jit\.si)\/[^\s<>"')\]]+/i;

/**
 * Read an email and decide whether it describes a future event.
 * @param {{subject:string, body:string}} email
 * @param {{y,m,d,wd}} ref the day the email was received, in the calendar's time zone
 * @param {{dateOrder?: 'DMY'|'MDY', defaultMinutes?: number}} opts
 * @returns {null | {title, date:{y,m,d}, time:{h,min,offset}|null, end:{h,min}|null, durationMin, link, keyword, deadline, cancelled}}
 */
function parseEmail_(email, ref, opts) {
  opts = opts || {};
  var subject = String(email.subject || '');
  var title = cleanSubject_(subject);
  if (title === null) return null;
  var body = stripQuoted_(email.body).slice(0, 8000);
  var lower = (subject + '\n' + body).normalize('NFC').toLowerCase();
  var subjEnd = subject.normalize('NFC').toLowerCase().length;

  var kws = findKeywords_(lower);
  if (!kws.length) return null;
  var dates = findDates_(lower, ref, opts);
  if (!dates.length) return null;

  dates.forEach(function (c) {
    var near = kws.some(function (k) { return Math.abs(k.index - c.index) <= 200; });
    c.score = (c.index < subjEnd ? 3 : 0) + (near ? 2 : 0) + (c.weak ? 0 : 2);
  });
  var best = dates.slice().sort(function (a, b) { return b.score - a.score || a.index - b.index; })[0];

  var times = findTimes_(lower);
  var dateEnd = best.index + best.len;
  var time = null;
  var nearAfter = times.filter(function (t) { return t.index >= best.index && t.index - dateEnd <= 120; });
  var nearBefore = times.filter(function (t) { return t.index < best.index && best.index - (t.index + t.len) <= 40; });
  if (nearAfter.length) time = nearAfter[0];
  else if (nearBefore.length) time = nearBefore[nearBefore.length - 1];
  else if (times.length && dates.length === 1) time = times[0];

  var linkMatch = LINK_RE_.exec(body) || LINK_RE_.exec(subject);
  var deadline = DEADLINE_WORDS_.test(lower);
  var defaultMinutes = opts.defaultMinutes || 60;
  var end = time && time.endH != null ? { h: time.endH, min: time.endMin } : null;
  var durationMin = defaultMinutes;
  if (end) {
    durationMin = (end.h * 60 + end.min) - (time.h * 60 + time.min);
    if (durationMin <= 0) durationMin += 24 * 60;
  } else if (deadline) {
    durationMin = 30;
  }

  if (!title) {
    var kw = kws[0].word;
    title = kw.charAt(0).toUpperCase() + kw.slice(1);
  }
  return {
    title: title,
    date: { y: best.y, m: best.m, d: best.d },
    time: time ? { h: time.h, min: time.min, offset: time.offset } : null,
    end: end,
    durationMin: durationMin,
    link: linkMatch ? linkMatch[0] : null,
    keyword: kws[0].word,
    deadline: deadline,
    cancelled: /\b(cancell?ed|cancell?ation|called off|postponed|cancelad[oa]|pospuest[oa])\b/i.test(subject),
  };
}

/* ---------- Calendar invitations (.ics) ---------- */

function unescapeIcs_(v) {
  return String(v || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
}

function parseIcsDate_(value, params) {
  var mt = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim());
  if (!mt) return null;
  return {
    y: +mt[1], m: +mt[2], d: +mt[3],
    h: mt[4] ? +mt[4] : 0, min: mt[5] ? +mt[5] : 0,
    dateOnly: !mt[4] || params.VALUE === 'DATE',
    utc: !!mt[7],
    tzid: params.TZID || null,
  };
}

/** Parse an iCalendar file into its events. */
function parseICS_(text) {
  var lines = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  var method = null;
  var events = [];
  var cur = null;
  var depth = 0;
  lines.forEach(function (line) {
    var i = line.indexOf(':');
    if (i < 0) return;
    var left = line.slice(0, i);
    var value = line.slice(i + 1);
    var parts = left.split(';');
    var name = parts[0].toUpperCase();
    var params = {};
    parts.slice(1).forEach(function (p) {
      var j = p.indexOf('=');
      if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, '');
    });
    var v = value.trim();
    if (name === 'METHOD' && !cur) method = v.toUpperCase();
    else if (name === 'BEGIN') {
      if (v.toUpperCase() === 'VEVENT' && !cur) { cur = {}; depth = 0; } else if (cur) depth++;
    } else if (name === 'END') {
      if (cur && depth > 0) depth--;
      else if (cur && v.toUpperCase() === 'VEVENT') { events.push(cur); cur = null; }
    } else if (cur && depth === 0) {
      if (name === 'DTSTART') cur.start = parseIcsDate_(v, params);
      else if (name === 'DTEND') cur.end = parseIcsDate_(v, params);
      else if (name === 'UID') cur.uid = v;
      else if (name === 'SUMMARY') cur.summary = unescapeIcs_(value);
      else if (name === 'LOCATION') cur.location = unescapeIcs_(value);
      else if (name === 'DESCRIPTION') cur.description = unescapeIcs_(value);
      else if (name === 'STATUS') cur.status = v.toUpperCase();
      else if (name === 'URL') cur.url = v;
    }
  });
  events.forEach(function (e) { e.method = method; });
  return events;
}

// Node test hook (ignored by Apps Script).
if (typeof module !== 'undefined') {
  module.exports = { parseEmail_: parseEmail_, parseICS_: parseICS_, findDates_: findDates_, findTimes_: findTimes_, cleanSubject_: cleanSubject_, stripQuoted_: stripQuoted_ };
}
