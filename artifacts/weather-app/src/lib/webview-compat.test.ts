import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { installWebViewCompat } from './webview-compat';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const nativeAt = Object.getOwnPropertyDescriptor(Array.prototype, 'at');

describe('WebView compatibility shim', () => {
  beforeEach(() => {
    Reflect.deleteProperty(Array.prototype, 'at');
    installWebViewCompat();
  });

  afterEach(() => {
    if (nativeAt) {
      Object.defineProperty(Array.prototype, 'at', nativeAt);
    } else {
      Reflect.deleteProperty(Array.prototype, 'at');
    }
  });

  it('supports positive indexes', () => {
    expect([10, 20, 30].at(0)).toBe(10);
    expect([10, 20, 30].at(2)).toBe(30);
  });

  it('supports negative indexes from the end', () => {
    expect([10, 20, 30].at(-1)).toBe(30);
    expect([10, 20, 30].at(-3)).toBe(10);
  });

  it('returns undefined for out-of-range indexes', () => {
    expect([10, 20, 30].at(3)).toBeUndefined();
    expect([10, 20, 30].at(-4)).toBeUndefined();
    expect([].at(0)).toBeUndefined();
    expect([].at(-1)).toBeUndefined();
  });

  it('truncates fractional indexes toward zero', () => {
    expect([10, 20, 30].at(1.9)).toBe(20);
    expect([10, 20, 30].at(-1.9)).toBe(30);
  });

  it('works on generic array-like objects', () => {
    const at = Array.prototype.at as unknown as (this: ArrayLike<unknown>, index: number) => unknown;
    expect(at.call({ 0: 'a', 1: 'b', length: 2 }, -1)).toBe('b');
  });

  it('stays non-enumerable and idempotent', () => {
    const installed = Array.prototype.at;
    installWebViewCompat();
    expect(Array.prototype.at).toBe(installed);
    expect(Object.prototype.propertyIsEnumerable.call(Array.prototype, 'at')).toBe(false);
  });

  it('keeps the legacy JavaScript build target', () => {
    const config = readFileSync(path.join(appRoot, 'vite.config.ts'), 'utf8');
    expect(config).toMatch(/target:\s*'es2019'/);
  });
});
