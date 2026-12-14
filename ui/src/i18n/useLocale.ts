/** Locale context and hooks (the provider component lives in LocaleProvider.tsx). */
import { createContext, useContext } from 'react';
import { dictFor, getLocale, setLocaleGlobal, type Locale, type UiCopy, localeDirection, localeToBcp47 } from './index';

export type LocaleContextValue = {
  locale: Locale;
  t: UiCopy;
  setLocale: (next: Locale) => void;
  dir: 'rtl' | 'ltr';
  bcp47: string;
};

export const LocaleContext = createContext<LocaleContextValue | null>(null);

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    const locale = getLocale();
    return {
      locale,
      t: dictFor(locale),
      setLocale: setLocaleGlobal,
      dir: localeDirection(locale),
      bcp47: localeToBcp47(locale),
    };
  }
  return ctx;
}

export function useT(): UiCopy {
  return useLocale().t;
}
