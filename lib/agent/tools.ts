import type { Workout } from "@/lib/types";
import type { ScopedWorkoutReader } from "./reader";
import {
  computeMetric,
  eventCoverage,
  type MetricName,
  type MetricFilter,
  type MetricCitation,
} from "@/lib/workout-metrics";
import { exerciseLabel, searchWorkouts as searchWorkoutText } from "@/lib/workout-utils";

// Transport-agnostic read/compute tool layer (R8/KTD5). Each tool is a pure async function of
// (reader, args) -> structured result. NO imports of `ai`, Next, or the Supabase client — the
// in-app AI-SDK adapter (U5) and a future MCP server both consume `toolDefinitions` below.
// Every result carries `citations` so the assistant can ground claims in real sessions, and
// the UI can validate model-emitted ids against them (KTD7).

function cite(w: Workout): MetricCitation {
  return { id: w.id, date: w.date, date_iso: w.date_iso };
}

// Compact view for list/search results — enough for the model to reason and cite without the
// full record. get_workout returns the complete detail. Includes per-exercise `notes` and the
// workout `flags` (uncertain extraction readings) so the agent can surface coaching notes and
// caveat low-confidence data.
function summarize(w: Workout) {
  return {
    id: w.id,
    date: w.date,
    date_iso: w.date_iso,
    workout_type: w.workout_type,
    event_focus: w.event_focus,
    exercises: (w.exercises || []).map((e) => ({
      description: exerciseLabel(e),
      distance: e.distance,
      reps: e.reps,
      sets: e.sets,
      times: e.times,
      rest: e.rest,
      notes: e.notes,
    })),
    technical_cues: w.technical_cues,
    personal_notes: w.personal_notes,
    flags: w.flags,
  };
}

interface RangeArgs {
  from?: string;
  to?: string;
  event?: string;
  type?: string;
}

function toFilter(args: RangeArgs): MetricFilter {
  return {
    range: args.from || args.to ? { from: args.from, to: args.to } : undefined,
    event: args.event,
    type: args.type,
  };
}

export async function searchWorkouts(
  reader: ScopedWorkoutReader,
  args: RangeArgs & { query?: string; limit?: number },
) {
  const rows = await reader.listWorkouts(toFilter(args));
  const matches = args.query ? searchWorkoutText(rows, args.query) : rows;
  const limit = Math.min(Math.max(args.limit ?? 25, 1), 100);
  const shown = matches.slice(0, limit);
  return {
    total: matches.length,
    returned: shown.length,
    workouts: shown.map(summarize),
    citations: shown.map(cite),
  };
}

export async function getWorkout(
  reader: ScopedWorkoutReader,
  args: { id?: string; date_iso?: string },
) {
  const w = await reader.getWorkout(args);
  if (!w) return { found: false as const };
  return { found: true as const, workout: summarize(w), citations: [cite(w)] };
}

export async function computeMetricTool(
  reader: ScopedWorkoutReader,
  args: RangeArgs & { metric: MetricName },
) {
  const rows = await reader.listWorkouts();
  // computeMetric applies the range/event/type filter itself so the metric definition (and
  // its practice-only vs all-workouts behavior) stays the single source of truth (U1/KTD4).
  return computeMetric(args.metric, rows, toFilter(args));
}

export async function eventCoverageTool(reader: ScopedWorkoutReader, args: RangeArgs) {
  const rows = await reader.listWorkouts();
  return { events: eventCoverage(rows, toFilter(args)) };
}

export async function semanticSearch(
  reader: ScopedWorkoutReader,
  args: { query: string; limit?: number },
) {
  const limit = Math.min(Math.max(args.limit ?? 8, 1), 25);
  const { hits, degraded } = await reader.hybridSearch({ queryText: args.query, limit });
  return {
    degraded, // true => embedding unavailable, results are keyword-only this turn
    returned: hits.length,
    workouts: hits.map((h) => ({
      id: h.id,
      date: h.date,
      date_iso: h.date_iso,
      workout_type: h.workout_type,
      event_focus: h.event_focus,
      exercises: (h.exercises || []).map((e) => ({ description: exerciseLabel(e), times: e.times, rest: e.rest, notes: e.notes })),
      technical_cues: h.technical_cues,
      personal_notes: h.personal_notes,
    })),
    citations: hits.map((h) => ({ id: h.id, date: h.date, date_iso: h.date_iso })),
  };
}

// Declarative, transport-agnostic tool registry. `inputSchema` is plain JSON Schema (no zod
// dependency); adapters wrap each `handler`. Descriptions are written for the model.
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (reader: ScopedWorkoutReader, args: Record<string, unknown>) => Promise<unknown>;
}

const rangeProps = {
  from: { type: "string", description: "Inclusive start date, YYYY-MM-DD." },
  to: { type: "string", description: "Inclusive end date, YYYY-MM-DD." },
  event: { type: "string", description: "Filter to a heptathlon event in event_focus, e.g. 'Hurdles', 'High Jump'." },
  type: { type: "string", description: "Filter to a workout_type, e.g. 'Practice'." },
};

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "search_workouts",
    description:
      "Find sessions by exact keyword or measurement and/or structured filters, newest first. Always use this for concrete distances, rep schemes, exercise names, times, and 'when did I' questions; use semantic_search for fuzzy memories or meaning. Returns compact session summaries with ids for citation.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Exact keyword or measurement, e.g. '450', '450m', '4x350', or 'fly 200'. Use a compact search term, not the user's whole question.",
        },
        ...rangeProps,
        limit: { type: "number", description: "Max sessions to return (default 25)." },
      },
      additionalProperties: false,
    },
    handler: (reader, args) => searchWorkouts(reader, args as RangeArgs & { query?: string; limit?: number }),
  },
  {
    name: "get_workout",
    description:
      "Fetch one full training session by its id or by ISO date (YYYY-MM-DD). Use after search/semantic_search to inspect a specific session in detail.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Workout id." },
        date_iso: { type: "string", description: "Session date, YYYY-MM-DD." },
      },
      additionalProperties: false,
    },
    handler: (reader, args) => getWorkout(reader, args as { id?: string; date_iso?: string }),
  },
  {
    name: "compute_metric",
    description:
      "Compute an exact training metric over the full log (never estimate numbers yourself). 'volume' = total running meters; 'weekly_volume' = meters per week; 'event_coverage' = sessions per event; 'session_count' = number of practice sessions. Optionally filtered by date/event/type. Returns the number(s) plus the contributing session ids.",
    inputSchema: {
      type: "object",
      properties: {
        metric: {
          type: "string",
          enum: ["volume", "weekly_volume", "event_coverage", "session_count"],
          description: "Which metric to compute.",
        },
        ...rangeProps,
      },
      required: ["metric"],
      additionalProperties: false,
    },
    handler: (reader, args) => computeMetricTool(reader, args as unknown as RangeArgs & { metric: MetricName }),
  },
  {
    name: "event_coverage",
    description:
      "How much each heptathlon event has been trained (session counts + last-trained date), optionally within a date range. Use for balance/neglect questions.",
    inputSchema: { type: "object", properties: { ...rangeProps }, additionalProperties: false },
    handler: (reader, args) => eventCoverageTool(reader, args as RangeArgs),
  },
  {
    name: "semantic_search",
    description:
      "Find sessions by meaning across the entire history, not just keywords — use for fuzzy/thematic recall like 'the session where my hamstring flared' or 'when I first felt fast'. Returns the most relevant sessions with ids for citation. Prefer search_workouts for concrete keywords, measurements, dates, events, or types.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language description of what to find." },
        limit: { type: "number", description: "Max sessions to return (default 8)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    handler: (reader, args) => semanticSearch(reader, args as unknown as { query: string; limit?: number }),
  },
];
