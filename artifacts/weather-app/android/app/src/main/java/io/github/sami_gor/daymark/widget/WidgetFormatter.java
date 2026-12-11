package io.github.sami_gor.daymark.widget;

import java.util.Locale;

/** Pure formatting rules shared by widget views and JVM tests. */
public final class WidgetFormatter {
    /** A saved forecast older than this is marked as possibly out of date. */
    public static final long STALE_AFTER_MS = 2L * 60L * 60L * 1000L;

    public enum Freshness {
        MISSING,
        FRESH,
        STALE
    }

    /**
     * Age of a saved forecast relative to a redraw. Quantity is unused for
     * {@link RelativeAge.Unit#MISSING}, {@link RelativeAge.Unit#FUTURE} and
     * {@link RelativeAge.Unit#NOW}. The widget formats the phrase with
     * localized string and plural resources at draw time.
     */
    public static final class RelativeAge {
        public enum Unit {
            MISSING,
            FUTURE,
            NOW,
            MINUTES,
            HOURS
        }

        public final Unit unit;
        public final int quantity;

        public RelativeAge(Unit unit, int quantity) {
            this.unit = unit;
            this.quantity = quantity;
        }
    }

    private static final long MINUTE_MS = 60L * 1000L;
    private static final long HOUR_MS = 60L * MINUTE_MS;

    private WidgetFormatter() {
    }

    public static Freshness freshness(long fetchedAt, long now) {
        if (fetchedAt <= 0L) {
            return Freshness.MISSING;
        }
        // A future timestamp is not stale. Compare only after this guard so
        // the subtraction cannot overflow when fetchedAt is far ahead of now.
        if (now < fetchedAt) {
            return Freshness.FRESH;
        }
        if (now - fetchedAt > STALE_AFTER_MS) {
            return Freshness.STALE;
        }
        return Freshness.FRESH;
    }

    /**
     * Relative age of {@code fetchedAt} at {@code now}. Missing and invalid
     * timestamps ({@code <= 0}) stay missing. Future timestamps stay at
     * quantity 0 so a clock skew cannot format a negative age.
     */
    public static RelativeAge relativeAge(long fetchedAt, long now) {
        if (fetchedAt <= 0L) {
            return new RelativeAge(RelativeAge.Unit.MISSING, 0);
        }
        if (now < fetchedAt) {
            return new RelativeAge(RelativeAge.Unit.FUTURE, 0);
        }
        long elapsed = now - fetchedAt;
        if (elapsed < MINUTE_MS) {
            return new RelativeAge(RelativeAge.Unit.NOW, 0);
        }
        if (elapsed < HOUR_MS) {
            return new RelativeAge(RelativeAge.Unit.MINUTES, (int) (elapsed / MINUTE_MS));
        }
        long hours = elapsed / HOUR_MS;
        int shown = hours > Integer.MAX_VALUE ? Integer.MAX_VALUE : (int) hours;
        return new RelativeAge(RelativeAge.Unit.HOURS, shown);
    }

    /**
     * First instant at which the saved forecast becomes stale. The one
     * millisecond offset makes the scheduled redraw land after the boundary,
     * matching freshness()'s strictly-greater-than rule.
     */
    public static long refreshAt(long fetchedAt) {
        if (fetchedAt <= 0L) {
            return 0L;
        }
        return fetchedAt + STALE_AFTER_MS + 1L;
    }

    public static String clockTime(long fetchedAt) {
        if (fetchedAt <= 0L) {
            return "";
        }
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("HH:mm", Locale.getDefault());
        return format.format(new java.util.Date(fetchedAt));
    }

    public static String temperature(Double celsius, String unit) {
        if (celsius == null || !Double.isFinite(celsius)) {
            return "—";
        }
        double value = isFahrenheit(unit) ? celsius * 9d / 5d + 32d : celsius;
        return Math.round(value) + "°";
    }

    public static String temperatureWithUnit(Double celsius, String unit, java.util.Locale locale) {
        if (celsius == null || !Double.isFinite(celsius)) return "—";
        double value = isFahrenheit(unit) ? celsius * 9d / 5d + 32d : celsius;
        long rounded = Math.round(value);
        String letter = isFahrenheit(unit) ? "F" : "C";
        if (locale != null && "fr".equalsIgnoreCase(locale.getLanguage())) {
            return rounded + "\u202F°" + letter;
        }
        return rounded + "°" + letter;
    }

    public static String uvGlance(Double value, java.util.Locale locale) {
        if (value == null || !Double.isFinite(value)) return "—";
        double nearest = Math.rint(value);
        java.util.Locale use = locale == null ? java.util.Locale.getDefault() : locale;
        if (Math.abs(value - nearest) < 1e-6d) return String.format(use, "%.0f", nearest);
        return String.format(use, "%.1f", value);
    }

    public static String aqiIndex(Double value) {
        if (value == null || !Double.isFinite(value)) return "—";
        return Integer.toString((int) Math.round(value));
    }

    public static String placeLabel(String city, String country, String countryCode) {
        String name = city == null ? "" : city.trim();
        if (name.isEmpty()) return "";
        if (isUnitedKingdom(country, countryCode)) {
            if (name.endsWith(", UK") || name.endsWith(",UK")) return name;
            return name + ", UK";
        }
        String region = country == null ? "" : country.trim();
        if (region.isEmpty() || name.toLowerCase(java.util.Locale.ROOT).contains(region.toLowerCase(java.util.Locale.ROOT))) {
            return name;
        }
        return name + ", " + region;
    }

    private static boolean isUnitedKingdom(String country, String countryCode) {
        if (countryCode != null) {
            String code = countryCode.trim();
            if ("GB".equalsIgnoreCase(code) || "UK".equalsIgnoreCase(code)) return true;
        }
        if (country == null) return false;
        String value = country.trim();
        return "United Kingdom".equalsIgnoreCase(value)
                || "UK".equalsIgnoreCase(value)
                || "Great Britain".equalsIgnoreCase(value)
                || "Britain".equalsIgnoreCase(value);
    }

    public static String wind(Double speedKmh, Double directionDegrees, String unit) {
        if (speedKmh == null || !Double.isFinite(speedKmh)) {
            return "—";
        }
        double speed = isFahrenheit(unit) ? speedKmh * 0.621371d : speedKmh;
        String suffix = isFahrenheit(unit) ? " mph" : " km/h";
        String direction = compass(directionDegrees);
        return Math.round(speed) + suffix + (direction.isEmpty() ? "" : " " + direction);
    }

    public static String percent(Double value) {
        if (value == null || !Double.isFinite(value)) {
            return "—";
        }
        return Math.round(value) + "%";
    }

    public static String rainfall(Double millimetres) {
        if (millimetres == null || !Double.isFinite(millimetres)) {
            return "—";
        }
        return String.format(Locale.US, "%.1f mm", millimetres);
    }

    public static String uv(Double value) {
        if (value == null || !Double.isFinite(value)) {
            return "—";
        }
        return String.format(Locale.US, "%.1f", value);
    }

    public static String aqi(Double value) {
        return aqi(value, null);
    }

    public static String aqi(Double value, String label) {
        if (value == null || !Double.isFinite(value)) {
            return "—";
        }
        int rounded = (int) Math.round(value);
        String category = label == null || label.trim().isEmpty() ? aqiLabel(rounded) : label.trim();
        return rounded + " " + category;
    }

    public static String pressure(Double hpa) {
        if (hpa == null || !Double.isFinite(hpa)) {
            return "—";
        }
        return Math.round(hpa) + " hPa";
    }

    public static String visibility(Double kilometres) {
        if (kilometres == null || !Double.isFinite(kilometres)) {
            return "—";
        }
        if (kilometres >= 10d) {
            return Math.round(kilometres) + " km";
        }
        return String.format(Locale.US, "%.1f km", kilometres);
    }

    public static String sun(String sunrise, String sunset) {
        String rise = clock(sunrise);
        String set = clock(sunset);
        if (rise == null && set == null) {
            return "—";
        }
        return (rise == null ? "—" : rise) + " / " + (set == null ? "—" : set);
    }

    public static String hourlyTime(String apiTime) {
        String value = clock(apiTime);
        return value == null ? "—" : value;
    }

    public static String conditionText(String provided, Integer code) {
        if (provided != null && !provided.trim().isEmpty()) {
            return provided.trim();
        }
        return condition(code);
    }

    public static String condition(Integer code) {
        if (code == null) {
            return "Weather unavailable";
        }
        switch (code) {
            case 0: return "Clear";
            case 1: return "Mainly clear";
            case 2: return "Partly cloudy";
            case 3: return "Overcast";
            case 45:
            case 48: return "Fog";
            case 51: return "Light drizzle";
            case 53: return "Drizzle";
            case 55: return "Heavy drizzle";
            case 56:
            case 57: return "Freezing drizzle";
            case 61: return "Light rain";
            case 63: return "Rain";
            case 65: return "Heavy rain";
            case 66:
            case 67: return "Freezing rain";
            case 71: return "Light snow";
            case 73: return "Snow";
            case 75: return "Heavy snow";
            case 77: return "Snow grains";
            case 80: return "Light showers";
            case 81: return "Showers";
            case 82: return "Heavy showers";
            case 85: return "Snow showers";
            case 86: return "Heavy snow showers";
            case 95: return "Thunderstorm";
            case 96:
            case 99: return "Thunderstorm with hail";
            default: return "Weather";
        }
    }

    private static boolean isFahrenheit(String unit) {
        return WidgetPreferences.UNIT_FAHRENHEIT.equals(unit);
    }

    private static String compass(Double degrees) {
        if (degrees == null || !Double.isFinite(degrees)) {
            return "";
        }
        String[] points = {"N", "NE", "E", "SE", "S", "SW", "W", "NW"};
        int index = (int) Math.round(((degrees % 360d) + 360d) % 360d / 45d) % 8;
        return points[index];
    }

    private static String clock(String apiTime) {
        if (apiTime == null || apiTime.length() < 16) {
            return null;
        }
        int separator = apiTime.indexOf('T');
        if (separator < 0 || apiTime.length() < separator + 6) {
            return null;
        }
        return apiTime.substring(separator + 1, separator + 6);
    }

    private static String aqiLabel(int aqi) {
        if (aqi <= 50) return "Good";
        if (aqi <= 100) return "Moderate";
        if (aqi <= 150) return "Sensitive";
        if (aqi <= 200) return "Unhealthy";
        if (aqi <= 300) return "Very unhealthy";
        return "Hazardous";
    }
}
