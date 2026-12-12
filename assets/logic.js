/* Pure logic for cron -> cloud scheduler conversion.
 * No DOM, no network. Exported for Node and attached to window.CronCloudLogic.
 */
(function (root) {
  'use strict';

  var MONTH_NAMES = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  var DOW_NAMES = ['SUN','MON','TUE','WED','THU','FRI','SAT'];

  // Field descriptors. min/max are inclusive.
  var FIELDS = {
    minute:     { min: 0, max: 59, names: null },
    hour:       { min: 0, max: 23, names: null },
    dom:        { min: 1, max: 31, names: null },
    month:      { min: 1, max: 12, names: MONTH_NAMES },
    dow:        { min: 0, max: 7,  names: DOW_NAMES },
    year:       { min: 1970, max: 2099, names: null }
  };

  function nameIndex(names, token) {
    if (!names) return -1;
    var up = token.toUpperCase();
    for (var i = 0; i < names.length; i++) {
      if (names[i] === up) return i;
    }
    return -1;
  }

  // Convert a single token (number or name) to a number, honoring field min/max.
  function tokenToNum(token, field) {
    var spec = FIELDS[field];
    var t = String(token).trim();
    if (t === '') throw new Error('empty token in ' + field);
    var idx = nameIndex(spec.names, t);
    if (idx >= 0) {
      // Month names map 1..12, DOW names map 0..6 (SUN=0).
      var val = field === 'month' ? idx + 1 : idx;
      if (val < spec.min || val > spec.max) {
        throw new Error('name "' + t + '" out of range');
      }
      return val;
    }
    if (!/^\d+$/.test(t)) {
      throw new Error('invalid token "' + t + '" in ' + field);
    }
    var n = parseInt(t, 10);
    if (n < spec.min || n > spec.max) {
      throw new Error('value ' + n + ' out of range for ' + field + ' (' + spec.min + '-' + spec.max + ')');
    }
    return n;
  }

  // Parse a single cron field into a sorted, deduped array of numbers.
  // Supports: *, lists (a,b,c), ranges (a-b), steps (*/n, a-b/n, a/n).
  function parseField(text, field) {
    var spec = FIELDS[field];
    if (text == null) throw new Error('missing ' + field + ' field');
    var raw = String(text).trim();
    if (raw === '') throw new Error('empty ' + field + ' field');

    var out = {};
    var parts = raw.split(',');
    for (var p = 0; p < parts.length; p++) {
      var part = parts[p].trim();
      if (part === '') throw new Error('empty list item in ' + field);

      var step = 1;
      var rangePart = part;
      var slash = part.indexOf('/');
      if (slash >= 0) {
        rangePart = part.slice(0, slash);
        var stepStr = part.slice(slash + 1);
        if (!/^\d+$/.test(stepStr)) throw new Error('invalid step "' + stepStr + '" in ' + field);
        step = parseInt(stepStr, 10);
        if (step <= 0) throw new Error('step must be positive in ' + field);
      }

      var lo, hi;
      if (rangePart === '*') {
        lo = spec.min;
        hi = spec.max;
      } else if (rangePart.indexOf('-') >= 0) {
        var dash = rangePart.indexOf('-');
        var aStr = rangePart.slice(0, dash);
        var bStr = rangePart.slice(dash + 1);
        lo = tokenToNum(aStr, field);
        hi = tokenToNum(bStr, field);
        if (lo > hi) throw new Error('range start > end in ' + field + ': ' + rangePart);
      } else {
        lo = tokenToNum(rangePart, field);
        hi = slash >= 0 ? spec.max : lo;
      }

      for (var v = lo; v <= hi; v += step) {
        out[v] = true;
      }
    }

    var keys = Object.keys(out).map(function (k) { return parseInt(k, 10); });
    keys.sort(function (a, b) { return a - b; });
    return keys;
  }

  // Parse a full cron expression. Returns a structured object.
  function parseCron(expr) {
    if (expr == null) throw new Error('expression is required');
    var trimmed = String(expr).trim();
    if (trimmed === '') throw new Error('expression is empty');
    if (trimmed.charAt(0) === '@') {
      throw new Error('special macros like "' + trimmed + '" are not supported');
    }
    var tokens = trimmed.split(/\s+/);
    if (tokens.length !== 5 && tokens.length !== 6) {
      throw new Error('expected 5 or 6 fields, got ' + tokens.length);
    }

    var hasYear = tokens.length === 6;
    var minute = parseField(tokens[0], 'minute');
    var hour = parseField(tokens[1], 'hour');
    var dom = parseField(tokens[2], 'dom');
    var month = parseField(tokens[3], 'month');
    var dow = parseField(tokens[4], 'dow');
    var year = hasYear ? parseField(tokens[5], 'year') : null;

    // Normalize DOW 7 -> 0 (both mean Sunday).
    var dowSet = {};
    for (var i = 0; i < dow.length; i++) {
      var d = dow[i] === 7 ? 0 : dow[i];
      dowSet[d] = true;
    }
    var dowNorm = Object.keys(dowSet).map(function (k) { return parseInt(k, 10); }).sort(function (a, b) { return a - b; });

    var domStar = tokens[2].trim() === '*';
    var dowStar = tokens[4].trim() === '*';

    return {
      raw: trimmed,
      tokens: tokens,
      hasYear: hasYear,
      minute: minute,
      hour: hour,
      dom: dom,
      month: month,
      dow: dowNorm,
      year: year,
      domStar: domStar,
      dowStar: dowStar
    };
  }

  // Detect issues that make a schedule unrepresentable or ambiguous.
  function detectWarnings(parsed) {
    var warnings = [];

    if (parsed.hasYear) {
      warnings.push('Year field is present. AWS EventBridge and GCP Cloud Scheduler do not support a year field; it will be dropped.');
    }

    // DOM/DOW OR semantics: when both are restricted, cron uses OR.
    if (!parsed.domStar && !parsed.dowStar) {
      warnings.push('Both day-of-month and day-of-week are restricted. Classic cron treats these as OR (fire if either matches); AWS EventBridge and GCP Cloud Scheduler treat them as AND. Verify the intended behavior.');
    }

    // Sub-minute: minute field with step < 1 is impossible; but a step of 1 is fine.
    // Detect if the minute field is a step that would imply sub-minute (not possible in cron).
    // Also flag if the expression implies more than one fire per minute (never in cron).
    // We flag step values in the minute field that are not integers (already rejected).
    // Sub-minute is only possible via @every or similar; flag macros.
    if (parsed.raw.charAt(0) === '@') {
      warnings.push('Special macros (@reboot, @hourly, etc.) are not supported.');
    }

    // DOW 7 normalization note.
    if (parsed.tokens[4] && /(^|[,\-\/])7($|[,\-\/])/.test(parsed.tokens[4])) {
      warnings.push('Day-of-week 7 is normalized to 0 (Sunday).');
    }

    return warnings;
  }

  // Format a numeric array back into a compact cron field string.
  function formatField(values, field) {
    var spec = FIELDS[field];
    if (!values || values.length === 0) return '*';
    var full = [];
    for (var v = spec.min; v <= spec.max; v++) full.push(v);
    if (values.length === full.length) return '*';
    return values.join(',');
  }

  // AWS EventBridge: 6 fields (min hour dom month dow year), no year, UTC only.
  // DOW: 1=SUN..7=SAT. If DOM is restricted and DOW is '*', emit '?' for DOW.
  // If DOW is restricted and DOM is '*', emit '?' for DOM.
  function toEventBridge(parsed) {
    var minute = formatField(parsed.minute, 'minute');
    var hour = formatField(parsed.hour, 'hour');
    var month = formatField(parsed.month, 'month');

    var dom, dow;
    if (parsed.domStar && parsed.dowStar) {
      dom = '*';
      dow = '?';
    } else if (!parsed.domStar && parsed.dowStar) {
      dom = formatField(parsed.dom, 'dom');
      dow = '?';
    } else if (parsed.domStar && !parsed.dowStar) {
      dom = '?';
      // Convert DOW 0..6 (SUN=0) to EventBridge 1..7 (SUN=1).
      var ebDow = parsed.dow.map(function (d) { return d === 0 ? 1 : d + 1; });
      ebDow.sort(function (a, b) { return a - b; });
      dow = ebDow.join(',');
    } else {
      // Both restricted: EventBridge uses AND semantics; keep both.
      dom = formatField(parsed.dom, 'dom');
      var ebDow2 = parsed.dow.map(function (d) { return d === 0 ? 1 : d + 1; });
      ebDow2.sort(function (a, b) { return a - b; });
      dow = ebDow2.join(',');
    }

    return 'cron(' + [minute, hour, dom, month, dow, '*'].join(' ') + ')';
  }

  // GCP Cloud Scheduler: unix-cron (5 fields) + timezone.
  function toGcp(parsed, timezone) {
    var minute = formatField(parsed.minute, 'minute');
    var hour = formatField(parsed.hour, 'hour');
    var dom = formatField(parsed.dom, 'dom');
    var month = formatField(parsed.month, 'month');
    var dow = formatField(parsed.dow, 'dow');
    var tz = timezone || 'UTC';
    return 'schedule: "' + [minute, hour, dom, month, dow].join(' ') + '"\ntimeZone: "' + tz + '"';
  }

  // Azure Logic Apps recurrence JSON.
  function toAzure(parsed, timezone) {
    var tz = timezone || 'UTC';
    var freq, interval, schedule = {};

    // Determine frequency from the expression.
    var minuteStar = parsed.minute.length === 60;
    var hourStar = parsed.hour.length === 24;

    if (minuteStar && hourStar) {
      freq = 'Minute';
      interval = 1;
    } else if (!minuteStar && hourStar) {
      // Fires at specific minutes each hour.
      freq = 'Hour';
      interval = 1;
      schedule.minutes = parsed.minute;
    } else if (!minuteStar && !hourStar) {
      freq = 'Day';
      interval = 1;
      schedule.hours = parsed.hour;
      schedule.minutes = parsed.minute;
    } else {
      freq = 'Minute';
      interval = 1;
    }

    if (!parsed.domStar) schedule.monthDays = parsed.dom;
    if (!parsed.dowStar) {
      // Azure uses day names.
      var dayNames = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
      schedule.weekDays = parsed.dow.map(function (d) { return dayNames[d]; });
    }
    if (parsed.month.length !== 12) schedule.months = parsed.month;

    var rec = {
      type: 'Recurrence',
      recurrence: {
        frequency: freq,
        interval: interval,
        timeZone: tz
      }
    };
    if (Object.keys(schedule).length > 0) rec.recurrence.schedule = schedule;
    return JSON.stringify(rec, null, 2);
  }

  // Compute the next N fire times from a reference date, in the given timezone.
  // Uses a simple minute-by-minute scan bounded to avoid runaway loops.
  function nextFireTimes(parsed, timezone, count, fromDate) {
    var n = count || 10;
    var start = fromDate ? new Date(fromDate) : new Date();
    // Round up to the next minute.
    start = new Date(Math.floor(start.getTime() / 60000) * 60000 + 60000);

    var results = [];
    var cursor = new Date(start.getTime());
    var maxIterations = 60 * 24 * 366 * 2; // two years of minutes
    var iterations = 0;

    var tz = timezone || 'UTC';
    var fmt;
    try {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      });
    } catch (e) {
      throw new Error('invalid timezone: ' + tz);
    }

    while (results.length < n && iterations < maxIterations) {
      iterations++;
      var parts = {};
      var formatted = fmt.formatToParts(cursor);
      for (var i = 0; i < formatted.length; i++) {
        parts[formatted[i].type] = formatted[i].value;
      }
      var minute = parseInt(parts.minute, 10);
      var hour = parseInt(parts.hour, 10);
      var dom = parseInt(parts.day, 10);
      var month = parseInt(parts.month, 10);
      var year = parseInt(parts.year, 10);
      // Day of week in target tz.
      var dowStr = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(cursor);
      var dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      var dow = dowMap[dowStr];

      var match = parsed.minute.indexOf(minute) >= 0 &&
                  parsed.hour.indexOf(hour) >= 0 &&
                  parsed.month.indexOf(month) >= 0 &&
                  parsed.dom.indexOf(dom) >= 0 &&
                  parsed.dow.indexOf(dow) >= 0;

      if (parsed.hasYear && parsed.year) {
        match = match && parsed.year.indexOf(year) >= 0;
      }

      if (match) {
        results.push(fmt.format(cursor));
      }
      cursor = new Date(cursor.getTime() + 60000);
    }

    return results;
  }

  var api = {
    parseField: parseField,
    parseCron: parseCron,
    detectWarnings: detectWarnings,
    formatField: formatField,
    toEventBridge: toEventBridge,
    toGcp: toGcp,
    toAzure: toAzure,
    nextFireTimes: nextFireTimes
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CronCloudLogic = api;
  }
})(typeof window !== 'undefined' ? window : null);
