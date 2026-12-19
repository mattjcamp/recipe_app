"use client";

import { useState } from "react";
import SimpleMarkdown from "./SimpleMarkdown";

// Write or edit a markdown note (meal plan days and saved meals). Shows a live
// preview once there's text, so the formatting is visible before saving.
export default function NoteForm({
  initial = "",
  onSave,
  onCancel,
  saveLabel = "Save note",
}: {
  initial?: string;
  onSave: (text: string) => Promise<boolean>;
  onCancel: () => void;
  saveLabel?: string;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onSave(text.trim());
    setBusy(false);
    if (ok) setText("");
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <textarea
        value={text}
        autoFocus
        rows={3}
        onChange={(e) => setText(e.target.value)}
        placeholder={"Note, e.g. **Thaw the chicken** the night before\n- Serve with lime wedges"}
        className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
      />
      {text.trim() && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm">
          <SimpleMarkdown text={text} />
        </div>
      )}
      <p className="text-xs text-slate-400">
        Markdown: **bold**, *italic*, # heading, - list
      </p>
      <div className="flex gap-2">
        <button
          disabled={busy || !text.trim()}
          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {busy ? "…" : saveLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
