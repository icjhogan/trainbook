"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

// Generate a fresh, short-lived URL only when the athlete wants to see the original.
export function WorkoutPhoto({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    if (url) {
      setUrl("");
      return;
    }
    setLoading(true);
    setFailed(false);
    try {
      const { data, error } = await createClient().storage
        .from("workout-images").createSignedUrl(path, 600);
      if (error || !data) throw error;
      setUrl(data.signedUrl);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="min-h-11 text-caption text-[var(--color-secondary)] underline underline-offset-4"
        onClick={toggle}
        aria-expanded={!!url}
        disabled={loading}
      >
        {loading ? "Opening photo…" : url ? "Hide photo" : failed ? "Couldn’t open photo · Retry" : "View workout photo"}
      </button>
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Open full-size workout photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Attached workout" className="w-full rounded-[var(--radius-sm)]"
            onError={() => { setUrl(""); setFailed(true); }} />
        </a>
      )}
    </div>
  );
}
