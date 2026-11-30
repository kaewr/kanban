"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { BoardPreset } from "@/lib/board/types";

// BR-63 / BR-64: the presets a board knows about and the owner's unit (whose presets it offers).
type PresetInfo = {
  presets: BoardPreset[];
  ownerUnit: { id: string; name: string } | null;
  nameOf: (id: string | null | undefined) => string | null;
};

const PresetContext = createContext<PresetInfo>({ presets: [], ownerUnit: null, nameOf: () => null });

export function PresetInfoProvider({
  presets,
  ownerUnit,
  children,
}: {
  presets: BoardPreset[];
  ownerUnit: { id: string; name: string } | null;
  children: ReactNode;
}) {
  const value = useMemo<PresetInfo>(() => {
    const names = new Map(presets.map((p) => [p.id, p.name]));
    return { presets, ownerUnit, nameOf: (id) => (id ? (names.get(id) ?? null) : null) };
  }, [presets, ownerUnit]);
  return <PresetContext.Provider value={value}>{children}</PresetContext.Provider>;
}

export function usePresetInfo(): PresetInfo {
  return useContext(PresetContext);
}
