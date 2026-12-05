#!/usr/bin/env node
/*
 * Guard the built web bundle against syntax the API 29/30 stock WebView
 * cannot parse.
 *
 * Root cause this protects against (T5 ws1-webview): the production bundle
 * emitted by @radix-ui/react-collection contained `static{...}` (a class
 * static block, Chrome 94+). API 30's stock WebView 91.0.4472.114 threw
 * `SyntaxError: Unexpected token '{'` while parsing the single app bundle,
 * leaving #root empty. The same bundle also relies on private class fields
 * (ES2022) and optional chaining/nullish coalescing (ES2020). `at()` was
 * investigated too: the four calls were OrderedDict's own method, but
 * Array.prototype.at is itself Chrome 92+, so the bundle keeps a guarded
 * fallback and the app installs a runtime shim.
 *
 * This is a no-dependency Node script so it can run on T5/offline as part of
 * `pnpm --filter @workspace/weather-app build`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
let passed = 0;

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('PASS ' + name);
  } else {
    failures.push(name);
    console.error('FAIL ' + name + (detail ? ' :: ' + detail : ''));
  }
}

/*
 * Remove comments and string/template/regex literals, preserving newlines so
 * offsets remain meaningful. A naive regex would report `static{` inside a
 * CSS-in-JS string as a real static block; the scanner keeps the checks
 * honest for the minified production bundle.
 */
function stripLiteralsAndComments(source) {
  let output = '';
  let index = 0;
  const length = source.length;

  while (index < length) {
    const character = source[index];
    const next = source[index + 1];

    if (character === '/' && next === '/') {
      while (index < length && source[index] !== '\n') {
        output += ' ';
        index += 1;
      }
      continue;
    }

    if (character === '/' && next === '*') {
      output += '  ';
      index += 2;
      while (index < length && !(source[index] === '*' && source[index + 1] === '/')) {
        output += source[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      if (index < length) {
        output += '  ';
        index += 2;
      }
      continue;
    }

    if (character === "'" || character === '"' || character === '`') {
      const quote = character;
      output += quote;
      index += 1;
      while (index < length) {
        const current = source[index];
        if (current === '\\') {
          output += '  ';
          index += 2;
          continue;
        }
        if (current === quote) {
          output += quote;
          index += 1;
          break;
        }
        output += current === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }

    // Regex literal heuristic: a slash that cannot be division. The minified
    // bundle contains a few; treating them as code can desynchronise quotes.
    if (character === '/' && isRegexStart(output)) {
      output += ' ';
      index += 1;
      let inCharacterClass = false;
      while (index < length) {
        const current = source[index];
        if (current === '\\') {
          output += '  ';
          index += 2;
          continue;
        }
        if (current === '[') inCharacterClass = true;
        if (current === ']') inCharacterClass = false;
        if (current === '/' && !inCharacterClass) {
          output += ' ';
          index += 1;
          break;
        }
        output += current === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }

    output += character;
    index += 1;
  }

  return output;
}

function isRegexStart(before) {
  const trimmed = before.replace(/\s+$/, '');
  if (trimmed.length === 0) return true;
  return /[([{=,:;!&|?+\-*%^~<>]$/.test(trimmed);
}

function occurrences(haystack, needle) {
  const positions = [];
  let cursor = 0;
  for (;;) {
    const found = haystack.indexOf(needle, cursor);
    if (found === -1) return positions;
    positions.push(found);
    cursor = found + needle.length;
  }
}

function resolveBundle(arguments_) {
  const flag = arguments_.indexOf('--bundle');
  if (flag !== -1 && arguments_[flag + 1]) {
    return path.resolve(process.cwd(), arguments_[flag + 1]);
  }
  const assetsDirectory = path.join(appRoot, 'dist/public/assets');
  if (!statSafe(assetsDirectory)) {
    throw new Error('No build output at ' + assetsDirectory + '. Run `pnpm build` first.');
  }
  const candidates = readdirSync(assetsDirectory)
    .filter((name) => /^index-.*\.js$/.test(name))
    .map((name) => path.join(assetsDirectory, name));
  if (candidates.length !== 1) {
    throw new Error('Expected exactly one entry bundle in ' + assetsDirectory + ', found ' + candidates.length + '.');
  }
  return candidates[0];
}

function statSafe(target) {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

let bundlePath;
try {
  bundlePath = resolveBundle(process.argv.slice(2));
} catch (error) {
  console.error('FAIL webview bundle compatibility :: ' + error.message);
  process.exit(1);
}

const source = readFileSync(bundlePath, 'utf8');
const code = stripLiteralsAndComments(source);
console.log('bundle: ' + bundlePath);
console.log('bundle bytes: ' + Buffer.byteLength(source));

check('bundle is not empty', source.length > 0, 'empty file');
check(
  'no class static blocks (Chrome 94+)',
  !/\bstatic\s*\{/.test(code),
  'found `static { ... }`; raise build.target or remove the emitting dependency',
);
check(
  'no private class fields/methods (ES2022)',
  !/#[A-Za-z_$][\w$]*/.test(code),
  'found a `#private` identifier',
);
check(
  'no optional chaining (Chrome 80+)',
  !/\?\.(?![0-9])/.test(code),
  'found `?.`; build.target must lower it',
);
check('no nullish coalescing (Chrome 80+)', !/\?\?/.test(code), 'found `??`');
check(
  'no logical assignment (Chrome 85+)',
  !/(?:\|\||&&|\?\?)=/.test(code),
  'found `||=`, `&&=` or `??=`',
);
check('no numeric separators (ES2021)', !/\b\d[\d_]*_\d/.test(code), 'found `1_000`');

const arrayAtReferences = occurrences(code, 'Array.prototype.at');
const arrayAtCalls = occurrences(code, 'Array.prototype.at.call');
const unguarded = arrayAtCalls.filter((position) => {
  const before = code.slice(Math.max(0, position - 200), position);
  return !/in\s+Array\.prototype/.test(before);
});
check(
  'Array.prototype.at.call is only used behind a feature guard',
  unguarded.length === 0,
  'unguarded Array.prototype.at.call at offset(s) ' + unguarded.join(', '),
);

const atCalls = occurrences(code, '.at(').length;
console.log(
  'info: ' +
    atCalls +
    ' `.at(` call site(s); ' +
    arrayAtReferences.length +
    ' Array.prototype.at reference(s), ' +
    arrayAtCalls.length +
    ' call(s)',
);

if (failures.length > 0) {
  console.error('');
  console.error('webview bundle compatibility FAILED (' + failures.length + ' check(s)).');
  console.error('Target API 29 stock WebView (Chrome 74) and API 30 (Chrome 83/91).');
  process.exit(1);
}

console.log('');
console.log('PASS: ' + passed + ' WebView bundle compatibility checks.');
