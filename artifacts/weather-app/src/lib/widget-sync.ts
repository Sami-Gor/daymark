import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { WidgetSnapshot } from './widget-snapshot';

export type WidgetPinResponse = {
  status: 'pinned' | 'unsupported' | 'failed' | 'rejected' | 'pending';
  appWidgetId?: number;
};

interface WidgetSyncPlugin {
  sync(options: WidgetSnapshot): Promise<void>;
  hasWidgets(): Promise<{ placed: boolean }>;
  pinSupported(): Promise<{ supported: boolean }>;
  requestPin(): Promise<WidgetPinResponse>;
  addListener(eventName: 'pinResult', listenerFunc: (event: WidgetPinResponse) => void): Promise<PluginListenerHandle>;
}

const WidgetSync = registerPlugin<WidgetSyncPlugin>('WidgetSync');

/**
 * Hands the app's already-loaded forecast to the native widget.
 * No-ops off Android. The native side stores the snapshot only while a
 * widget is placed, and it does not fetch weather or read location.
 */
function onAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function syncWidgetSnapshot(snapshot: WidgetSnapshot): void {
  if (!onAndroid()) return;
  void WidgetSync.sync(snapshot).catch(() => undefined);
}

export async function widgetHasPlaced(): Promise<boolean> {
  if (!onAndroid()) return false;
  try {
    return Boolean((await WidgetSync.hasWidgets())?.placed);
  } catch {
    return false;
  }
}

export async function widgetPinSupported(): Promise<boolean> {
  if (!onAndroid()) return false;
  try {
    return Boolean((await WidgetSync.pinSupported())?.supported);
  } catch {
    return false;
  }
}

export async function requestWidgetPin(): Promise<WidgetPinResponse> {
  if (!onAndroid()) return { status: 'unsupported' };
  try {
    return await WidgetSync.requestPin();
  } catch {
    return { status: 'failed' };
  }
}

export async function listenForWidgetPin(listener: (event: WidgetPinResponse) => void): Promise<() => void> {
  if (!onAndroid()) return () => {};
  try {
    const handle = await WidgetSync.addListener('pinResult', listener);
    return () => { void handle.remove(); };
  } catch {
    return () => {};
  }
}
