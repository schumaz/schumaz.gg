import type { AppLocale, CoreTranslations, TranslationDictionary } from "./types";

type LocaleLoadedListener = (locale: AppLocale) => void;

export const LOADED_LOCALES: Partial<Record<AppLocale, TranslationDictionary>> = {};

const IN_FLIGHT_LOADS: Partial<Record<AppLocale, Promise<TranslationDictionary>>> = {};
const LOCALE_LISTENERS = new Set<LocaleLoadedListener>();

/**
 * Embedded startup micro-dictionary (~0.6 kB) covering `StartupLoadingScreen`
 * before the active locale chunk resolves, preventing any raw translation-key flash.
 */
export const STARTUP_MICRO_DICTIONARIES: Record<
  AppLocale,
  { startup: CoreTranslations["startup"] }
> = {
  pt_BR: {
    startup: {
      ariaLabel: "Carregando schumaz.gg",
      stages: {
        initializing: "Inicializando...",
        settings: "Carregando preferências...",
        cache: "Preparando cache local...",
        client: "Verificando cliente do LoL...",
        assets: "Carregando recursos da interface...",
        syncing: "Sincronizando dados...",
        ready: "Pronto",
      },
    },
  },
  en_US: {
    startup: {
      ariaLabel: "Loading schumaz.gg",
      stages: {
        initializing: "Initializing...",
        settings: "Loading preferences...",
        cache: "Preparing local cache...",
        client: "Checking LoL client...",
        assets: "Loading interface assets...",
        syncing: "Syncing data...",
        ready: "Ready",
      },
    },
  },
};

export function isLocaleLoaded(locale: AppLocale): boolean {
  return Boolean(LOADED_LOCALES[locale]);
}

export function subscribeLocaleLoaded(listener: LocaleLoadedListener): () => void {
  LOCALE_LISTENERS.add(listener);
  return () => {
    LOCALE_LISTENERS.delete(listener);
  };
}

export function registerLocaleDictionary(
  locale: AppLocale,
  dict: TranslationDictionary
): void {
  const changed = LOADED_LOCALES[locale] !== dict;
  LOADED_LOCALES[locale] = dict;
  if (changed) {
    for (const listener of LOCALE_LISTENERS) {
      listener(locale);
    }
  }
}

export function ensureLocaleLoaded(locale: AppLocale): Promise<TranslationDictionary> {
  const existing = LOADED_LOCALES[locale];
  if (existing) {
    return Promise.resolve(existing);
  }
  const inFlight = IN_FLIGHT_LOADS[locale];
  if (inFlight) {
    return inFlight;
  }

  const loader =
    locale === "pt_BR"
      ? import("./locales/pt").then((m) => m.pt)
      : import("./locales/en").then((m) => m.en);

  const promise = loader
    .then((dict) => {
      registerLocaleDictionary(locale, dict);
      return dict;
    })
    .finally(() => {
      delete IN_FLIGHT_LOADS[locale];
    });

  IN_FLIGHT_LOADS[locale] = promise;
  return promise;
}
