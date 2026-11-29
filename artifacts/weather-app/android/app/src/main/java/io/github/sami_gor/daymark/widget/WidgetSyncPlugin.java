package io.github.sami_gor.daymark.widget;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives a forecast snapshot the web layer already loaded.
 * Writes it only while a widget is placed, and never starts a fetch.
 */
@CapacitorPlugin(name = "WidgetSync")
public final class WidgetSyncPlugin extends Plugin {
    @PluginMethod
    public void sync(PluginCall call) {
        if (!WeatherWidgetProvider.hasWidgets(getContext())) {
            call.resolve();
            return;
        }
        String raw = call.getData() == null ? "" : call.getData().toString();
        if (raw.length() > WidgetWeather.MAX_JSON_CHARS) {
            call.reject("Widget snapshot is too large");
            return;
        }
        WidgetWeather weather = WidgetWeather.fromJsonObject(call.getData());
        if (weather == null) {
            call.reject("Widget snapshot was rejected");
            return;
        }
        WidgetWeatherStore.save(getContext(), weather);
        WeatherWidgetProvider.updateAll(getContext());
        call.resolve();
    }
}
