import "server-only";
import { cache } from "react";
import { bangkokDate } from "@/lib/board/dates";
import { createClient } from "@/lib/supabase/server";
import { parseTeamDay, type TeamDay } from "./status";

/** FR-33: the team the caller may see on one day (RLS: unit head = unit, admin = everyone). */
export const loadTeamDay = cache(async (date: string, unitId: string | null): Promise<TeamDay> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_day_status", { p_date: date, p_unit_id: unitId ?? undefined });
  if (error) throw new Error("โหลดสถานะทีมไม่สำเร็จ");
  return parseTeamDay(data);
});

/** Menu badge: people who have not recorded anything today. Never breaks the header. */
export async function countMissingToday(): Promise<number> {
  try {
    const day = await loadTeamDay(bangkokDate(new Date()), null);
    return day.people.filter((p) => p.status === "missing").length;
  } catch {
    return 0;
  }
}
