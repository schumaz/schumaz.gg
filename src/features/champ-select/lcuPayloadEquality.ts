import type { BuildInjected, ChampSelectedPayload } from "../../types";

/**
 * Checks structural equality between two `ChampSelectedPayload` objects so
 * repeated identical LCU ticks do not trigger redundant root state updates.
 */
export function isSameChampSelectedPayload(
  a: ChampSelectedPayload | null,
  b: ChampSelectedPayload | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.champion_id !== b.champion_id ||
    a.queue_id !== b.queue_id ||
    a.queue_mode !== b.queue_mode ||
    a.locked_in !== b.locked_in ||
    (a.assigned_position ?? null) !== (b.assigned_position ?? null) ||
    Boolean(a.is_lobby_preselect) !== Boolean(b.is_lobby_preselect) ||
    (a.active_slot_index ?? null) !== (b.active_slot_index ?? null)
  ) {
    return false;
  }
  const aSlots = a.lobby_slots ?? [];
  const bSlots = b.lobby_slots ?? [];
  if (aSlots.length !== bSlots.length) return false;
  for (let i = 0; i < aSlots.length; i += 1) {
    const slotA = aSlots[i];
    const slotB = bSlots[i];
    if (
      slotA.slot_index !== slotB.slot_index ||
      slotA.champion_id !== slotB.champion_id ||
      (slotA.champion_name ?? "") !== (slotB.champion_name ?? "") ||
      (slotA.champion_icon_url ?? "") !== (slotB.champion_icon_url ?? "") ||
      (slotA.assigned_position ?? null) !== (slotB.assigned_position ?? null)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Checks structural equality between two `BuildInjected` reports so identical
 * re-emissions preserve the previous `injectionReportsByChamp` map reference.
 */
export function isSameBuildInjected(
  a: BuildInjected | null | undefined,
  b: BuildInjected | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.champion_name === b.champion_name &&
    a.runes_injected === b.runes_injected &&
    a.spells_injected === b.spells_injected &&
    a.items_injected === b.items_injected &&
    a.message === b.message
  );
}
