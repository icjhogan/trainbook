"use client";

import { useEffect, useRef, useState } from "react";
import type { Exercise } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { uploadWorkoutImage } from "@/lib/supabase/storage";

type DraftPhoto = { path: string; preview: string; lifts: Exercise[] };

function discard(path: string) {
  void createClient().storage.from("workout-images").remove([path]);
}

// Keep the proposed lifts separate until Save. The athlete can keep typing during
// extraction, change shorthand, or discard the whole photo without rolling back edits.
export function useLiftPhoto(dateIso: string) {
  const [photo, setPhoto] = useState<DraftPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const unsaved = useRef("");

  useEffect(() => () => {
    request.current?.abort();
    if (unsaved.current) discard(unsaved.current);
  }, []);

  const preview = photo?.preview;
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function remove() {
    request.current?.abort();
    if (unsaved.current) discard(unsaved.current);
    unsaved.current = "";
    setPhoto(null);
    setError("");
    setBusy(false);
  }

  async function read(source: File | string) {
    let path = typeof source === "string" ? source : "";
    if (busy) return;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    try {
      if (typeof source !== "string") {
        const client = createClient();
        const { data: { user } } = await client.auth.getUser();
        if (signal.aborted) return;
        if (!user) {
          setError("Sign in to attach a photo.");
          return;
        }
        path = await uploadWorkoutImage(client, user.id, source);
        if (signal.aborted) return discard(path);
        unsaved.current = path;
        setPhoto({ path, preview: URL.createObjectURL(source), lifts: [] });
      }
      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imagePath: path, mode: "lifts", dateIso }),
        signal,
      });
      if (!res.ok) throw new Error("Extraction failed");
      const { exercises } = await res.json();
      if (signal.aborted) return;
      if (!Array.isArray(exercises) || !exercises.length) {
        setError("No lifts found for this entry. Try a closer crop of one session or keep just the photo.");
        return;
      }
      setPhoto((prev) => prev && { ...prev, lifts: exercises });
    } catch {
      if (!signal.aborted) setError(path
        ? "Couldn’t read lifts. Retry or save with just the photo."
        : "Couldn’t attach the photo. Check your connection and try again.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  // After submission a network error can mean the row actually saved. Never delete
  // an image that may already be referenced by a persisted workout.
  function submitted() {
    unsaved.current = "";
  }

  return { photo, setPhoto, busy, error, read, remove, submitted };
}

export function LiftPhoto({ draft }: { draft: ReturnType<typeof useLiftPhoto> }) {
  const { photo, setPhoto, busy, error, read, remove } = draft;
  const input = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  const button = "min-h-11 text-caption text-[var(--color-secondary)] active:opacity-60";

  return (
    <div className="mt-2">
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void read(file);
      }} />
      {!photo && !busy && (
        <button type="button" onClick={() => input.current?.click()} className={`${button} flex items-center gap-2`}>
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="m21 15-5-5L5 21" />
          </svg>
          Add lifts from photo
        </button>
      )}
      {(busy || photo) && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
          {photo && (
            <button type="button" className="flex items-center gap-2 text-caption" aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.preview} alt="" className="size-11 object-cover rounded-md" />
              {expanded ? "Hide photo" : "View photo"}
            </button>
          )}
          {busy && <span role="status" className="text-caption">{photo ? "Reading lifts…" : "Uploading…"}</span>}
          <button type="button" className={button} onClick={() => { remove(); setExpanded(false); }}>
            {busy ? "Cancel" : "Remove import"}
          </button>
        </div>
      )}
      {expanded && photo && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={photo.preview} alt="Lift sheet" className="mt-2 w-full rounded-lg" />
      )}
      {error && (
        <p role="alert" className="text-caption text-[var(--color-flag-text)] mt-2">
          {error}
          {photo && <button type="button" className="ml-2 min-h-11 underline" onClick={() => void read(photo.path)}>Retry</button>}
        </p>
      )}
      {photo && photo.lifts.length > 0 && (
        <div className="mt-3 space-y-2">
          <p role="status" className="text-caption text-[var(--color-secondary)]">
            {photo.lifts.length === 1 ? "1 lift" : `${photo.lifts.length} lifts`} from photo. Edit what changed or remove anything you skipped.
          </p>
          {photo.lifts.map((lift, i) => (
            <LiftEditor key={i} lift={lift}
              onChange={(next) => setPhoto({ ...photo, lifts: photo.lifts.map((ex, j) => i === j ? next : ex) })}
              onRemove={() => setPhoto({ ...photo, lifts: photo.lifts.filter((_, j) => j !== i) })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function LiftEditor({ lift, onChange, onRemove }: {
  lift: Exercise;
  onChange: (next: Exercise) => void;
  onRemove: () => void;
}) {
  const input = "block w-full min-w-0 bg-transparent text-[15px] text-[var(--color-text)] py-1";
  return (
    <div className="glass-input rounded-[var(--radius-sm)] px-3 pb-2">
      <div className="flex items-center">
        <input aria-label="Lift name" className={`${input} font-medium`} value={lift.description}
          onChange={(e) => onChange({ ...lift, description: e.target.value })} />
        <button type="button" className="size-11 -mr-3 shrink-0 text-[var(--color-secondary)] text-lg"
          aria-label={`Remove ${lift.description}`} onClick={onRemove}>×</button>
      </div>
      <div className="grid grid-cols-[1fr_1fr_2fr_1.5fr] gap-2">
        {(["sets", "reps", "load", "rest"] as const).map((field) => {
          const numeric = field === "sets" || field === "reps";
          return (
            <label key={field} className="min-w-0 text-caption text-[var(--color-secondary)]">
              {field}
              <input className={input} placeholder="—" value={lift[field] ?? ""}
                inputMode={numeric ? "numeric" : "text"}
                onChange={(e) => {
                  const value = e.target.value;
                  if (numeric && value && !/^[1-9]\d{0,4}$/.test(value)) return;
                  onChange({ ...lift, [field]: value ? (numeric ? Number(value) : value) : null });
                }} />
            </label>
          );
        })}
      </div>
      <input aria-label="Lift notes" className="w-full text-caption text-[var(--color-secondary)] py-1"
        placeholder="Add a note" value={lift.notes ?? ""}
        onChange={(e) => onChange({ ...lift, notes: e.target.value || null })} />
    </div>
  );
}
