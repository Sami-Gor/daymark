package io.github.sami_gor.daymark.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Locale;

import javax.xml.parsers.DocumentBuilderFactory;

public class WidgetFormatterTest {
    @Test
    public void formatsTemperatureAndWindInBothUnits() {
        assertEquals("9°", WidgetFormatter.temperature(9.2, WidgetPreferences.UNIT_CELSIUS));
        assertEquals("49°", WidgetFormatter.temperature(9.2, WidgetPreferences.UNIT_FAHRENHEIT));
        assertEquals("12 km/h NW", WidgetFormatter.wind(12.4, 315.0, WidgetPreferences.UNIT_CELSIUS));
        assertEquals("8 mph NW", WidgetFormatter.wind(12.4, 315.0, WidgetPreferences.UNIT_FAHRENHEIT));
    }

    @Test
    public void formatsRainUvAqiAndPressure() {
        assertEquals("100%", WidgetFormatter.percent(99.6));
        assertEquals("0.0 mm", WidgetFormatter.rainfall(0.02));
        assertEquals("0.9", WidgetFormatter.uv(0.9));
        assertEquals("32 Good", WidgetFormatter.aqi(32.0));
        assertEquals("32 Bon", WidgetFormatter.aqi(32.0, "Bon"));
        assertEquals("1012 hPa", WidgetFormatter.pressure(1012.4));
    }

    @Test
    public void formatsVisibilityAndSunTimes() {
        assertEquals("10 km", WidgetFormatter.visibility(10.2));
        assertEquals("1.5 km", WidgetFormatter.visibility(1.5));
        assertEquals("07:34 / 17:54", WidgetFormatter.sun(
                "2026-10-22T07:34", "2026-10-22T17:54"));
        assertEquals("07:34", WidgetFormatter.hourlyTime("2026-10-22T07:34"));
    }

    @Test
    public void unavailableValuesUseDashAndUnknownCodeIsGeneric() {
        assertEquals("—", WidgetFormatter.temperature(null, WidgetPreferences.UNIT_CELSIUS));
        assertEquals("—", WidgetFormatter.percent(null));
        assertEquals("—", WidgetFormatter.sun(null, null));
        assertEquals("Weather", WidgetFormatter.condition(999));
        assertEquals("Rain", WidgetFormatter.condition(63));
        assertEquals("Ciel dégagé", WidgetFormatter.conditionText("Ciel dégagé", 61));
    }

    @Test
    public void glanceUnitsAndUnitedKingdomPlace() {
        assertEquals("14°C", WidgetFormatter.temperatureWithUnit(14.2, WidgetPreferences.UNIT_CELSIUS, Locale.UK));
        assertEquals("14\u202F°C", WidgetFormatter.temperatureWithUnit(14.2, WidgetPreferences.UNIT_CELSIUS, Locale.FRANCE));
        assertEquals("—", WidgetFormatter.temperatureWithUnit(null, WidgetPreferences.UNIT_CELSIUS, Locale.UK));
        assertEquals("2", WidgetFormatter.uvGlance(2.0, Locale.UK));
        assertEquals("2.5", WidgetFormatter.uvGlance(2.5, Locale.UK));
        assertEquals("2,5", WidgetFormatter.uvGlance(2.5, Locale.FRANCE));
        assertEquals("London, UK", WidgetFormatter.placeLabel("London", "United Kingdom", null));
        assertEquals("London, UK", WidgetFormatter.placeLabel("London", null, "GB"));
        assertEquals("Paris, France", WidgetFormatter.placeLabel("Paris", "France", "FR"));
        assertEquals("Madrid", WidgetFormatter.placeLabel("Madrid", null, null));
    }

    @Test
    public void marksForecastsOlderThanTwoHoursAsStale() {
        long now = 1_700_000_000_000L;
        assertEquals(7_200_000L, WidgetFormatter.STALE_AFTER_MS);
        assertEquals(WidgetFormatter.Freshness.MISSING, WidgetFormatter.freshness(0L, now));
        assertEquals(WidgetFormatter.Freshness.FRESH, WidgetFormatter.freshness(now - 30L * 60L * 1000L, now));
        assertEquals(WidgetFormatter.Freshness.FRESH,
                WidgetFormatter.freshness(now - WidgetFormatter.STALE_AFTER_MS, now));
        assertEquals(WidgetFormatter.Freshness.STALE,
                WidgetFormatter.freshness(now - WidgetFormatter.STALE_AFTER_MS - 1L, now));
    }

    @Test
    public void formatsRelativeAgeFromTheSavedTimestamp() {
        long now = 1_700_000_000_000L;
        assertAge(WidgetFormatter.RelativeAge.Unit.NOW, 0, WidgetFormatter.relativeAge(now, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.NOW, 0, WidgetFormatter.relativeAge(now - 59_999L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.MINUTES, 1, WidgetFormatter.relativeAge(now - 60_000L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.MINUTES, 25,
                WidgetFormatter.relativeAge(now - 25L * 60L * 1000L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.MINUTES, 59,
                WidgetFormatter.relativeAge(now - 59L * 60L * 1000L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.HOURS, 1,
                WidgetFormatter.relativeAge(now - 60L * 60L * 1000L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.HOURS, 2,
                WidgetFormatter.relativeAge(now - WidgetFormatter.STALE_AFTER_MS, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.HOURS, 2,
                WidgetFormatter.relativeAge(now - WidgetFormatter.STALE_AFTER_MS - 1L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.HOURS, 3,
                WidgetFormatter.relativeAge(now - 3L * 60L * 60L * 1000L, now));
        assertEquals(WidgetFormatter.Freshness.FRESH,
                WidgetFormatter.freshness(now - 25L * 60L * 1000L, now));
        assertEquals(WidgetFormatter.Freshness.FRESH,
                WidgetFormatter.freshness(now - 60L * 60L * 1000L, now));
        assertEquals(WidgetFormatter.Freshness.STALE,
                WidgetFormatter.freshness(now - 3L * 60L * 60L * 1000L, now));
    }

    @Test
    public void missingInvalidAndFutureTimestampsStaySafe() {
        long now = 1_700_000_000_000L;
        assertAge(WidgetFormatter.RelativeAge.Unit.MISSING, 0, WidgetFormatter.relativeAge(0L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.MISSING, 0, WidgetFormatter.relativeAge(-1L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.MISSING, 0,
                WidgetFormatter.relativeAge(Long.MIN_VALUE, now));
        assertEquals(WidgetFormatter.Freshness.MISSING, WidgetFormatter.freshness(-5L, now));

        assertAge(WidgetFormatter.RelativeAge.Unit.FUTURE, 0,
                WidgetFormatter.relativeAge(now + 60_000L, now));
        assertAge(WidgetFormatter.RelativeAge.Unit.FUTURE, 0,
                WidgetFormatter.relativeAge(Long.MAX_VALUE, now));
        assertEquals(WidgetFormatter.Freshness.FRESH, WidgetFormatter.freshness(now + 60_000L, now));
        assertEquals(WidgetFormatter.Freshness.FRESH, WidgetFormatter.freshness(Long.MAX_VALUE, now));
        assertTrue(WidgetFormatter.relativeAge(now + 1L, now).quantity >= 0);

        WidgetFormatter.RelativeAge ancient = WidgetFormatter.relativeAge(1L, Long.MAX_VALUE);
        assertEquals(WidgetFormatter.RelativeAge.Unit.HOURS, ancient.unit);
        assertEquals(Integer.MAX_VALUE, ancient.quantity);
        assertEquals(WidgetFormatter.Freshness.STALE, WidgetFormatter.freshness(1L, now));
    }

    @Test
    public void englishFrenchAndSpanishResourcesComposeRelativeAge() throws Exception {
        assertRelativeCopy("values/strings.xml",
                "Updated just now",
                "Updated 25 min ago",
                "Updated 1h ago",
                "May be out of date · 3h ago");
        assertRelativeCopy("values-fr/strings.xml",
                "Mis à jour à l\u2019instant",
                "Mis à jour il y a 25\u202Fmin",
                "Mis à jour il y a 1\u202Fh",
                "Peut être obsolète · il y a 3\u202Fh");
        assertRelativeCopy("values-es/strings.xml",
                "Actualizado ahora mismo",
                "Actualizado hace 25 min",
                "Actualizado hace 1 h",
                "Puede estar desactualizado · hace 3 h");
    }

    @Test
    public void presentationRedrawKeepsTheThirtyMinutePeriodAndDoesNotRewriteFetchedAt() throws Exception {
        String info = readText(moduleFile("src/main/res/xml/weather_widget_info.xml"));
        assertTrue(info.contains("android:updatePeriodMillis=\"1800000\""));
        String provider = readText(moduleFile(
                "src/main/java/io/github/sami_gor/daymark/widget/WeatherWidgetProvider.java"));
        assertTrue(provider.contains("WidgetFormatter.relativeAge"));
        assertTrue(provider.contains("System.currentTimeMillis()"));
        assertFalse(provider.contains("clockTime"));
        assertFalse(provider.contains("fetchedAt ="));
        assertFalse(readText(moduleFile(
                "src/main/java/io/github/sami_gor/daymark/widget/WeatherWidgetConfigureActivity.java"))
                .contains("fetchedAt"));
        assertFalse(readText(moduleFile(
                "src/main/java/io/github/sami_gor/daymark/widget/WidgetConfigStore.java"))
                .contains("fetchedAt"));
    }

    private static void assertAge(
            WidgetFormatter.RelativeAge.Unit unit, int quantity, WidgetFormatter.RelativeAge age) {
        assertEquals(unit, age.unit);
        assertEquals(quantity, age.quantity);
    }

    private static void assertRelativeCopy(
            String resource, String justNow, String minutes, String oneHour, String staleHours) throws Exception {
        Document document = document(resource);
        for (String name : Arrays.asList(
                "widget_status_missing", "widget_status_updated", "widget_status_stale", "widget_age_now")) {
            assertFalse(name, stringValue(document, name).isEmpty());
        }
        String updated = stringValue(document, "widget_status_updated");
        String stale = stringValue(document, "widget_status_stale");
        String nowPhrase = stringValue(document, "widget_age_now");
        String minuteOne = pluralValue(document, "widget_age_minutes", "one");
        String minuteOther = pluralValue(document, "widget_age_minutes", "other");
        String hourOne = pluralValue(document, "widget_age_hours", "one");
        String hourOther = pluralValue(document, "widget_age_hours", "other");
        assertFalse(minuteOne.isEmpty());
        assertFalse(hourOther.isEmpty());
        assertEquals(justNow, String.format(updated, nowPhrase));
        assertEquals(minutes, String.format(updated, String.format(minuteOther, 25)));
        assertEquals(oneHour, String.format(updated, String.format(hourOne, 1)));
        assertEquals(staleHours, String.format(stale, String.format(hourOther, 3)));
        assertTrue(stringValue(document, "widget_status_missing").length() > 0);
    }

    private static Document document(String relative) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        try (InputStream in = Files.newInputStream(moduleFile("src/main/res/" + relative))) {
            return factory.newDocumentBuilder().parse(in);
        }
    }

    private static String stringValue(Document document, String name) {
        NodeList nodes = document.getElementsByTagName("string");
        for (int index = 0; index < nodes.getLength(); index++) {
            Element element = (Element) nodes.item(index);
            if (name.equals(element.getAttribute("name"))) {
                return androidUnescape(element.getTextContent());
            }
        }
        throw new AssertionError("Missing string " + name);
    }

    private static String pluralValue(Document document, String name, String quantity) {
        NodeList nodes = document.getElementsByTagName("plurals");
        for (int index = 0; index < nodes.getLength(); index++) {
            Element element = (Element) nodes.item(index);
            if (!name.equals(element.getAttribute("name"))) {
                continue;
            }
            NodeList items = element.getElementsByTagName("item");
            for (int itemIndex = 0; itemIndex < items.getLength(); itemIndex++) {
                Element item = (Element) items.item(itemIndex);
                if (quantity.equals(item.getAttribute("quantity"))) {
                    return androidUnescape(item.getTextContent());
                }
            }
        }
        throw new AssertionError("Missing plural " + name + " quantity " + quantity);
    }

    private static String androidUnescape(String raw) {
        StringBuilder out = new StringBuilder();
        for (int index = 0; index < raw.length(); index++) {
            char current = raw.charAt(index);
            if (current == '\\' && index + 1 < raw.length()) {
                char next = raw.charAt(++index);
                if (next == 'n') {
                    out.append('\n');
                } else if (next == 't') {
                    out.append('\t');
                } else {
                    out.append(next);
                }
            } else {
                out.append(current);
            }
        }
        return out.toString().trim();
    }

    private static String readText(Path path) throws Exception {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    private static Path moduleFile(String relative) {
        Path cwd = Paths.get(System.getProperty("user.dir"));
        Path[] roots = {
                cwd,
                cwd.resolve("app"),
                cwd.resolve("artifacts/weather-app/android/app"),
        };
        for (Path root : roots) {
            Path candidate = root.resolve(relative);
            if (Files.isRegularFile(candidate)) {
                return candidate;
            }
        }
        throw new AssertionError("Missing " + relative + " from " + cwd.toAbsolutePath());
    }

    @Test
    public void schedulesTheRedrawJustAfterTheTwoHourBoundary() {
        long fetchedAt = 1_700_000_000_000L;
        long refreshAt = WidgetFormatter.refreshAt(fetchedAt);

        assertEquals(0L, WidgetFormatter.refreshAt(0L));
        assertEquals(fetchedAt + WidgetFormatter.STALE_AFTER_MS + 1L, refreshAt);
        assertEquals(WidgetFormatter.Freshness.FRESH, WidgetFormatter.freshness(fetchedAt, refreshAt - 1L));
        assertEquals(WidgetFormatter.Freshness.STALE, WidgetFormatter.freshness(fetchedAt, refreshAt));
    }
}
