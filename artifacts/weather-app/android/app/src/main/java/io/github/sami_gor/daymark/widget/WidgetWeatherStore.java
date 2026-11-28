package io.github.sami_gor.daymark.widget;

import android.content.Context;
import android.content.SharedPreferences;

/** One on-device copy of the latest forecast the app has already loaded. */
public final class WidgetWeatherStore {
    private static final String PREFS = "daymark_widget_data";
    private static final String KEY = "weather";

    private WidgetWeatherStore() {
    }

    public static WidgetWeather load(Context context) {
        SharedPreferences preferences =
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return WidgetWeather.fromJson(preferences.getString(KEY, null));
    }

    public static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }

    public static void save(Context context, WidgetWeather weather) {
        if (weather == null) {
            return;
        }
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY, weather.toJson().toString())
                    .apply();
        } catch (Exception ignored) {
            // Keep the previous copy if serialization fails.
        }
    }
}
