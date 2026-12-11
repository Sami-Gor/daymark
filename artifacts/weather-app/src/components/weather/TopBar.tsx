import { LocateFixed } from 'lucide-react';
import { LOCALES, isLocale, type Locale } from '@/lib/i18n';
import type { Unit } from '@/lib/weather';
import { useLocale } from '@/hooks/use-locale';

export function TopBar({ unit, onUnitChange, onFindMe, isLocating, isRefreshing, onAddWidget }: {
  unit: Unit;
  onUnitChange: (unit: Unit) => void;
  onFindMe: () => void;
  isLocating: boolean;
  isRefreshing: boolean;
  onAddWidget?: () => void;
}) {
  const { locale, setLocale, t } = useLocale();
  const localeLabel = (value: Locale) => t(value === 'en' ? 'topbar.english' : value === 'fr' ? 'topbar.french' : 'topbar.spanish');
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark"><img src="/daymark-logo.png" alt="" width={38} height={38} /></div>
        <div><div className="brand-name">daymark</div><div className="brand-note">{t('brand.note')}</div></div>
      </div>
      <div className="top-actions">
        {isRefreshing && <span className="refresh-indicator" role="status" aria-live="polite" data-testid="refresh-indicator">{t('loading.updating')}</span>}
        <label className="locale-select-wrap">
          <span className="sr-only">{t('topbar.language')}</span>
          <select
            className="locale-select"
            value={locale}
            onChange={(event) => {
              if (isLocale(event.target.value)) setLocale(event.target.value);
            }}
            aria-label={t('topbar.language')}
            data-testid="select-language"
          >
            {LOCALES.map((value) => (
              <option key={value} value={value}>{localeLabel(value)}</option>
            ))}
          </select>
        </label>
        <div className="unit-switch">
          <button className={`unit-button${unit === 'celsius' ? ' active' : ''}`} onClick={() => onUnitChange('celsius')} aria-label={t('topbar.unitCelsius')} aria-pressed={unit === 'celsius'} data-testid="button-unit-celsius">°C</button>
          <button className={`unit-button${unit === 'fahrenheit' ? ' active' : ''}`} onClick={() => onUnitChange('fahrenheit')} aria-label={t('topbar.unitFahrenheit')} aria-pressed={unit === 'fahrenheit'} data-testid="button-unit-fahrenheit">°F</button>
        </div>
        {onAddWidget && (
          <button type="button" className="widget-add-button" onClick={onAddWidget} data-testid="button-add-widget">{t('widgetIntro.topBar')}</button>
        )}
        <button className="icon-button" onClick={onFindMe} aria-label={t('topbar.useLocation')} title={t('topbar.useLocation')} data-testid="button-use-location">
          <LocateFixed size={17} className={isLocating ? 'animate-pulse' : ''} />
        </button>
      </div>
    </header>
  );
}
