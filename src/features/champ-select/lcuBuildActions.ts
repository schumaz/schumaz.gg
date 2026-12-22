import {
  ActiveChampSelectSnapshot,
  ChampionBuild,
  ChampSelectedPayload,
  FlashKeyPreference,
} from "../../types";
import type { LcuListenersContext } from "./lcuEventListeners";
import {
  beginActiveLoading,
  cancelActiveLoadingState,
  finishActiveLoading,
} from "./lcuSnapshotHydration";
import { buildIpc, injectorIpc, lcuIpc } from "../../services/ipc";
import { computeOrderedSpells } from "../../utils/spells";
import {
  isAramBuildContextMode,
  isArenaBuildContext,
  isArenaQueueId,
  QUEUE_ID_ARENA,
} from "../../components/ui/queueContext";

export function isInGamePhase(phase: string): boolean {
  return phase === "GameStart" || phase === "InProgress" || phase === "Reconnect";
}

export function isSpellsLockedPhase(phase: string, isLobbyPreselect?: boolean): boolean {
  return (
    isInGamePhase(phase) ||
    (Boolean(isLobbyPreselect) && (phase === "Matchmaking" || phase === "ReadyCheck"))
  );
}

export function resolveChampSelectBuildContext(
  champSelect: ChampSelectedPayload | null,
  currentBuild: ChampionBuild
): { champId: number; qId: number; isAram: boolean; isArena: boolean } {
  const champId = champSelect?.champion_id || currentBuild.champion_id;
  const isArena = isArenaBuildContext(currentBuild, champSelect);
  const isAram = isAramBuildContextMode(currentBuild, champSelect);
  const qId =
    champSelect?.queue_id ||
    (isArena ? QUEUE_ID_ARENA : currentBuild.supports_runes === false ? 2400 : 420);
  return { champId, qId, isAram, isArena };
}

export async function fetchFilteredChampSelectBuild(
  currentBuild: ChampionBuild,
  champSelect: ChampSelectedPayload | null,
  filterType?: "position" | "tier" | "region" | "patch",
  value?: string
): Promise<ChampionBuild> {
  const { champId, qId, isAram, isArena } = resolveChampSelectBuildContext(
    champSelect,
    currentBuild
  );
  const patchArg =
    filterType === "patch" && value !== undefined
      ? value.trim() || null
      : currentBuild.patch_fallback_applied
      ? null
      : currentBuild.active_patch || null;

  if (isArena) {
    return buildIpc.updateBuildFilters(champId, qId, null, null, null, patchArg);
  }

  return buildIpc.updateBuildFilters(
    champId,
    qId,
    isAram
      ? null
      : filterType === "position" && value !== undefined
      ? value
      : currentBuild.active_position || null,
    filterType === "tier" && value !== undefined ? value : currentBuild.active_tier || null,
    filterType === "region" && value !== undefined ? value : currentBuild.active_region || null,
    patchArg
  );
}

export async function fetchRecommendedPayloadBuild(
  payload: ChampSelectedPayload
): Promise<ChampionBuild> {
  const qId = payload.queue_id || 420;
  if (payload.is_lobby_preselect) {
    return buildIpc.getRecommendedBuildForChampion(payload.champion_id, qId);
  }
  const isArena = payload.queue_mode === "Arena" || isArenaQueueId(qId);
  const isAram =
    payload.queue_mode === "Aram" ||
    payload.queue_mode === "AramMayhem" ||
    qId === 450 ||
    qId === 2400;

  return !isAram && !isArena && payload.assigned_position
    ? buildIpc.updateBuildFilters(
        payload.champion_id,
        qId,
        payload.assigned_position,
        null,
        null,
        null
      )
    : buildIpc.getRecommendedBuildForChampion(payload.champion_id, qId);
}

export type LobbySlotSelectionDeps = Pick<
  LcuListenersContext,
  | "lobbySlotSeqRef"
  | "expectedLobbySlotRef"
  | "latestFetchSeqRef"
  | "activeLoadingSeqRef"
  | "activeChampIdRef"
  | "champSelectRef"
  | "buildRef"
  | "setLoading"
  | "setErrorMsg"
  | "setChampSelect"
  | "setBuild"
  | "setSpellsInverted"
  | "setInjectionReportsByChamp"
> & { resetSelections: () => void };

export async function selectLobbySlotWithFallback(
  slotIndex: number,
  deps: LobbySlotSelectionDeps
): Promise<void> {
  const slotSeq = ++deps.lobbySlotSeqRef.current;
  deps.expectedLobbySlotRef.current = slotIndex;
  deps.latestFetchSeqRef.current += 1;
  let loadingSeq = beginActiveLoading(deps.activeLoadingSeqRef, deps.setLoading);
  deps.setErrorMsg(null);
  try {
    const snap = await selectLobbyPreselectSlotAction(slotIndex).catch(() => null);
    if (deps.lobbySlotSeqRef.current !== slotSeq) return;
    deps.expectedLobbySlotRef.current = null;
    if (!snap?.champ_selected) return;
    if (deps.champSelectRef.current !== null && !deps.champSelectRef.current.is_lobby_preselect) {
      return;
    }
    const next = snap.champ_selected;
    const changed =
      (deps.activeChampIdRef.current ?? deps.buildRef.current?.champion_id ?? null) !==
      next.champion_id;
    deps.activeChampIdRef.current = next.champion_id;
    deps.champSelectRef.current = next;
    deps.setChampSelect(next);
    if (changed) {
      deps.setSpellsInverted(false);
      deps.resetSelections();
      deps.setInjectionReportsByChamp({});
    }
    if (snap.build && snap.build.champion_id === next.champion_id) {
      deps.latestFetchSeqRef.current += 1;
      cancelActiveLoadingState(deps.activeLoadingSeqRef, deps.setLoading);
      deps.buildRef.current = snap.build;
      deps.setBuild(snap.build);
      return;
    }
    if (deps.buildRef.current?.champion_id === next.champion_id) {
      cancelActiveLoadingState(deps.activeLoadingSeqRef, deps.setLoading);
      return;
    }
    const fetchSeq = ++deps.latestFetchSeqRef.current;
    loadingSeq = beginActiveLoading(deps.activeLoadingSeqRef, deps.setLoading);
    const recommended = await fetchRecommendedPayloadBuild(next).catch(() => null);
    if (
      recommended &&
      deps.latestFetchSeqRef.current === fetchSeq &&
      deps.activeChampIdRef.current === next.champion_id
    ) {
      deps.buildRef.current = recommended;
      deps.setBuild(recommended);
    }
  } finally {
    finishActiveLoading(deps.activeLoadingSeqRef, deps.setLoading, loadingSeq);
  }
}

export async function selectLobbyPreselectSlotAction(
  slotIndex: number
): Promise<ActiveChampSelectSnapshot | null> {
  return lcuIpc.selectLobbyPreselectSlot(slotIndex);
}

export async function injectSpellPairAction(
  build: ChampionBuild | null,
  pairIndex: number,
  flashKey: FlashKeyPreference,
  spellsInverted: boolean
) {
  if (!build || build.supports_spells === false) return;
  const reordered = computeOrderedSpells(
    build.spells,
    pairIndex,
    build.spell_options,
    flashKey,
    spellsInverted
  );
  if (reordered.length >= 2) {
    try {
      await injectorIpc.injectSummonerSpells(
        reordered[0].id,
        reordered[1].id,
        build.champion_id ?? null
      );
    } catch (e) {
      console.warn("Failed to inject spell pair change:", e);
    }
  }
}

export async function injectRunePageAction(build: ChampionBuild, pageIndex: number) {
  if (build.supports_runes === false) return;
  if (!build.rune_pages || pageIndex >= build.rune_pages.length) return;
  const page = build.rune_pages[pageIndex];
  try {
    await injectorIpc.injectRunePage(
      build.champion_id,
      build.champion_name,
      pageIndex,
      page.primary_style_id,
      page.sub_style_id,
      page.selected_perk_ids
    );
  } catch (e) {
    console.warn("Failed to inject chosen rune page:", e);
  }
}

export async function injectItemBuildAction(
  build: ChampionBuild,
  champSelect: ChampSelectedPayload | null,
  index: number
) {
  const isArena = isArenaBuildContext(build, champSelect);
  const activeQueueId =
    champSelect?.queue_id ??
    (isArena ? QUEUE_ID_ARENA : build.supports_runes === false ? 2400 : null);
  try {
    await injectorIpc.injectItemBuild(build.champion_id, activeQueueId, index);
  } catch (e) {
    console.warn("Failed to inject chosen unified build:", e);
  }
}
