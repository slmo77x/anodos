import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, type TextStyle, type ViewStyle } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LocaleCode } from '@anodos/shared';
import { getTranslation } from '../i18n/translations';

const LOCALE_STORAGE_KEY = 'anodos:locale';
const cachedNumberFormatter = new Intl.NumberFormat('en-US');
const cachedDateFormatters = new Map<string, Intl.DateTimeFormat>();

function getCachedDateFormatter(locale: LocaleCode, timezone?: string): Intl.DateTimeFormat {
  const key = `${locale}::${timezone ?? ''}`;
  let fmt = cachedDateFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      ...(timezone ? { timeZone: timezone } : {}),
    });
    cachedDateFormatters.set(key, fmt);
  }
  return fmt;
}

interface I18nContextValue {
  locale: LocaleCode;
  isRTL: boolean;
  rtlRow: ViewStyle;
  /** Aligns text cleanly right-to-left in Arabic and left-to-right in English. */
  rtlText: TextStyle;
  setLocale: (next: LocaleCode) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  formatNumber: (value: number) => string;
  formatDate: (isoOrUnixSec: string | number, timezone?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  isRTL: false,
  rtlRow: { flexDirection: 'row' },
  rtlText: { textAlign: 'left', writingDirection: 'ltr' },
  setLocale: () => {},
  t: (k) => k,
  formatNumber: (n) => String(n),
  formatDate: (v) => String(v),
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>('en');
  const changed = React.useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(LOCALE_STORAGE_KEY)
      .then((saved) => {
        if (!changed.current && (saved === 'en' || saved === 'ar')) {
          setLocaleState(saved);
        }
      })
      .catch(() => {});
  }, []);

  const isRTL = locale === 'ar';
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.dir = isRTL ? 'rtl' : 'ltr';
      document.documentElement.lang = locale;
    }
  }, [isRTL, locale]);

  const setLocale = useCallback((next: LocaleCode) => {
    changed.current = true;
    setLocaleState(next);
    AsyncStorage.setItem(LOCALE_STORAGE_KEY, next).catch(() => {});
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => getTranslation(locale, key, params),
    [locale],
  );

  // Use clean Western-Arabic tabular numerals (0-9) consistently with cached Intl formatters
  const formatNumber = useCallback((value: number) => {
    try {
      return cachedNumberFormatter.format(value);
    } catch {
      return String(value);
    }
  }, []);

  const formatDate = useCallback(
    (isoOrUnixSec: string | number, timezone?: string) => {
      const date =
        typeof isoOrUnixSec === 'number'
          ? new Date(isoOrUnixSec > 1e11 ? isoOrUnixSec : isoOrUnixSec * 1000)
          : new Date(isoOrUnixSec);
      if (Number.isNaN(date.getTime())) return '';
      try {
        return getCachedDateFormatter(locale, timezone).format(date);
      } catch {
        return date.toISOString().slice(0, 10);
      }
    },
    [locale],
  );

  const rtlRow = useMemo<ViewStyle>(() => ({ flexDirection: 'row', direction: isRTL ? 'rtl' : 'ltr' }), [isRTL]);
  const rtlText = useMemo<TextStyle>(() => ({ direction: isRTL ? 'rtl' : 'ltr', textAlign: isRTL && Platform.OS !== 'android' ? 'right' : 'left', writingDirection: isRTL ? 'rtl' : 'ltr' }), [isRTL]);

  const value = useMemo(
    () => ({
      locale,
      isRTL,
      rtlRow,
      rtlText,
      setLocale,
      t,
      formatNumber,
      formatDate,
    }),
    [locale, isRTL, rtlRow, rtlText, setLocale, t, formatNumber, formatDate],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
