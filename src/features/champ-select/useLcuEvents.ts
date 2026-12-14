import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppLocale,
  BuildInjected,
  ChampionBuild,
  ChampSelectedPayload,
  FlashKeyPreference,
  SummonerInfo,
} from "../../types";
import { lcuIpc } from "../../services/ipc";
import { translate } from "../../i18n";
import { computeOrderedSpells } from "../../utils/spells";
import { isArenaBuildContext } from "../../components/ui/queueContext";
import {
  fetchFilteredChampSelectBuild,
  injectItemBuildAction,
  injectRunePageAction,
  injectSpellPairAction,
  selectLobbyPreselectSlotAction,
} from "./lcuBuildActions";
import { isInGamePhase, isSpellsLockedPhase, subscribeToLcuEvents } from "./lcuEventListeners";

export { isInGamePhase, isSpellsLockedPhase };

export interface UseLcuEventsOptions {
  onChampionPulled?: () => void;
  onMatchEnded?: () => void;
  locale?: AppLocale;
  localeReady?: boolean;
}

export function useLcuEvents(
  flashKey: FlashKeyPreference,
  options?: UseLcuEventsOptions
) {
  const activeLocale: AppLocale = options?.locale ?? "pt_BR";
  const localeReady = options?.localeReady ?? true;
  const [summoner, setSummoner] = useState<SummonerInfo | null>(null);
  const [lcuInitialChecked, setLcuInitialChecked] = useState<boolean>(false);
  const [champSelect, setChampSelect] = useState<ChampSelectedPayload | null>(null);
  const [build, setBuild] = useState<ChampionBuild | null>(null);
  const [gameflowPhase, setGameflowPhase] = useState<string>("");
  const [spellsInverted, setSpellsInverted] = useState(false);
  const [selectedSpellPairIndex, setSelectedSpellPairIndex] = useState<number>(0);
  const [selectedRunePageIndex, setSelectedRunePageIndex] = useState<number>(0);
  const [selectedBuildIndex, setSelectedBuildIndex] = useState<number>(0);
  const [injectionReportsByChamp, setInjectionReportsByChamp] = useState<Record<string, BuildInjected>>({});
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeChampIdRef = useRef<number | null>(null);
  const buildRef = useRef<ChampionBuild | null>(null);
  const champSelectRef = useRef<ChampSelectedPayload | null>(null);
  const latestFetchSeqRef = useRef(0);
  const activeLoadingSeqRef = useRef(0);
  const lobbySlotSeqRef = useRef(0);
  const expectedLobbySlotRef = useRef<number | null>(null);
  const prevSyncedChampRef = useRef<number | null>(null);
  const gameflowPhaseRef = useRef<string>("");
  const hasAutoNavigatedRef = useRef<boolean>(false);
  const onChampionPulledRef = useRef(options?.onChampionPulled);
  const onMatchEndedRef = useRef(options?.onMatchEnded);
  const activeLocaleRef = useRef<AppLocale>(activeLocale);
  const prevLocaleRef = useRef<AppLocale | null>(localeReady ? activeLocale : null);

  const resetSelections = useCallback(() => {
    setSelectedSpellPairIndex(0); setSelectedRunePageIndex(0); setSelectedBuildIndex(0);
  }, []);

  useEffect(() => {
    onChampionPulledRef.current = options?.onChampionPulled;
    onMatchEndedRef.current = options?.onMatchEnded;
    activeLocaleRef.current = activeLocale;
  }, [options?.onChampionPulled, options?.onMatchEnded, activeLocale]);

  useEffect(() => { buildRef.current = build; }, [build]);
  useEffect(() => { champSelectRef.current = champSelect; }, [champSelect]);

  useEffect(() => {
    const displayedId = champSelect?.champion_id ?? build?.champion_id ?? null;
    if (prevSyncedChampRef.current !== displayedId) {
      prevSyncedChampRef.current = displayedId;
      lcuIpc.syncDisplayedChampion(displayedId).catch(() => {});
    }
  }, [champSelect?.champion_id, build?.champion_id]);

  const handleFilterChange = useCallback(async (
    filterType: "position" | "tier" | "region" | "patch",
    value: string
  ) => {
      const currentBuild = buildRef.current;
      if (!currentBuild) return;
      const currentChampSelect = champSelectRef.current;
      if (isArenaBuildContext(currentBuild, currentChampSelect) && filterType !== "patch") {
        return;
      }
      const fetchSeq = ++latestFetchSeqRef.current;
      const loadingSeq = ++activeLoadingSeqRef.current;
      resetSelections();
      setLoading(true);
      setErrorMsg(null);
      try {
        const updatedBuild = await fetchFilteredChampSelectBuild(
          currentBuild,
          currentChampSelect,
          filterType,
          value
        );
        if (updatedBuild && latestFetchSeqRef.current === fetchSeq) {
          buildRef.current = updatedBuild;
          setBuild(updatedBuild);
        }
      } catch (err: unknown) {
        console.error("Failed to update build filters:", err);
        if (latestFetchSeqRef.current === fetchSeq || activeLoadingSeqRef.current === loadingSeq) {
          setErrorMsg(
            typeof err === "string"
              ? err
              : translate(activeLocaleRef.current, "idle.fetchFilterError")
          );
        }
      } finally {
        if (activeLoadingSeqRef.current === loadingSeq) {
          activeLoadingSeqRef.current += 1;
          setLoading(false);
        }
      }
    },
    [resetSelections]
  );

  useEffect(() => {
    if (!localeReady) return;
    if (prevLocaleRef.current === null) {
      prevLocaleRef.current = activeLocale;
      return;
    }
    if (prevLocaleRef.current === activeLocale) return;
    prevLocaleRef.current = activeLocale;
    const currentBuild = buildRef.current;
    if (!currentBuild) return;
    const fetchSeq = ++latestFetchSeqRef.current;
    fetchFilteredChampSelectBuild(currentBuild, champSelectRef.current)
      .then((updatedBuild) => {
        if (updatedBuild && latestFetchSeqRef.current === fetchSeq) {
          buildRef.current = updatedBuild;
          setBuild(updatedBuild);
        }
      })
      .catch(() => {});
  }, [activeLocale, localeReady]);

  useEffect(() => {
    let active = true;
    const subscription = subscribeToLcuEvents({
      activeChampIdRef, champSelectRef, buildRef, latestFetchSeqRef, activeLoadingSeqRef,
      lobbySlotSeqRef, expectedLobbySlotRef, hasAutoNavigatedRef, gameflowPhaseRef,
      onChampionPulledRef, onMatchEndedRef, setSummoner, setChampSelect, setBuild,
      setGameflowPhase, setSpellsInverted, setSelectedSpellPairIndex,
      setSelectedRunePageIndex, setSelectedBuildIndex, setInjectionReportsByChamp, setLoading, setErrorMsg,
    });

    const bootstrapLcu = async () => {
      try {
        const summonerPromise = lcuIpc.getSummonerStatus().catch(() => null);
        await subscription.ready;
        if (!active) return;

        const seqBeforeSnapshot = subscription.captureEventSeq();
        const [summonerData, snapshot] = await Promise.all([
          summonerPromise,
          lcuIpc.getActiveChampSelectSnapshot().catch(() => null),
        ]);
        if (!active) return;

        if (summonerData) setSummoner(summonerData);
        await subscription.hydrateSnapshot(snapshot, seqBeforeSnapshot, () => active);
      } finally {
        if (active) setLcuInitialChecked(true);
      }
    };

    void bootstrapLcu();
    return () => { active = false; subscription.unlisten(); };
  }, []);

  const isArena = isArenaBuildContext(build, champSelect);

  const orderedSpells = useMemo(
    () => (isArena ? [] : computeOrderedSpells(build?.spells, selectedSpellPairIndex, build?.spell_options, flashKey, spellsInverted)),
    [isArena, build?.spells, selectedSpellPairIndex, build?.spell_options, flashKey, spellsInverted]
  );

  const injectionReport = useMemo(() => {
    if (build?.champion_name) return injectionReportsByChamp[build.champion_name] ?? null;
    if (!champSelect) return null;
    const reports = Object.values(injectionReportsByChamp);
    return reports.length > 0 ? reports[reports.length - 1] : null;
  }, [build?.champion_name, champSelect, injectionReportsByChamp]);

  const handleSelectSpellPair = useCallback(async (pairIndex: number) => {
    if (isArena || build?.supports_spells === false || isSpellsLockedPhase(gameflowPhaseRef.current, champSelectRef.current?.is_lobby_preselect)) return;
    if (!build?.spell_options || pairIndex < 0 || pairIndex >= build.spell_options.length) return;
    setSelectedSpellPairIndex(pairIndex);
    await injectSpellPairAction(build, pairIndex, flashKey, spellsInverted);
  }, [isArena, build, flashKey, spellsInverted]);

  const handleSelectRunePage = useCallback(async (pageIndex: number) => {
    if (isArena || build?.supports_runes === false || !build?.rune_pages || pageIndex >= build.rune_pages.length) return;
    setSelectedRunePageIndex(pageIndex);
    await injectRunePageAction(build, pageIndex);
  }, [isArena, build]);

  const handleSelectBuild = useCallback(async (index: number) => {
    if (!build?.build_options || index >= build.build_options.length) return;
    setSelectedBuildIndex(index);
    await injectItemBuildAction(build, champSelect, index);
  }, [build, champSelect]);

  const handleSelectLobbySlot = useCallback(async (slotIndex: number) => {
    const slotSeq = ++lobbySlotSeqRef.current;
    expectedLobbySlotRef.current = slotIndex;
    latestFetchSeqRef.current += 1;
    activeLoadingSeqRef.current += 1;
    setLoading(false);
    setErrorMsg(null);
    const snap = await selectLobbyPreselectSlotAction(slotIndex).catch(() => null);
    if (lobbySlotSeqRef.current !== slotSeq) return;
    expectedLobbySlotRef.current = null;
    if (!snap?.champ_selected) return;
    if (champSelectRef.current !== null && !champSelectRef.current.is_lobby_preselect) return;
    const next = snap.champ_selected;
    const changed = (activeChampIdRef.current ?? buildRef.current?.champion_id ?? null) !== next.champion_id;
    activeChampIdRef.current = next.champion_id;
    champSelectRef.current = next;
    setChampSelect(next);
    if (changed) { setSpellsInverted(false); resetSelections(); setInjectionReportsByChamp({}); }
    if (snap.build && snap.build.champion_id === next.champion_id) {
      latestFetchSeqRef.current += 1;
      buildRef.current = snap.build;
      setBuild(snap.build);
    }
  }, [resetSelections]);

  return {
    summoner, lcuInitialChecked, champSelect, build, gameflowPhase, spellsInverted, setSpellsInverted,
    selectedSpellPairIndex, selectedRunePageIndex, selectedBuildIndex, injectionReport, loading, errorMsg, orderedSpells,
    handleFilterChange, handleSelectSpellPair, handleSelectRunePage, handleSelectBuild, handleSelectLobbySlot,
  };
}
