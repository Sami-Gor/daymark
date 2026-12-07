package io.github.sami_gor.daymark.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import io.github.sami_gor.daymark.MainActivity;
import io.github.sami_gor.daymark.R;

import java.util.ArrayList;
import java.util.List;

/**
 * Resizable, per-instance home-screen weather widget.
 * Renders the forecast Daymark already saved. It does not request location
 * and does not contact a weather service.
 */
public final class WeatherWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_REFRESH = "io.github.sami_gor.daymark.widget.ACTION_REFRESH";
    private static final int REFRESH_REQUEST_CODE = 0x5747;

    private static final int[] ROW_IDS = {
            R.id.widget_stat_row_0,
            R.id.widget_stat_row_1,
            R.id.widget_stat_row_2,
            R.id.widget_stat_row_3,
            R.id.widget_stat_row_4,
            R.id.widget_stat_row_5,
    };
    private static final int[] CELL_IDS = {
            R.id.widget_stat_cell_0, R.id.widget_stat_cell_1,
            R.id.widget_stat_cell_2, R.id.widget_stat_cell_3,
            R.id.widget_stat_cell_4, R.id.widget_stat_cell_5,
            R.id.widget_stat_cell_6, R.id.widget_stat_cell_7,
            R.id.widget_stat_cell_8, R.id.widget_stat_cell_9,
            R.id.widget_stat_cell_10, R.id.widget_stat_cell_11,
    };
    private static final int[] LABEL_IDS = {
            R.id.widget_stat_label_0, R.id.widget_stat_label_1,
            R.id.widget_stat_label_2, R.id.widget_stat_label_3,
            R.id.widget_stat_label_4, R.id.widget_stat_label_5,
            R.id.widget_stat_label_6, R.id.widget_stat_label_7,
            R.id.widget_stat_label_8, R.id.widget_stat_label_9,
            R.id.widget_stat_label_10, R.id.widget_stat_label_11,
    };
    private static final int[] VALUE_IDS = {
            R.id.widget_stat_value_0, R.id.widget_stat_value_1,
            R.id.widget_stat_value_2, R.id.widget_stat_value_3,
            R.id.widget_stat_value_4, R.id.widget_stat_value_5,
            R.id.widget_stat_value_6, R.id.widget_stat_value_7,
            R.id.widget_stat_value_8, R.id.widget_stat_value_9,
            R.id.widget_stat_value_10, R.id.widget_stat_value_11,
    };
    private static final int[] HOURLY_TIME_IDS = {
            R.id.widget_hourly_0_time, R.id.widget_hourly_1_time,
            R.id.widget_hourly_2_time, R.id.widget_hourly_3_time,
    };
    private static final int[] HOURLY_TEMP_IDS = {
            R.id.widget_hourly_0_temp, R.id.widget_hourly_1_temp,
            R.id.widget_hourly_2_temp, R.id.widget_hourly_3_temp,
    };
    private static final int[] HOURLY_RAIN_IDS = {
            R.id.widget_hourly_0_rain, R.id.widget_hourly_1_rain,
            R.id.widget_hourly_2_rain, R.id.widget_hourly_3_rain,
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, manager, appWidgetId);
        }
        scheduleRefresh(context);
    }

    @Override
    public void onEnabled(Context context) {
        scheduleRefresh(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_REFRESH.equals(action)) {
            // Render the cached snapshot again at the freshness boundary. This
            // path never fetches weather or asks for location.
            updateAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onAppWidgetOptionsChanged(
            Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        updateWidget(context, manager, appWidgetId);
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            WidgetConfigStore.delete(context, appWidgetId);
        }
        if (!hasWidgets(context)) {
            WidgetWeatherStore.clear(context);
            cancelRefresh(context);
        }
    }

    @Override
    public void onDisabled(Context context) {
        WidgetWeatherStore.clear(context);
        cancelRefresh(context);
    }

    public static boolean hasWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) {
            return false;
        }
        return manager.getAppWidgetIds(new ComponentName(context, WeatherWidgetProvider.class)).length > 0;
    }

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) {
            return;
        }
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, WeatherWidgetProvider.class));
        for (int id : ids) {
            updateWidget(context, manager, id);
        }
        scheduleRefresh(context);
    }

    /**
     * Schedule one cached-data redraw at the two-hour freshness boundary.
     * No network work is performed. Once the cached snapshot is stale, keep a
     * two-hour cadence so a placed widget continues to redraw without the app
     * being opened; this is a cached render, not a network refresh.
     */
    public static void scheduleRefresh(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) {
            return;
        }
        PendingIntent pending = refreshPendingIntent(context);
        WidgetWeather weather = WidgetWeatherStore.load(context);
        long refreshAt = weather == null ? 0L : WidgetFormatter.refreshAt(weather.fetchedAt);
        long now = System.currentTimeMillis();
        if (refreshAt <= 0L) {
            alarms.cancel(pending);
            pending.cancel();
            return;
        }
        if (refreshAt <= now) {
            refreshAt = now + WidgetFormatter.STALE_AFTER_MS;
        }
        // Inexact-but-doze-safe: no SCHEDULE_EXACT_ALARM permission is needed,
        // and this is a display freshness refresh rather than a time-critical
        // user action.
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, refreshAt, pending);
    }

    public static void cancelRefresh(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) {
            return;
        }
        PendingIntent pending = refreshPendingIntent(context);
        alarms.cancel(pending);
        pending.cancel();
    }

    private static PendingIntent refreshPendingIntent(Context context) {
        Intent refresh = new Intent(context, WeatherWidgetProvider.class);
        refresh.setAction(ACTION_REFRESH);
        return PendingIntent.getBroadcast(
                context,
                REFRESH_REQUEST_CODE,
                refresh,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static void updateWidget(Context context, AppWidgetManager manager, int appWidgetId) {
        WidgetWeather weather = WidgetWeatherStore.load(context);
        List<WidgetStat> selected = WidgetConfigStore.getStats(context, appWidgetId);
        Bundle options = manager.getAppWidgetOptions(appWidgetId);
        int width = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int height = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        int capacity = capacity(width, height);
        boolean compact = capacity == 2;
        boolean narrow = width > 0 && width < 300;

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_weather);
        int padding = compact ? 8 : 14;
        views.setViewPadding(R.id.widget_root, dp(padding), dp(padding), dp(padding), dp(padding));
        views.setTextViewTextSize(R.id.widget_temp, TypedValue.COMPLEX_UNIT_SP, compact ? 30 : 38);
        bindStatus(context, views, weather, compact, narrow);
        views.setTextViewText(R.id.widget_footer, context.getString(R.string.widget_footer));
        views.setViewVisibility(R.id.widget_footer,
                compact || narrow || (height > 0 && height < 300) ? View.GONE : View.VISIBLE);

        if (weather == null) {
            views.setTextViewText(R.id.widget_place, context.getString(R.string.widget_place_empty));
            views.setViewVisibility(R.id.widget_current, View.GONE);
            views.setViewVisibility(R.id.widget_stats, View.GONE);
            views.setViewVisibility(R.id.widget_hourly, View.GONE);
            bindLaunch(context, views, appWidgetId);
            manager.updateAppWidget(appWidgetId, views);
            return;
        }

        String unit = weather.unit;
        String placeName = weather.placeName == null || weather.placeName.isEmpty()
                ? context.getString(R.string.widget_place_empty)
                : weather.placeName;
        views.setTextViewText(R.id.widget_place, placeName);
        views.setViewVisibility(R.id.widget_stats, View.VISIBLE);

        boolean showCurrent = selected.contains(WidgetStat.TEMPERATURE);
        views.setViewVisibility(R.id.widget_current, showCurrent ? View.VISIBLE : View.GONE);
        if (showCurrent) {
            views.setTextViewText(R.id.widget_temp, WidgetFormatter.temperature(weather.temperatureC, unit));
            views.setTextViewText(R.id.widget_condition,
                    WidgetFormatter.conditionText(weather.condition, weather.weatherCode));
            views.setViewVisibility(R.id.widget_condition, compact ? View.GONE : View.VISIBLE);
        }

        List<WidgetStat> cells = new ArrayList<>();
        for (WidgetStat stat : selected) {
            if (stat != WidgetStat.TEMPERATURE && stat != WidgetStat.HOURLY) {
                cells.add(stat);
            }
        }
        for (int index = 0; index < CELL_IDS.length; index++) {
            boolean visible = index < cells.size() && index < capacity;
            views.setViewVisibility(CELL_IDS[index], visible ? View.VISIBLE : View.GONE);
            if (visible) {
                WidgetStat stat = cells.get(index);
                views.setTextViewText(LABEL_IDS[index], context.getString(stat.labelRes()));
                views.setTextViewText(VALUE_IDS[index], valueFor(stat, weather, unit));
            }
        }
        for (int row = 0; row < ROW_IDS.length; row++) {
            int first = row * 2;
            boolean visible = first < cells.size() && first < capacity;
            views.setViewVisibility(ROW_IDS[row], visible ? View.VISIBLE : View.GONE);
        }

        boolean showHourly = selected.contains(WidgetStat.HOURLY)
                && capacity > 2
                && (height == 0 || height >= 300)
                && !weather.hourly.isEmpty();
        views.setViewVisibility(R.id.widget_hourly, showHourly ? View.VISIBLE : View.GONE);
        if (showHourly) {
            int count = Math.min(4, weather.hourly.size());
            for (int index = 0; index < 4; index++) {
                boolean visible = index < count;
                views.setViewVisibility(HOURLY_TIME_IDS[index], visible ? View.VISIBLE : View.GONE);
                views.setViewVisibility(HOURLY_TEMP_IDS[index], visible ? View.VISIBLE : View.GONE);
                views.setViewVisibility(HOURLY_RAIN_IDS[index], visible ? View.VISIBLE : View.GONE);
                if (visible) {
                    WidgetWeather.Hourly hour = weather.hourly.get(index);
                    views.setTextViewText(HOURLY_TIME_IDS[index], WidgetFormatter.hourlyTime(hour.time));
                    views.setTextViewText(HOURLY_TEMP_IDS[index],
                            WidgetFormatter.temperature(hour.temperatureC, unit));
                    views.setTextViewText(HOURLY_RAIN_IDS[index],
                            WidgetFormatter.percent(hour.precipitationProbability));
                }
            }
        }

        bindLaunch(context, views, appWidgetId);
        manager.updateAppWidget(appWidgetId, views);
    }

    private static void bindStatus(
            Context context, RemoteViews views, WidgetWeather weather, boolean compact, boolean narrow) {
        if (weather == null || weather.fetchedAt <= 0L) {
            views.setTextViewText(R.id.widget_updated, context.getString(R.string.widget_status_missing));
            views.setViewVisibility(R.id.widget_updated, View.VISIBLE);
            return;
        }
        String time = WidgetFormatter.clockTime(weather.fetchedAt);
        WidgetFormatter.Freshness freshness =
                WidgetFormatter.freshness(weather.fetchedAt, System.currentTimeMillis());
        if (freshness == WidgetFormatter.Freshness.STALE) {
            views.setTextViewText(R.id.widget_updated, context.getString(R.string.widget_status_stale, time));
            views.setViewVisibility(R.id.widget_updated, View.VISIBLE);
            return;
        }
        views.setTextViewText(R.id.widget_updated, context.getString(R.string.widget_status_updated, time));
        views.setViewVisibility(R.id.widget_updated, compact || narrow ? View.GONE : View.VISIBLE);
    }

    private static void bindLaunch(Context context, RemoteViews views, int appWidgetId) {
        Intent launch = new Intent(context, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(
                context, appWidgetId, launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, pending);
    }

    static int capacity(int width, int height) {
        // A 2x2 widget is roughly 184x184dp. A tall narrow widget should reveal
        // more statistics even though its width is still two cells.
        if (width > 0 && height > 0 && width < 220 && height < 220) {
            return 2;
        }
        if ((width > 0 && width < 340) || (height > 0 && height < 300)) {
            return 6;
        }
        if (height > 0 && height < 380) {
            return 8;
        }
        return 12;
    }

    private static int dp(int value) {
        return Math.round(value * android.content.res.Resources.getSystem().getDisplayMetrics().density);
    }

    private static String valueFor(WidgetStat stat, WidgetWeather weather, String unit) {
        switch (stat) {
            case FEELS_LIKE:
                return WidgetFormatter.temperature(weather.feelsLikeC, unit);
            case HUMIDITY:
                return WidgetFormatter.percent(weather.humidity);
            case WIND:
                return WidgetFormatter.wind(weather.windKmh, weather.windDirectionDegrees, unit);
            case RAIN_PROBABILITY:
                return WidgetFormatter.percent(weather.rainProbability);
            case RAINFALL:
                return WidgetFormatter.rainfall(weather.rainfallMm);
            case UV_INDEX:
                return WidgetFormatter.uv(weather.uvIndex);
            case AIR_QUALITY:
                return WidgetFormatter.aqi(weather.aqi, weather.aqiLabel);
            case PRESSURE:
                return WidgetFormatter.pressure(weather.pressureHpa);
            case VISIBILITY:
                return WidgetFormatter.visibility(weather.visibilityKm);
            case SUN:
                return WidgetFormatter.sun(weather.sunrise, weather.sunset);
            default:
                return "—";
        }
    }
}
