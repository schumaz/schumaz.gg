import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { registerLocaleDictionary, setDefaultFallbackLocale } from "./i18n";
import { en } from "./i18n/locales/en";
import { pt } from "./i18n/locales/pt";
import { resetMockAppSettings } from "./__tests__/appTestFixtures";

registerLocaleDictionary("pt_BR", pt);
registerLocaleDictionary("en_US", en);

beforeEach(() => {
  localStorage.clear();
  setDefaultFallbackLocale("pt_BR");
  resetMockAppSettings();
});
