"use client";

import { useState } from "react";
import type { Exercise, ExtractedWorkout } from "@/lib/types";
import { LiftEditor, LiftPhoto, useLiftPhoto } from "./lift-photo";
import { WorkoutPhoto } from "./workout-photo";
import { isValidDateIso } from "@/lib/workout-utils";
import { appendExercises } from "@/lib/lift-import";
import { DateField } from "./date-field";
import { EventFocusInput } from "./event-focus-input";
import { parseWorkoutShorthand } from "@/lib/workout-shorthand";

interface WorkoutFormProps {
  workout: ExtractedWorkout;
  imagePath?: string | null;
  onChange: (workout: ExtractedWorkout) => void;
  onSave: (entry: ExtractedWorkout, path?: string) => void;
  saving: boolean;
}

export function WorkoutForm({
  workout,
  imagePath,
  onChange,
  onSave,
  saving,
}: WorkoutFormProps) {
  const draft = useLiftPhoto(workout.date_iso);
  const [shorthand, setShorthand] = useState("");
  const [baseExercises, setBaseExercises] = useState<Exercise[]>([]);

  // Each new quick-add appends to previously edited exercises. Only the rows
  // produced by this round of typing are replaced on the next keystroke.
  function applyShorthand(text: string) {
    const base = shorthand ? baseExercises : workout.exercises;
    if (!shorthand) setBaseExercises(base);
    setShorthand(text);
    const parsed = parseWorkoutShorthand(text);
    onChange({
      ...workout,
      exercises: appendExercises(base, parsed.exercises),
      workout_type: parsed.workoutType ?? workout.workout_type,
    });
  }

  function save() {
    if (saving || draft.busy) return;
    const lifts = draft.photo?.lifts ?? [];
    if (isValidDateIso(workout.date_iso)) draft.submitted();
    onSave({ ...workout, exercises: appendExercises(workout.exercises, lifts) }, draft.photo?.path);
  }

  function updateField<K extends keyof ExtractedWorkout>(
    key: K,
    value: ExtractedWorkout[K]
  ) {
    onChange({ ...workout, [key]: value });
  }

  function updateExercise<K extends keyof Exercise>(index: number, field: K, value: Exercise[K]) {
    // Once the user fine-tunes a parsed exercise, clear the shorthand box so a later
    // keystroke there can't silently re-parse and discard these manual edits.
    if (shorthand) setShorthand("");
    const updated = [...workout.exercises];
    updated[index] = { ...updated[index], [field]: value };
    updateField("exercises", updated);
  }

  const inputClass =
    "w-full px-3 py-2.5 rounded-[var(--radius-sm)] glass-input text-[15px] outline-none placeholder:text-[var(--color-muted)]";

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-6">
      {/* Date — prominent and first; the picker drives date_iso, the label is derived */}
      <div>
        <label className="text-label mb-1.5 block">date</label>
        <DateField
          value={workout.date_iso}
          onChange={(iso, label) =>
            onChange({ ...workout, date_iso: iso, date: label })
          }
        />
      </div>

      {/* Flags */}
      {workout.flags?.length > 0 && (
        <div className="px-3 py-2.5 bg-[var(--color-flag-bg)] rounded-[var(--radius-sm)] space-y-1">
          {workout.flags.map((flag, i) => (
            <p key={i} className="text-caption text-[var(--color-flag-text)]">{flag}</p>
          ))}
        </div>
      )}

      {/* Type + Events */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-label mb-1.5 block">type</label>
          <input
            value={workout.workout_type}
            onChange={(e) => updateField("workout_type", e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label className="text-label mb-1.5 block">events</label>
          <EventFocusInput
            events={workout.event_focus}
            onChange={(events) => updateField("event_focus", events)}
            className={inputClass}
          />
        </div>
      </div>

      {/* Exercises */}
      <div>
        <label className="text-label mb-2 block">exercises</label>
        {/* Shorthand quick-add: parses into the structured list below, live */}
        <textarea
          value={shorthand}
          onChange={(e) => applyShorthand(e.target.value)}
          rows={2}
          placeholder="quick add — e.g. 4x300 @55 r6min; 2x150 @19"
          className={`${inputClass} resize-none font-mono text-[13px] mb-1`}
        />
        <p className="text-caption text-[var(--color-muted)] mb-3">
          Separate exercises with a semicolon or a new line.
        </p>
        <div className="space-y-2">
          {workout.exercises.map((ex, i) => ex.kind === "lift" ? (
            <LiftEditor key={i} lift={ex}
              onChange={(next) => {
                setShorthand("");
                updateField("exercises", workout.exercises.map((row, j) => i === j ? next : row));
              }}
              onRemove={() => {
                setShorthand("");
                updateField("exercises", workout.exercises.filter((_, j) => i !== j));
              }}
            />
          ) : (
            <div
              key={i}
              className="glass-input rounded-[var(--radius-sm)] p-3 space-y-1.5"
            >
              <input
                value={ex.description}
                onChange={(e) => updateExercise(i, "description", e.target.value)}
                className="w-full text-[15px] bg-transparent outline-none font-medium"
                placeholder="description"
              />
              <div className="flex gap-2">
                {ex.times?.length > 0 && (
                  <input
                    value={ex.times.join(", ")}
                    onChange={(e) =>
                      updateExercise(
                        i,
                        "times",
                        e.target.value.split(",").map((s) => s.trim()).filter(Boolean)
                      )
                    }
                    className="flex-1 text-caption text-[var(--color-secondary)] bg-transparent outline-none"
                    placeholder="times"
                  />
                )}
                {ex.rest && (
                  <input
                    value={ex.rest}
                    onChange={(e) => updateExercise(i, "rest", e.target.value)}
                    className="w-20 text-caption text-[var(--color-muted)] bg-transparent outline-none text-right"
                    placeholder="rest"
                  />
                )}
              </div>
            </div>
          ))}
        </div>
        {imagePath ? <WorkoutPhoto path={imagePath} /> : <LiftPhoto draft={draft} />}
      </div>

      {/* Technical Cues */}
      {workout.technical_cues?.length > 0 && (
        <div>
          <label className="text-label mb-1.5 block">cues</label>
          <div className="glass-input rounded-[var(--radius-sm)] p-3 space-y-1">
            {workout.technical_cues.map((cue, i) => (
              <input
                key={i}
                value={cue}
                onChange={(e) => {
                  const updated = [...workout.technical_cues];
                  updated[i] = e.target.value;
                  updateField("technical_cues", updated);
                }}
                className="w-full text-caption text-[var(--color-secondary)] bg-transparent outline-none"
              />
            ))}
          </div>
        </div>
      )}

      {/* Personal Notes */}
      <div>
        <label className="text-label mb-1.5 block">notes</label>
        <textarea
          value={workout.personal_notes || ""}
          onChange={(e) => updateField("personal_notes", e.target.value || null)}
          rows={3}
          className={`${inputClass} resize-none`}
          placeholder="How did it feel?"
        />
      </div>

      {/* Save */}
      <button
        onClick={save}
        disabled={saving || draft.busy}
        className="w-full py-3.5 rounded-[var(--radius)] bg-[var(--color-accent)] text-[var(--color-bg)] text-[15px] font-semibold min-h-[50px] active:scale-[0.98] disabled:opacity-40"
      >
        {saving ? "Saving..." : "Save Entry"}
      </button>
    </fieldset>
  );
}
