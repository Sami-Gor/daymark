package io.github.sami_gor.daymark.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WidgetCapacityTest {
    @Test
    public void compactMediumAndLargeSizesKeepTheirCapacities() {
        assertEquals(2, WeatherWidgetProvider.capacity(180, 180));
        assertEquals(6, WeatherWidgetProvider.capacity(250, 280));
        assertEquals(8, WeatherWidgetProvider.capacity(400, 320));
        assertEquals(12, WeatherWidgetProvider.capacity(400, 420));
        assertEquals(12, WeatherWidgetProvider.capacity(0, 0));
    }

    @Test
    public void capacityBoundariesStayAtTheExistingThresholds() {
        assertEquals(2, WeatherWidgetProvider.capacity(219, 219));
        assertEquals(6, WeatherWidgetProvider.capacity(220, 219));
        assertEquals(6, WeatherWidgetProvider.capacity(219, 220));
        assertEquals(6, WeatherWidgetProvider.capacity(339, 400));
        assertEquals(6, WeatherWidgetProvider.capacity(400, 299));
        assertEquals(8, WeatherWidgetProvider.capacity(340, 300));
        assertEquals(8, WeatherWidgetProvider.capacity(400, 379));
        assertEquals(12, WeatherWidgetProvider.capacity(400, 380));
        assertEquals(6, WeatherWidgetProvider.capacity(100, 0));
        assertEquals(6, WeatherWidgetProvider.capacity(0, 100));
    }

    @Test
    public void narrowStaleAndMissingStatusUseTheirOwnLine() {
        long now = 1_700_000_000_000L;
        WidgetWeather fresh = new WidgetWeather();
        fresh.fetchedAt = now - 25L * 60L * 1000L;
        assertFalse(WeatherWidgetProvider.statusOnOwnLine(fresh, true, now));
        assertFalse(WeatherWidgetProvider.statusOnOwnLine(fresh, false, now));

        WidgetWeather atTwoHours = new WidgetWeather();
        atTwoHours.fetchedAt = now - WidgetFormatter.STALE_AFTER_MS;
        assertFalse(WeatherWidgetProvider.statusOnOwnLine(atTwoHours, true, now));

        WidgetWeather stale = new WidgetWeather();
        stale.fetchedAt = now - WidgetFormatter.STALE_AFTER_MS - 1L;
        assertTrue(WeatherWidgetProvider.statusOnOwnLine(stale, true, now));
        assertFalse(WeatherWidgetProvider.statusOnOwnLine(stale, false, now));

        WidgetWeather missing = new WidgetWeather();
        missing.fetchedAt = 0L;
        assertTrue(WeatherWidgetProvider.statusOnOwnLine(missing, true, now));
        assertTrue(WeatherWidgetProvider.statusOnOwnLine(null, true, now));
        assertFalse(WeatherWidgetProvider.statusOnOwnLine(null, false, now));
    }
}
