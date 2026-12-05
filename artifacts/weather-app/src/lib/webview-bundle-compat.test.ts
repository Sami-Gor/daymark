import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/*
 * Regression tests for the T5 ws1-webview startup failure: API 30's stock
 * WebView 91 could not parse the production bundle because it contained a
 * class static block (`static{...}`), leaving #root empty. The verifier also
 * guards the other syntax the API 29/30 baseline WebView lacks.
 */
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const verifier = path.join(appRoot, 'scripts/verify-webview-bundle-compat.mjs');
const temporaryDirectories: string[] = [];

async function verify(source: string) {
  const root = await mkdtemp(path.join(tmpdir(), 'daymark-webview-bundle-'));
  temporaryDirectories.push(root);
  const bundle = path.join(root, 'index-fixture.js');
  await writeFile(bundle, source);
  const result = spawnSync(process.execPath, [verifier, '--bundle', bundle], {
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('WebView bundle compatibility verifier', () => {
  it('accepts a transpiled bundle and a guarded Array.prototype.at fallback', async () => {
    const result = await verify(
      'var a=[1,2];if("at"in Array.prototype)return Array.prototype.at.call(a,0);var b=a==null?0:a;',
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PASS: 8 WebView bundle compatibility checks.');
  });

  it('rejects a class static block', async () => {
    const result = await verify('class A{static{x=1}}');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('class static blocks');
  });

  it('rejects private class fields', async () => {
    const result = await verify('class A{#x=1}');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('private class fields');
  });

  it('rejects optional chaining', async () => {
    const result = await verify('var y=a?.b;');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('optional chaining');
  });

  it('rejects nullish coalescing', async () => {
    const result = await verify('var y=a??b;');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('nullish coalescing');
  });

  it('rejects logical assignment', async () => {
    const result = await verify('a||=b;');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('logical assignment');
  });

  it('ignores old syntax inside string literals', async () => {
    const result = await verify('var s="class A{static{x=1}} and a?.b";');
    expect(result.status).toBe(0);
  });

  it('rejects an unguarded Array.prototype.at call', async () => {
    const result = await verify('var y=Array.prototype.at.call([1],0);');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Array.prototype.at.call is only used behind a feature guard');
  });
});
