"use client";

import { createClient } from "@/lib/supabase/client";
import { uploadWorkoutImage } from "@/lib/supabase/storage";
import { WorkoutForm } from "@/components/workout-form";
import { WorkoutReviewCard } from "@/components/workout-review-card";
import { Toast } from "@/components/toast";
import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import type { ExtractedWorkout } from "@/lib/types";
import { normalizeEventFocus } from "@/lib/event-focus";
import { formatDateLabel, isValidDateIso, resolveEntryDateIso } from "@/lib/workout-utils";
import { emptyExercise } from "@/lib/workout-shorthand";

const LOADING_MESSAGES = [
  "Reading your handwriting...",
  "Deciphering those splits...",
  "Figuring out the rest intervals...",
  "Parsing your coaching cues...",
  "Almost got it...",
  "Recognizing the workout structure...",
  "Extracting the details...",
  "Making sense of the margins...",
  "Spotting the technical notes...",
  "Translating notebook to data...",
];

type UploadState = "capture" | "uploading" | "extracting" | "confirm";

export default function UploadPage() {
  const [state, setState] = useState<UploadState>("capture");
  const [imagePreview, setImagePreview] = useState("");
  const [imagePath, setImagePath] = useState("");
  const [workouts, setWorkouts] = useState<ExtractedWorkout[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [loadingMsg, setLoadingMsg] = useState(LOADING_MESSAGES[0]);
  // Backfill aids: a session year anchor (ephemeral) and the carry-forward from the last
  // manual save, so the rapid-repeat loop defaults each new entry sensibly.
  const [anchorYear, setAnchorYear] = useState("");
  const [entryMode, setEntryMode] = useState<"photo" | "manual">("photo");
  const [entryKey, setEntryKey] = useState(0); // bumped per fresh manual entry to remount the form
  const carryRef = useRef<{ date_iso: string; workout_type: string; event_focus: string[] }>({
    date_iso: "",
    workout_type: "Practice",
    event_focus: [],
  });
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const supabase = createClient();

  // A fresh blank manual entry: date sticky to the last save (else the anchor year, else
  // today); workout type and events carried forward from the last manual save.
  function blankManualWorkout(): ExtractedWorkout {
    const c = carryRef.current;
    // Match the local training day when choosing a column from a weekly lift sheet.
    const now = new Date();
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const dateIso = resolveEntryDateIso(c.date_iso, anchorYear, today);
    return {
      date: formatDateLabel(dateIso),
      date_iso: dateIso,
      workout_type: c.workout_type || "Practice",
      event_focus: c.event_focus || [],
      exercises: [emptyExercise()],
      technical_cues: [],
      personal_notes: null,
      raw_text: "",
      flags: [],
    };
  }

  useEffect(() => {
    if (state !== "extracting") return;
    let i = 0;
    const interval = setInterval(() => {
      i = (i + 1) % LOADING_MESSAGES.length;
      setLoadingMsg(LOADING_MESSAGES[i]);
    }, 2800);
    return () => clearInterval(interval);
  }, [state]);

  useEffect(() => () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
  }, [imagePreview]);

  async function handleFile(file: File) {
    setEntryMode("photo");
    setImagePreview(URL.createObjectURL(file));
    setState("uploading");
    setError("");

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      const path = await uploadWorkoutImage(supabase, user.id, file);
      setImagePath(path);
      setState("extracting");

      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imagePath: path, anchorYear: anchorYear || undefined }),
      });

      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error || "Extraction failed");
      }

      const { workouts: extracted } = await res.json();
      setWorkouts(extracted);
      setState("confirm");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setImagePreview("");
      setImagePath("");
      setState("capture");
    }
  }

  async function handleSave(index: number, workout: ExtractedWorkout, path?: string) {
    if (saving) return; // guard against double-submit in the rapid-repeat loop
    setError("");
    // Block saving an unsortable date — it would persist but vanish from the feed.
    if (!isValidDateIso(workout.date_iso)) {
      setToast("Pick a valid date before saving");
      return;
    }
    const eventFocus = normalizeEventFocus(workout.event_focus);
    setSaving(true);
    try {
      // Server write funnel: persists the row AND embeds it (server-only OpenAI key).
      const res = await fetch("/api/workouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: workout.date,
          date_iso: workout.date_iso || null,
          workout_type: workout.workout_type,
          event_focus: eventFocus,
          exercises: workout.exercises,
          technical_cues: workout.technical_cues,
          personal_notes: workout.personal_notes,
          raw_text: workout.raw_text,
          flags: workout.flags,
          image_path: path || null,
        }),
      });
      if (!res.ok || res.redirected) throw new Error("Couldn’t save this entry. Check your connection and try again.");

      // Carry the confirmed date/type/events forward for the next entry (either mode).
      carryRef.current = {
        date_iso: workout.date_iso,
        workout_type: workout.workout_type,
        event_focus: eventFocus,
      };

      if (entryMode === "manual") {
        // Rapid-repeat: present a fresh entry in place.
        setEntryKey((k) => k + 1);
        setWorkouts([blankManualWorkout()]);
        setToast("saved — next entry");
      } else {
        const remaining = workouts.filter((_, i) => i !== index);
        setWorkouts(remaining);
        setToast("workout saved");
        if (remaining.length === 0) {
          // Snap-confirm loop: return to capture for the next photo, not the feed.
          setImagePreview("");
          setImagePath("");
          setState("capture");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save workout");
    } finally {
      setSaving(false);
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  }

  // Loading state
  if (state === "uploading" || state === "extracting") {
    return (
      <div className="px-5 pt-14 flex flex-col items-center justify-center min-h-[70dvh] animate-fade-in">
        {imagePreview && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={imagePreview}
            alt="Preview"
            className="w-40 rounded-[var(--radius)] shadow-sm opacity-80"
          />
        )}
        <p
          key={state === "uploading" ? "uploading" : loadingMsg}
          className="text-body text-[var(--color-secondary)] mt-6 animate-fade-in"
        >
          {state === "uploading" ? "Uploading..." : loadingMsg}
        </p>
      </div>
    );
  }

  // Confirm state
  if (state === "confirm") {
    return (
      <div className="mx-auto max-w-[430px] px-5 pt-14 pb-8 animate-fade-in-up">
        <h1 className="text-title mb-8">
          {entryMode === "manual" ? "New entry" : workouts.length === 1
            ? "Confirm entry"
            : `Confirm ${workouts.length} entries`}
        </h1>

        {workouts.map((w, i) => (
          <div
            key={entryMode === "manual" ? `manual-${entryKey}` : i}
            className={i > 0 ? "mt-10 pt-10 border-t border-[var(--color-separator)]" : ""}
          >
            {/* Entry header with count and dismiss */}
            {workouts.length > 1 && (
              <div className="flex items-center justify-between mb-4">
                <p className="text-caption text-[var(--color-muted)]">
                  Entry {i + 1} of {workouts.length}
                </p>
                <button
                  onClick={() => {
                    const remaining = workouts.filter((_, idx) => idx !== i);
                    setWorkouts(remaining);
                    setToast("entry dropped");
                    if (remaining.length === 0) {
                      setTimeout(() => router.push("/feed"), 800);
                    }
                  }}
                  className="flex items-center gap-1.5 min-h-[36px] px-2 rounded-full active:bg-[var(--color-surface)] transition-colors"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-muted)" strokeWidth="2" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                  <span className="text-[12px] text-[var(--color-muted)]">Skip</span>
                </button>
              </div>
            )}

            {(() => {
              const props = {
                workout: w,
                onChange: (updated: ExtractedWorkout) => {
                  const next = [...workouts];
                  next[i] = updated;
                  setWorkouts(next);
                },
                saving,
              };
              // Photo review uses the always-editable card; manual entry keeps the
              // shorthand-driven form.
              return entryMode === "photo" ? (
                <WorkoutReviewCard
                  {...props}
                  imagePreview={i === 0 ? imagePreview : undefined}
                  onSave={() => handleSave(i, w, imagePath)}
                />
              ) : (
                <WorkoutForm {...props} onSave={(entry, path) => handleSave(i, entry, path)} />
              );
            })()}
          </div>
        ))}

        {error && <p role="alert" className="mt-3 text-caption text-[var(--color-danger)]">{error}</p>}
        <Toast message={toast} visible={!!toast} onDone={() => setToast("")} />
      </div>
    );
  }

  // Capture state
  return (
    <div className="flex flex-col min-h-[calc(100dvh-80px)] animate-fade-in-up">
      {/* Hidden inputs */}
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleInputChange}
        className="hidden"
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*,.pdf"
        onChange={handleInputChange}
        className="hidden"
      />

      {/* Main capture area */}
      <div className="flex-1 flex flex-col items-center justify-center px-8">
        {error && (
          <div className="mb-8 px-4 py-3 bg-[var(--color-danger-bg)] rounded-[var(--radius-sm)] animate-fade-in w-full">
            <p className="text-caption text-[var(--color-danger)]">{error}</p>
          </div>
        )}

        <div className="w-full max-w-[340px]">
          <h1 className="text-title mb-6">New entry</h1>
          <button
            onClick={() => {
              setEntryMode("manual");
              setError("");
              carryRef.current = { date_iso: "", workout_type: "Practice", event_focus: [] };
              setEntryKey((k) => k + 1);
              setWorkouts([blankManualWorkout()]);
              setState("confirm");
            }}
            className="w-full flex items-center gap-3 text-left py-4 px-4 glass-button rounded-[var(--radius)] active:scale-[0.98] transition-transform"
          >
            <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
              <path d="M15 5l4 4M17 3a2.83 2.83 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
            </svg>
            <span>
              <span className="block text-subheading">Write it manually</span>
              <span className="block mt-1 text-caption text-[var(--color-secondary)]">You can add lifts from a photo as you go.</span>
            </span>
          </button>

          <p className="text-label mt-8 mb-2">Scan a full workout</p>
          <div className="flex gap-2">
            <button onClick={() => cameraRef.current?.click()}
              className="flex-1 min-h-11 glass-input rounded-[var(--radius-sm)] text-caption">
              Take a photo
            </button>
            <button onClick={() => fileRef.current?.click()}
              className="flex-1 min-h-11 glass-input rounded-[var(--radius-sm)] text-caption">
              Choose from library
            </button>
          </div>

          <details className="mt-6 text-caption text-[var(--color-secondary)]" open={!!anchorYear || undefined}>
            <summary className="cursor-pointer py-3">Backfill year (optional)</summary>
            <input type="number" inputMode="numeric" aria-label="Backfill year"
              value={anchorYear} onChange={(e) => setAnchorYear(e.target.value)}
              placeholder="e.g. 2025"
              className="w-full px-3 py-2.5 rounded-[var(--radius-sm)] glass-input text-[15px] outline-none" />
            <p className="mt-1">Sets the default year for new entries and photo scans.</p>
          </details>
        </div>
      </div>

      <Toast message={toast} visible={!!toast} onDone={() => setToast("")} />
    </div>
  );
}
