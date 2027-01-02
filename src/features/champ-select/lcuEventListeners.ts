import { Dispatch, MutableRefObject, SetStateAction } from "react";
import { ActiveChampSelectSnapshot, BuildInjected, ChampionBuild, ChampSelectedPayload, SummonerInfo } from "../../types";
import { buildIpc, injectorIpc, lcuIpc, type UnlistenFn } from "../../services/ipc";
import { isInGamePhase, isSpellsLockedPhase } from "./lcuBuildActions";
import { isSameChampSelectedPayload } from "./lcuPayloadEquality";
import {
  applyBuildInjectedReport,
  applyChampSelectReconciledPayload,
  beginActiveLoading,
  cancelActiveLoadingState,
  fetchPayloadBuildWithLoading,
  hydrateActiveChampSelectSnapshot,
  pruneInjectionReportsForChampion,
} from "./lcuSnapshotHydration";

export { isInGamePhase, isSpellsLockedPhase };

export interface LcuListenersContext {
  activeChampIdRef: MutableRefObject<number | null>;
  champSelectRef: MutableRefObject<ChampSelectedPayload | null>;
  buildRef: MutableRefObject<ChampionBuild | null>;
  latestFetchSeqRef: MutableRefObject<number>;
  activeLoadingSeqRef: MutableRefObject<number>;
  lobbySlotSeqRef: MutableRefObject<number>;
  expectedLobbySlotRef: MutableRefObject<number | null>;
  hasAutoNavigatedRef: MutableRefObject<boolean>;
  gameflowPhaseRef: MutableRefObject<string>;
  onChampionPulledRef: MutableRefObject<(() => void) | undefined>;
  onMatchEndedRef: MutableRefObject<(() => void) | undefined>;
  setSummoner: Dispatch<SetStateAction<SummonerInfo | null>>;
  setChampSelect: Dispatch<SetStateAction<ChampSelectedPayload | null>>;
  setBuild: Dispatch<SetStateAction<ChampionBuild | null>>;
  setGameflowPhase: Dispatch<SetStateAction<string>>;
  setSpellsInverted: Dispatch<SetStateAction<boolean>>;
  setSelectedSpellPairIndex: Dispatch<SetStateAction<number>>;
  setSelectedRunePageIndex: Dispatch<SetStateAction<number>>;
  setSelectedBuildIndex: Dispatch<SetStateAction<number>>;
  setInjectionReportsByChamp: Dispatch<SetStateAction<Record<string, BuildInjected>>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setErrorMsg: Dispatch<SetStateAction<string | null>>;
}

export interface LcuEventSeqSnapshot {
  sessionSeq: number;
  phaseSeq: number;
}

export interface LcuSubscriptionHandle {
  ready: Promise<void>;
  captureEventSeq: () => LcuEventSeqSnapshot;
  hydrateSnapshot: (
    snapshot: ActiveChampSelectSnapshot | null,
    before: LcuEventSeqSnapshot,
    isActive: () => boolean
  ) => Promise<void>;
  unlisten: () => void;
}

export function subscribeToLcuEvents(ctx: LcuListenersContext): LcuSubscriptionHandle {
  const unlisteners: Array<UnlistenFn | undefined> = [];
  let disposed = false;
  let liveSessionEventSeq = 0;
  let livePhaseEventSeq = 0;

  const resetBuildSelections = () => {
    ctx.setSelectedSpellPairIndex(0);
    ctx.setSelectedRunePageIndex(0);
    ctx.setSelectedBuildIndex(0);
  };

  const cancelActiveLoading = () => cancelActiveLoadingState(ctx.activeLoadingSeqRef, ctx.setLoading);

  const invalidateLobbySlotSeq = () => {
    ctx.lobbySlotSeqRef.current += 1;
    ctx.expectedLobbySlotRef.current = null;
  };

  const clearSessionState = () => {
    ctx.activeChampIdRef.current = null;
    ctx.champSelectRef.current = null;
    ctx.buildRef.current = null;
    ctx.latestFetchSeqRef.current += 1;
    ctx.hasAutoNavigatedRef.current = false;
    cancelActiveLoading();
    invalidateLobbySlotSeq();
    ctx.setChampSelect(null);
    ctx.setBuild(null);
    ctx.setSpellsInverted(false);
    resetBuildSelections();
    ctx.setInjectionReportsByChamp({});
  };

  const notifyChampionPulledOnce = () => {
    if (!ctx.hasAutoNavigatedRef.current) {
      ctx.hasAutoNavigatedRef.current = true;
      ctx.onChampionPulledRef.current?.();
    }
  };

  const applyBuild = (nextBuild: ChampionBuild) => {
    const prevBuildChampId = ctx.buildRef.current?.champion_id;
    ctx.buildRef.current = nextBuild;
    if (prevBuildChampId !== nextBuild.champion_id) {
      resetBuildSelections();
      ctx.setInjectionReportsByChamp((prev) => pruneInjectionReportsForChampion(prev, nextBuild.champion_name));
    }
    ctx.setBuild(nextBuild);
    notifyChampionPulledOnce();
  };

  const fetchBuildForPayload = (
    payload: ChampSelectedPayload,
    fetchSeq: number,
    existingLoadingSeq: number | null = null
  ) => fetchPayloadBuildWithLoading(ctx, payload, fetchSeq, applyBuild, existingLoadingSeq);

  const callUnlisten = (fn: UnlistenFn | undefined) => {
    try { fn?.(); } catch { /* ignore teardown errors */ }
  };

  const dispose = () => {
    disposed = true;
    for (const fn of unlisteners.splice(0)) callUnlisten(fn);
  };

  const track = (register: () => Promise<UnlistenFn>): Promise<UnlistenFn> => {
    if (disposed) return Promise.resolve(() => {});
    try {
      return Promise.resolve(register()).then(
        (fn) => {
          if (disposed) callUnlisten(fn);
          else unlisteners.push(fn);
          return fn;
        },
        (err) => {
          dispose();
          throw err;
        }
      );
    } catch (err) {
      dispose();
      return Promise.reject(err);
    }
  };

  const ready = Promise.allSettled(
    [
      () => lcuIpc.onLcuConnected((payload) => {
        ctx.setSummoner(payload);
        ctx.setErrorMsg(null);
      }),
      () => lcuIpc.onLcuDisconnected(() => {
        livePhaseEventSeq += 1;
        liveSessionEventSeq += 1;
        ctx.gameflowPhaseRef.current = "";
        ctx.setGameflowPhase("");
        ctx.setSummoner(null);
        clearSessionState();
      }),
      () => lcuIpc.onChampSelected(async (payload) => {
        liveSessionEventSeq += 1;
        const prevChampId = ctx.activeChampIdRef.current ?? ctx.buildRef.current?.champion_id ?? null;
        ctx.activeChampIdRef.current = payload.champion_id;
        const fetchSeq = ++ctx.latestFetchSeqRef.current;
        if (
          !payload.is_lobby_preselect ||
          (ctx.expectedLobbySlotRef.current !== null &&
            payload.active_slot_index !== ctx.expectedLobbySlotRef.current)
        ) {
          invalidateLobbySlotSeq();
        }
        let loadingSeq: number | null = null;
        if (prevChampId !== payload.champion_id) {
          ctx.setSpellsInverted(false);
          resetBuildSelections();
          ctx.setInjectionReportsByChamp({});
          if (ctx.buildRef.current?.champion_id !== payload.champion_id) {
            loadingSeq = beginActiveLoading(ctx.activeLoadingSeqRef, ctx.setLoading);
          } else {
            cancelActiveLoading();
          }
        }
        if (!isSameChampSelectedPayload(ctx.champSelectRef.current, payload)) {
          ctx.champSelectRef.current = payload;
          ctx.setChampSelect(payload);
        }
        if (payload.is_lobby_preselect) return;
        await fetchBuildForPayload(payload, fetchSeq, loadingSeq);
      }),
      () => lcuIpc.onChampSelectEnded(() => {
        liveSessionEventSeq += 1;
        ctx.activeChampIdRef.current = null;
        ctx.latestFetchSeqRef.current += 1;
        invalidateLobbySlotSeq();
        cancelActiveLoading();
        if (!isInGamePhase(ctx.gameflowPhaseRef.current)) clearSessionState();
      }),
      () => buildIpc.onRecommendedBuild((payload) => {
        if (ctx.activeChampIdRef.current !== null && ctx.activeChampIdRef.current !== payload.champion_id) return;
        ctx.latestFetchSeqRef.current += 1;
        cancelActiveLoading();
        applyBuild(payload);
      }),
      () => lcuIpc.onChampSelectReconciled(async (payload) => {
        liveSessionEventSeq += 1;
        await applyChampSelectReconciledPayload(payload, {
          ctx, cancelActiveLoading, invalidateLobbySlotSeq,
          resetBuildSelections, notifyChampionPulledOnce, fetchBuildForPayload,
        });
      }),
      () => lcuIpc.onGameflowPhaseChanged((phase) => {
        livePhaseEventSeq += 1;
        ctx.gameflowPhaseRef.current = phase;
        ctx.setGameflowPhase(phase);
      }),
      () => lcuIpc.onMatchEnded(() => {
        liveSessionEventSeq += 1;
        clearSessionState();
        ctx.onMatchEndedRef.current?.();
      }),
      () => injectorIpc.onBuildInjected((report) => applyBuildInjectedReport(ctx, report)),
    ].map(track)
  ).then((results) => {
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) {
      dispose();
      console.warn("Tauri event listener setup skipped or running in test mode:", failed.reason);
      return;
    }
    if (disposed) dispose();
  });

  const captureEventSeq = (): LcuEventSeqSnapshot => ({
    sessionSeq: liveSessionEventSeq,
    phaseSeq: livePhaseEventSeq,
  });

  return {
    ready,
    captureEventSeq,
    hydrateSnapshot: (snapshot, before, isActive) =>
      hydrateActiveChampSelectSnapshot(snapshot, {
        ctx, before, getCurrentEventSeq: captureEventSeq, isActive,
        resetBuildSelections, notifyChampionPulledOnce, fetchBuildForPayload,
      }),
    unlisten: dispose,
  };
}
