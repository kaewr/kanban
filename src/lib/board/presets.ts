// BR-63 / BR-64: which title presets a board offers, and their names.
import type { BoardPreset } from "./types";

export type PresetChoices = {
  /** Presets of the board owner's unit. */
  unit: BoardPreset[];
  /** Shared presets (every unit). */
  shared: BoardPreset[];
  /** The task's current preset when it is neither (e.g. the owner moved unit); kept selectable. */
  extra: BoardPreset | null;
};

const byOrder = (a: BoardPreset, b: BoardPreset) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "th");

export function presetChoices(
  presets: readonly BoardPreset[],
  ownerUnitId: string | null,
  currentId: string | null = null,
): PresetChoices {
  const unit = presets.filter((p) => p.unitId !== null && p.unitId === ownerUnitId).sort(byOrder);
  const shared = presets.filter((p) => p.unitId === null).sort(byOrder);
  const offered = new Set([...unit, ...shared].map((p) => p.id));
  const extra = currentId && !offered.has(currentId) ? (presets.find((p) => p.id === currentId) ?? null) : null;
  return { unit, shared, extra };
}

/** Presets used on the board or offered to it, for the board filter. */
export function filterPresetOptions(
  presets: readonly BoardPreset[],
  ownerUnitId: string | null,
  usedIds: Iterable<string | null | undefined>,
): BoardPreset[] {
  const used = new Set([...usedIds].filter((id): id is string => typeof id === "string"));
  const { unit, shared } = presetChoices(presets, ownerUnitId);
  const others = presets.filter((p) => used.has(p.id) && !unit.includes(p) && !shared.includes(p));
  return [...unit, ...shared, ...others];
}
