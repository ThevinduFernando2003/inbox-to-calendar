const test = require('node:test');
const assert = require('node:assert/strict');
const { parseEmail_, parseICS_, cleanSubject_, findTimes_ } = require('../src/Parser.gs');

// Emails "received" on Wednesday 23 December 2026.
const REF = { y: 2026, m: 12, d: 23, wd: 3 };
const parse = (subject, body = '', opts) => parseEmail_({ subject, body }, REF, opts);
const when = (p) => p && `${p.date.y}-${String(p.date.m).padStart(2, '0')}-${String(p.date.d).padStart(2, '0')}${p.time ? ` ${String(p.time.h).padStart(2, '0')}:${String(p.time.min).padStart(2, '0')}` : ''}`;

test('meeting with explicit date and time', () => {
  const p = parse('Project kickoff meeting', 'Hi all, the kickoff meeting is on Monday, January 5, 2027 at 10:30 AM in Room 4.');
  assert.equal(when(p), '2027-01-05 10:30');
  assert.equal(p.title, 'Project kickoff meeting');
  assert.equal(p.durationMin, 60);
});

test('day-first dates and 24h times', () => {
  assert.equal(when(parse('Interview', 'Your interview is scheduled for 7th January 2027 at 14:00.')), '2027-01-07 14:00');
  assert.equal(when(parse('Exam timetable', 'Final exam: 12/01/2027, 09:00 - 12:00')), '2027-01-12 09:00');
  assert.equal(when(parse('Exam timetable', 'Final exam: 01/12/2027 9am', { dateOrder: 'MDY' })), '2027-01-12 09:00');
});

test('time ranges set the duration', () => {
  const p = parse('Team sync', 'Let us meet tomorrow 2-3:30pm on Zoom https://us02web.zoom.us/j/123456?pwd=abc');
  assert.equal(when(p), '2026-12-24 14:00');
  assert.equal(p.durationMin, 90);
  assert.equal(p.link, 'https://us02web.zoom.us/j/123456?pwd=abc');
});

test('relative days and weekdays', () => {
  assert.equal(when(parse('Quick call', 'Can we do a call tomorrow at 4pm?')), '2026-12-24 16:00');
  assert.equal(when(parse('Catch up', 'Catch up next Friday 11am?')), '2026-12-25 11:00');
  assert.equal(when(parse('Dentist appointment', 'Your appointment is this Saturday at 9:15 am.')), '2026-12-26 09:15');
  assert.equal(when(parse('Standup', 'Standup moved to next Wednesday 9:00')), '2026-12-30 09:00');
});

test('recognizes end-of-month dates across month lengths and leap years', () => {
  assert.equal(when(parse('Submission deadline', 'Please submit by the end of the month.')), '2026-12-31');
  const endOfFebruary = (y) => parseEmail_({
    subject: 'Submission deadline', body: 'Please submit by the end of this month.',
  }, { y, m: 2, d: 10, wd: 3 });
  assert.equal(when(endOfFebruary(2027)), '2027-02-28');
  assert.equal(when(endOfFebruary(2028)), '2028-02-29');
});

test('recognizes a day offset and handles crossing the end of the month', () => {
  assert.equal(when(parse('Team meeting', 'The team meeting is in 3 days at 14:30.')), '2026-12-26 14:30');
  assert.equal(when(parse('Appointment', 'Please come in 10 days.')), '2027-01-02');
  assert.equal(when(parse('Appointment', 'Please come in 1 day.')), '2026-12-24');
  assert.equal(parse('Receipt', 'Your parcel should arrive in 3 days.'), null);
  assert.equal(parse('Meeting', 'In 3 weekdays.'), null);
});

test('recognizes half-past hours with or without a meridiem', () => {
  assert.equal(when(parse('Team meeting', 'Tomorrow at half past two.')), '2026-12-24 14:30');
  assert.equal(when(parse('Team meeting', 'Tomorrow at half past two p.m.')), '2026-12-24 14:30');
  const midnight = parse('Team meeting', 'Tomorrow at half past 12 AM UTC.');
  assert.equal(when(midnight), '2026-12-24 00:30');
  assert.equal(midnight.time.offset, 0);
  assert.equal(when(parse('Team meeting', 'Tomorrow, half past thirteen.')), '2026-12-24');
  assert.equal(when(parse('Team meeting', 'Tomorrow, half past 2:40.')), '2026-12-24 14:40');
});

test('a date without a year rolls into next year when needed', () => {
  assert.equal(when(parse('Workshop', 'The workshop is on 15 Jan at 3pm')), '2027-01-15 15:00');
  assert.equal(when(parse('Party', 'Party on Dec 28 at 7pm!')), '2026-12-28 19:00');
});

test('special dates without a time', () => {
  const p = parse('Assignment 3', 'Reminder: the submission deadline is 10 January 2027.');
  assert.equal(when(p), '2027-01-10');
  assert.equal(p.time, null);
  assert.equal(p.deadline, true);
  assert.equal(when(parse("Sarah's birthday", 'Don\u2019t forget the birthday party on Jan 3rd')), '2027-01-03');
});

test('Google Calendar invitation subjects', () => {
  const p = parse('Invitation: Design review @ Mon Jan 4, 2027 10am - 11am (GMT+05:30) (me@example.com)',
    'You have been invited to the following event. Join with Google Meet: https://meet.google.com/abc-defg-hij');
  assert.equal(p.title, 'Design review');
  assert.equal(when(p), '2027-01-04 10:00');
  assert.equal(p.durationMin, 60);
  assert.equal(p.time.offset, 330);
  assert.equal(p.link, 'https://meet.google.com/abc-defg-hij');
});

test('time zones after a time are captured', () => {
  assert.equal(findTimes_('at 9:00 am est')[0].offset, -300);
  assert.equal(findTimes_('starts 15:00 utc')[0].offset, 0);
  assert.equal(findTimes_('10am (gmt+5:30)')[0].offset, 330);
});

test('ignores emails with no event wording or no date', () => {
  assert.equal(parse('Your receipt', 'Thanks for your purchase on 12/12/2026.'), null);
  assert.equal(parse('Meeting notes', 'Here are the notes from the meeting. Talk soon.'), null);
  assert.equal(parse('Accepted: Design review @ Mon Jan 4, 2027', 'Bob accepted'), null);
});

test('quoted replies are not used', () => {
  const p = parse('Re: Lunch meeting', 'Sounds good, see you then.\n\nOn Mon, 21 Dec 2026 at 10:00, Ann wrote:\n> Lunch meeting on 22 Dec at 1pm?');
  assert.equal(p, null);
});

test('cancellations are flagged', () => {
  assert.equal(parse('Cancelled: Team sync', 'The team sync on 5 Jan at 10am is cancelled.').cancelled, true);
});

test('"5-6 people" is not a time', () => {
  const p = parse('Dinner reservation', 'Reservation for 5-6 people on 30 December');
  assert.equal(when(p), '2026-12-30');
});

test('clean subjects', () => {
  assert.equal(cleanSubject_('RE: Fwd: FW: Board meeting'), 'Board meeting');
  assert.equal(cleanSubject_('Updated invitation: Sprint demo @ Tue Jan 5'), 'Sprint demo');
  assert.equal(cleanSubject_('Declined: Sprint demo'), null);
});

test('parses calendar invite files', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VTIMEZONE', 'TZID:Asia/Colombo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'DTSTART;TZID=Asia/Colombo:20270105T100000', 'DTEND;TZID=Asia/Colombo:20270105T110000',
    'UID:abc123@google.com', 'SUMMARY:Quarterly review\\, Q1', 'LOCATION:Room 2',
    'DESCRIPTION:Agenda:\\nNumbers and goals', ' continued here',
    'BEGIN:VALARM', 'DESCRIPTION:This is an alarm', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270110', 'UID:x2', 'SUMMARY:Holiday', 'STATUS:CANCELLED', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const [a, b] = parseICS_(ics);
  assert.equal(a.summary, 'Quarterly review, Q1');
  assert.equal(a.uid, 'abc123@google.com');
  assert.deepEqual(a.start, { y: 2027, m: 1, d: 5, h: 10, min: 0, dateOnly: false, utc: false, tzid: 'Asia/Colombo' });
  assert.equal(a.description, 'Agenda:\nNumbers and goalscontinued here');
  assert.equal(a.method, 'REQUEST');
  assert.equal(b.start.dateOnly, true);
  assert.equal(b.status, 'CANCELLED');
  const utc = parseICS_('BEGIN:VEVENT\nDTSTART:20270105T043000Z\nSUMMARY:x\nEND:VEVENT')[0];
  assert.equal(utc.start.utc, true);
});

test('recognizes Spanish meetings with named dates and times', () => {
  assert.equal(when(parse('Reunión de equipo', 'Nos vemos el martes, 5 de enero a las 10.')), '2027-01-05 10:00');
  assert.equal(when(parse('Entrevista', 'La entrevista es el 8 de enero de 2027 a las 14:30.')), '2027-01-08 14:30');
  assert.equal(when(parse('Cita', 'Tengo una cita el 24 de diciembre a la 1 p. m.')), '2026-12-24 13:00');
});

test('recognizes qualified Spanish weekdays and local month spelling', () => {
  assert.equal(when(parse('Reunión', 'La reunión es el próximo miércoles a las 9.')), '2026-12-30 09:00');
  assert.equal(when(parse('Reunión', 'La reunión es el viernes.')), '2026-12-25');
  assert.equal(when(parse('Reunión', 'El viernes, 8 de enero de 2027 a las 23:15.')), '2027-01-08 23:15');
  assert.equal(parse('Reunión', 'El 5 de enero a las 10 CET.')?.time.offset, 60);
  assert.equal(when(parse('Taller', 'El taller será el 5 de setiembre del 2027.')), '2027-09-05');
});

test('keeps Spanish non-events, acknowledgments and invalid dates out', () => {
  assert.equal(parse('Recibo', 'Tu compra del 5 de enero.'), null);
  assert.equal(parse('Aceptada: Reunión', 'El 5 de enero a las 10.'), null);
  assert.equal(parse('Re: Reunión', 'Gracias.\nEl 23 dic 2026, Ana escribió:\nReunión el 5 de enero a las 10.'), null);
  assert.equal(parse('Reunión', 'El 31 de febrero a las 10.'), null);
  assert.equal(when(parse('Reunión', 'El 5 de enero a las 25.')), '2027-01-05');
});

test('marks Spanish cancellations and preserves 24-hour clock precedence', () => {
  const cancelled = parse('Reunión cancelada', 'El 5 de enero a las 10.');
  assert.equal(cancelled?.cancelled, true);
  assert.equal(when(parse('Reunión', 'El 5 de enero a las 10:30 - 11:30.')), '2027-01-05 10:30');
  assert.equal(parse('Reunión', 'El 5 de enero a las 10:30 - 11:30.')?.durationMin, 60);
});

test('times with no am/pm between 1 and 6 are read as afternoon (#7)', () => {
  assert.equal(when(parse('Team meeting', 'Team meeting tomorrow at half past two')), '2026-12-24 14:30');
  assert.equal(when(parse('Team meeting', 'Team meeting tomorrow at half past 4')), '2026-12-24 16:30');
  assert.equal(when(parse('Call', 'Call tomorrow at 2:30')), '2026-12-24 14:30');
  assert.equal(when(parse('Call', 'Call tomorrow at 6:00')), '2026-12-24 18:00');
  assert.equal(when(parse('Reunión', 'La reunión es el 5 de enero a las 3.')), '2027-01-05 15:00');
  const range = parse('Workshop', 'Workshop on 5 Jan, 2:00-3:30');
  assert.equal(when(range), '2027-01-05 14:00');
  assert.equal(range.durationMin, 90);
  const evening = parse('Study session', 'Study session on 5 Jan, 6:30 - 7:30');
  assert.equal(when(evening), '2027-01-05 18:30');
  assert.equal(evening.durationMin, 60);
});

test('am/pm, leading zeros, 24-hour times and morning hours are left alone (#7)', () => {
  assert.equal(when(parse('Flight', 'Flight check-in tomorrow at 02:30')), '2026-12-24 02:30');
  assert.equal(when(parse('Call', 'Call tomorrow at 2:30 am')), '2026-12-24 02:30');
  assert.equal(when(parse('Call', 'Call tomorrow at half past two a.m.')), '2026-12-24 02:30');
  assert.equal(when(parse('Call', 'Call tomorrow at 2:30pm')), '2026-12-24 14:30');
  assert.equal(when(parse('Standup', 'Standup tomorrow at 9:00')), '2026-12-24 09:00');
  assert.equal(when(parse('Standup', 'Standup tomorrow at 7:30')), '2026-12-24 07:30');
  assert.equal(when(parse('Review meeting', 'Review meeting tomorrow at 14:00')), '2026-12-24 14:00');
  assert.equal(when(parse('Reunión', 'La reunión es el 5 de enero a las 10.')), '2027-01-05 10:00');
  assert.equal(when(parse('Cita', 'Tengo una cita el 24 de diciembre a la 1 a. m.')), '2026-12-24 01:00');
});
