/*
 * Selection bookkeeping for the displayed place.
 *
 * Every interaction that can change the visible location — "Use my location",
 * the typed search, and a place named by voice — takes an id from this
 * controller. Only the newest id may write the place/weather pair, which is what
 * stops a slow geolocation fix from overwriting a place the user chose (or
 * spoke) afterwards.
 *
 * It is a plain object with no React or network dependency so the ordering rule
 * can be tested directly.
 */
export type PlaceSelectionController = {
  /** Start a new selection attempt and return its id. */
  nextId: () => number;
  /** The id of the newest attempt. */
  currentId: () => number;
  /** True while `id` is still the newest attempt. */
  isCurrent: (id: number) => boolean;
  /** Invalidate whatever is in flight without starting a new attempt. */
  invalidate: () => void;
};

export function createPlaceSelectionController(): PlaceSelectionController {
  let latest = 0;
  return {
    nextId: () => {
      latest += 1;
      return latest;
    },
    currentId: () => latest,
    isCurrent: (id) => id === latest,
    invalidate: () => {
      latest += 1;
    },
  };
}
