package io.github.sami_gor.daymark.widget;

import static org.junit.Assert.assertEquals;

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
}
