package io.github.sami_gor.daymark.widget;

import java.util.List;

/** Size, category and icon decisions that do not need the Android framework. */
public final class WidgetGlance {
    public enum Band {
        COMPACT, WIDE_COMPACT, METRICS, STACKED_METRICS, STACKED_FULL, STANDARD, EXPANDED
    }

    public enum ConditionIcon {
        CLEAR, CLOUD_SUN, CLOUD, FOG, RAIN, SNOW, THUNDER, MOON
    }

    public enum AqiBand {
        UNAVAILABLE, GOOD, MODERATE, SENSITIVE, UNHEALTHY, VERY_UNHEALTHY, HAZARDOUS
    }

    public enum UvBand {
        UNAVAILABLE, LOW, MODERATE, HIGH, VERY_HIGH, EXTREME
    }

    public static final class Presentation {
        public final Band band;
        public final boolean sideBySide;
        public final boolean showHourly;
        public final boolean showAir;
        public final boolean showUv;
        public final boolean showDew;
        public final boolean showSunrise;
        public final boolean showSunset;

        public Presentation(Band band, boolean sideBySide, boolean showHourly,
                boolean showAir, boolean showUv, boolean showDew,
                boolean showSunrise, boolean showSunset) {
            this.band = band;
            this.sideBySide = sideBySide;
            this.showHourly = showHourly;
            this.showAir = showAir;
            this.showUv = showUv;
            this.showDew = showDew;
            this.showSunrise = showSunrise;
            this.showSunset = showSunset;
        }

        public boolean compact() {
            return band == Band.COMPACT;
        }
    }

    /**
     * Badge fills only. White 12sp text fails AA on the brighter web colours:
     * good #3FB98A is 2.47:1, so the badge is #2D8563 (4.52:1). Image 2's Good
     * pill is about #00D820 and fails the same way. Moderate #E8B93F → #8F7227
     * (4.56:1). Sensitive #E8763F → #B75D31 (4.54:1). Unhealthy #D9483F →
     * #D2453D (4.51:1). Very unhealthy #8E4FD9 and hazardous #7A1F1F already pass.
     * The fresh dot and leaf stay the vivid green. The web palette is unchanged.
     */
    public static final int BADGE_GOOD = 0xFF2D8563;
    public static final int BADGE_MODERATE = 0xFF8F7227;
    public static final int BADGE_SENSITIVE = 0xFFB75D31;
    public static final int BADGE_UNHEALTHY = 0xFFD2453D;
    public static final int BADGE_VERY_UNHEALTHY = 0xFF8E4FD9;
    public static final int BADGE_HAZARDOUS = 0xFF7A1F1F;

    private WidgetGlance() {
    }

    public static boolean usesGlance(List<WidgetStat> selected) {
        if (selected == null) return true;
        for (WidgetStat stat : selected) {
            if (stat == null) continue;
            switch (stat) {
                case TEMPERATURE:
                case AIR_QUALITY:
                case UV_INDEX:
                case DEW_POINT:
                case SUN:
                case HOURLY:
                    break;
                default:
                    return false;
            }
        }
        return true;
    }

    public static Presentation present(int width, int height, double fontScale) {
        double scale = fontScale <= 0d ? 1d : fontScale;
        if (width <= 0 || height <= 0) {
            return full(Band.STANDARD, true, true);
        }
        if (scale > 1.5d) {
            if (height < 300) return none();
            boolean wide = width >= 250;
            return full(wide ? Band.METRICS : Band.STACKED_METRICS, wide, false);
        }
        int stackedAt = scale > 1.15d ? 480 : 420;
        Band band = classify(width, height, stackedAt);
        boolean side = band == Band.METRICS || band == Band.STANDARD || band == Band.EXPANDED
                || band == Band.WIDE_COMPACT;
        boolean hourly = band == Band.STANDARD || band == Band.EXPANDED || band == Band.STACKED_FULL;
        boolean metrics = band != Band.COMPACT;
        boolean dew = metrics;
        boolean sunrise = metrics;
        boolean sunset = metrics;
        // The short wide band keeps only the two rows that fit beside the
        // temperature block: air quality and UV.
        if (band == Band.WIDE_COMPACT) {
            dew = false;
            sunrise = false;
            sunset = false;
        }
        if (scale > 1.15d && (band == Band.STANDARD || band == Band.EXPANDED)) {
            band = Band.METRICS;
            side = true;
            hourly = false;
        }
        if (scale > 1.3d && height < 360 && band != Band.COMPACT) {
            dew = false;
            sunrise = false;
            sunset = false;
        }
        if (band == Band.COMPACT) return none();
        return new Presentation(band, side, hourly, metrics, metrics, dew, sunrise, sunset);
    }

    public static AqiBand aqiBand(Double value) {
        if (value == null || !Double.isFinite(value)) return AqiBand.UNAVAILABLE;
        if (value <= 50d) return AqiBand.GOOD;
        if (value <= 100d) return AqiBand.MODERATE;
        if (value <= 150d) return AqiBand.SENSITIVE;
        if (value <= 200d) return AqiBand.UNHEALTHY;
        if (value <= 300d) return AqiBand.VERY_UNHEALTHY;
        return AqiBand.HAZARDOUS;
    }

    public static UvBand uvBand(Double value) {
        if (value == null || !Double.isFinite(value)) return UvBand.UNAVAILABLE;
        if (value < 3d) return UvBand.LOW;
        if (value < 6d) return UvBand.MODERATE;
        if (value < 8d) return UvBand.HIGH;
        if (value < 11d) return UvBand.VERY_HIGH;
        return UvBand.EXTREME;
    }

    /** Same buckets as the web weatherIcon helper. A missing day flag stays a day icon. */
    public static ConditionIcon conditionIcon(Integer code, Boolean isDay) {
        int value = code == null ? -1 : code;
        boolean day = isDay == null || isDay;
        if (!day && value >= 0 && value < 3) return ConditionIcon.MOON;
        if (value == 0) return ConditionIcon.CLEAR;
        if (value == 1 || value == 2) return ConditionIcon.CLOUD_SUN;
        if (value == 3) return ConditionIcon.CLOUD;
        if (value == 45 || value == 48) return ConditionIcon.FOG;
        if (isRain(value)) return ConditionIcon.RAIN;
        if (isSnow(value)) return ConditionIcon.SNOW;
        if (value == 95 || value == 96 || value == 99) return ConditionIcon.THUNDER;
        return ConditionIcon.CLOUD;
    }

    private static boolean isRain(int code) {
        return code == 51 || code == 53 || code == 55 || code == 56 || code == 57
                || code == 61 || code == 63 || code == 65 || code == 66 || code == 67
                || code == 80 || code == 81 || code == 82;
    }

    private static boolean isSnow(int code) {
        return code == 71 || code == 73 || code == 75 || code == 77 || code == 85 || code == 86;
    }

    private static Band classify(int width, int height, int stackedAt) {
        if (height < 180 || width < 180 || (width < 250 && height < 300)) {
            return Band.COMPACT;
        }
        // Wide but short (for example three or four columns at two rows) has room
        // for the temperature block beside a short metric column, so it must not
        // fall back to the narrow COMPACT layout and leave half the widget empty.
        if (width >= 250 && height < 220) return Band.WIDE_COMPACT;
        if (width >= 250 && height < 300) return Band.METRICS;
        if (width < 250 && height < stackedAt) return Band.STACKED_METRICS;
        if (width < 250) return Band.STACKED_FULL;
        if (height < 420) return Band.STANDARD;
        return Band.EXPANDED;
    }

    private static Presentation full(Band band, boolean sideBySide, boolean hourly) {
        return new Presentation(band, sideBySide, hourly, true, true, true, true, true);
    }

    private static Presentation none() {
        return new Presentation(Band.COMPACT, false, false, false, false, false, false, false);
    }
}
