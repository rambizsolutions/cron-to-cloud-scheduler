/* UI glue. No arithmetic here; all math lives in logic.js. */
(function () {
  'use strict';

  var Logic = window.CronCloudLogic;

  function $(id) { return document.getElementById(id); }

  function setStatus(msg, kind) {
    var el = $('status');
    el.textContent = msg || '';
    el.className = 'status' + (kind ? ' ' + kind : '');
  }

  function showWarnings(warnings) {
    var section = $('warnings');
    var list = $('warning-list');
    list.innerHTML = '';
    if (!warnings || warnings.length === 0) {
      section.classList.add('hidden');
      return;
    }
    for (var i = 0; i < warnings.length; i++) {
      var li = document.createElement('li');
      li.textContent = warnings[i];
      list.appendChild(li);
    }
    section.classList.remove('hidden');
  }

  function showNextTimes(times, tz) {
    var ol = $('next-times');
    ol.innerHTML = '';
    $('next-note').textContent = 'Times shown in ' + tz + '.';
    for (var i = 0; i < times.length; i++) {
      var li = document.createElement('li');
      li.textContent = times[i];
      ol.appendChild(li);
    }
  }

  function convert() {
    var expr = $('expr').value;
    var tz = $('tz').value.trim() || 'UTC';
    var count = parseInt($('count').value, 10) || 10;

    var parsed;
    try {
      parsed = Logic.parseCron(expr);
    } catch (e) {
      setStatus('Parse error: ' + e.message, 'error');
      $('output').classList.add('hidden');
      showWarnings([]);
      return;
    }

    var warnings = Logic.detectWarnings(parsed);
    showWarnings(warnings);

    try {
      $('out-eventbridge').textContent = Logic.toEventBridge(parsed);
      $('out-gcp').textContent = Logic.toGcp(parsed, tz);
      $('out-azure').textContent = Logic.toAzure(parsed, tz);
    } catch (e) {
      setStatus('Conversion error: ' + e.message, 'error');
      $('output').classList.add('hidden');
      return;
    }

    try {
      var times = Logic.nextFireTimes(parsed, tz, count);
      showNextTimes(times, tz);
    } catch (e) {
      setStatus('Time error: ' + e.message, 'error');
      $('output').classList.add('hidden');
      return;
    }

    $('output').classList.remove('hidden');
    setStatus('Converted successfully.', 'ok');
  }

  function copyTarget(id) {
    var el = $(id);
    if (!el) return;
    var text = el.textContent;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setStatus('Copied to clipboard.', 'ok');
      }, function () {
        fallbackCopy(text);
      });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      setStatus('Copied to clipboard.', 'ok');
    } catch (e) {
      setStatus('Copy failed; select the text manually.', 'error');
    }
    document.body.removeChild(ta);
  }

  function loadSample() {
    $('expr').value = '0 9 * * MON-FRI';
    $('tz').value = 'UTC';
    $('count').value = '10';
    convert();
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('convert').addEventListener('click', convert);
    $('sample').addEventListener('click', loadSample);
    $('expr').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') convert();
    });
    var copyButtons = document.querySelectorAll('button.copy');
    for (var i = 0; i < copyButtons.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          copyTarget(btn.getAttribute('data-target'));
        });
      })(copyButtons[i]);
    }
    convert();
  });
})();
