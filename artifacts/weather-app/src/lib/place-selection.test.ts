import { describe, expect, it } from 'vitest';
import { createPlaceSelectionController } from './place-selection';

/*
 * The rule a slow "Use my location" fix must lose against: every newer
 * interaction invalidates the ids issued before it. App.tsx applies the same
 * controller to typed search, geolocation and a spoken city.
 */
describe('place selection controller', () => {
  it('accepts the newest attempt and rejects the previous one', () => {
    const selection = createPlaceSelectionController();
    const geolocation = selection.nextId();
    expect(selection.isCurrent(geolocation)).toBe(true);

    const spoken = selection.nextId();
    expect(selection.isCurrent(spoken)).toBe(true);
    expect(selection.isCurrent(geolocation)).toBe(false);
  });

  it('invalidates an in-flight geolocation fix when a spoken city arrives', () => {
    const selection = createPlaceSelectionController();
    const geolocation = selection.nextId(); // user tapped "Use my location"

    // applySpokenPlace() calls invalidate() before committing the new pair.
    selection.invalidate();

    expect(selection.isCurrent(geolocation)).toBe(false);
  });

  it('keeps ids monotonic across many interactions', () => {
    const selection = createPlaceSelectionController();
    const ids = [selection.nextId(), selection.nextId(), selection.invalidate(), selection.nextId()];
    expect(ids[1]).toBeGreaterThan(ids[0]);
    expect(ids[3]).toBeGreaterThan(ids[1]);
    expect(selection.currentId()).toBe(ids[3]);
  });
});
