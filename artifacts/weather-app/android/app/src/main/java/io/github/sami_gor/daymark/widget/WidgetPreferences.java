package io.github.sami_gor.daymark.widget;

/**
 * Unit vocabulary shared by the widget and the app snapshot.
 * The widget does not store coordinates. Place name and unit travel inside
 * the forecast snapshot the app already loaded.
 */
public final class WidgetPreferences {
    public static final String UNIT_CELSIUS = "celsius";
    public static final String UNIT_FAHRENHEIT = "fahrenheit";

    private WidgetPreferences() {
    }

    public static String normalizeUnit(String unit) {
        return UNIT_FAHRENHEIT.equals(unit) ? UNIT_FAHRENHEIT : UNIT_CELSIUS;
    }
}
