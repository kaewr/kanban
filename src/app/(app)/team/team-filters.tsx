"use client";

import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ROUTES } from "@/lib/routes";

/** FR-33: pick the day (everyone on this page) and the unit (admins only). Values live in the URL. */
export function TeamFilters({
  date,
  unitId,
  units,
}: {
  date: string;
  unitId: string;
  units: { id: string; name: string }[] | null;
}) {
  const router = useRouter();
  const go = (next: { date?: string; unit?: string }) => {
    const query = new URLSearchParams({ date: next.date ?? date });
    const unit = next.unit ?? unitId;
    if (unit) query.set("unit", unit);
    router.push(`${ROUTES.team}?${query}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="date"
        aria-label="เลือกวันที่"
        className="w-auto"
        value={date}
        onChange={(e) => e.target.value && go({ date: e.target.value })}
      />
      {units && (
        <NativeSelect
          aria-label="สังกัดงาน"
          className="w-auto max-w-60"
          value={unitId}
          onChange={(e) => go({ unit: e.target.value })}
        >
          <option value="">ทุกสังกัด</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}
