"use client";

import { TimerIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DURATION_MAX } from "@/lib/board/rules";

/** A task waiting to enter "เสร็จแล้ว" until its minutes are known (BR-57). */
export type PendingDone = { id: string; title: string; position: number };

/**
 * BR-57 (2 Dec 2026): asked when a card is dragged or moved into "เสร็จแล้ว". The card only
 * moves once minutes are given; cancelling leaves it where it was.
 */
export function DurationPromptDialog({
  pending,
  onConfirm,
  onCancel,
}: {
  pending: PendingDone | null;
  onConfirm: (minutes: number) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={pending !== null} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {pending && <DurationForm key={pending.id} title={pending.title} onConfirm={onConfirm} onCancel={onCancel} />}
      </DialogContent>
    </Dialog>
  );
}

function DurationForm({
  title,
  onConfirm,
  onCancel,
}: {
  title: string;
  onConfirm: (minutes: number) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const minutes = Number(value.trim());
        if (value.trim() === "" || !Number.isInteger(minutes) || minutes < 1 || minutes > DURATION_MAX) {
          setError(`กรุณากรอกเวลาที่ใช้เป็นจำนวนเต็ม 1–${DURATION_MAX.toLocaleString("th-TH")} นาที`);
          return;
        }
        onConfirm(minutes);
      }}
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <TimerIcon className="size-5 text-primary" aria-hidden />
          ใช้เวลาไปกี่นาที?
        </DialogTitle>
        <DialogDescription>{title} — กรอกเวลาที่ใช้ทำงานนี้ก่อนย้ายไป &ldquo;เสร็จแล้ว&rdquo;</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        <Label htmlFor="duration-prompt">ใช้เวลา (นาที)</Label>
        <Input
          id="duration-prompt"
          type="number"
          inputMode="numeric"
          min={1}
          max={DURATION_MAX}
          step={1}
          placeholder="เช่น 45"
          autoFocus
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          aria-invalid={error !== null}
          aria-describedby={error ? "duration-prompt-error" : undefined}
        />
        {error && (
          <p id="duration-prompt-error" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          ยกเลิก
        </Button>
        <Button type="submit">ย้ายไปเสร็จแล้ว</Button>
      </DialogFooter>
    </form>
  );
}
