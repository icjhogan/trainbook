import type { Exercise, Workout } from "./types";

export function exerciseLabel(ex: Exercise): string {
  if (ex.kind !== "lift") return ex.description;
  const volume = ex.sets && ex.reps ? `${ex.sets} × ${ex.reps}`
    : ex.sets ? `${ex.sets} sets` : ex.reps ? `${ex.reps} reps` : "";
  return [ex.description, volume, ex.load].filter(Boolean).join(" · ");
}

export function buildSummary(workout: Partial<Workout>): string {
  const parts: string[] = [];

  parts.push(`${workout.date}: ${workout.workout_type}`);
  if (workout.event_focus?.length) {
    parts[0] += ` focusing on ${workout.event_focus.join(", ")}`;
  }
  parts[0] += ".";

  for (const ex of workout.exercises || []) {
    let s = exerciseLabel(ex);
    if (ex.times?.length) {
      s += ` (times: ${ex.times.join(", ")})`;
    }
    parts.push(s);
  }

  if (workout.technical_cues?.length) {
    parts.push("Technical cues: " + workout.technical_cues.join("; "));
  }

  if (workout.personal_notes) {
    parts.push("Notes: " + workout.personal_notes);
  }

  return parts.join(" ");
}

// True only for a well-formed YYYY-MM-DD string that names a real calendar date.
// Guards every consumer of the date math below from RangeErrors on malformed input.
export function isValidDateIso(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return !Number.isNaN(new Date(value + "T00:00:00").getTime());
}

// Human-readable label derived from an ISO date (e.g. "2025-11-12" ->
// "Wednesday, November 12"). Single source of truth for the displayed `date` string,
// so the label can never drift from the sortable date_iso. Local-time construction;
// returns "" on invalid input rather than throwing.
export function formatDateLabel(dateIso: string): string {
  if (!isValidDateIso(dateIso)) return "";
  return new Date(dateIso + "T00:00:00").toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

// Default date_iso for a new manual entry: the last-saved date (sticky), else the backfill
// anchor year (only when it's a real 4-digit year — guards against partial/garbage input
// like "5" or "20255" producing an unsortable date), else today.
export function resolveEntryDateIso(
  carryDate: string,
  anchorYear: string,
  today: string,
): string {
  if (isValidDateIso(carryDate)) return carryDate;
  if (/^\d{4}$/.test(anchorYear.trim())) return `${anchorYear.trim()}-01-01`;
  return today;
}

// Monday-anchored ISO week key (e.g. "2025-11-10"). Single source of truth —
// previously duplicated in dashboard-client, feed-client, and the chat route.
// Returns null on invalid input rather than throwing (a bad date_iso used to crash
// toISOString() with a RangeError). NOTE: uses toISOString(), so the key is computed
// in UTC; correct for UTC/positive offsets but can shift a day in negative-UTC
// locales. Left as-is to preserve current bucketing behavior; a local-time rewrite
// is a separate follow-up.
export function getWeekKey(dateIso: string): string | null {
  if (!isValidDateIso(dateIso)) return null;
  const d = new Date(dateIso + "T00:00:00");
  const monday = new Date(d);
  monday.setDate(d.getDate() - d.getDay() + (d.getDay() === 0 ? -6 : 1));
  return monday.toISOString().slice(0, 10);
}

export function parseDistanceMeters(distStr: string | null): number {
  if (!distStr) return 0;
  const cleaned = distStr.replace(/\[.*?\]/g, "").trim();
  const matches = cleaned.match(/(\d+)\s*m/gi);
  if (!matches) return 0;
  return matches.reduce((sum, m) => {
    const num = parseInt(m);
    return sum + (isNaN(num) ? 0 : num);
  }, 0);
}

// Normalize common distance shorthand so an athlete can search with the way they naturally
// talk about reps: "450", "450m", and plural "450s" all target the same distance. Keep the
// rule to 3-4 digit values so ordinary short times such as "15s" retain their meaning.
function normalizeWorkoutSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/(\d{3,4})\s*(?:met(?:er|re)s?|m|s)\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function workoutSearchText(w: Workout): string {
  const fields = [
    w.date,
    w.date_iso,
    w.workout_type,
    ...(w.event_focus || []),
    w.personal_notes || "",
    w.raw_text || "",
    ...(w.technical_cues || []),
    ...(w.exercises || []).flatMap((e) => [
      e.description,
      e.kind || "",
      e.load || "",
      e.distance || "",
      e.reps == null ? "" : String(e.reps),
      e.sets == null ? "" : String(e.sets),
      ...(e.times || []),
      e.rest || "",
      e.notes || "",
    ]),
  ];
  return normalizeWorkoutSearchText(fields.join(" "));
}

// Case-insensitive substring search across every human-readable workout/exercise field.
// Empty query returns the list unchanged. Numeric-only distance queries use digit boundaries
// so "450" cannot accidentally match "1450".
export function searchWorkouts(workouts: Workout[], query: string): Workout[] {
  const q = normalizeWorkoutSearchText(query);
  if (!q) return workouts;

  if (/^\d{3,4}$/.test(q)) {
    const numericQuery = new RegExp(`(?:^|\\D)${q}(?:\\D|$)`);
    return workouts.filter((w) => numericQuery.test(workoutSearchText(w)));
  }

  return workouts.filter((w) => workoutSearchText(w).includes(q));
}

export function calculateRunningVolume(exercises: Exercise[]): number {
  let total = 0;
  for (const ex of exercises) {
    if (ex.distance?.includes("+")) continue;
    const dist = parseDistanceMeters(ex.distance);
    if (dist > 0) {
      const reps = ex.reps || 1;
      const sets = ex.sets || 1;
      total += dist * reps * sets;
    }
  }
  return total;
}
