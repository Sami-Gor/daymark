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
import java.util.Locale;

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
        float fontScale = 1f;
        if (context.getResources() != null && context.getResources().getConfiguration() != null) {
            fontScale = context.getResources().getConfiguration().fontScale;
        }
        if (WidgetGlance.usesGlance(selected)) {
            bindGlance(context, manager, appWidgetId, weather, selected, width, height, fontScale);
            return;
        }
        int capacity = capacity(width, height);
        boolean compact = capacity == 2;
        boolean narrow = width > 0 && width < 300;
        long now = System.currentTimeMillis();
        boolean ownLine = statusOnOwnLine(weather, narrow, now);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_weather);
        int padding = compact ? 8 : 14;
        // The stale/missing line wraps under the place name on a narrow widget.
        // Keep a little less vertical padding there so the stat row still fits.
        int paddingVertical = compact && ownLine ? 4 : padding;
        views.setViewPadding(R.id.widget_root, dp(padding), dp(paddingVertical), dp(padding), dp(paddingVertical));
        views.setTextViewTextSize(R.id.widget_temp, TypedValue.COMPLEX_UNIT_SP, compact ? 30 : 38);
        bindStatus(context, views, weather, compact || narrow, ownLine, now);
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
        String formattedPlace = WidgetFormatter.placeLabel(weather.placeName, weather.country, weather.countryCode);
        String placeName = formattedPlace.isEmpty()
                ? context.getString(R.string.widget_place_empty)
                : formattedPlace;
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

    /**
     * Narrow widgets put a long stale or missing sentence on its own line so
     * the age at the end is not clipped off the place-name row. A fresh
     * forecast keeps the previous rule and hides that sentence when narrow.
     */
    static boolean statusOnOwnLine(WidgetWeather weather, boolean narrow, long now) {
        if (!narrow) {
            return false;
        }
        if (weather == null || weather.fetchedAt <= 0L) {
            return true;
        }
        return WidgetFormatter.freshness(weather.fetchedAt, now) == WidgetFormatter.Freshness.STALE;
    }

    private static void bindStatus(
            Context context, RemoteViews views, WidgetWeather weather,
            boolean hideFresh, boolean ownLine, long now) {
        if (weather == null || weather.fetchedAt <= 0L) {
            showStatus(views, context.getString(R.string.widget_status_missing), ownLine);
            return;
        }
        WidgetFormatter.RelativeAge age = WidgetFormatter.relativeAge(weather.fetchedAt, now);
        if (age.unit == WidgetFormatter.RelativeAge.Unit.MISSING) {
            showStatus(views, context.getString(R.string.widget_status_missing), ownLine);
            return;
        }
        String phrase = agePhrase(context, age);
        if (WidgetFormatter.freshness(weather.fetchedAt, now) == WidgetFormatter.Freshness.STALE) {
            showStatus(views, context.getString(R.string.widget_status_stale, phrase), ownLine);
            return;
        }
        if (hideFresh) {
            views.setViewVisibility(R.id.widget_updated, View.GONE);
            views.setViewVisibility(R.id.widget_status, View.GONE);
            return;
        }
        showStatus(views, context.getString(R.string.widget_status_updated, phrase), false);
    }

    private static void showStatus(RemoteViews views, String text, boolean ownLine) {
        if (ownLine) {
            views.setViewVisibility(R.id.widget_updated, View.GONE);
            views.setTextViewText(R.id.widget_status, text);
            views.setViewVisibility(R.id.widget_status, View.VISIBLE);
            return;
        }
        views.setTextViewText(R.id.widget_updated, text);
        views.setViewVisibility(R.id.widget_updated, View.VISIBLE);
        views.setViewVisibility(R.id.widget_status, View.GONE);
    }

    private static String agePhrase(Context context, WidgetFormatter.RelativeAge age) {
        switch (age.unit) {
            case MINUTES:
                return context.getResources().getQuantityString(
                        R.plurals.widget_age_minutes, age.quantity, age.quantity);
            case HOURS:
                return context.getResources().getQuantityString(
                        R.plurals.widget_age_hours, age.quantity, age.quantity);
            case FUTURE:
            case NOW:
            case MISSING:
            default:
                return context.getString(R.string.widget_age_now);
        }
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
            case DEW_POINT:
                return WidgetFormatter.temperature(weather.dewPointC, unit);
            default:
                return "—";
        }
    }

    private static void bindGlance(Context context, AppWidgetManager manager, int appWidgetId,
            WidgetWeather weather, List<WidgetStat> selected, int width, int height, float fontScale) {
        WidgetGlance.Presentation presentation = WidgetGlance.present(width, height, fontScale);
        int layout = presentation.sideBySide ? R.layout.widget_weather_glance : R.layout.widget_weather_glance_stacked;
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);
        int padding = presentation.compact() ? 12 : 16;
        views.setViewPadding(R.id.widget_root, dp(padding), dp(padding), dp(padding), dp(padding));
        boolean narrow = width > 0 && width < 300;
        long nowMs = System.currentTimeMillis();
        Locale locale = Locale.getDefault();
        String statusText = bindGlanceStatus(context, views, weather, presentation.compact(), narrow, nowMs);
        boolean hasWeather = weather != null;
        boolean showTemp = hasWeather && selected.contains(WidgetStat.TEMPERATURE);
        boolean showAir = hasWeather && presentation.showAir && selected.contains(WidgetStat.AIR_QUALITY);
        boolean showUv = hasWeather && presentation.showUv && selected.contains(WidgetStat.UV_INDEX);
        boolean showDew = hasWeather && presentation.showDew && selected.contains(WidgetStat.DEW_POINT);
        boolean showSun = hasWeather && selected.contains(WidgetStat.SUN);
        boolean showSunrise = showSun && presentation.showSunrise;
        boolean showSunset = showSun && presentation.showSunset;
        boolean showHourly = hasWeather && presentation.showHourly && selected.contains(WidgetStat.HOURLY) && !weather.hourly.isEmpty();
        boolean showMetrics = showAir || showUv || showDew || showSunrise || showSunset;
        views.setViewVisibility(R.id.widget_body, hasWeather ? View.VISIBLE : View.GONE);
        views.setTextViewTextSize(R.id.widget_temp, TypedValue.COMPLEX_UNIT_SP, presentation.compact() ? 32 : 40);
        views.setViewVisibility(R.id.widget_condition_icon, showTemp ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_temp, showTemp ? View.VISIBLE : View.GONE);
        if (showTemp) {
            views.setImageViewResource(R.id.widget_condition_icon, conditionDrawable(WidgetGlance.conditionIcon(weather.weatherCode, weather.isDay)));
            views.setTextViewText(R.id.widget_temp, WidgetFormatter.temperatureWithUnit(weather.temperatureC, weather.unit, locale));
        }
        String place = hasWeather ? WidgetFormatter.placeLabel(weather.placeName, weather.country, weather.countryCode) : "";
        if (place.isEmpty() && hasWeather) place = context.getString(R.string.widget_place_empty);
        views.setTextViewText(R.id.widget_place, place);
        views.setViewVisibility(R.id.widget_pin, hasWeather ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_place, hasWeather ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_divider_vertical, showMetrics && presentation.sideBySide ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_metrics, showMetrics ? View.VISIBLE : View.GONE);
        String airSpoken = bindAir(context, views, weather, showAir);
        String uvSpoken = bindUv(context, views, weather, showUv, locale);
        String dewSpoken = bindDew(context, views, weather, showDew, locale);
        String riseSpoken = bindClockRow(context, views, R.id.widget_row_sunrise, R.id.widget_sunrise_text, weather == null ? null : weather.sunrise, showSunrise, R.string.widget_cd_sunrise);
        String setSpoken = bindClockRow(context, views, R.id.widget_row_sunset, R.id.widget_sunset_text, weather == null ? null : weather.sunset, showSunset, R.string.widget_cd_sunset);
        bindGlanceHourly(context, views, weather, showHourly);
        StringBuilder summary = new StringBuilder();
        appendSummary(summary, context.getString(R.string.widget_logo_description));
        if (hasWeather) {
            appendSummary(summary, place);
            if (showTemp) appendSummary(summary, WidgetFormatter.temperatureWithUnit(weather.temperatureC, weather.unit, locale));
        }
        appendSummary(summary, statusText);
        appendSummary(summary, airSpoken);
        appendSummary(summary, uvSpoken);
        appendSummary(summary, dewSpoken);
        appendSummary(summary, riseSpoken);
        appendSummary(summary, setSpoken);
        views.setContentDescription(R.id.widget_root, summary.toString());
        bindLaunch(context, views, appWidgetId);
        manager.updateAppWidget(appWidgetId, views);
    }

    private static String bindGlanceStatus(Context context, RemoteViews views, WidgetWeather weather, boolean compact, boolean narrow, long nowMs) {
        WidgetFormatter.Freshness freshness = weather == null ? WidgetFormatter.Freshness.MISSING : WidgetFormatter.freshness(weather.fetchedAt, nowMs);
        boolean fresh = freshness == WidgetFormatter.Freshness.FRESH;
        String phrase = weather == null ? context.getString(R.string.widget_age_now) : agePhrase(context, WidgetFormatter.relativeAge(weather.fetchedAt, nowMs));
        String full = !fresh
                ? (freshness == WidgetFormatter.Freshness.STALE ? context.getString(R.string.widget_status_stale, phrase) : context.getString(R.string.widget_status_missing))
                : context.getString(R.string.widget_status_updated, phrase);
        views.setViewVisibility(R.id.widget_fresh_dot, fresh && !compact ? View.VISIBLE : View.GONE);
        if (!fresh) {
            views.setViewVisibility(R.id.widget_age_chip, View.GONE);
            if (narrow) {
                views.setViewVisibility(R.id.widget_updated_label, View.GONE);
                views.setTextViewText(R.id.widget_status, full);
                views.setViewVisibility(R.id.widget_status, View.VISIBLE);
            } else {
                views.setViewVisibility(R.id.widget_status, View.GONE);
                views.setTextViewText(R.id.widget_updated_label, full);
                views.setViewVisibility(R.id.widget_updated_label, View.VISIBLE);
            }
            return full;
        }
        views.setViewVisibility(R.id.widget_status, View.GONE);
        if (compact) {
            views.setViewVisibility(R.id.widget_updated_label, View.GONE);
            views.setViewVisibility(R.id.widget_age_chip, View.GONE);
            return full;
        }
        views.setTextViewText(R.id.widget_updated_label, context.getString(R.string.widget_updated_label));
        views.setViewVisibility(R.id.widget_updated_label, View.VISIBLE);
        views.setTextViewText(R.id.widget_age_chip, phrase);
        views.setViewVisibility(R.id.widget_age_chip, View.VISIBLE);
        return full;
    }

    private static String bindAir(Context context, RemoteViews views, WidgetWeather weather, boolean show) {
        views.setViewVisibility(R.id.widget_row_air, show ? View.VISIBLE : View.GONE);
        if (!show) return "";
        String label = context.getString(R.string.widget_metric_air);
        WidgetGlance.AqiBand band = WidgetGlance.aqiBand(weather.aqi);
        if (band == WidgetGlance.AqiBand.UNAVAILABLE) {
            views.setTextViewText(R.id.widget_air_text, context.getString(R.string.widget_metric_missing, label));
            views.setViewVisibility(R.id.widget_air_badge, View.GONE);
            return context.getString(R.string.widget_cd_air) + ": —";
        }
        String index = WidgetFormatter.aqiIndex(weather.aqi);
        views.setTextViewText(R.id.widget_air_text, context.getString(R.string.widget_metric_air_value, label, index));
        views.setTextViewText(R.id.widget_air_badge, aqiLabel(context, band));
        views.setInt(R.id.widget_air_badge, "setBackgroundResource", badgeDrawable(band));
        views.setViewVisibility(R.id.widget_air_badge, View.VISIBLE);
        return context.getString(R.string.widget_cd_air) + ": " + index + " " + aqiLabel(context, band);
    }

    private static String bindUv(Context context, RemoteViews views, WidgetWeather weather, boolean show, Locale locale) {
        views.setViewVisibility(R.id.widget_row_uv, show ? View.VISIBLE : View.GONE);
        if (!show) return "";
        String label = context.getString(R.string.widget_metric_uv);
        WidgetGlance.UvBand band = WidgetGlance.uvBand(weather.uvIndex);
        if (band == WidgetGlance.UvBand.UNAVAILABLE) {
            views.setTextViewText(R.id.widget_uv_text, context.getString(R.string.widget_metric_missing, label));
            return context.getString(R.string.widget_cd_uv) + ": —";
        }
        String number = WidgetFormatter.uvGlance(weather.uvIndex, locale);
        String category = uvLabel(context, band);
        views.setTextViewText(R.id.widget_uv_text, context.getString(R.string.widget_metric_uv_value, label, number, category));
        return context.getString(R.string.widget_cd_uv) + ": " + number + " " + category;
    }

    private static String bindDew(Context context, RemoteViews views, WidgetWeather weather, boolean show, Locale locale) {
        views.setViewVisibility(R.id.widget_row_dew, show ? View.VISIBLE : View.GONE);
        if (!show) return "";
        String label = context.getString(R.string.widget_metric_dew);
        String value = WidgetFormatter.temperatureWithUnit(weather.dewPointC, weather.unit, locale);
        if ("—".equals(value)) {
            views.setTextViewText(R.id.widget_dew_text, context.getString(R.string.widget_metric_missing, label));
            return context.getString(R.string.widget_cd_dew) + ": —";
        }
        views.setTextViewText(R.id.widget_dew_text, label + " " + value);
        return context.getString(R.string.widget_cd_dew) + ": " + value;
    }

    private static String bindClockRow(Context context, RemoteViews views, int rowId, int textId, String raw, boolean show, int nameRes) {
        views.setViewVisibility(rowId, show ? View.VISIBLE : View.GONE);
        if (!show) return "";
        String clock = WidgetFormatter.hourlyTime(raw);
        views.setTextViewText(textId, clock);
        return context.getString(nameRes) + ": " + clock;
    }

    private static void bindGlanceHourly(Context context, RemoteViews views, WidgetWeather weather, boolean show) {
        views.setViewVisibility(R.id.widget_hours_divider, show ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_hourly, show ? View.VISIBLE : View.GONE);
        if (!show || weather == null) return;
        int[] hours = {R.id.widget_hour_0, R.id.widget_hour_1, R.id.widget_hour_2, R.id.widget_hour_3};
        int[] icons = {R.id.widget_hourly_0_icon, R.id.widget_hourly_1_icon, R.id.widget_hourly_2_icon, R.id.widget_hourly_3_icon};
        int count = Math.min(4, weather.hourly.size());
        for (int index = 0; index < 4; index++) {
            boolean visible = index < count;
            views.setViewVisibility(hours[index], visible ? View.VISIBLE : View.GONE);
            if (!visible) continue;
            WidgetWeather.Hourly hour = weather.hourly.get(index);
            views.setTextViewText(HOURLY_TIME_IDS[index], hour.now ? context.getString(R.string.widget_hourly_now) : WidgetFormatter.hourlyTime(hour.time));
            views.setImageViewResource(icons[index], conditionDrawable(WidgetGlance.conditionIcon(hour.weatherCode, null)));
            views.setTextViewText(HOURLY_TEMP_IDS[index], WidgetFormatter.temperature(hour.temperatureC, weather.unit));
        }
    }

    private static int conditionDrawable(WidgetGlance.ConditionIcon icon) {
        switch (icon) {
            case CLEAR: return R.drawable.widget_ic_clear;
            case CLOUD_SUN: return R.drawable.widget_ic_cloud_sun;
            case FOG: return R.drawable.widget_ic_fog;
            case RAIN: return R.drawable.widget_ic_rain;
            case SNOW: return R.drawable.widget_ic_snow;
            case THUNDER: return R.drawable.widget_ic_thunder;
            case MOON: return R.drawable.widget_ic_moon;
            case CLOUD:
            default: return R.drawable.widget_ic_cloud;
        }
    }

    private static int badgeDrawable(WidgetGlance.AqiBand band) {
        switch (band) {
            case MODERATE: return R.drawable.widget_badge_moderate;
            case SENSITIVE: return R.drawable.widget_badge_sensitive;
            case UNHEALTHY: return R.drawable.widget_badge_unhealthy;
            case VERY_UNHEALTHY: return R.drawable.widget_badge_very_unhealthy;
            case HAZARDOUS: return R.drawable.widget_badge_hazardous;
            case GOOD:
            default: return R.drawable.widget_badge_good;
        }
    }

    private static String aqiLabel(Context context, WidgetGlance.AqiBand band) {
        switch (band) {
            case MODERATE: return context.getString(R.string.widget_aqi_moderate);
            case SENSITIVE: return context.getString(R.string.widget_aqi_sensitive);
            case UNHEALTHY: return context.getString(R.string.widget_aqi_unhealthy);
            case VERY_UNHEALTHY: return context.getString(R.string.widget_aqi_very_unhealthy);
            case HAZARDOUS: return context.getString(R.string.widget_aqi_hazardous);
            case UNAVAILABLE: return context.getString(R.string.widget_aqi_unavailable);
            case GOOD:
            default: return context.getString(R.string.widget_aqi_good);
        }
    }

    private static String uvLabel(Context context, WidgetGlance.UvBand band) {
        switch (band) {
            case MODERATE: return context.getString(R.string.widget_uv_moderate);
            case HIGH: return context.getString(R.string.widget_uv_high);
            case VERY_HIGH: return context.getString(R.string.widget_uv_very_high);
            case EXTREME: return context.getString(R.string.widget_uv_extreme);
            case UNAVAILABLE: return context.getString(R.string.widget_uv_unavailable);
            case LOW:
            default: return context.getString(R.string.widget_uv_low);
        }
    }

    private static void appendSummary(StringBuilder summary, String part) {
        if (part == null || part.isEmpty()) return;
        if (summary.length() > 0) summary.append(". ");
        summary.append(part);
    }
}
