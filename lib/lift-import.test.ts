import { describe, expect, it } from "vitest";
import { buildLiftPrompt } from "./extraction-prompt";
import { appendExercises, parseLifts } from "./lift-import";
import type { Workout } from "./types";
import { emptyExercise, parseWorkoutShorthand } from "./workout-shorthand";
import { calculateRunningVolume, exerciseLabel, searchWorkouts } from "./workout-utils";

describe("lifting sheet import", () => {
  it("limits extraction to a single session and only embeds a date in the prompt", () => {
    const prompt = buildLiftPrompt("2026-12-14");
    expect(prompt).toContain("2026-12-14");
    expect(prompt).toContain("Exclude track work");
    expect(prompt).toContain("ambiguous");
    expect(buildLiftPrompt("2026-12-14 and all other entries")).not.toContain("all other entries");
  });

  it("keeps only exercise data and does not count weights as track distance", () => {
    const track = parseWorkoutShorthand("Tempo: 4x300 @55 r6min; 2x150 @19").exercises;
    const lifts = parseLifts([{
      description: " Back squat ", sets: "3", reps: 5, load: "185 lb", rest: "90 s",
      notes: "Pause", times: ["185"], distance: "185m", workout_type: "Lift", date: "other",
    }]);
    expect(lifts).toEqual([{
      kind: "lift", description: "Back squat", sets: 3, reps: 5, load: "185 lb",
      rest: "90 s", notes: "Pause", times: [], distance: null,
    }]);
    const combined = appendExercises(track, lifts);
    expect(track).toHaveLength(2);
    expect(combined).toEqual([...track, ...lifts]);
    expect(calculateRunningVolume(combined)).toBe(1500);
    expect(exerciseLabel(combined[0])).toBe("4x300 @55 r6min");
    expect(exerciseLabel(combined[2])).toBe("Back squat · 3 × 5 · 185 lb");
    const entry = { exercises: combined, workout_type: "Tempo" } as Workout;
    expect(searchWorkouts([entry], "Lift")).toEqual([entry]);
    expect(searchWorkouts([entry], "185 lb")).toEqual([entry]);
  });

  it("does not create a blank exercise before the first lift or erase existing details", () => {
    const lifts = parseLifts([{ description: "RDL", load: "70%" }]);
    expect(appendExercises([emptyExercise()], lifts)).toEqual(lifts);
    const partial = { ...emptyExercise(), times: ["51.4"] };
    expect(appendExercises([partial], lifts)).toEqual([partial, ...lifts]);
    expect(appendExercises([partial], [])).toEqual([partial]);
    const laterTrack = parseWorkoutShorthand("6x100").exercises;
    expect(appendExercises(lifts, laterTrack)).toEqual([...lifts, ...laterTrack]);
  });

  it("handles incomplete rows without making up units, counts or reps", () => {
    const lifts = parseLifts([null, {}, { description: " " }, { description: 123 },
      { description: "Clean", load: 85, sets: -3, reps: "3-5", rest: [], notes: "3-5 reps" }]);
    expect(lifts).toHaveLength(1);
    expect(lifts[0]).toMatchObject({ load: "85", sets: null, reps: null, rest: null, notes: "3-5 reps" });
    expect(exerciseLabel(lifts[0])).toBe("Clean · 85");
    expect(parseLifts([])).toEqual([]);
    expect(() => parseLifts({ exercises: [] })).toThrow();
  });
});
