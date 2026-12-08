package io.github.sami_gor.daymark.widget;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

/**
 * Display snapshot of a forecast Daymark already loaded.
 * Coordinates are rejected so they are never written into widget storage.
 */
public final class WidgetWeather {
    static final int MAX_TEXT = 160;
    static final int MAX_JSON_CHARS = 16384;
    static final int MAX_HOURLY = 4;

    public String unit = WidgetPreferences.UNIT_CELSIUS;
    public String placeName;
    public String country;
    public String countryCode;
    public long fetchedAt;
    public String condition;
    public String aqiLabel;
    public Double temperatureC;
    public Double feelsLikeC;
    public Double humidity;
    public Double windKmh;
    public Double windDirectionDegrees;
    public Double rainProbability;
    public Double rainfallMm;
    public Double uvIndex;
    public Double aqi;
    public Double pressureHpa;
    public Double visibilityKm;
    public Double dewPointC;
    public Integer weatherCode;
    public Boolean isDay;
    public String sunrise;
    public String sunset;
    public final List<Hourly> hourly = new ArrayList<>();

    public static final class Hourly {
        public String time;
        public Double temperatureC;
        public Double precipitationProbability;
        public Integer weatherCode;
        public boolean now;
    }

    public JSONObject toJson() throws JSONException {
        JSONObject root = new JSONObject();
        root.put("unit", unit == null ? WidgetPreferences.UNIT_CELSIUS : unit);
        root.put("placeName", placeName == null ? JSONObject.NULL : placeName);
        root.put("country", country == null ? JSONObject.NULL : country);
        root.put("countryCode", countryCode == null ? JSONObject.NULL : countryCode);
        root.put("fetchedAt", fetchedAt);
        root.put("condition", condition == null ? JSONObject.NULL : condition);
        root.put("aqiLabel", aqiLabel == null ? JSONObject.NULL : aqiLabel);
        putNullable(root, "temperatureC", temperatureC);
        putNullable(root, "feelsLikeC", feelsLikeC);
        putNullable(root, "humidity", humidity);
        putNullable(root, "windKmh", windKmh);
        putNullable(root, "windDirectionDegrees", windDirectionDegrees);
        putNullable(root, "rainProbability", rainProbability);
        putNullable(root, "rainfallMm", rainfallMm);
        putNullable(root, "uvIndex", uvIndex);
        putNullable(root, "aqi", aqi);
        putNullable(root, "pressureHpa", pressureHpa);
        putNullable(root, "visibilityKm", visibilityKm);
        putNullable(root, "dewPointC", dewPointC);
        root.put("weatherCode", weatherCode == null ? JSONObject.NULL : weatherCode);
        root.put("isDay", isDay == null ? JSONObject.NULL : isDay);
        root.put("sunrise", sunrise == null ? JSONObject.NULL : sunrise);
        root.put("sunset", sunset == null ? JSONObject.NULL : sunset);
        JSONArray hours = new JSONArray();
        for (Hourly hour : hourly) {
            JSONObject item = new JSONObject();
            item.put("time", hour.time == null ? JSONObject.NULL : hour.time);
            putNullable(item, "temperatureC", hour.temperatureC);
            putNullable(item, "precipitationProbability", hour.precipitationProbability);
            item.put("weatherCode", hour.weatherCode == null ? JSONObject.NULL : hour.weatherCode);
            item.put("now", hour.now);
            hours.put(item);
        }
        root.put("hourly", hours);
        return root;
    }

    public static WidgetWeather fromJson(String raw) {
        if (raw == null || raw.isEmpty() || raw.length() > MAX_JSON_CHARS) {
            return null;
        }
        try {
            return fromJsonObject(new JSONObject(raw));
        } catch (JSONException ignored) {
            return null;
        }
    }

    public static WidgetWeather fromJsonObject(JSONObject root) {
        if (root == null || containsForbiddenKey(root)) {
            return null;
        }
        WidgetWeather weather = new WidgetWeather();
        weather.unit = WidgetPreferences.normalizeUnit(nullableString(root, "unit"));
        weather.placeName = limit(nullableString(root, "placeName"));
        weather.country = limit(nullableString(root, "country"));
        weather.countryCode = limit(nullableString(root, "countryCode"));
        weather.fetchedAt = Math.max(0L, root.optLong("fetchedAt", 0L));
        weather.condition = limit(nullableString(root, "condition"));
        weather.aqiLabel = limit(nullableString(root, "aqiLabel"));
        weather.temperatureC = nullableDouble(root, "temperatureC");
        weather.feelsLikeC = nullableDouble(root, "feelsLikeC");
        weather.humidity = nullableDouble(root, "humidity");
        weather.windKmh = nullableDouble(root, "windKmh");
        weather.windDirectionDegrees = nullableDouble(root, "windDirectionDegrees");
        weather.rainProbability = nullableDouble(root, "rainProbability");
        weather.rainfallMm = nullableDouble(root, "rainfallMm");
        weather.uvIndex = nullableDouble(root, "uvIndex");
        weather.aqi = nullableDouble(root, "aqi");
        weather.pressureHpa = nullableDouble(root, "pressureHpa");
        weather.visibilityKm = nullableDouble(root, "visibilityKm");
        weather.dewPointC = nullableDouble(root, "dewPointC");
        weather.weatherCode = nullableInt(root, "weatherCode");
        weather.isDay = nullableDay(root);
        weather.sunrise = limit(nullableString(root, "sunrise"));
        weather.sunset = limit(nullableString(root, "sunset"));
        JSONArray hours = root.optJSONArray("hourly");
        if (hours != null) {
            int count = Math.min(MAX_HOURLY, hours.length());
            for (int index = 0; index < count; index++) {
                JSONObject item = hours.optJSONObject(index);
                if (item == null) {
                    continue;
                }
                Hourly hour = new Hourly();
                hour.time = limit(nullableString(item, "time"));
                hour.temperatureC = nullableDouble(item, "temperatureC");
                hour.precipitationProbability = nullableDouble(item, "precipitationProbability");
                hour.weatherCode = nullableInt(item, "weatherCode");
                hour.now = item.optBoolean("now", false);
                weather.hourly.add(hour);
            }
        }
        return weather;
    }

    static boolean containsForbiddenKey(Object value) {
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            Iterator<String> keys = object.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (isForbidden(key) || containsForbiddenKey(object.opt(key))) {
                    return true;
                }
            }
        } else if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            for (int index = 0; index < array.length(); index++) {
                if (containsForbiddenKey(array.opt(index))) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean isForbidden(String key) {
        if (key == null) {
            return false;
        }
        switch (key.toLowerCase(Locale.US)) {
            case "latitude":
            case "longitude":
            case "lat":
            case "lon":
            case "lng":
            case "altitude":
            case "accuracy":
                return true;
            default:
                return false;
        }
    }

    private static void putNullable(JSONObject object, String key, Double value) throws JSONException {
        object.put(key, value == null ? JSONObject.NULL : value);
    }

    private static Integer nullableInt(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) return null;
        double value = object.optDouble(key, Double.NaN);
        return Double.isFinite(value) ? (int) Math.round(value) : null;
    }

    private static Boolean nullableDay(JSONObject object) {
        if (!object.has("isDay") || object.isNull("isDay")) return null;
        Object raw = object.opt("isDay");
        if (raw instanceof Boolean) return (Boolean) raw;
        if (raw instanceof Number) {
            int value = ((Number) raw).intValue();
            if (value == 0 || value == 1) return value == 1;
        }
        return null;
    }

    private static Double nullableDouble(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) {
            return null;
        }
        double value = object.optDouble(key, Double.NaN);
        return Double.isFinite(value) ? value : null;
    }

    private static String nullableString(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) {
            return null;
        }
        String value = object.optString(key, "");
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String limit(String value) {
        if (value == null || value.length() <= MAX_TEXT) {
            return value;
        }
        return value.substring(0, MAX_TEXT);
    }
}
