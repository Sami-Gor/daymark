package io.github.sami_gor.daymark.widget;

import android.app.Activity;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives a forecast snapshot the web layer already loaded, and asks the
 * launcher to pin a widget. The snapshot is stored only while a widget is placed.
 */
@CapacitorPlugin(name = "WidgetSync")
public final class WidgetSyncPlugin extends Plugin {
    private static WidgetSyncPlugin instance;
    private PluginCall pendingPin;
    private boolean pinOutstanding;
    private BroadcastReceiver pinReceiver;

    @Override
    public void load() {
        instance = this;
    }

    public static void onPinBroadcast(int appWidgetId) {
        if (instance != null) instance.deliverPin(appWidgetId);
    }

    public static void onHostResume(Activity activity) {
        WidgetSyncPlugin plugin = instance;
        if (plugin == null || !plugin.pinOutstanding) return;
        Runnable deliver = plugin::deliverResume;
        if (activity != null && activity.getWindow() != null && activity.getWindow().getDecorView() != null) {
            activity.getWindow().getDecorView().post(deliver);
        } else {
            deliver.run();
        }
    }

    @PluginMethod
    public void sync(PluginCall call) {
        if (!WeatherWidgetProvider.hasWidgets(getContext())) {
            call.resolve();
            return;
        }
        String raw = call.getData() == null ? "" : call.getData().toString();
        if (raw.length() > WidgetWeather.MAX_JSON_CHARS) {
            call.reject("Widget snapshot is too large");
            return;
        }
        WidgetWeather weather = WidgetWeather.fromJsonObject(call.getData());
        if (weather == null) {
            call.reject("Widget snapshot was rejected");
            return;
        }
        WidgetWeatherStore.save(getContext(), weather);
        WeatherWidgetProvider.updateAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void hasWidgets(PluginCall call) {
        JSObject result = new JSObject();
        result.put("placed", WeatherWidgetProvider.hasWidgets(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void pinSupported(PluginCall call) {
        AppWidgetManager manager = AppWidgetManager.getInstance(getContext());
        JSObject result = new JSObject();
        result.put("supported", manager != null && manager.isRequestPinAppWidgetSupported());
        call.resolve(result);
    }

    @PluginMethod
    public void requestPin(PluginCall call) {
        if (pinOutstanding) {
            call.resolve(statusResult("pending", -1));
            return;
        }
        Activity activity = getActivity();
        if (!(activity instanceof io.github.sami_gor.daymark.MainActivity)
                || !((io.github.sami_gor.daymark.MainActivity) activity).isResumedForWidgetPin()) {
            call.resolve(statusResult("failed", -1));
            return;
        }
        AppWidgetManager manager = AppWidgetManager.getInstance(activity);
        if (manager == null || !manager.isRequestPinAppWidgetSupported()) {
            call.resolve(statusResult("unsupported", -1));
            return;
        }
        registerPinReceiver(activity);
        Intent broadcast = new Intent(WidgetPinReceiver.ACTION);
        broadcast.setPackage(activity.getPackageName());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 31) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent success = PendingIntent.getBroadcast(activity, 0, broadcast, flags);
        ComponentName provider = new ComponentName(activity, WeatherWidgetProvider.class);
        pendingPin = call;
        pinOutstanding = true;
        try {
            if (!manager.requestPinAppWidget(provider, null, success)) {
                pinOutstanding = false;
                pendingPin = null;
                call.resolve(statusResult("unsupported", -1));
            }
        } catch (IllegalStateException ex) {
            pinOutstanding = false;
            pendingPin = null;
            call.resolve(statusResult("failed", -1));
        }
    }

    private void deliverPin(int appWidgetId) {
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finishPin("failed", -1);
            return;
        }
        finishPin("pinned", appWidgetId);
    }

    private void deliverResume() {
        if (pinOutstanding) finishPin("rejected", -1);
    }

    private void finishPin(String status, int appWidgetId) {
        PluginCall call = pendingPin;
        boolean outstanding = pinOutstanding;
        pinOutstanding = false;
        pendingPin = null;
        JSObject result = statusResult(status, appWidgetId);
        if (outstanding && call != null) {
            call.resolve(result);
            return;
        }
        if ("pinned".equals(status)) notifyListeners("pinResult", result);
    }

    private static JSObject statusResult(String status, int appWidgetId) {
        JSObject result = new JSObject();
        result.put("status", status);
        if ("pinned".equals(status)) result.put("appWidgetId", appWidgetId);
        return result;
    }

    private void registerPinReceiver(Activity activity) {
        if (pinReceiver != null) return;
        pinReceiver = new WidgetPinReceiver();
        IntentFilter filter = new IntentFilter(WidgetPinReceiver.ACTION);
        androidx.core.content.ContextCompat.registerReceiver(
                activity, pinReceiver, filter, androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
    }
}
