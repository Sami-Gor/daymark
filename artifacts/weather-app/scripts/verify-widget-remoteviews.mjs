#!/usr/bin/env node
// Reject layout elements that Android RemoteViews cannot inflate.
// Plain android.view.View is not an allowed RemoteViews view; ViewFlipper,
// TextView, ImageView, LinearLayout and similar real widgets remain valid.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const layoutDir = path.resolve(here, '../android/app/src/main/res/layout');
const required = ['widget_weather.xml', 'widget_weather_glance.xml', 'widget_weather_glance_stacked.xml'];
const files = fs.readdirSync(layoutDir).filter((f) => /^widget_.*\.xml$/.test(f)).sort();
const missing = required.filter((f) => !files.includes(f));
if (missing.length) {
  console.error(`FAIL: required widget layouts missing: ${missing.join(', ')}`);
  process.exit(1);
}
const failures = [];
for (const file of files) {
  const full = path.join(layoutDir, file);
  const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const match of line.matchAll(/<([A-Za-z][A-Za-z0-9_.]*)(?=\s|\/?>)/g)) {
      const name = match[1];
      if (name === 'View' || name === 'android.view.View') {
        failures.push(`${file}:${i + 1}: plain ${name} is not RemoteViews-compatible`);
      }
    }
  }
}
if (failures.length) {
  console.error('FAIL: RemoteViews-incompatible widget layouts:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`PASS: ${files.length} widget layout(s) contain no plain View elements.`);
for (const file of files) console.log(`  - ${file}`);