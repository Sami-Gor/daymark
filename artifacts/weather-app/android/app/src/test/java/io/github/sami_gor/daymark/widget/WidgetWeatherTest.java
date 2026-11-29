package io.github.sami_gor.daymark.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.Locale;

public class WidgetWeatherTest {
    @Test
    public void roundTripsDisplayFieldsWithoutCoordinates() throws Exception {
        WidgetWeather weather = new WidgetWeather();
        weather.unit = WidgetPreferences.UNIT_FAHRENHEIT;
        weather.placeName = "Paris";
        weather.fetchedAt = 1_700_000_000_000L;
        weather.condition = "Rain";
        weather.temperatureC = 11.2;
        weather.aqi = 32.0;
        weather.aqiLabel = "Bon";
        WidgetWeather.Hourly hour = new WidgetWeather.Hourly();
        hour.time = "2026-10-22T07:00";
        hour.temperatureC = 10.0;
        hour.precipitationProbability = 40.0;
        weather.hourly.add(hour);

        String json = weather.toJson().toString();
        String lowered = json.toLowerCase(Locale.US);
        assertFalse(lowered.contains("\"latitude\""));
        assertFalse(lowered.contains("\"longitude\""));
        assertFalse(lowered.contains("\"lat\""));
        assertFalse(lowered.contains("\"lon\""));
        WidgetWeather loaded = WidgetWeather.fromJson(json);
        assertEquals("Paris", loaded.placeName);
        assertEquals(WidgetPreferences.UNIT_FAHRENHEIT, loaded.unit);
        assertEquals("Rain", loaded.condition);
        assertEquals(11.2, loaded.temperatureC, 0.001);
        assertEquals(1, loaded.hourly.size());
        assertEquals(40.0, loaded.hourly.get(0).precipitationProbability, 0.001);
    }

    @Test
    public void rejectsSnapshotsThatIncludeCoordinates() throws Exception {
        assertNull(WidgetWeather.fromJson("{\"placeName\":\"Paris\",\"latitude\":48.85}"));
        assertNull(WidgetWeather.fromJson(
                "{\"hourly\":[{\"time\":\"2026-10-22T07:00\",\"longitude\":2.35}]}"));
        assertNull(WidgetWeather.fromJsonObject(new JSONObject("{\"placeName\":\"Paris\",\"lat\":1}")));
        assertTrue(WidgetWeather.containsForbiddenKey(new JSONObject("{\"Lng\":2}")));
    }

    @Test
    public void keepsOnlyFourHoursAndDropsNonFiniteNumbers() {
        StringBuilder hours = new StringBuilder("[");
        for (int index = 0; index < 6; index++) {
            if (index > 0) {
                hours.append(',');
            }
            hours.append("{\"time\":\"2026-10-22T0").append(index).append(":00\",\"temperatureC\":")
                    .append(index).append('}');
        }
        hours.append(']');
        WidgetWeather loaded = WidgetWeather.fromJson(
                "{\"temperatureC\":\"warm\",\"hourly\":" + hours + "}");
        assertEquals(4, loaded.hourly.size());
        assertNull(loaded.temperatureC);
    }
}
