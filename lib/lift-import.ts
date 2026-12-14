import type { Exercise } from "./types";
import { emptyExercise } from "./workout-shorthand";

function text(value: unknown) {
  return typeof value === "string" ? value.trim() || null : null;
}

function count(value: unknown) {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

// Never let image-derived data supply workout metadata or contribute running meters.
export function parseLifts(data: unknown): Exercise[] {
  if (!Array.isArray(data)) throw new Error("Expected a lift list");
  return data.flatMap((row) => {
    const name = text(row?.description);
    if (!name) return [];
    return [{
      ...emptyExercise(name),
      kind: "lift" as const,
      sets: count(row.sets),
      reps: count(row.reps),
      load: typeof row.load === "number" ? String(row.load) : text(row.load),
      rest: text(row.rest),
      notes: text(row.notes),
    }];
  });
}

export function appendExercises(existing: Exercise[], added: Exercise[]) {
  if (!added.length) return existing;
  // Drop the manual form's empty starter row, never a populated track exercise.
  return existing.filter((ex) => ex.description?.trim() || ex.distance || ex.times?.length ||
    ex.sets || ex.reps || ex.rest || ex.notes || ex.load).concat(added);
}
