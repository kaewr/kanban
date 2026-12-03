# Kanban Board บันทึกงาน

เว็บ Kanban ส่วนตัวของพนักงาน (5 สถานะ) + ส่วน Admin + Dashboard วิเคราะห์ปริมาณงาน
สเปกทั้งหมดอยู่ที่ `docs/requirements.md` — อ่านส่วนที่เกี่ยวข้องก่อนเริ่มงานทุกครั้ง และอ้างอิงรหัส FR-xx / BR-xx

## Stack

- Next.js (App Router) + TypeScript (strict)
- Tailwind CSS + shadcn/ui
- dnd-kit (drag & drop), Zustand (board state), Recharts (dashboard)
- Supabase: Auth + PostgreSQL + RLS ผ่าน `@supabase/supabase-js` และ `@supabase/ssr`
- Deploy: Vercel

## Commands

```bash
npm run dev          # รันบนเครื่อง
npm run build        # ตรวจ build ก่อน push
npm run lint
npm test             # Vitest unit test (src/**/*.test.ts) — รันใน PowerShell/cmd (Git Bash ทำให้ Vitest โหลดซ้ำ)
npm run test:e2e     # Playwright (build + start ให้เอง)

# Supabase local (dev) — ต้องเปิด Docker Desktop ก่อน / พอร์ต 553xx (Studio http://127.0.0.1:55323)
npm run db:start                    # เปิด stack local (ครั้งแรกรัน migrations ให้เอง)
npm run db:stop
npm run db:reset                    # ล้าง local + รัน migrations ใหม่ + สร้าง admin + บุคลากร 4 งาน (23 คน)
npm run db:seed-users               # เพิ่มบุคลากร 4 งาน scripts/seed-staff-users.mts (รันซ้ำได้ ข้ามคนที่มี username หรือชื่อซ้ำ ไม่แก้คนเดิม) / :prod เมื่อผู้ใช้สั่งเท่านั้น
npm run db:types                    # gen types จาก local
npx supabase migration new <name>   # สร้างไฟล์ migration

# Production (Supabase cloud ที่ link ไว้)
npm run db:push:prod                # push migration ขึ้น prod — ทดสอบด้วย db:reset + test บน local ก่อนเสมอ
npm run db:create-admin:prod        # สร้าง admin บน prod (ใช้ .env.prod)
```

## Structure (เป้าหมาย)

```
src/app/                 # routes: /login, (app)/board, dashboard, admin, profile
src/proxy.ts             # auth gate (Next 16 "proxy" = middleware) → src/lib/supabase/proxy.ts
src/app/api/admin/       # API route ที่ใช้ service role key (server only) เริ่มด้วย requireAdminApi() จาก src/lib/admin/api.ts
src/components/          # UI components
src/lib/supabase/        # client.ts (browser), server.ts (server), admin.ts (service role, server only)
src/stores/              # Zustand stores (สร้างต่อ mount ผ่าน Provider ห้ามสร้างระดับ module — กัน state รั่วข้ามผู้ใช้ตอน SSR)
src/lib/board/           # กติกาบอร์ดแบบ pure function (BR-01..10, ปี, position) + unit test
src/types/               # types ของ DB และโดเมน
supabase/migrations/     # SQL migrations
docs/requirements.md     # สเปก
```

## Environment variables

ห้าม commit ไฟล์ `.env*` (ยกเว้น `.env.example`)

- `.env.local` → Supabase **local** (ค่าจาก `npx supabase status`) ใช้กับ `npm run dev`, e2e, test-rls
- `.env.prod` → Supabase **cloud (production)** ใช้กับสคริปต์ `*:prod` เท่านั้น / บน Vercel ตั้งค่าใน dashboard
- ห้ามตั้งชื่อ `.env.production.local` — `next build` จะโหลดเอง ทำให้ e2e ยิง prod
- e2e และ test-rls ไม่ยอมรันถ้า URL ไม่ใช่ local (`scripts/require-local.mts`, `playwright.config.ts`)

ตัวแปร:

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (publishable key `sb_publishable_...`)
- `SUPABASE_SERVICE_ROLE_KEY` — server เท่านั้น (secret key `sb_secret_...` หรือ legacy service_role)
- `DEFAULT_PASSWORD` — รหัสผ่านเริ่มต้นตอน admin สร้าง/รีเซ็ตผู้ใช้ ตั้งเองใน `.env*` / Vercel **ห้ามเขียนค่าจริงลงในไฟล์ที่ commit** (repo เป็น public)

## Rules

### ความปลอดภัย
- ห้ามใช้ `SUPABASE_SERVICE_ROLE_KEY` หรือ import `src/lib/supabase/admin.ts` ในโค้ดฝั่ง client
- ทุก API route ใน `/api/admin` ตรวจ session ฝั่ง server ว่าเป็น admin และ `is_active` ก่อนทำงาน (`requireAdminApi()`)
- ปิดบัญชี = `profiles.is_active = false` + ban ใน Supabase Auth / เปิดคืน = ยกเลิก ban (ทำใน `PATCH /api/admin/users/[id]`)
- เปิด RLS ทุกตาราง สิทธิ์ต้องถูกบังคับที่ database ไม่ใช่แค่ซ่อนปุ่มใน UI
- ห้าม log รหัสผ่านหรือ token

### ฐานข้อมูล
- เปลี่ยน schema ผ่านไฟล์ใน `supabase/migrations` เท่านั้น ห้ามแก้ผ่าน dashboard
- migration ที่เขียนแล้วและ push แล้ว ห้ามแก้ไฟล์เดิม ให้สร้างไฟล์ใหม่
- **prod มีข้อมูลจริงที่ใช้งานอยู่ (ตั้งแต่ 23 พ.ย. 2026)**: migration ต้องไม่ทำลายข้อมูลเดิม (เพิ่มตาราง/คอลัมน์ที่มี default, `create or replace`, `on conflict do nothing`) ถ้าต้อง UPDATE/DELETE/drop/rename หรือเพิ่ม constraint ที่ข้อมูลเดิมอาจผิด ให้แจ้งในแผนและรออนุมัติ / ให้ผู้ใช้ดาวน์โหลด backup (`/admin/backup`) ก่อน `db push --remote` ทุกครั้ง / ห้ามเขียนข้อมูลลง prod (สคริปต์ `*:prod`, SQL, service role) ถ้าผู้ใช้ไม่ได้สั่ง
- ฟังก์ชันที่ผู้ใช้เรียกใช้ `security invoker` เพื่อให้ RLS ทำงาน
- ข้อยกเว้น: helper ที่ใช้ใน policy (`is_admin()`, `is_active_user()`, `is_active_profile()`, `is_unit_head_of()`) และ trigger `tasks_log_activity()` เป็น `security definer` + `set search_path = ''` เพื่อเลี่ยง RLS วนซ้ำบน `profiles` / `review_decide()` และ trigger `task_reviews_notify()` เป็น `security definer` เพราะผู้ตรวจไม่ใช่เจ้าของงาน — ทำได้เฉพาะคำขอที่เปิดอยู่และผู้เรียกเป็นผู้ตรวจ
- `tasks.year` เก็บเป็น พ.ศ. / ปีงบเรียกตามปีที่สิ้นสุด (ต.ค. 2569 = ปีงบ 2570)
- ผู้ใช้ไม่มีสิทธิ์ UPDATE `profiles` แก้ผ่าน server route + service role เท่านั้น / ไม่มี hard DELETE (soft delete)
- อ่านข้อมูลผ่าน API ที่อาจเกิน 1,000 แถว (`max_rows`) ต้องใช้ `fetchAll()` (`src/lib/supabase/fetch-all.ts`) และเรียงด้วย key ที่ไม่ซ้ำ (เติม `id` ท้าย) — ไม่แบ่งหน้า = ข้อมูลขาดเงียบ ๆ (v1.7.1)

### Board / การบันทึก
- การสร้าง/แก้/ลาก/ลบงาน เปลี่ยนแค่ Zustand state จนกว่าผู้ใช้กด "บันทึก" (FR-09)
- บันทึกผ่าน `save_board_changes(p_changes jsonb)` ครั้งเดียว แบบ transaction ตรวจ `version` ทุกงาน
- เก็บ `moved_at` ทุกครั้งที่งานเปลี่ยนคอลัมน์ และใช้ค่านี้ใน `task_history.changed_at`
- กติกา `started_at` / `completed_at` ตาม BR-01, BR-03, BR-04 (client ใช้ใน store, server บังคับซ้ำใน `save_board_changes`)
- เมื่อชน: ไม่เขียนอะไรเลย → ผู้ใช้โหลดเฉพาะงานที่ชนใหม่ การเปลี่ยนแปลงอื่นยังอยู่
- Admin เปิดบอร์ดคนอื่นที่ `/board?user=<username>` (FR-11) และหัวหน้างาน (`head`, FR-21/BR-60) เปิดได้เฉพาะคนในสังกัดเดียวกันที่ไม่ใช่ admin — server ตรวจ `managesOthers()` (`src/lib/roles.ts`) ก่อนใช้ `?user=` (user ทั่วไปถูกเพิกเฉย) รายชื่อมาจาก `loadBoardOwners()` ที่ RLS กรองให้ + แถบ `ForeignBoardBanner` (BR-28) / ลิงก์บอร์ดสร้างด้วย `boardHref()`
- หมวดหมู่ (FR-18) และตั้งค่าปี (FR-19) แก้ผ่าน Server Action ด้วย session ของ admin (RLS บังคับ) ไม่ใช้ service role / เรียงลำดับผ่าน `reorder_categories(p_ids)` / เปลี่ยนรูปแบบปีไม่คำนวณ `tasks.year` ของงานเดิมใหม่
- FR-13 ไฮไลต์: `dueState()` ใน `src/lib/board/rules.ts` (เกินกำหนด = แดง, วันนี้ถึง +3 วัน = ส้ม, งานเสร็จไม่ไฮไลต์) / FR-14 ตัวกรองบนบอร์ดอยู่ใน state ของ `BoardView` เท่านั้น (ไม่บันทึก ล้างเมื่อ refresh) ตำแหน่งตอนลากคำนวณจากคอลัมน์เต็ม
- FR-16 Dashboard คำนวณใน `dashboard_summary(p_year, p_unit_id, p_owner_id)` (security invoker → RLS) ขอบเขต = งานที่ `tasks.year` = ปีที่เลือก / กราฟใช้ token `--chart-bar` (ผ่าน dataviz validator ทั้ง light/dark) และมี "ดูเป็นตาราง"
- วันลา (FR-22, BR-40..44): ตาราง `leaves` RLS แบบเดียวกับ tasks / ห้ามซ้อนด้วย trigger `leaves_prevent_overlap` / นับวันทำการจันทร์–ศุกร์ (`src/lib/leave/rules.ts` ฝั่ง client, `leave_summary()` ฝั่ง SQL) / บันทึกทันทีผ่าน server action (ไม่ผูกกับปุ่มบันทึกของบอร์ด)
- Backup/restore (FR-23): `GET /api/admin/backup`, `POST /api/admin/restore` (requireAdminApi + service role) / รูปแบบไฟล์และการตรวจอยู่ที่ `src/lib/backup/format.ts` (เพิ่มตารางใหม่ต้องเพิ่มที่นี่ + backup route + `admin_restore()`) / `admin_restore(jsonb)` เรียกได้เฉพาะ service role, insert เฉพาะที่ไม่มี ไม่เขียนทับ / v1.12.0: backup route **stream** ทีละตาราง ไม่จัดย่อหน้า (Vercel จำกัด response 4.5 MB ยกเว้น stream) / หน้า restore แบ่งไฟล์ด้วย `splitBackup()` (ชุดละ ≤ 500 แถว ~1 MB, ส่วนอ้างอิงก่อน, ชุดงานแนบหมวดหมู่+หัวข้อเพื่อจับคู่ตามชื่อ) ส่งทีละ request (`RESTORE_PART_MAX_BYTES` 4 MB) แล้ว `mergeReports()` / ไฟล์ทั้งก้อนในเบราว์เซอร์ ≤ `BACKUP_MAX_BYTES` 100 MB / `loadBackupEstimate()` (`src/lib/backup/size.ts`, นับแถว × `BACKUP_BYTES_PER_ROW`) → `BackupSizeNotice` ในหน้า backup และหน้าแรก Admin (เตือน ≥ 30 MB, แดง ≥ 50 MB) / ตัวช่วยลบผู้ใช้ทดสอบลบทีละ 200 งาน
- คอลัมน์บอร์ด (BR-13): แต่ละคอลัมน์ `max-h` เท่าจอและเลื่อนในตัวเอง (`.scroll-thin` ใน globals.css) แบ่งหน้า 10 ใบด้วย `pageColumn()` + `COLUMN_PAGE_SIZE` / ลากวางใช้ collision `pointerFirst` (pointerWithin → rectIntersection) droppable = ทั้ง `<section>` คอลัมน์ / คอลัมน์ปลายทางเรืองแสงผ่าน `dropTarget` / ล้างบอร์ดตัวเอง (BR-47) ผ่าน `clear_my_tasks(p_year)` เฉพาะ `auth.uid()`
- วันหยุด/ปฏิทิน (FR-24, BR-48, 49): วันลาและวันหยุดเป็นป้ายเท่านั้น ไม่ผูกกับงานหรือการนับวันลา / ตาราง `holidays` (ทุกคนอ่าน admin เขียน, ลบจริงได้) จัดการที่ `/admin/holidays` ผ่าน Server Action / แถบ `TodayBanner` บนบอร์ด (`loadTodayNotice()` ใน `src/lib/leave/today.ts`) / ปฏิทินที่ `/leave/calendar` (helper ใน `src/lib/leave/calendar.ts`) ไม่แสดงวันลาบนเสาร์-อาทิตย์
- หัวข้องาน (FR-26, BR-51, 63, 64 — v1.5.0): `tasks.title_preset_id` → `task_title_presets` (on delete set null) / หัวข้อกลาง `unit_id` ว่าง (admin) หรือของงาน (หัวหน้างานนั้น/admin, RLS + `is_head_of_unit()`) / จัดการที่ `/task-titles` (`ROUTES.adminTaskTitles`, หน้าเดิมใน /admin redirect มา) ผ่าน Server Action / `loadBoard()` ส่ง `titlePresets` (ทุกหัวข้อ) + `ownerUnit` ไปที่ `PresetInfoProvider` / dropdown ใน `TaskDialog` เลือกตาม `presetChoices()` และ**ไม่คัดลอกชื่อ** / `save_board_changes`: ไม่มี key `title_preset_id` = คงค่าเดิม (draft/แท็บเก่า), หัวข้อที่ถูกลบ = ว่าง, หัวข้อของงานอื่น = error / trigger `tasks_touch_updated_at` + `tasks_log_activity` ไม่นับการล้างหัวข้อจากการลบหัวข้อเป็นการแก้งาน / restore จับคู่หัวข้อด้วยชื่อ+สังกัด / ห้ามแก้ข้อมูลงานเดิมด้วยการลบหัวข้อโดยไม่ได้รับอนุมัติ / BR-52 งานใหม่ default `dueDate` = วันนี้ ยกเว้น `long_term`
- ตรวจงาน (FR-27, BR-53..56): `tasks.reviewer_id` มีค่าเฉพาะใน `review` (store ล้างเมื่อย้ายออก, `save_board_changes` บังคับซ้ำและสร้าง/ยกเลิก `task_reviews`) / ผู้ตรวจตัดสินที่ `/reviews` ผ่าน `review_decide()` / รายชื่อผู้ตรวจโหลดด้วย service role ใน `src/lib/people.ts` (id + ชื่อ + สังกัด) ส่งผ่าน `ReviewInfoProvider` / แจ้งเตือนสร้างโดย trigger เท่านั้น กระดิ่ง `NotificationBell` ดึงผ่าน server action `loadNotifications()` / backup รวม `task_reviews` (ไม่รวม notifications) restore ตั้ง `app.restoring` กันแจ้งเตือน / ลบ test user ต้องลบ notifications → task_reviews ก่อน (`e2e/support/users.ts`)
- เวลาที่ใช้ (FR-28, BR-57, แก้ไข v1.7.0): `tasks.duration_minutes` มีค่าเฉพาะ `done` (store ล้างเมื่อเปลี่ยนคอลัมน์) / บังคับ ≥ 1 ทุกครั้งที่เข้า done: ลาก/เมนูย้ายเปิด `DurationPromptDialog` ก่อน `moveTask` (ยกเลิก = ไม่ย้าย) + `setDuration`, `missingDuration()` ตรงกับ `save_board_changes` (create หรือมี move เข้า done) / ผู้ตรวจผ่าน = 0 / ไม่มีค่าแสดง "0 นาที" ไม่แก้ข้อมูลเดิม / `formatDuration()` ใน `src/lib/board/rules.ts` / สถิติเวลาในอนาคตใช้ค่านี้ก่อน `completed_at − started_at`
- การ์ดและเวลา (FR-29, BR-58): บรรทัดรายละเอียด `truncate` / เวลาแสดงด้วย `formatThaiDateTime()`, ช่องในหน้าต่างเป็น `datetime-local` ผ่าน `toDateTimeInput()` / `dateTimeInputToTimestamp()` (เวลาไทย) / ประวัติการย้ายโหลดใน `loadBoard()` (join tasks ด้วย `!inner`) เก็บใน store `history` และต่อท้ายด้วย moves ที่บันทึกแล้วใน `applySaved` / `arrivedAt()`, `movesOf()` ใน `src/lib/board/history.ts`
- Security headers (v1.4.0) ตั้งใน `next.config.ts` `headers()` / `task_reviews`: เจ้าของ/admin insert ได้เฉพาะคำขอเปล่า และ update ได้เฉพาะคอลัมน์ status/decided_by/decided_at เป็น `withdrawn` (column grant) — ผลตรวจผ่าน `review_decide()` เท่านั้น
- ทีมวันนี้ (FR-33, BR-61, 62): หน้า `/team` (หัวหน้า + admin) อ่านจาก `team_day_status(p_date, p_unit_id)` (security invoker) ผ่าน `loadTeamDay()` ใน `src/lib/team/load.ts` / "บันทึกแล้ว" = เจ้าของทำเองใน `board_activity` หรือ `task_history` / `board_activity` เขียนโดย trigger `tasks_log_activity()` (security definer, ข้ามเมื่อไม่มี auth.uid() หรือ `app.restoring`) ไม่อยู่ใน backup ลบตามโปรไฟล์ (cascade) / ตัวเลขบนเมนูจาก `countMissingToday()` → `team_missing_count()` (ฟังก์ชันเบา เรียกทุกหน้า ห้ามเปลี่ยนไปใช้ `team_day_status()`) / ลิงก์ "ดูบอร์ด" ส่งปีของวันนั้นตาม `year_type` ของเจ้าของ (`boardYearOfDay()`) / Dashboard ซ่อนบัญชี admin ที่ไม่มีงานในปีนั้น (ตารางรายคน + dropdown) / เกณฑ์ค้าง 3/2 วันทำการอยู่ในฟังก์ชัน SQL / ตัวกรองวันที่บนบอร์ด `BoardFilter.day` + `touchedOn()` เปิดจากลิงก์ด้วย `?date=` (`boardHref({ date })`)
- Dashboard ตามหัวข้อ (FR-32, BR-65 — v1.6.0): key `presets` ใน `dashboard_summary()` (ทุกงานของปี แยก `title_preset_id`, null = ไม่ระบุ อยู่ท้าย) → `PresetRow` / `presetLabels()` ใน `src/lib/dashboard/summary.ts` / `PresetChart` (สี `--chart-done` / `--chart-open` ผ่าน validator ทั้ง light/dark) + `PresetTable` ซึ่งเป็น table view อยู่แล้ว
- ลิงก์เอกสาร (FR-34, BR-66): `tasks.document_url` (check http(s) ≤ 2000) / `isValidDocumentUrl()` / key ไม่มีใน payload = คงค่าเดิม (เหมือน `title_preset_id`) / `DocumentLink` บนการ์ดหยุด pointer/click ไม่ให้ลากหรือเปิดหน้าต่าง
- เรียงคอลัมน์ (FR-35, BR-67): `sortColumn()` / `arrivalTime()` ใน `src/lib/board/sort.ts`, `useColumnSort()` (localStorage `kanban:column-sort`) / เรียงตามวันแล้ว `onDragEnd` ไม่ reorder ในคอลัมน์เดียวกัน
- คลังงานเสร็จ (FR-36, BR-68): `isArchivedDone()` ใน `src/lib/board/archive.ts` (7 วันตามวันที่ไทย ไม่เก็บใน DB) / บอร์ดซ่อนเฉพาะตอนไม่มีตัวกรอง / หน้า `/archive` ใช้ `loadBoard()` + `BoardStoreProvider` + `PresetInfoProvider` เหมือนบอร์ด (`archiveHref()`) ใช้กติกา `?user=` เดียวกับบอร์ด / แก้ไขในคลัง (FR-40, BR-74 — v1.11.0): กดแถว → `TaskDialog` (`locked` = `isArchiveLocked()` ยกเว้น admin) → OK/ลบ แล้ว `useBoardSave().save()` ทันที / บอร์ดล็อกการลากและเมนูย้ายของงานในคลัง (`isMoveLocked`) / `save_board_changes` ปฏิเสธการเปลี่ยนสถานะ วันเริ่ม วันเสร็จ กำหนดเสร็จ ปี ของงานในคลังถ้าไม่ใช่ `is_admin()` / `UserMenu` ในหัวเว็บ ออกจากระบบผ่าน `requestLeave()` (`src/lib/leave-request.ts`) ให้ `UnsavedGuard` ถามก่อน
- งานตรวจบนบอร์ดผู้ตรวจ (FR-37, BR-69..71 — v1.8.0): `tasks.review_of_task_id` / trigger `task_reviews_open_review_task` → `review_task_open()` สร้าง "ตรวจ: …" ใน in_progress, trigger `tasks_sync_review_tasks` ย้ายไป done/ลบตามงานเจ้าของ (security definer, ตั้ง `app.review_sync` ให้ `tasks_log_activity` ข้าม, ข้ามเมื่อ `app.restoring`) / `board_year_of()` = `currentBoardYear()` ฝั่ง SQL / `save_board_changes` ห้ามเปลี่ยนคอลัมน์งานตรวจ, client ล็อกการลาก + เมนู "ไปหน้าตรวจงาน" / `review_decide(..., p_minutes)` / backfill `20261202160000` insert อย่างเดียว
- แจ้งเตือนทันที (FR-38, BR-72 — v1.9.0): `notifications` อยู่ใน publication `supabase_realtime` / `NotificationBell` (รับ `userId`) สมัคร postgres_changes INSERT กรอง `user_id` (ตั้ง `realtime.setAuth` ก่อน) → `load()` เดียว: โหลด feed แล้ว `freshNotifications()` (ไม่ซ้ำ ไม่ toast ตอนโหลดครั้งแรก ≤ 3) → `toast()` (sonner, `<Toaster>` ใน `(app)/layout.tsx` มุมขวาล่าง) + event `kanban:notification` (`src/lib/notifications/live.ts`) ให้ `/reviews` refresh / โหลดเมื่อ mount, กลับมาที่แท็บ, เชื่อม Realtime (ใหม่) / ดึงทุก 2 นาทีเฉพาะ `live` ไม่ใช่ on (v1.9.1 ลดภาระ ~90%) / `data-live` บนกระดิ่งไว้ให้ e2e รอ
- หน้ารวมแจ้งเตือน (FR-39, BR-73 — v1.10.0): `/notifications` (`ROUTES.notifications`) หน้าละ 30 ด้วย `.range()` / แปลงแถวด้วย `toItems()` ใน `src/lib/notifications/items.ts` (server-only, ไม่อยู่ในไฟล์ "use server") / กระดิ่ง `BELL_SIZE` 15 + `hiddenUnread` + "ดูทั้งหมด" / เปิดกระดิ่งหรือหน้า = `markNotificationsRead(ids ที่เห็น)` ปุ่มอ่านทั้งหมด = `markAllNotificationsRead()` / event `kanban:notifications-read` ให้กระดิ่งโหลดใหม่
- การ์ดกะทัดรัด (FR-25, BR-50): `useCardDensity()` เก็บใน localStorage `kanban:card-density` (ค่าเริ่มต้นตอน SSR = ปกติ) ส่ง `compact` ไปที่ `TaskCardContent`
- ร่างใน localStorage key `kanban:draft:<ownerId>:<year>` ลบเมื่อบันทึกสำเร็จ / ทิ้ง / ออกจากระบบ (`BoardDraft` โหลดแบบ client-only)

### Auth
- Login = เลือกชื่อจาก dropdown (BR-20) — รายชื่อโหลดด้วย service role ใน `src/lib/accounts.ts` (เฉพาะ id + ชื่อ + สังกัด ของบัญชีที่ใช้งานอยู่) / username สร้างอัตโนมัติ `generateUsername()` → `<username>@kanban.local` (BR-21) ไม่แสดงใน UI / ชื่อ-นามสกุลของบัญชีที่ใช้งานอยู่ห้ามซ้ำ (`isNameTaken`)
- สังกัดงาน `units` ตายตัว 4 งาน (BR-29: วิชาการ, บริหารทั่วไป, แผนงาน, พัฒนาทักษะดิจิทัล) / ตำแหน่ง admin แก้เท่านั้น (BR-30) / ผู้ใช้แก้ชื่อ + `year_type` ของตัวเองผ่าน `updateOwnProfile` (BR-31) / บอร์ดใช้ `year_type` ของเจ้าของบอร์ด
- Role: `user` / `head` (หัวหน้างาน, BR-60) / `admin` — แปลงด้วย `toUserRole()`, ป้ายไทย `ROLE_LABEL`, กติกาใน `src/lib/roles.ts` (`managesOthers`, `mustChangeBeforeUse`) / หัวหน้า: หน้าที่ admin เห็นทุกคน (บอร์ด, Dashboard, ปฏิทินวันลา) ใช้ `managesOthers()` แล้วให้ RLS กรอง ส่วนเลือกสังกัดและบันทึกวันลาแทนยังเป็น admin เท่านั้น
- `must_change_password = true` → ผู้ใช้ทั่วไป**ไม่บล็อก** แสดงแถบเตือน `DefaultPasswordBanner` ทุกหน้าจนกว่าจะเปลี่ยนรหัสที่ `/profile` (FR-02 แก้ไข 20 พ.ย. 2026) / **admin และหัวหน้างานถูกบล็อก (BR-59 v1.4.0, BR-60 v1.5.0)**: login + proxy + `requireProfile()` ส่งไป `/profile?reason=admin-must-change-password` (หน้าโปรไฟล์/header/`updateOwnProfile` เรียก `requireProfile({ allowMustChange: true })`), `requireAdminApi` ตอบ 403 และ `is_admin()` ใน DB คืน false / รหัสใหม่ ≥ 8 (`MIN_PASSWORD_LENGTH`)
- proxy (`src/proxy.ts`) ตรวจแค่ login แล้วหรือยัง และบัญชีถูกปิดหรือไม่
- หน้าและ Server Action ต้องเรียก `requireProfile()` / `requireAdmin()` จาก `src/lib/auth.ts` เสมอ ไม่พึ่ง proxy อย่างเดียว

### Code style
- TypeScript strict ห้าม `any` ถ้าเลี่ยงได้ สร้าง type ของ DB ด้วย `npx supabase gen types`
- ข้อความบน UI และ error ที่ผู้ใช้เห็นเป็นภาษาไทย / ชื่อตัวแปร ฟังก์ชัน คอมเมนต์ในโค้ด เป็นภาษาอังกฤษ
- ค่าสถานะใช้ตามสเปก: `long_term`, `short_term`, `in_progress`, `review`, `done`
- ธีม: สีแบรนด์อยู่ใน `src/app/globals.css` (ม่วง ม.พะเยา `#8D38C9` = primary, ทอง ICT `#996600` = `brand-gold`) ใช้ token (`bg-primary`, `text-brand-gold`) ไม่ hardcode hex / สีสถานะ pastel + ไอคอนอยู่ที่ `src/components/board/status-style.ts` (ไม่ใช้สีม่วงกับสถานะ) / ไอคอนใช้ `lucide-react` / ฟอนต์ Inter (ละติน+ตัวเลข) + IBM Plex Sans Thai
- component เล็กและแยกหน้าที่ชัดเจน ไม่สร้าง abstraction ที่ยังไม่จำเป็น

## Workflow

1. ทำทีละ milestone (ดูตารางใน `docs/requirements.md` หัวข้อ 10) บน branch ของตัวเอง เช่น `m5-board`
2. วางแผนก่อนแก้ไฟล์: บอกไฟล์ที่จะสร้าง/แก้ และจุดที่สเปกไม่ชัด แล้วรออนุมัติ
3. ถ้าสเปกไม่ชัดหรือขัดกันเอง ให้ถาม อย่าเดา
4. ก่อนจบงาน: `npm run build`, `npm run lint`, `npm test` และ `npm run test:e2e` ต้องผ่าน เพิ่ม e2e test ของ FR ที่ทำใน `e2e/` และสรุปวิธีทดสอบด้วยมือ
   - กัน AI slop (2 ธ.ค. 2026): (ก) แก้ test เดิมได้เฉพาะเมื่อพฤติกรรมเปลี่ยนตามที่สั่ง และสรุปใน summary ว่าแก้ test ไหน เพราะอะไร (ข) `create or replace` ฟังก์ชัน SQL: คัดลอกจากนิยามล่าสุด แล้วแสดง diff ของฟังก์ชันเทียบเวอร์ชันก่อน (ต้องเห็นเฉพาะบรรทัดที่ตั้งใจ) (ค) ไม่แก้ไฟล์นอกแผน/ไม่ "ปรับปรุงไปด้วย" ถ้าไม่ได้สั่ง — งานทำความสะอาดเป็น commit แยก
5. ข้อความ commit: `feat(FR-08): drag and drop between columns`
6. **เวอร์ชัน (SemVer, เริ่ม 25 พ.ย. 2026)** — ทุกครั้งที่ขึ้น prod: แก้บั๊กอย่างเดียว = PATCH, มีความสามารถใหม่ = MINOR (PATCH เป็น 0), เปลี่ยนจนวิธีใช้เดิมใช้ไม่ได้/ต้องย้ายข้อมูล = MAJOR / เสนอเลขในแผนให้ผู้ใช้อนุมัติ → `npm version X.Y.Z --no-git-tag-version` (package.json + lock) → เพิ่มหัวข้อบนสุดใน `CHANGELOG.md` (ภาษาไทย สำหรับผู้ใช้, `## [X.Y.Z] - YYYY-MM-DD` + `### เพิ่ม` / `### แก้ไข` / `### เปลี่ยน`) → commit `release: vX.Y.Z` → หลัง merge ขึ้น main: `git tag vX.Y.Z` + `git push origin vX.Y.Z` / unit test บังคับว่าหัวข้อบนสุดของ CHANGELOG = เวอร์ชันใน package.json
   - แสดงผล: `AppFooter` (ทุกหน้าใน `(app)` + หน้า login) "เวอร์ชัน X.Y.Z · <commit 7 ตัว>" — ค่าฝังตอน build ใน `next.config.ts` (`NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_COMMIT_SHA` จาก `VERCEL_GIT_COMMIT_SHA` หรือ git, `APP_CHANGELOG` = เนื้อหา CHANGELOG.md) / หน้า `/changelog` ("มีอะไรใหม่") ต้อง login อ่านผ่าน `parseChangelog()` ใน `src/lib/changelog.ts`
   - git tag ย้อนหลัง: v1.0.0 = c0ca357, v1.1.0 = 6865ee3, v1.2.0 = b994585, v1.2.1 = 5b3a086

## Progress

- [x] M1 ตั้งโปรเจกต์
- [x] M2 ฐานข้อมูล + RLS
- [x] M3 Login (FR-01–03)
- [x] M4 จัดการผู้ใช้ (FR-04–06)
- [x] M5 บอร์ด (FR-07, 08, 12)
- [x] M6 การบันทึก (FR-09, 10)
- [x] M7 ส่วน Admin (FR-11, 18–20)
- [x] M8 Dashboard (FR-13, 14, 16)
- [x] วันลา (FR-22)
- [x] สำรอง/กู้คืนข้อมูล (FR-23)
- [x] แถบวันนี้ลา/วันหยุด + ปฏิทินวันลา + วันหยุดราชการ (FR-24) + การ์ดกะทัดรัด (FR-25) + หัวข้องานสำเร็จรูป / กำหนดเสร็จเริ่มต้นวันนี้ (FR-26)
- [x] ปรับความปลอดภัย (v1.4.0, FR-30)
- [x] เลขเวอร์ชันบนทุกหน้า + หน้า "มีอะไรใหม่" (v1.3.0)
- [x] Tag ผู้ตรวจ + หน้าตรวจงาน + แจ้งเตือนในระบบ (FR-27) + เวลาที่ใช้เป็นนาที (FR-28) + รายละเอียด/วันเวลาบนการ์ด (FR-29)
- [x] หัวหน้างาน (FR-21, BR-60) + บุคลากร 4 งาน + ทีมวันนี้/ตัวกรองวันที่ (FR-33, BR-61, 62) (v1.5.0)
- [x] Dashboard ตามหัวข้องาน (FR-32, BR-65) (v1.6.0)
- [x] แก้ไข/ลบงานในคลังงานเสร็จ ล็อกวันเวลาและสถานะ ยกเว้น admin (FR-40) (v1.11.0)
- [x] หน้ารวมแจ้งเตือน (FR-39) (v1.10.0)
- [x] แจ้งเตือนเด้งทันที + toast (FR-38) (v1.9.0) / ยังไม่ทำ (ยังไม่อนุมัติ): บอร์ดอัปเดตเองเมื่อคนอื่นเปลี่ยนงาน (แถบแจ้ง + โหลดอัตโนมัติเมื่อไม่มีรายการค้าง)
- [x] งานตรวจบนบอร์ดผู้ตรวจ + เวลาที่ใช้ตรวจ (FR-37) (v1.8.0)
- [x] v1.7.1 แก้จากการตรวจ slop: backup/บอร์ด/คลัง แบ่งหน้า `fetchAll()`, Dashboard ไม่นับ 0 นาที, ข้อความเตือนออกจากระบบ, ล้างความคืบหน้า / ยังเหลือ (ยังไม่อนุมัติ): ลบงานใหม่ระหว่างบันทึกแล้วงานกลับมา, โหลดใหม่ตอนชนไม่อัปเดตประวัติ, ย้าย A→B→A ไม่นับ, restore งานรอตรวจไม่คืน reviewer_id + ทำความสะอาดโค้ด
- [x] บังคับนาทีเมื่อเข้า done (FR-31 ส่วนแรก) + ลิงก์เอกสาร (FR-34) + เรียงคอลัมน์ (FR-35) + คลังงานเสร็จ/เมนูผู้ใช้ (FR-36) (v1.7.0)
- [ ] FR-31 ส่วนวิเคราะห์ระยะเวลางาน (แท็บใน Dashboard) / ภาระงานและความตรงเวลา (เสนอ ยังไม่อนุมัติ)
- [ ] ข้อเสนอจากการตรวจตัวกรอง 30 พ.ย. 2026 (ยังไม่อนุมัติ): ตัวกรองบอร์ดคงอยู่ตอนหัวหน้า/admin สลับคน, ปุ่มลัดวันที่ (วันนี้/เมื่อวาน/7 วัน), Dashboard ตัวกรองเดือน, กดชื่อในตารางรายคน / ความเร็ว: `dashboard_summary` ของ admin ~3 วินาทีที่ข้อมูล ~21k งาน (วัดด้วยข้อมูลจำลอง) ควรปรับตอนทำ FR-31
- [x] backup/restore ไฟล์ใหญ่ + แจ้งเตือนขนาด (v1.12.0) — ดาวน์โหลดแบบ stream ไม่จัดย่อหน้า, กู้คืนแบ่งชุด, ประมาณขนาดในหน้า Admin / **เกณฑ์ต่อไป: ไฟล์จริงเกิน ~50 MB (แถบเตือนแดง) ให้วางแผนบีบอัด gzip หรือแยก backup ตามปี** (ประเมิน 3 ธ.ค. 2026: ~1.46 KB/งาน, ~20,000 งาน/ปี ≈ 29 MB/ปี)
- [ ] **(อนาคต) backup แยกตามปีงบ** (บันทึก 4 ธ.ค. 2026 ตามที่ผู้ใช้สั่ง) — ทำเมื่อแถบเตือนขนาด backup ขึ้นสีแดง (≥ 50 MB) หรือเมื่อผู้ใช้สั่ง: ตัวเลือกดาวน์โหลด "ปีงบ …" / "ทุกปี" (ทุกปีใช้ก่อนขึ้น prod) แต่ละไฟล์สมบูรณ์ในตัว (งานของปี + ประวัติ + คำขอตรวจ + ข้อมูลอ้างอิงผู้ใช้/หมวดหมู่/หัวข้อ/วันหยุด) กู้คืนได้ด้วยกลไกเดิม / ต้องตัดสินใจ: วันลาแบ่งตามช่วงวันที่ของปีงบไหม, งานที่ยกข้ามปี (FR-15) อยู่ไฟล์ไหน / ไม่ใช้ incremental (ตัดสินแล้ว 2 ธ.ค. 2026)
