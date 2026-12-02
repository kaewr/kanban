"use client";

import { useRouter } from "next/navigation";
import { NativeSelect } from "@/components/ui/native-select";
import { archiveHref } from "@/lib/routes";

/** FR-36: year for everyone; whose archive for admins and unit heads. Values live in the URL. */
export function ArchiveFilters({
  year,
  years,
  owner,
  viewer,
  owners,
}: {
  year: number;
  years: { value: number; label: string }[];
  owner: string; // username
  viewer: string; // username
  owners: { username: string; name: string }[] | null;
}) {
  const router = useRouter();
  const go = (next: { year?: number; user?: string }) => {
    const user = next.user ?? owner;
    router.push(archiveHref({ user: user === viewer ? undefined : user, year: next.year ?? year }));
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {owners && (
        <NativeSelect aria-label="คลังงานของ" className="w-auto max-w-60" value={owner} onChange={(e) => go({ user: e.target.value })}>
          {owners.map((o) => (
            <option key={o.username} value={o.username}>
              {o.username === viewer ? `ฉัน (${o.name})` : o.name}
            </option>
          ))}
        </NativeSelect>
      )}
      <NativeSelect aria-label="เลือกปี" className="w-auto" value={year} onChange={(e) => go({ year: Number(e.target.value) })}>
        {years.map((y) => (
          <option key={y.value} value={y.value}>
            {y.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
