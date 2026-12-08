export const WIDGET_INTRO_KEY = 'daymark.widgetIntro';

export type WidgetIntroFlag = 'dismissed' | 'added';
export type IntroDecision = 'show' | 'skip' | 'record-added';
export type PinClass = 'installed' | 'manual' | 'retry' | 'wait';

export function readWidgetIntroFlag(): WidgetIntroFlag | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const value = localStorage.getItem(WIDGET_INTRO_KEY);
    return value === 'dismissed' || value === 'added' ? value : null;
  } catch {
    return null;
  }
}

export function writeWidgetIntroFlag(flag: WidgetIntroFlag): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WIDGET_INTRO_KEY, flag);
  } catch {
    // Display preference only.
  }
}

export function introDecision(input: {
  isAndroid: boolean;
  weatherReady: boolean;
  flag: WidgetIntroFlag | null;
  widgetsPlaced: boolean;
}): IntroDecision {
  if (!input.isAndroid || !input.weatherReady) return 'skip';
  if (input.flag === 'dismissed' || input.flag === 'added') return 'skip';
  if (input.widgetsPlaced) return 'record-added';
  return 'show';
}

export function classifyPinResult(result: { status?: string; appWidgetId?: number } | null | undefined): PinClass {
  if (!result || typeof result.status !== 'string') return 'retry';
  if (result.status === 'pending') return 'wait';
  if (result.status === 'unsupported') return 'manual';
  if (result.status === 'pinned' && Number.isInteger(result.appWidgetId) && (result.appWidgetId ?? 0) > 0) return 'installed';
  return 'retry';
}

export function classifyPinReturn(input: { callback: PinClass; placedBefore: boolean; placedNow: boolean }): PinClass {
  if (input.callback === 'installed') return 'installed';
  if (!input.placedBefore && input.placedNow) return 'installed';
  return input.callback;
}
