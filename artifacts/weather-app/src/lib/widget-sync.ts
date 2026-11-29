import { Capacitor, registerPlugin } from '@capacitor/core';
import type { WidgetSnapshot } from './widget-snapshot';

interface WidgetSyncPlugin {
  sync(options: WidgetSnapshot): Promise<void>;
}

const WidgetSync = registerPlugin<WidgetSyncPlugin>('WidgetSync');

/**
 * Hands the app's already-loaded forecast to the native widget.
 * No-ops off Android. The native side stores the snapshot only while a
 * widget is placed, and it does not fetch weather or read location.
 */
export function syncWidgetSnapshot(snapshot: WidgetSnapshot): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  void WidgetSync.sync(snapshot).catch(() => undefined);
}
