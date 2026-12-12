'use strict';

var assert = require('assert');
var Logic = require('../assets/logic.js');

var checks = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  checks++;
}
function eq(a, b, msg) {
  assert.deepStrictEqual(a, b, msg);
  checks++;
}
function throws(fn, msg) {
  var threw = false;
  try { fn(); } catch (e) { threw = true; }
  assert.ok(threw, msg);
  checks++;
}

// --- parseField: basic ---
eq(Logic.parseField('*', 'minute'), range(0, 59), 'minute *');
eq(Logic.parseField('5', 'minute'), [5], 'minute single');
eq(Logic.parseField('1-5', 'minute'), [1,2,3,4,5], 'minute range');
eq(Logic.parseField('*/15', 'minute'), [0,15,30,45], 'minute step');
eq(Logic.parseField('0,30', 'minute'), [0,30], 'minute list');
eq(Logic.parseField('10-20/5', 'minute'), [10,15,20], 'minute range step');

// --- parseField: month names ---
eq(Logic.parseField('JAN', 'month'), [1], 'month JAN');
eq(Logic.parseField('JAN-MAR', 'month'), [1,2,3], 'month JAN-MAR');
eq(Logic.parseField('jan,mar', 'month'), [1,3], 'month lowercase list');
eq(Logic.parseField('JAN-DEC', 'month'), range(1, 12), 'month full range');
eq(Logic.parseField('*/3', 'month'), [1,4,7,10], 'month step');

// --- parseField: DOW names ---
eq(Logic.parseField('MON', 'dow'), [1], 'dow MON');
eq(Logic.parseField('MON-FRI', 'dow'), [1,2,3,4,5], 'dow MON-FRI');
eq(Logic.parseField('SUN', 'dow'), [0], 'dow SUN');
eq(Logic.parseField('0', 'dow'), [0], 'dow 0');
eq(Logic.parseField('7', 'dow'), [7], 'dow 7');

// --- parseField: rejections ---
throws(function () { Logic.parseField('JAN', 'minute'); }, 'month name in minute rejected');
throws(function () { Logic.parseField('MON', 'hour'); }, 'dow name in hour rejected');
throws(function () { Logic.parseField('60', 'minute'); }, 'minute 60 rejected');
throws(function () { Logic.parseField('24', 'hour'); }, 'hour 24 rejected');
throws(function () { Logic.parseField('0', 'dom'); }, 'dom 0 rejected');
throws(function () { Logic.parseField('13', 'month'); }, 'month 13 rejected');
throws(function () { Logic.parseField('8', 'dow'); }, 'dow 8 rejected');
throws(function () { Logic.parseField('5-1', 'minute'); }, 'reversed range rejected');
throws(function () { Logic.parseField('*/0', 'minute'); }, 'zero step rejected');

// --- parseCron ---
var p = Logic.parseCron('0 9 * * MON-FRI');
eq(p.hasYear, false, 'no year');
eq(p.minute, [0], 'minute parsed');
eq(p.hour, [9], 'hour parsed');
eq(p.domStar, true, 'dom star');
eq(p.dowStar, false, 'dow not star');
eq(p.dow, [1,2,3,4,5], 'dow parsed');

var p6 = Logic.parseCron('0 9 * * MON-FRI 2025');
eq(p6.hasYear, true, 'has year');
eq(p6.year, [2025], 'year parsed');

throws(function () { Logic.parseCron('* * * *'); }, '4 fields rejected');
throws(function () { Logic.parseCron('* * * * * * *'); }, '7 fields rejected');
throws(function () { Logic.parseCron('@reboot'); }, 'macro rejected');

// --- DOW 7 normalization ---
var p7 = Logic.parseCron('0 0 * * 7');
eq(p7.dow, [0], 'dow 7 normalized to 0');

// --- detectWarnings ---
var w1 = Logic.detectWarnings(Logic.parseCron('0 9 * * MON-FRI'));
eq(w1.length, 0, 'simple weekday schedule has no warnings');

var w2 = Logic.detectWarnings(Logic.parseCron('0 9 1 * MON'));
ok(w2.some(function (s) { return /OR/.test(s); }), 'DOM/DOW OR warning');

var w3 = Logic.detectWarnings(Logic.parseCron('0 9 * * * 2025'));
ok(w3.some(function (s) { return /year/i.test(s); }), 'year warning');

// --- toEventBridge ---
var eb1 = Logic.toEventBridge(Logic.parseCron('0 9 * * MON-FRI'));
eq(eb1, 'cron(0 9 ? * 2,3,4,5,6 *)', 'eventbridge weekday');

var eb2 = Logic.toEventBridge(Logic.parseCron('0 9 1 * *'));
eq(eb2, 'cron(0 9 1 * ? *)', 'eventbridge dom only');

var eb3 = Logic.toEventBridge(Logic.parseCron('0 9 * * *'));
eq(eb3, 'cron(0 9 * * ? *)', 'eventbridge all star');

var eb4 = Logic.toEventBridge(Logic.parseCron('0 9 * * SUN'));
eq(eb4, 'cron(0 9 ? * 1 *)', 'eventbridge sunday');

// Ensure months are NOT expanded to 1-12 when DOW is restricted.
var eb5 = Logic.toEventBridge(Logic.parseCron('0 9 * * MON'));
ok(eb5.indexOf('1,2,3,4,5,6,7,8,9,10,11,12') === -1, 'eventbridge does not expand months');
eq(eb5, 'cron(0 9 ? * 2 *)', 'eventbridge monday');

// --- toGcp ---
var g1 = Logic.toGcp(Logic.parseCron('0 9 * * MON-FRI'), 'America/New_York');
ok(g1.indexOf('0 9 * * 1,2,3,4,5') >= 0, 'gcp schedule');
ok(g1.indexOf('America/New_York') >= 0, 'gcp timezone');

// --- toAzure ---
var a1 = Logic.toAzure(Logic.parseCron('0 9 * * MON-FRI'), 'UTC');
var a1j = JSON.parse(a1);
eq(a1j.type, 'Recurrence', 'azure type');
eq(a1j.recurrence.frequency, 'Day', 'azure frequency');
ok(a1j.recurrence.schedule.weekDays.indexOf('Monday') >= 0, 'azure weekdays');

// --- nextFireTimes ---
var nf = Logic.nextFireTimes(Logic.parseCron('0 9 * * *'), 'UTC', 3, '2025-01-01T00:00:00Z');
eq(nf.length, 3, 'next fire count');
ok(nf[0].indexOf('09:00') >= 0, 'next fire first is 09:00');

var nf2 = Logic.nextFireTimes(Logic.parseCron('*/15 * * * *'), 'UTC', 4, '2025-01-01T00:00:00Z');
eq(nf2.length, 4, 'next fire step count');

// --- helper ---
function range(a, b) {
  var out = [];
  for (var i = a; i <= b; i++) out.push(i);
  return out;
}

console.log('ok - ' + checks + ' checks passed');
