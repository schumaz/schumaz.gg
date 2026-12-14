import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppLocale, AramChampionRank, AramMode, ChampionBuild, FlashKeyPreference } from "../../types";
import { aramIpc } from "../../services/ipc";
import { translate } from "../../i18n";
import { computeOrderedSpells } from "../../utils/spells";
import { AramClassicBuildFilters, AramMayhemPanel, DEFAULT_ARAM_CLASSIC_FILTERS } from "./aramHelpers";
import { buildAramChampionCacheKey } from "./aramStorage";

interface UseAramBuildsParams {
  isActive: boolean;
  savedMode: AramMode | null;
  showChooser: boolean;
  selectedMayhemChampion: AramChampionRank | null;
  flashKey: FlashKeyPreference;
  locale: AppLocale;
}

/**
 * Manages Classic ARAM read-only build detail state and lazy-fetched ARAM Mayhem build previews.
 */
export function useAramBuilds({
  isActive, savedMode, showChooser, selectedMayhemChampion, flashKey, locale,
}: UseAramBuildsParams) {
  const [selectedClassicChampion, setSelectedClassicChampion] = useState<AramChampionRank | null>(null);
  const [classicFilters, setClassicFilters] = useState<AramClassicBuildFilters>(DEFAULT_ARAM_CLASSIC_FILTERS);
  const [classicBuild, setClassicBuild] = useState<ChampionBuild | null>(null);
  const [classicBuildLoading, setClassicBuildLoading] = useState(false);
  const [classicBuildError, setClassicBuildError] = useState<string | null>(null);
  const [classicRunePageIndex, setClassicRunePageIndex] = useState(0);
  const [classicSpellPairIndex, setClassicSpellPairIndex] = useState(0);
  const [classicBuildIndex, setClassicBuildIndex] = useState(0);

  const [mayhemPanel, setMayhemPanel] = useState<AramMayhemPanel>("augments");
  const [mayhemBuildsByChampion, setMayhemBuildsByChampion] = useState<Record<string, ChampionBuild>>({});
  const [mayhemBuildLoading, setMayhemBuildLoading] = useState(false);
  const [mayhemBuildError, setMayhemBuildError] = useState<string | null>(null);
  const [mayhemSpellPairIndex, setMayhemSpellPairIndex] = useState(0);
  const [mayhemBuildIndex, setMayhemBuildIndex] = useState(0);

  const classicBuildSeqRef = useRef(0);
  const classicFiltersRef = useRef<AramClassicBuildFilters>(classicFilters);
  classicFiltersRef.current = classicFilters;
  const selectedClassicChampionRef = useRef<AramChampionRank | null>(selectedClassicChampion);
  selectedClassicChampionRef.current = selectedClassicChampion;

  const mayhemBuildCacheRef = useRef<Record<string, ChampionBuild>>({});
  const mayhemBuildSeqRef = useRef(0);
  const staleClassicBuildRef = useRef(false);
  const activeViewRef = useRef(isActive && !showChooser);
  activeViewRef.current = isActive && !showChooser;
  const mayhemPanelRef = useRef<AramMayhemPanel>(mayhemPanel);
  mayhemPanelRef.current = mayhemPanel;
  const selectedMayhemChampionRef = useRef<AramChampionRank | null>(selectedMayhemChampion);
  selectedMayhemChampionRef.current = selectedMayhemChampion;
  const prevLocaleRef = useRef<AppLocale>(locale);

  const fetchClassicBuild = useCallback(
    async (champion: AramChampionRank, targetFilters: AramClassicBuildFilters) => {
      staleClassicBuildRef.current = false;
      const seq = ++classicBuildSeqRef.current;
      setClassicBuildLoading(true);
      setClassicBuildError(null);
      try {
        const build = await aramIpc.getAramChampionBuild(
          champion.id, "aram", targetFilters.tier, targetFilters.region, targetFilters.patch
        );
        if (classicBuildSeqRef.current === seq) setClassicBuild(build);
      } catch (err: unknown) {
        if (classicBuildSeqRef.current === seq) {
          setClassicBuildError(typeof err === "string" ? err : translate(locale, "aram.fetchBuildError"));
        }
      } finally {
        if (classicBuildSeqRef.current === seq) setClassicBuildLoading(false);
      }
    },
    [locale]
  );

  const fetchMayhemBuild = useCallback(
    async (champion: AramChampionRank, force = false) => {
      const normalizedKey = champion.key.trim().toLowerCase();
      if (!normalizedKey) return;

      setMayhemBuildError(null);
      const cacheKey = buildAramChampionCacheKey(normalizedKey, locale);
      const cached = !force ? mayhemBuildCacheRef.current[cacheKey] : undefined;
      if (cached) {
        mayhemBuildSeqRef.current += 1;
        setMayhemBuildsByChampion((prev) =>
          prev[normalizedKey] === cached ? prev : { ...prev, [normalizedKey]: cached }
        );
        setMayhemBuildLoading(false);
        return;
      }

      const seq = ++mayhemBuildSeqRef.current;
      setMayhemBuildLoading(true);
      try {
        const build = await aramIpc.getAramChampionBuild(champion.id, "aram_mayhem", null, "global", null);
        if (mayhemBuildSeqRef.current === seq) {
          mayhemBuildCacheRef.current[cacheKey] = build;
          setMayhemBuildsByChampion((prev) => ({ ...prev, [normalizedKey]: build }));
        }
      } catch (err: unknown) {
        if (mayhemBuildSeqRef.current === seq) {
          setMayhemBuildError(typeof err === "string" ? err : translate(locale, "aram.fetchBuildError"));
        }
      } finally {
        if (mayhemBuildSeqRef.current === seq) setMayhemBuildLoading(false);
      }
    },
    [locale]
  );

  useEffect(() => {
    setMayhemBuildIndex(0);
    setMayhemSpellPairIndex(0);
  }, [selectedMayhemChampion?.key]);

  useEffect(() => {
    if (prevLocaleRef.current === locale) return;
    prevLocaleRef.current = locale;
    classicBuildSeqRef.current += 1;
    mayhemBuildSeqRef.current += 1;
    setClassicBuildLoading(false);
    setMayhemBuildsByChampion({});
    setMayhemBuildError(null);
    setMayhemBuildLoading(false);
    if (activeViewRef.current) {
      if (selectedClassicChampionRef.current) void fetchClassicBuild(selectedClassicChampionRef.current, classicFiltersRef.current);
    } else {
      staleClassicBuildRef.current = Boolean(selectedClassicChampionRef.current);
    }
  }, [locale, fetchClassicBuild]);

  useEffect(() => {
    if (!isActive || showChooser) return;
    if (savedMode === "aram" && staleClassicBuildRef.current && selectedClassicChampion) {
      staleClassicBuildRef.current = false;
      void fetchClassicBuild(selectedClassicChampion, classicFiltersRef.current);
    } else if (savedMode === "aram_mayhem" && mayhemPanel === "build" && selectedMayhemChampion) {
      void fetchMayhemBuild(selectedMayhemChampion);
    }
  }, [isActive, showChooser, savedMode, mayhemPanel, selectedMayhemChampion, selectedClassicChampion, fetchClassicBuild, fetchMayhemBuild]);

  const resetClassicSelections = useCallback(() => {
    setClassicRunePageIndex(0);
    setClassicSpellPairIndex(0);
    setClassicBuildIndex(0);
  }, []);

  const selectClassicChampion = useCallback((champ: AramChampionRank) => {
    setSelectedClassicChampion(champ);
    setClassicBuild(null);
    setClassicBuildError(null);
    resetClassicSelections();
    void fetchClassicBuild(champ, classicFiltersRef.current);
  }, [fetchClassicBuild, resetClassicSelections]);

  const clearSelectedClassicChampion = useCallback(() => {
    classicBuildSeqRef.current += 1;
    staleClassicBuildRef.current = false;
    setSelectedClassicChampion(null);
    setClassicBuild(null);
    setClassicBuildError(null);
    setClassicBuildLoading(false);
  }, []);

  const invalidateBuildsCache = useCallback(() => {
    mayhemBuildCacheRef.current = {};
    classicBuildSeqRef.current += 1;
    mayhemBuildSeqRef.current += 1;
    staleClassicBuildRef.current = Boolean(selectedClassicChampionRef.current);
    setClassicBuild(null);
    setClassicBuildError(null);
    setClassicBuildLoading(false);
    setMayhemBuildsByChampion({});
    setMayhemBuildError(null);
    setMayhemBuildLoading(false);
  }, []);

  const applyClassicFilters = useCallback((nextFilters: AramClassicBuildFilters) => {
    classicFiltersRef.current = nextFilters;
    setClassicFilters(nextFilters);
    resetClassicSelections();
  }, [resetClassicSelections]);

  const handleClassicDetailFilterChange = useCallback(
    (filterType: "position" | "tier" | "region" | "patch", value: string) => {
      if (filterType === "position") return;
      const trimmed = value.trim();
      const prev = classicFiltersRef.current;
      const nextFilters: AramClassicBuildFilters =
        filterType === "tier" ? { ...prev, tier: trimmed || null }
          : filterType === "region" ? { ...prev, region: trimmed || "global" }
          : { ...prev, patch: trimmed || null };
      applyClassicFilters(nextFilters);
      if (selectedClassicChampionRef.current) void fetchClassicBuild(selectedClassicChampionRef.current, nextFilters);
    },
    [applyClassicFilters, fetchClassicBuild]
  );

  const retryClassicBuild = useCallback(() => {
    if (selectedClassicChampionRef.current) void fetchClassicBuild(selectedClassicChampionRef.current, classicFiltersRef.current);
  }, [fetchClassicBuild]);

  const retryMayhemBuild = useCallback(() => {
    if (selectedMayhemChampionRef.current) void fetchMayhemBuild(selectedMayhemChampionRef.current, true);
  }, [fetchMayhemBuild]);

  const handlePatchProtectionChange = useCallback(() => {
    const nextFilters: AramClassicBuildFilters = { ...classicFiltersRef.current, patch: null };
    applyClassicFilters(nextFilters);
    mayhemBuildCacheRef.current = {};
    setMayhemBuildsByChampion({});
    setMayhemBuildIndex(0);
    setMayhemSpellPairIndex(0);
    if (isActive) {
      if (selectedClassicChampionRef.current) void fetchClassicBuild(selectedClassicChampionRef.current, nextFilters);
      if (mayhemPanelRef.current === "build" && selectedMayhemChampionRef.current) void fetchMayhemBuild(selectedMayhemChampionRef.current, true);
    } else {
      staleClassicBuildRef.current = Boolean(selectedClassicChampionRef.current);
    }
  }, [isActive, applyClassicFilters, fetchClassicBuild, fetchMayhemBuild]);

  const classicOrderedSpells = useMemo(
    () => computeOrderedSpells(classicBuild?.spells, classicSpellPairIndex, classicBuild?.spell_options, flashKey, false),
    [classicBuild?.spells, classicSpellPairIndex, classicBuild?.spell_options, flashKey]
  );

  const activeMayhemBuild = selectedMayhemChampion
    ? mayhemBuildsByChampion[selectedMayhemChampion.key.trim().toLowerCase()] ?? null
    : null;

  const mayhemOrderedSpells = useMemo(
    () => computeOrderedSpells(activeMayhemBuild?.spells, mayhemSpellPairIndex, activeMayhemBuild?.spell_options, flashKey, false),
    [activeMayhemBuild?.spells, mayhemSpellPairIndex, activeMayhemBuild?.spell_options, flashKey]
  );

  return {
    selectedClassicChampion, classicBuild, classicBuildLoading, classicBuildError,
    classicRunePageIndex, classicSpellPairIndex, classicBuildIndex, classicOrderedSpells,
    setClassicRunePageIndex, setClassicSpellPairIndex, setClassicBuildIndex, selectClassicChampion,
    clearSelectedClassicChampion, handleClassicDetailFilterChange, retryClassicBuild,
    mayhemPanel, setMayhemPanel, mayhemBuildsByChampion, mayhemBuildLoading,
    mayhemBuildError, mayhemSpellPairIndex, mayhemBuildIndex, mayhemOrderedSpells,
    setMayhemSpellPairIndex, setMayhemBuildIndex,
    retryMayhemBuild, handlePatchProtectionChange, invalidateBuildsCache,
  };
}
