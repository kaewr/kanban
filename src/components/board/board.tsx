"use client";

import { archiveHref } from "@/lib/routes";
import dynamic from "next/dynamic";
import type { BoardData, BoardOwner } from "@/lib/board/load";
import type { TodayNotice } from "@/lib/leave/today";
import { BoardStoreProvider } from "@/stores/board-store-provider";
import { BoardToolbar } from "./board-toolbar";
import { BoardView } from "./board-view";
import { ForeignBoardBanner } from "./foreign-board-banner";
import { PresetInfoProvider } from "./preset-context";
import { ReviewInfoProvider, type ReviewPerson } from "./review-context";
import { TodayBanner } from "./today-banner";
import { UnsavedGuard } from "./unsaved-guard";

// Reads localStorage once at mount, so it must not render on the server.
const BoardDraft = dynamic(() => import("./board-draft").then((m) => m.BoardDraft), { ssr: false });

export function Board({
  ownerId,
  data,
  viewer,
  owner,
  owners,
  todayNotice,
  people,
  initialDay,
}: {
  /** FR-33: preset day filter (?date=), "" for none. */
  initialDay: string;
  ownerId: string;
  data: BoardData;
  viewer: { id: string; username: string; isAdmin?: boolean };
  owner: BoardOwner;
  /** Accounts an admin can switch to (FR-11); empty for normal users. */
  owners: BoardOwner[];
  todayNotice: TodayNotice;
  /** BR-53 reviewer names (everyone with an account). */
  people: ReviewPerson[];
}) {
  const isForeign = owner.id !== viewer.id;
  // Links keep pointing at this board: no ?user= for the viewer's own board.
  const ownerParam = isForeign ? owner.username : undefined;

  return (
    <BoardStoreProvider init={{ ownerId, year: data.year, tasks: data.tasks, history: data.history }}>
      <ReviewInfoProvider ownerId={ownerId} people={people} comments={data.reviewComments}>
       <PresetInfoProvider presets={data.titlePresets} ownerUnit={data.ownerUnit}>
        <UnsavedGuard>
          <div className="flex flex-col gap-4">
            {isForeign && <ForeignBoardBanner owner={owner} year={data.year} />}
            <TodayBanner notice={todayNotice} ownerName={isForeign ? owner.displayName : null} />
            <BoardToolbar
              year={data.year}
              years={data.years}
              yearType={data.yearType}
              ownerParam={ownerParam}
              owners={owners}
              viewer={viewer}
              ownerId={owner.id}
            />
            <BoardView
              categories={data.categories}
              years={data.years}
              initialDay={initialDay}
              archiveHref={archiveHref({ user: ownerParam, year: data.year })}
              canEditArchive={viewer.isAdmin === true}
            />
          </div>
          <BoardDraft ownerId={ownerId} year={data.year} />
        </UnsavedGuard>
       </PresetInfoProvider>
      </ReviewInfoProvider>
    </BoardStoreProvider>
  );
}
