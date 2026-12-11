package io.github.sami_gor.daymark.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

public class WidgetStatTest {
    @Test
    public void defaultsContainTheInitialSelectionAndKeepPriority() {
        List<WidgetStat> defaults = WidgetStat.defaults();
        assertTrue(defaults.contains(WidgetStat.TEMPERATURE));
        assertTrue(defaults.contains(WidgetStat.HOURLY));
        assertEquals(WidgetStat.TEMPERATURE, defaults.get(0));
        assertEquals(WidgetStat.AIR_QUALITY, defaults.get(1));
        assertEquals(WidgetStat.UV_INDEX, defaults.get(2));
        assertEquals(WidgetStat.DEW_POINT, defaults.get(3));
        assertEquals(WidgetStat.SUN, defaults.get(4));
        assertEquals(WidgetStat.HOURLY, defaults.get(5));
        assertEquals(6, defaults.size());
    }

    @Test
    public void serializationRoundTripsOrderAndRemovesDuplicates() {
        List<WidgetStat> ordered = Arrays.asList(
                WidgetStat.WIND, WidgetStat.TEMPERATURE, WidgetStat.SUN, WidgetStat.WIND);
        String serialized = WidgetStat.serialize(ordered);
        assertEquals("wind,temperature,sun", serialized);
        assertEquals(Arrays.asList(WidgetStat.WIND, WidgetStat.TEMPERATURE, WidgetStat.SUN),
                WidgetStat.parse(serialized));
    }

    @Test
    public void allThirteenStatisticsCanBeSelected() {
        List<WidgetStat> all = Arrays.asList(WidgetStat.values());
        assertEquals(13, all.size());
        assertEquals(all, WidgetStat.parse(WidgetStat.serialize(all)));
    }

    @Test
    public void legacySelectionIsNotRewritten() {
        String legacy = "temperature,feels_like,humidity,wind,rain_probability,hourly,uv_index,sun";
        assertEquals(legacy, WidgetStat.serialize(WidgetStat.parse(legacy)));
        assertFalse(WidgetGlance.usesGlance(WidgetStat.parse(legacy)));
        assertTrue(WidgetGlance.usesGlance(WidgetStat.defaults()));
        assertTrue(WidgetGlance.usesGlance(WidgetStat.parse("")));
    }

    @Test
    public void emptySelectionIsPreserved() {
        assertTrue(WidgetStat.parse("").isEmpty());
    }

    @Test
    public void unknownAndDuplicateTokensAreIgnored() {
        List<WidgetStat> parsed = WidgetStat.parse("temperature,nope,wind,temperature");
        assertEquals(Arrays.asList(WidgetStat.TEMPERATURE, WidgetStat.WIND), parsed);
        assertFalse(parsed.contains(null));
    }

    @Test
    public void nullSelectionFallsBackToDefaults() {
        assertEquals(WidgetStat.defaults(), WidgetStat.parse(null));
    }
}
