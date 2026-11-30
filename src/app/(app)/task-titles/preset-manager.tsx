"use client";

import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { useState, useTransition, type FormEvent } from "react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  duplicateUnits,
  matchingPresets,
  normalizePresetName,
  PRESET_NAME_MAX,
  validatePresetName,
  type TitlePreset,
} from "@/lib/admin/task-titles";
import { cn } from "@/lib/utils";
import { createPreset, deletePreset, movePreset, renamePreset, type PresetActionResult } from "./actions";

export type PresetRow = TitlePreset & { usage: number };
export type Scope = { unitId: string | null; label: string; editable: boolean };

const scopeKey = (unitId: string | null) => unitId ?? "";

/** BR-64: add (with a quick list of every preset), rename, reorder and remove presets per scope. */
export function PresetManager({
  presets,
  scopes,
  unitNames,
  showDuplicates,
}: {
  presets: PresetRow[];
  scopes: Scope[];
  unitNames: Record<string, string>;
  showDuplicates: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const editable = scopes.filter((s) => s.editable);
  const [target, setTarget] = useState(scopeKey(editable[0]?.unitId ?? null));
  const [newName, setNewName] = useState("");
  const scopeName = (unitId: string | null) => (unitId ? (unitNames[unitId] ?? unitId) : "หัวข้อกลาง");

  function run(action: () => Promise<PresetActionResult>, onSuccess?: () => void) {
    setError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result.ok) onSuccess?.();
      else setError(result.error);
    });
  }

  const targetUnit = target === "" ? null : target;
  const typed = normalizePresetName(newName);
  const matches = matchingPresets(newName, presets);
  const problem = typed ? validatePresetName(typed, targetUnit, presets) : null;
  const sameElsewhere = typed
    ? presets.filter((p) => p.unitId !== null && p.unitId !== targetUnit && p.name.toLocaleLowerCase("th") === typed.toLocaleLowerCase("th"))
    : [];

  function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(
      () => createPreset(newName, targetUnit),
      () => setNewName(""),
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {editable.length > 0 && (
        <form onSubmit={onCreate} className="flex flex-col gap-3 rounded-xl bg-card p-4 shadow-xs ring-1 ring-foreground/10">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            {editable.length > 1 && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-preset-scope">เพิ่มใน</Label>
                <NativeSelect id="new-preset-scope" value={target} onChange={(e) => setTarget(e.target.value)} className="sm:w-56">
                  {editable.map((s) => (
                    <option key={scopeKey(s.unitId)} value={scopeKey(s.unitId)}>
                      {s.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <div className="flex flex-1 flex-col gap-2">
              <Label htmlFor="new-preset">
                เพิ่มหัวข้องาน{editable.length === 1 ? `ใน${editable[0]!.label.replace("หัวข้อของ", "")}` : ""}
              </Label>
              <Input
                id="new-preset"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={PRESET_NAME_MAX}
                placeholder="พิมพ์เพื่อดูหัวข้อที่มีอยู่แล้วก่อน"
                autoComplete="off"
                required
              />
            </div>
            <Button type="submit" disabled={pending || Boolean(problem)} className="gap-1.5">
              <PlusIcon aria-hidden />
              เพิ่ม
            </Button>
          </div>

          {/* Quick list: every existing preset that matches, so a name can be reused (BR-64). */}
          {matches.length > 0 && (
            <div className="flex flex-col gap-1.5" data-testid="preset-suggestions">
              <p className="text-xs text-muted-foreground">หัวข้อที่มีอยู่แล้ว กดเพื่อใช้ชื่อเดียวกัน</p>
              <ul className="flex flex-wrap gap-1.5">
                {matches.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => setNewName(p.name)}
                      className="rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-primary/10 hover:text-primary"
                    >
                      {p.name}
                      <span className="text-muted-foreground"> · {scopeName(p.unitId)} · {p.usage} งาน</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {problem && (
            <p className="text-sm text-amber-700 dark:text-amber-300" role="status" data-testid="preset-problem">
              {problem}
            </p>
          )}
          {!problem && sameElsewhere.length > 0 && (
            <p className="text-xs text-muted-foreground" role="status">
              ใช้ชื่อเดียวกับหัวข้อของ{sameElsewhere.map((p) => scopeName(p.unitId)).join(", ")} ช่วยให้สรุปข้ามงานได้ง่าย
            </p>
          )}
        </form>
      )}

      <FormMessage error={error} />

      {scopes.map((scope) => {
        const list = presets.filter((p) => p.unitId === scope.unitId);
        return (
          <section key={scopeKey(scope.unitId)} className="flex flex-col gap-2" data-testid={`preset-scope-${scopeKey(scope.unitId) || "shared"}`}>
            <h2 className="flex items-center gap-2 font-semibold">
              {scope.label}
              {!scope.editable && <span className="text-xs font-normal text-muted-foreground">ดูอย่างเดียว</span>}
            </h2>
            {list.length === 0 ? (
              <p className="rounded-xl px-4 py-4 text-center text-sm text-muted-foreground ring-1 ring-foreground/10">
                ยังไม่มีหัวข้อ
              </p>
            ) : (
              <ol
                className="flex flex-col divide-y overflow-hidden rounded-xl bg-card shadow-xs ring-1 ring-foreground/10"
                aria-busy={pending}
                data-testid="preset-list"
              >
                {list.map((preset, index) => {
                  const dupes = showDuplicates ? duplicateUnits(preset, presets) : [];
                  return (
                    <li key={preset.id} data-preset={preset.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="font-medium">{preset.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums" data-testid="preset-usage">
                          ใช้อยู่ {preset.usage} งาน
                          {dupes.length > 0 && (
                            <span className="ml-2 inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                              <TriangleAlertIcon className="size-3" aria-hidden />
                              ซ้ำกับ{dupes.map((u) => unitNames[u] ?? u).join(", ")}
                            </span>
                          )}
                        </span>
                      </div>
                      {scope.editable && (
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`เลื่อน ${preset.name} ขึ้น`}
                            disabled={pending || index === 0}
                            onClick={() => run(() => movePreset(preset.id, -1))}
                          >
                            <ArrowUpIcon aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`เลื่อน ${preset.name} ลง`}
                            disabled={pending || index === list.length - 1}
                            onClick={() => run(() => movePreset(preset.id, 1))}
                          >
                            <ArrowDownIcon aria-hidden />
                          </Button>
                          <RenamePresetDialog preset={preset} disabled={pending} />
                          <DeletePresetDialog preset={preset} disabled={pending} onDelete={() => run(() => deletePreset(preset.id))} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}

function DeletePresetDialog({ preset, disabled, onDelete }: { preset: PresetRow; disabled: boolean; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} aria-label={`ลบ ${preset.name}`} />}>
        <Trash2Icon aria-hidden />
        ลบ
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ลบหัวข้อ &ldquo;{preset.name}&rdquo;?</DialogTitle>
          <DialogDescription>
            {preset.usage > 0
              ? `งาน ${preset.usage} งานที่ใช้หัวข้อนี้จะกลายเป็น "ไม่ระบุ" (ชื่องานและข้อมูลอื่นไม่เปลี่ยน)`
              : "ยังไม่มีงานใช้หัวข้อนี้"}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>ยกเลิก</DialogClose>
          <Button
            type="button"
            variant="destructive"
            className={cn("gap-1.5")}
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            ลบหัวข้อ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RenamePresetDialog({ preset, disabled }: { preset: PresetRow; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "");
    setError(undefined);
    startTransition(async () => {
      const result = await renamePreset(preset.id, name);
      if (result.ok) setOpen(false);
      else setError(result.error);
    });
  }

  const inputId = `rename-preset-${preset.id}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(undefined);
      }}
    >
      <DialogTrigger
        render={<Button variant="outline" size="sm" disabled={disabled} aria-label={`แก้ชื่อ ${preset.name}`} />}
      >
        แก้ชื่อ
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>แก้หัวข้องาน</DialogTitle>
          </DialogHeader>
          <FormMessage error={error} />
          <div className="flex flex-col gap-2">
            <Label htmlFor={inputId}>หัวข้องาน</Label>
            <Input id={inputId} name="name" defaultValue={preset.name} maxLength={PRESET_NAME_MAX} required />
            <p className="text-xs text-muted-foreground">งาน {preset.usage} งานที่ใช้หัวข้อนี้จะแสดงชื่อใหม่</p>
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>ยกเลิก</DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? "กำลังบันทึก…" : "บันทึก"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
