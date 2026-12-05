/**
 * Runtime compatibility shims for the stock Android System WebView.
 *
 * Daymark ships as a Capacitor app that loads the bundled bundle in the
 * system WebView. The supported floor is API 29, whose stock WebView is
 * Chrome 74, and API 30 ships around Chrome 83-91. `Array.prototype.at`
 * only landed in Chrome 92, so even after the bundle is transpiled to
 * ES2019 it would be missing on those devices.
 *
 * The current @radix-ui/react-collection code has its own fallback, but a
 * future dependency (or a plain `items.at(-1)` in app code) must not turn a
 * supported device into a white screen. This shim follows the ECMAScript
 * spec: negative indexes count from the end and out-of-range indexes return
 * undefined. It is installed only when the native method is absent.
 */

function toIntegerOrInfinity(value: number): number {
  const number = Number(value);
  if (Number.isNaN(number) || number === 0) return 0;
  if (!Number.isFinite(number)) return number;
  return Math.trunc(number);
}

export function installWebViewCompat(): void {
  if (typeof Array.prototype.at === 'function') return;

  Object.defineProperty(Array.prototype, 'at', {
    configurable: true,
    writable: true,
    enumerable: false,
    value: function at(this: ArrayLike<unknown>, index: number): unknown {
      const rawLength = Number(this.length);
      const length = Number.isFinite(rawLength)
        ? Math.min(Math.max(Math.trunc(rawLength), 0), Number.MAX_SAFE_INTEGER)
        : 0;
      const relative = toIntegerOrInfinity(index);
      const position = relative >= 0 ? relative : length + relative;
      return position < 0 || position >= length ? undefined : this[position];
    },
  });
}

// Importing this module must be enough: app modules evaluate before the entry
// module body, so the shim cannot wait for an explicit call in main.tsx.
installWebViewCompat();
