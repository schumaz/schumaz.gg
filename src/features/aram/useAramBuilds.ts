import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppLocale, AramChampionRank, ChampionBuild } from "../../types";
import { aramIpc } from "../../services/ipc";
import { computeOrderedSpells } from "../../utils/spells";
import { AramClassicBuildFilters, AramMayhemPanel, DEFAULT_ARAM_CLASSIC_FILTERS } from "./aramHelpers";
import {
  applyAramClassicDetailFilter, buildAramChampionCacheKey, normalizeAramChampionKey,
  resolveAramBuildErrorMessage, resolveAramPatchRefetchTarget, upsertMayhemBuildMap,
  type UseAramBuildsParams,
} from "./aramStorage";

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
  const mayhemBuildCacheRef = useRef<Record<string, ChampionBuild>>({});
  const mayhemBuildSeqRef = useRef(0);
  const staleClassicBuildRef = useRef(false);
  const prevLocaleRef = useRef<AppLocale>(locale);
  const activeViewRef = useRef(isActive && !showChooser);
  activeViewRef.current = isActive && !showChooser;
  const latestRef = useRef({ classicFilters, selectedClassicChampion, savedMode, mayhemPanel, selectedMayhemChampion });
  latestRef.current = { classicFilters, selectedClassicChampion, savedMode, mayhemPanel, selectedMayhemChampion };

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
        if (classicBuildSeqRef.current === seq) setClassicBuildError(resolveAramBuildErrorMessage(err, locale));
      } finally {
        if (classicBuildSeqRef.current === seq) setClassicBuildLoading(false);
      }
    },
    [locale]
  );

  const fetchMayhemBuild = useCallback(
    async (champion: AramChampionRank, force = false) => {
      const normalizedKey = normalizeAramChampionKey(champion.key);
      if (!normalizedKey) return;

      setMayhemBuildError(null);
      const cacheKey = buildAramChampionCacheKey(normalizedKey, locale);
      const cached = !force ? mayhemBuildCacheRef.current[cacheKey] : undefined;
      if (cached) {
        mayhemBuildSeqRef.current += 1;
        setMayhemBuildsByChampion((prev) => upsertMayhemBuildMap(prev, normalizedKey, cached));
        setMayhemBuildLoading(false);
        return;
      }

      const seq = ++mayhemBuildSeqRef.current;
      setMayhemBuildLoading(true);
      try {
        const build = await aramIpc.getAramChampionBuild(champion.id, "aram_mayhem", null, "global", null);
        if (mayhemBuildSeqRef.current === seq) {
          mayhemBuildCacheRef.current[cacheKey] = build;
          setMayhemBuildsByChampion((prev) => upsertMayhemBuildMap(prev, normalizedKey, build));
        }
      } catch (err: unknown) {
        if (mayhemBuildSeqRef.current === seq) setMayhemBuildError(resolveAramBuildErrorMessage(err, locale));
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
    const { selectedClassicChampion: classicChamp, classicFilters: filters } = latestRef.current;
    if (activeViewRef.current) {
      if (classicChamp) void fetchClassicBuild(classicChamp, filters);
    } else {
      staleClassicBuildRef.current = Boolean(classicChamp);
    }
  }, [locale, fetchClassicBuild]);

  useEffect(() => {
    if (!isActive || showChooser) return;
    if (savedMode === "aram" && staleClassicBuildRef.current && selectedClassicChampion) {
      staleClassicBuildRef.current = false;
      void fetchClassicBuild(selectedClassicChampion, latestRef.current.classicFilters);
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
    void fetchClassicBuild(champ, latestRef.current.classicFilters);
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
    staleClassicBuildRef.current = Boolean(latestRef.current.selectedClassicChampion);
    setClassicBuild(null);
    setClassicBuildError(null);
    setClassicBuildLoading(false);
    setMayhemBuildsByChampion({});
    setMayhemBuildError(null);
    setMayhemBuildLoading(false);
  }, []);

  const applyClassicFilters = useCallback((nextFilters: AramClassicBuildFilters) => {
    latestRef.current.classicFilters = nextFilters;
    setClassicFilters(nextFilters);
    resetClassicSelections();
  }, [resetClassicSelections]);

  const handleClassicDetailFilterChange = useCallback(
    (filterType: "position" | "tier" | "region" | "patch", value: string) => {
      const nextFilters = applyAramClassicDetailFilter(latestRef.current.classicFilters, filterType, value);
      if (!nextFilters) return;
      applyClassicFilters(nextFilters);
      if (latestRef.current.selectedClassicChampion) {
        void fetchClassicBuild(latestRef.current.selectedClassicChampion, nextFilters);
      }
    },
    [applyClassicFilters, fetchClassicBuild]
  );

  const retryClassicBuild = useCallback(() => {
    const { selectedClassicChampion: champ, classicFilters: filters } = latestRef.current;
    if (champ) void fetchClassicBuild(champ, filters);
  }, [fetchClassicBuild]);

  const retryMayhemBuild = useCallback(() => {
    if (latestRef.current.selectedMayhemChampion) void fetchMayhemBuild(latestRef.current.selectedMayhemChampion, true);
  }, [fetchMayhemBuild]);

  const handlePatchProtectionChange = useCallback(() => {
    const nextFilters: AramClassicBuildFilters = { ...latestRef.current.classicFilters, patch: null };
    applyClassicFilters(nextFilters);
    classicBuildSeqRef.current += 1;
    mayhemBuildSeqRef.current += 1;
    mayhemBuildCacheRef.current = {};
    setClassicBuildLoading(false);
    setMayhemBuildsByChampion({});
    setMayhemBuildLoading(false);
    setMayhemBuildIndex(0);
    setMayhemSpellPairIndex(0);
    const { savedMode: mode, mayhemPanel: panel, selectedClassicChampion: classicChamp, selectedMayhemChampion: mayhemChamp } =
      latestRef.current;
    const target = resolveAramPatchRefetchTarget(activeViewRef.current, mode, panel);
    if (target === "classic") {
      if (classicChamp) void fetchClassicBuild(classicChamp, nextFilters);
      return;
    }
    staleClassicBuildRef.current = Boolean(classicChamp);
    if (target === "mayhem" && mayhemChamp) void fetchMayhemBuild(mayhemChamp, true);
  }, [applyClassicFilters, fetchClassicBuild, fetchMayhemBuild]);

  const classicOrderedSpells = useMemo(
    () => computeOrderedSpells(classicBuild?.spells, classicSpellPairIndex, classicBuild?.spell_options, flashKey, false),
    [classicBuild?.spells, classicSpellPairIndex, classicBuild?.spell_options, flashKey]
  );

  const activeMayhemBuild = selectedMayhemChampion
    ? mayhemBuildsByChampion[normalizeAramChampionKey(selectedMayhemChampion.key)] ?? null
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
