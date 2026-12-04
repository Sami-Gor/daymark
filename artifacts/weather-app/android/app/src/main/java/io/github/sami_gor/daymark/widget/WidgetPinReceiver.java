package io.github.sami_gor.daymark.widget;

import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Receives the launcher pin callback. A denial sends nothing. */
public final class WidgetPinReceiver extends BroadcastReceiver {
    public static final String ACTION = "io.github.sami_gor.daymark.widget.PIN_RESULT";

    @Override
    public void onReceive(Context context, Intent intent) {
        int id = AppWidgetManager.INVALID_APPWIDGET_ID;
        if (intent != null) {
            id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        }
        WidgetSyncPlugin.onPinBroadcast(id);
    }
}
