package io.github.sami_gor.daymark.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

public class WidgetGlanceTest {
    @Test
    public void sizeBandsFollowTheDpBoundaries() {
        assertEquals(WidgetGlance.Band.COMPACT, band(400, 179));
        assertEquals(WidgetGlance.Band.COMPACT, band(179, 400));
        assertEquals(WidgetGlance.Band.COMPACT, band(249, 299));
        assertEquals(WidgetGlance.Band.WIDE_COMPACT, band(250, 219));
        assertEquals(WidgetGlance.Band.METRICS, band(250, 220));
        assertEquals(WidgetGlance.Band.METRICS, band(250, 299));
        assertEquals(WidgetGlance.Band.STANDARD, band(250, 300));
        assertEquals(WidgetGlance.Band.STANDARD, band(250, 419));
        assertEquals(WidgetGlance.Band.EXPANDED, band(250, 420));
        assertEquals(WidgetGlance.Band.STACKED_METRICS, band(180, 419));
        assertEquals(WidgetGlance.Band.STACKED_FULL, band(180, 420));
        assertEquals(WidgetGlance.Band.STANDARD, band(0, 0));
        WidgetGlance.Presentation standard = WidgetGlance.present(250, 300, 1);
        assertTrue(standard.showHourly && standard.showDew && standard.sideBySide);
        assertTrue(WidgetGlance.present(110, 140, 1).compact());
    }

    @Test
    public void wideShortSizesKeepTheTemperatureBesideAShortMetricColumn() {
        // A four column by two row placement used to fall back to COMPACT and
        // leave the right half of the widget empty. It must fill the width.
        WidgetGlance.Presentation wide = WidgetGlance.present(320, 200, 1);
        assertEquals(WidgetGlance.Band.WIDE_COMPACT, wide.band);
        assertTrue(wide.sideBySide);
        assertFalse(wide.compact());
        assertTrue(wide.showAir);
        assertTrue(wide.showUv);
        assertFalse(wide.showDew);
        assertFalse(wide.showSunrise);
        assertFalse(wide.showSunset);
        assertFalse(wide.showHourly);

        // Too short for anything but the compact card, however wide it is.
        assertTrue(WidgetGlance.present(400, 179, 1).compact());
        // The narrow minimum stays a stacked compact card.
        assertTrue(WidgetGlance.present(110, 140, 1).compact());
        // A large font can no longer fit the metric column at that height.
        assertTrue(WidgetGlance.present(320, 200, 1.5000001).compact());
    }

    @Test
    public void airRowGivesWayBeforeTheCategoryBadgeIsTruncated() throws IOException {
        for (String name : new String[] { "widget_weather_glance.xml", "widget_weather_glance_stacked.xml" }) {
            String xml = new String(Files.readAllBytes(find(name)), java.nio.charset.StandardCharsets.UTF_8);
            String row = xml.substring(xml.indexOf("android:id=\"@+id/widget_air_text\""));
            row = row.substring(0, row.indexOf("/>"));
            assertTrue(name + " must weight the air label", row.contains("android:layout_width=\"0dp\""));
            assertTrue(name + " must weight the air label", row.contains("android:layout_weight=\"1\""));
            String badge = xml.substring(xml.indexOf("android:id=\"@+id/widget_air_badge\""));
            badge = badge.substring(0, badge.indexOf("/>"));
            assertTrue(name + " must keep the badge at its natural width",
                    badge.contains("android:layout_width=\"wrap_content\""));
            assertFalse(name + " must not give the badge a weight", badge.contains("layout_weight"));
        }
    }

    @Test
    public void fontScaleStepsHideHourlyThenLowerRows() {
        assertEquals(WidgetGlance.Band.STANDARD, WidgetGlance.present(250, 300, 1.15).band);
        assertTrue(WidgetGlance.present(250, 300, 1.15).showHourly);
        WidgetGlance.Presentation larger = WidgetGlance.present(250, 300, 1.1500001);
        assertEquals(WidgetGlance.Band.METRICS, larger.band);
        assertFalse(larger.showHourly);
        assertTrue(larger.showDew);
        assertEquals(WidgetGlance.Band.STACKED_METRICS, WidgetGlance.present(200, 479, 1.2).band);
        assertEquals(WidgetGlance.Band.STACKED_FULL, WidgetGlance.present(200, 480, 1.2).band);
        assertTrue(WidgetGlance.present(250, 359, 1.3).showDew);
        WidgetGlance.Presentation tight = WidgetGlance.present(250, 359, 1.3000001);
        assertFalse(tight.showDew || tight.showSunrise || tight.showSunset);
        assertTrue(tight.showAir && tight.showUv);
        assertTrue(WidgetGlance.present(250, 360, 1.3000001).showDew);
        assertTrue(WidgetGlance.present(250, 299, 1.5000001).compact());
        WidgetGlance.Presentation roomy = WidgetGlance.present(250, 300, 1.5000001);
        assertEquals(WidgetGlance.Band.METRICS, roomy.band);
        assertFalse(roomy.showHourly);
        assertTrue(WidgetGlance.present(0, 0, 2).showHourly);
    }

    @Test
    public void categoriesAndIconsKeepExistingBounds() {
        assertEquals(WidgetGlance.AqiBand.GOOD, WidgetGlance.aqiBand(50.0));
        assertEquals(WidgetGlance.AqiBand.MODERATE, WidgetGlance.aqiBand(50.1));
        assertEquals(WidgetGlance.AqiBand.SENSITIVE, WidgetGlance.aqiBand(150.0));
        assertEquals(WidgetGlance.AqiBand.UNHEALTHY, WidgetGlance.aqiBand(150.1));
        assertEquals(WidgetGlance.AqiBand.VERY_UNHEALTHY, WidgetGlance.aqiBand(300.0));
        assertEquals(WidgetGlance.AqiBand.HAZARDOUS, WidgetGlance.aqiBand(300.1));
        assertEquals(WidgetGlance.UvBand.LOW, WidgetGlance.uvBand(2.9));
        assertEquals(WidgetGlance.UvBand.MODERATE, WidgetGlance.uvBand(3.0));
        assertEquals(WidgetGlance.UvBand.HIGH, WidgetGlance.uvBand(6.0));
        assertEquals(WidgetGlance.UvBand.VERY_HIGH, WidgetGlance.uvBand(8.0));
        assertEquals(WidgetGlance.UvBand.EXTREME, WidgetGlance.uvBand(11.0));
        assertEquals(WidgetGlance.ConditionIcon.MOON, WidgetGlance.conditionIcon(1, false));
        assertEquals(WidgetGlance.ConditionIcon.CLOUD_SUN, WidgetGlance.conditionIcon(2, true));
        assertEquals(WidgetGlance.ConditionIcon.CLEAR, WidgetGlance.conditionIcon(0, null));
        assertEquals(WidgetGlance.ConditionIcon.RAIN, WidgetGlance.conditionIcon(61, true));
        assertTrue(contrast(WidgetGlance.BADGE_GOOD) >= 4.5);
        assertTrue(contrast(WidgetGlance.BADGE_MODERATE) >= 4.5);
        assertTrue(contrast(WidgetGlance.BADGE_SENSITIVE) >= 4.5);
        assertTrue(contrast(WidgetGlance.BADGE_UNHEALTHY) >= 4.5);
        assertTrue(contrast(WidgetGlance.BADGE_VERY_UNHEALTHY) >= 4.5);
        assertTrue(contrast(WidgetGlance.BADGE_HAZARDOUS) >= 4.5);
    }

    @Test
    public void providerInfoUsesOptionalConfigurationAndDoesNotMigrate() throws IOException {
        String xml = new String(Files.readAllBytes(find("weather_widget_info.xml")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(xml.contains("android:minHeight=\"140dp\""));
        assertTrue(xml.contains("android:targetCellWidth=\"4\""));
        assertTrue(xml.contains("android:targetCellHeight=\"3\""));
        assertTrue(xml.contains("configuration_optional"));
        assertTrue(xml.contains("reconfigurable"));
        String store = new String(Files.readAllBytes(find("WidgetConfigStore.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertFalse(store.contains("feels_like,humidity"));
    }

    private static WidgetGlance.Band band(int width, int height) {
        return WidgetGlance.present(width, height, 1).band;
    }

    private static Path find(String name) throws IOException {
        Path dir = Path.of("").toAbsolutePath();
        for (int i = 0; i < 8 && dir != null; i++) {
            Path[] candidates = {
                    dir.resolve("src/main/res/xml").resolve(name),
                    dir.resolve("src/main/res/layout").resolve(name),
                    dir.resolve("app/src/main/res/layout").resolve(name),
                    dir.resolve("src/main/java/io/github/sami_gor/daymark/widget").resolve(name),
                    dir.resolve("app/src/main/res/xml").resolve(name),
                    dir.resolve("app/src/main/java/io/github/sami_gor/daymark/widget").resolve(name),
            };
            for (Path candidate : candidates) {
                if (Files.isRegularFile(candidate)) return candidate;
            }
            dir = dir.getParent();
        }
        throw new IOException(name);
    }

    private static double contrast(int color) {
        double l = channel((color >> 16) & 255) * 0.2126 + channel((color >> 8) & 255) * 0.7152 + channel(color & 255) * 0.0722;
        return 1.05 / (l + 0.05);
    }

    private static double channel(int value) {
        double scaled = value / 255d;
        return scaled <= 0.04045 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4);
    }
}
