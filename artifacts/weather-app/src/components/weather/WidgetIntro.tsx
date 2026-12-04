import { useEffect, useMemo, useState } from 'react';
import { Droplets, Leaf, MapPin, Sun, Sunrise, Sunset } from 'lucide-react';
import { useLocale } from '@/hooks/use-locale';
import type { Locale } from '@/lib/i18n';
import { airLevel, uvLevel, uvValue, weatherIcon, type Place, type Unit, type WeatherPayload } from '@/lib/weather';
import { classifyPinResult, classifyPinReturn, readWidgetIntroFlag, writeWidgetIntroFlag } from '@/lib/widget-intro';
import { buildWidgetSnapshot, widgetPlaceLabel } from '@/lib/widget-snapshot';
import { listenForWidgetPin, requestWidgetPin, syncWidgetSnapshot, widgetHasPlaced, widgetPinSupported } from '@/lib/widget-sync';

function glanceTemperature(value: number | null | undefined, unit: Unit, locale: Locale, withUnit: boolean): string {
  if (value == null || Number.isNaN(value)) return '—';
  const converted = unit === 'fahrenheit' ? (value * 9) / 5 + 32 : value;
  const rounded = Math.round(converted);
  if (!withUnit) return `${rounded}°`;
  const letter = unit === 'fahrenheit' ? 'F' : 'C';
  return locale === 'fr' ? `${rounded}\u202F°${letter}` : `${rounded}°${letter}`;
}

export function WidgetIntro({ open, weather, place, unit, onClose }: {
  open: boolean;
  weather: WeatherPayload | null;
  place: Place;
  unit: Unit;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<'none' | 'manual' | 'retry'>('none');
  const snapshot = useMemo(() => {
    if (!weather) return null;
    return buildWidgetSnapshot({
      weather,
      placeName: place.name,
      country: place.country,
      countryCode: place.countryCode,
      unit,
      locale,
      fetchedAt: Date.now(),
    });
  }, [weather, place.name, place.country, place.countryCode, unit, locale]);

  useEffect(() => {
    if (!open) return undefined;
    let remove = () => {};
    let active = true;
    void listenForWidgetPin((event) => {
      if (classifyPinResult(event) !== 'installed' || !snapshot) return;
      writeWidgetIntroFlag('added');
      syncWidgetSnapshot(snapshot);
      onClose();
    }).then((cleanup) => {
      if (active) remove = cleanup;
      else cleanup();
    });
    return () => {
      active = false;
      remove();
    };
  }, [open, onClose, snapshot]);

  if (!open) return null;
  const placeLabel = widgetPlaceLabel(place.name, place.country, place.countryCode) || place.name;
  const temperature = glanceTemperature(weather?.current?.temperature_2m, unit, locale, true);
  const dew = glanceTemperature(weather?.current?.dew_point_2m, unit, locale, true);
  const aqiValue = weather?.airQuality?.current?.us_aqi;
  const aqi = airLevel(aqiValue, locale);
  const uvIndex = weather?.current?.uv_index;
  const uv = uvLevel(uvIndex, locale);
  const code = weather?.current?.weather_code ?? 0;
  const dayRaw = weather?.current && 'is_day' in weather.current ? (weather.current as { is_day?: unknown }).is_day : undefined;
  const Condition = weatherIcon(code, dayRaw !== 0);
  const sunrise = snapshot?.sunrise?.slice(11, 16) ?? '—';
  const sunset = snapshot?.sunset?.slice(11, 16) ?? '—';

  async function addWidget() {
    if (!weather || !snapshot || busy) return;
    setNotice('none');
    setBusy(true);
    const placedBefore = await widgetHasPlaced();
    if (!(await widgetPinSupported())) {
      setNotice('manual');
      setBusy(false);
      return;
    }
    const callback = classifyPinResult(await requestWidgetPin());
    const placedNow = await widgetHasPlaced();
    const outcome = classifyPinReturn({ callback, placedBefore, placedNow });
    if (outcome === 'installed') {
      writeWidgetIntroFlag('added');
      syncWidgetSnapshot(snapshot);
      onClose();
      return;
    }
    if (outcome === 'wait') return;
    setNotice(outcome === 'manual' ? 'manual' : 'retry');
    setBusy(false);
  }

  function notNow() {
    if (readWidgetIntroFlag() == null) writeWidgetIntroFlag('dismissed');
    onClose();
  }

  return (
    <div className="widget-intro-layer" role="dialog" aria-modal="true" aria-labelledby="widget-intro-title" data-testid="widget-intro">
      <div className="widget-intro-card">
        <h2 id="widget-intro-title">{t('widgetIntro.title')}</h2>
        <p>{t('widgetIntro.body')}</p>
        <div className="wglance" data-testid="widget-intro-preview">
          <div className="wglance-head">
            <img src="/daymark-logo.png" alt="" width={28} height={28} />
            <div className="wglance-fresh">
              <span className="wglance-dot" aria-hidden="true" />
              <span>{t('widgetIntro.updated')}</span>
              <span className="wglance-chip">{t('widgetIntro.justNow')}</span>
            </div>
          </div>
          <div className="wglance-body">
            <div className="wglance-hero">
              <Condition size={36} aria-hidden="true" />
              <div className="wglance-temp">{temperature}</div>
              <div className="wglance-place"><MapPin size={14} aria-hidden="true" /> {placeLabel}</div>
            </div>
            <div className="wglance-metrics">
              <div><Leaf size={16} aria-hidden="true" /><span>{t('widgetIntro.metricAir')} {aqiValue == null ? '—' : `${Math.round(aqiValue)} ·`}</span>{aqiValue == null ? null : <em className={`wglance-pill ${aqi.className}`}>{aqi.label}</em>}</div>
              <div><Sun size={16} aria-hidden="true" /><span>{t('widgetIntro.metricUv')} {uvIndex == null ? '—' : `${uvValue(uvIndex, locale)} · ${uv.label}`}</span></div>
              <div><Droplets size={16} aria-hidden="true" /><span>{t('widgetIntro.metricDew')} {dew}</span></div>
              <div><Sunrise size={16} aria-hidden="true" /><span>{sunrise}</span></div>
              <div><Sunset size={16} aria-hidden="true" /><span>{sunset}</span></div>
            </div>
          </div>
          {snapshot && snapshot.hourly.length > 0 && (
            <div className="wglance-hours">
              {snapshot.hourly.map((hour) => {
                const Icon = weatherIcon(hour.weatherCode ?? 0, true);
                return (
                  <div key={`${hour.time ?? 'hour'}-${hour.now ? 'now' : 'later'}`}>
                    <span>{hour.now ? t('common.now') : (hour.time?.slice(11, 16) ?? '—')}</span>
                    <Icon size={16} aria-hidden="true" />
                    <strong>{glanceTemperature(hour.temperatureC, unit, locale, false)}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {notice === 'manual' && <p role="status" data-testid="widget-intro-manual">{t('widgetIntro.unsupported')} {t('widgetIntro.manual')}</p>}
        {notice === 'retry' && <p role="status" data-testid="widget-intro-retry">{t('widgetIntro.notAdded')}</p>}
        <div className="widget-intro-actions">
          <button type="button" className="widget-intro-primary" onClick={() => { void addWidget(); }} disabled={!weather || busy} data-testid="widget-intro-add">{t('widgetIntro.add')}</button>
          <button type="button" className="widget-intro-secondary" onClick={notNow} data-testid="widget-intro-dismiss">{t('widgetIntro.notNow')}</button>
        </div>
      </div>
    </div>
  );
}
