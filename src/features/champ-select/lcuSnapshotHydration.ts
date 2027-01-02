import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import {
  ActiveChampSelectSnapshot,
  BuildInjected,
  ChampionBuild,
  ChampSelectReconciledPayload,
  ChampSelectedPayload,
} from "../../types";
import { fetchRecommendedPayloadBuild } from "./lcuBuildActions";
import { isSameBuildInjected } from "./lcuPayloadEquality";
import type { LcuEventSeqSnapshot, LcuListenersContext } from "./lcuEventListeners";

export function beginActiveLoading(
  activeLoadingSeqRef: MutableRefObject<number>,
  setLoading: Dispatch<SetStateAction<boolean>>
): number {
  const seq = ++activeLoadingSeqRef.current;
  setLoading(true);
  return seq;
}

export function finishActiveLoading(
  activeLoadingSeqRef: MutableRefObject<number>,
  setLoading: Dispatch<SetStateAction<boolean>>,
  loadingSeq: number
): void {
  if (activeLoadingSeqRef.current === loadingSeq) {
    activeLoadingSeqRef.current += 1;
    setLoading(false);
  }
}

export function cancelActiveLoadingState(
  activeLoadingSeqRef: MutableRefObject<number>,
  setLoading: Dispatch<SetStateAction<boolean>>
): void {
  activeLoadingSeqRef.current += 1;
  setLoading(false);
}

export async function fetchPayloadBuildWithLoading(
  ctx: LcuListenersContext,
  payload: ChampSelectedPayload,
  fetchSeq: number,
  applyBuild: (nextBuild: ChampionBuild) => void,
  existingLoadingSeq: number | null = null
): Promise<void> {
  const loadingSeq =
    existingLoadingSeq ??
    (ctx.buildRef.current?.champion_id !== payload.champion_id
      ? beginActiveLoading(ctx.activeLoadingSeqRef, ctx.setLoading)
      : null);
  try {
    const recommended = await fetchRecommendedPayloadBuild(payload);
    if (
      recommended &&
      ctx.latestFetchSeqRef.current === fetchSeq &&
      ctx.activeChampIdRef.current === payload.champion_id
    ) {
      applyBuild(recommended);
    }
  } catch {
    // Ignore background fetch error; ws_listener will emit recommended-build
  } finally {
    if (loadingSeq !== null) {
      finishActiveLoading(ctx.activeLoadingSeqRef, ctx.setLoading, loadingSeq);
    }
  }
}

export interface ReconcileEventDeps {
  ctx: LcuListenersContext;
  cancelActiveLoading: () => void;
  invalidateLobbySlotSeq: () => void;
  resetBuildSelections: () => void;
  notifyChampionPulledOnce: () => void;
  fetchBuildForPayload: (payload: ChampSelectedPayload, fetchSeq: number) => Promise<void>;
}

/**
 * Applies a backend `champ-select-reconciled` payload to UI state, cancelling stale loading
 * and fetching/hydrating the reconciled build when the displayed champion diverged.
 */
export async function applyChampSelectReconciledPayload(
  payload: ChampSelectReconciledPayload,
  deps: ReconcileEventDeps
): Promise<void> {
  const { ctx } = deps;
  const { champ_selected, build: reconciledBuild } = payload;
  const currentDisplayedChampId =
    ctx.activeChampIdRef.current ?? ctx.buildRef.current?.champion_id ?? null;
  const champDiverged = currentDisplayedChampId !== champ_selected.champion_id;
  ctx.activeChampIdRef.current = champ_selected.champion_id;

  if (champDiverged) {
    const fetchSeq = ++ctx.latestFetchSeqRef.current;
    deps.invalidateLobbySlotSeq();
    ctx.setSpellsInverted(false);
    deps.resetBuildSelections();
    ctx.setInjectionReportsByChamp({});
    ctx.champSelectRef.current = champ_selected;
    ctx.setChampSelect(champ_selected);
    if (reconciledBuild && reconciledBuild.champion_id === champ_selected.champion_id) {
      deps.cancelActiveLoading();
      ctx.buildRef.current = reconciledBuild;
      ctx.setBuild(reconciledBuild);
      deps.notifyChampionPulledOnce();
    } else {
      await deps.fetchBuildForPayload(champ_selected, fetchSeq);
    }
    return;
  }

  ctx.champSelectRef.current = champ_selected;
  ctx.setChampSelect(champ_selected);
  if (
    reconciledBuild &&
    reconciledBuild.champion_id === champ_selected.champion_id &&
    (!ctx.buildRef.current || ctx.buildRef.current.champion_id !== champ_selected.champion_id)
  ) {
    ctx.buildRef.current = reconciledBuild;
    ctx.setBuild(reconciledBuild);
    deps.notifyChampionPulledOnce();
  }
}

export interface SnapshotHydrationDeps {
  ctx: LcuListenersContext;
  before: LcuEventSeqSnapshot;
  getCurrentEventSeq: () => LcuEventSeqSnapshot;
  isActive: () => boolean;
  resetBuildSelections: () => void;
  notifyChampionPulledOnce: () => void;
  fetchBuildForPayload: (payload: ChampSelectedPayload, fetchSeq: number) => Promise<void>;
}

/**
 * Hydrates initial LCU gameflow phase, Champ Select payload, and cached build from the
 * consolidated backend bootstrap snapshot without duplicating fetches or resurrecting ended sessions.
 */
export async function hydrateActiveChampSelectSnapshot(
  snapshot: ActiveChampSelectSnapshot | null,
  deps: SnapshotHydrationDeps
): Promise<void> {
  const { ctx, before, getCurrentEventSeq, isActive } = deps;
  if (!snapshot || !isActive()) return;

  const currentSeq = getCurrentEventSeq();
  if (
    snapshot.gameflow_phase &&
    (currentSeq.phaseSeq === before.phaseSeq || !ctx.gameflowPhaseRef.current)
  ) {
    ctx.gameflowPhaseRef.current = snapshot.gameflow_phase;
    ctx.setGameflowPhase(snapshot.gameflow_phase);
  }

  const payload = snapshot.champ_selected;
  if (!payload) return;

  const liveSessionChanged = currentSeq.sessionSeq !== before.sessionSeq;
  if (liveSessionChanged && ctx.activeChampIdRef.current === null) {
    return;
  }

  const sameLiveChamp = liveSessionChanged && ctx.activeChampIdRef.current === payload.champion_id;
  const prevChampSelect = ctx.champSelectRef.current;
  const prevChampId = ctx.activeChampIdRef.current ?? ctx.buildRef.current?.champion_id ?? null;
  const champSelectChanged =
    prevChampSelect !== null && prevChampSelect.champion_id !== payload.champion_id;
  ctx.activeChampIdRef.current = payload.champion_id;
  ctx.champSelectRef.current = payload;
  if (champSelectChanged) {
    ctx.setSpellsInverted(false);
    deps.resetBuildSelections();
    ctx.setInjectionReportsByChamp({});
  }
  ctx.setChampSelect(payload);

  if (snapshot.build && snapshot.build.champion_id === payload.champion_id) {
    if (
      !champSelectChanged &&
      ctx.buildRef.current?.champion_id !== snapshot.build.champion_id
    ) {
      if (prevChampId !== null && prevChampId !== snapshot.build.champion_id) {
        ctx.setSpellsInverted(false);
        ctx.setInjectionReportsByChamp({});
      }
      deps.resetBuildSelections();
    }
    ctx.latestFetchSeqRef.current += 1;
    ctx.buildRef.current = snapshot.build;
    ctx.setBuild(snapshot.build);
    deps.notifyChampionPulledOnce();
    return;
  }

  if (sameLiveChamp || ctx.buildRef.current?.champion_id === payload.champion_id) {
    return;
  }

  const fetchSeq = ++ctx.latestFetchSeqRef.current;
  await deps.fetchBuildForPayload(payload, fetchSeq);
}

/**
 * Stores the latest `build-injected` report for the active champion while ignoring empty
 * or stale reports belonging to a different champion.
 */
export function applyBuildInjectedReport(
  ctx: LcuListenersContext,
  report: BuildInjected
): void {
  if (!report.champion_name) return;
  const activeChampId = ctx.activeChampIdRef.current;
  const activeBuild = ctx.buildRef.current;
  if (activeChampId === null && activeBuild === null) return;
  if (activeBuild) {
    const buildMatchesActive = activeChampId === null || activeBuild.champion_id === activeChampId;
    if (
      buildMatchesActive
        ? activeBuild.champion_name !== report.champion_name
        : activeBuild.champion_name === report.champion_name
    ) {
      return;
    }
  }
  ctx.setInjectionReportsByChamp((prev) =>
    isSameBuildInjected(prev[report.champion_name], report)
      ? prev
      : { ...prev, [report.champion_name]: report }
  );
}

/**
 * Drops stale champion injection reports when switching to `championName`, preserving any
 * report already received for `championName` during an asynchronous build fetch.
 */
export function pruneInjectionReportsForChampion(
  prev: Record<string, BuildInjected>,
  championName: string
): Record<string, BuildInjected> {
  const keys = Object.keys(prev);
  if (keys.length === 0) return prev;
  if (keys.length === 1 && keys[0] === championName) return prev;
  return prev[championName] ? { [championName]: prev[championName] } : {};
}
