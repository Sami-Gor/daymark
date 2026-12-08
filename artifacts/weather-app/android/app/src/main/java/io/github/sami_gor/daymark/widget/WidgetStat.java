package io.github.sami_gor.daymark.widget;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import io.github.sami_gor.daymark.R;

/** Statistics a widget instance can display, in stable preference-key form. */
public enum WidgetStat {
    TEMPERATURE("temperature", R.string.widget_stat_temperature),
    FEELS_LIKE("feels_like", R.string.widget_stat_feels_like),
    HUMIDITY("humidity", R.string.widget_stat_humidity),
    WIND("wind", R.string.widget_stat_wind),
    RAIN_PROBABILITY("rain_probability", R.string.widget_stat_rain),
    HOURLY("hourly", R.string.widget_stat_hourly),
    RAINFALL("rainfall", R.string.widget_stat_rainfall),
    UV_INDEX("uv_index", R.string.widget_stat_uv),
    AIR_QUALITY("air_quality", R.string.widget_stat_air),
    PRESSURE("pressure", R.string.widget_stat_pressure),
    VISIBILITY("visibility", R.string.widget_stat_visibility),
    DEW_POINT("dew_point", R.string.widget_stat_dew),
    SUN("sun", R.string.widget_stat_sun);

    private final String key;
    private final int labelRes;

    WidgetStat(String key, int labelRes) {
        this.key = key;
        this.labelRes = labelRes;
    }

    public String key() {
        return key;
    }

    public int labelRes() {
        return labelRes;
    }

    /** Sensible initial selection; every statistic remains available in configuration. */
    public static List<WidgetStat> defaults() {
        return Collections.unmodifiableList(Arrays.asList(
                TEMPERATURE, AIR_QUALITY, UV_INDEX, DEW_POINT, SUN, HOURLY));
    }

    public static List<WidgetStat> parse(String serialized) {
        if (serialized == null) {
            return new ArrayList<>(defaults());
        }
        List<WidgetStat> result = new ArrayList<>();
        for (String token : serialized.split(",")) {
            String value = token.trim();
            if (value.isEmpty()) {
                continue;
            }
            for (WidgetStat stat : values()) {
                if (stat.key.equals(value) && !result.contains(stat)) {
                    result.add(stat);
                    break;
                }
            }
        }
        return result;
    }

    public static String serialize(List<WidgetStat> stats) {
        StringBuilder builder = new StringBuilder();
        for (WidgetStat stat : stats) {
            if (stat == null || builder.indexOf(stat.key) >= 0) {
                continue;
            }
            if (builder.length() > 0) {
                builder.append(',');
            }
            builder.append(stat.key);
        }
        return builder.toString();
    }
}
