# Cron to Cloud Scheduler

An offline converter that takes a 5- or 6-field cron expression and emits the equivalent schedule for three cloud platforms:

- **AWS EventBridge** — `rate()` / `cron()` with its 6-field, no-year, UTC-only quirks (day-of-week uses 1=SUN..7=SAT).
- **GCP Cloud Scheduler** — unix-cron (5 fields) plus a timezone field.
- **Azure Logic Apps** — recurrence JSON block.

It also flags expressions that cannot be represented faithfully (sub-minute, `@reboot` and other macros, DOM/DOW OR semantics), shows the next 10 fire times in the target timezone, and lets you copy each platform's snippet.

## How to run

Open `index.html` directly in a browser. Everything runs from the file system; there are no network requests, no build step, and no dependencies.

## How to test

```
node tests/logic.test.js
```

The suite uses only Node's built-in `assert` module and prints `ok - N checks passed` on success. It exits non-zero on failure.

## What is unique here

Unlike a plain cron explainer, this tool translates a single expression into three different cloud scheduler dialects at once, including the EventBridge day-of-week renumbering (1=SUN..7=SAT), the `?` placeholder rules for day-of-month vs day-of-week, and the Azure recurrence JSON shape. It also surfaces the DOM/DOW OR-vs-AND semantic mismatch that silently changes behavior when migrating from classic cron to EventBridge or Cloud Scheduler.

## Limits

- Only standard 5- or 6-field cron is accepted. Macros such as `@reboot`, `@hourly`, and `@every` are rejected.
- Sub-minute schedules cannot be expressed in cron and are not supported.
- The year field is parsed but dropped for EventBridge and GCP, which do not support it.
- When both day-of-month and day-of-week are restricted, classic cron uses OR semantics while EventBridge and Cloud Scheduler use AND. The tool warns about this but does not attempt to rewrite the expression.
- Next-fire-time computation scans minute by minute in the target timezone using `Intl.DateTimeFormat`; it is bounded to roughly two years of minutes and may be slow for very sparse schedules.
- Timezone handling relies on the browser's `Intl` support for IANA names.
