"use client";

import { useState, useTransition } from "react";
import { createClient } from "@/lib/supabase/client";
import { PHOTO_BUCKET, SIGNED_URL_TTL, photoPath } from "@/lib/storage";
import { preparePhoto } from "@/lib/image";
import { setRecipeImage } from "../actions";
import FramedPhoto from "@/components/FramedPhoto";

// Frame shared by the photo and its loading placeholder, so nothing below
// moves when the photo appears.
const FRAME = "mb-2 aspect-[4/3] max-h-80";

// One stable photo slot for the recipe screen. It is never remounted while the
// screen loads: the photo URL is re-signed and the family id arrives a moment
// later, and remounting on either made the photo blank out and the page jump
// (the "flash" when opening a recipe). Updating `src` on the same <img> keeps
// the current picture on screen until the new one is ready.
export default function RecipePhoto({
  recipeId,
  familyId,
  url: propUrl,
  loading,
  canEdit,
}: {
  recipeId: string;
  familyId: string; // "" until known; uploading waits for it
  url: string | null;
  loading: boolean; // the recipe has a photo whose URL isn't ready yet
  canEdit: boolean; // online: show the add/change control
}) {
  // A freshly uploaded photo wins over the URL from the parent.
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const url = uploadedUrl ?? propUrl;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file
    if (!file || !familyId) return;

    setBusy(true);
    setError(null);
    const supabase = createClient();

    // Recipe photos are the most-viewed images in the app — shrink before
    // upload so every phone that opens the recipe isn't paying for a 5MB file.
    const photo = await preparePhoto(file);
    const path = photoPath(familyId, "recipes", recipeId, photo.fileName);

    const { error: upErr } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, photo.blob, {
        upsert: true,
        contentType: photo.contentType,
      });

    if (upErr) {
      setError(upErr.message);
      setBusy(false);
      return;
    }

    const { data } = await supabase.storage
      .from(PHOTO_BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL);
    setUploadedUrl(data?.signedUrl ?? null);
    startTransition(() => setRecipeImage(recipeId, path));
    setBusy(false);
  }

  return (
    <div className="mb-5">
      {url ? (
        <FramedPhoto src={url} alt="Recipe" className={FRAME} />
      ) : loading ? (
        <div className={`${FRAME} w-full rounded-lg bg-slate-100`} />
      ) : canEdit ? (
        <div className="mb-2 flex h-32 w-full items-center justify-center rounded-lg border border-dashed border-slate-300 text-sm text-slate-400">
          No photo yet
        </div>
      ) : null}

      {canEdit && (
        <label className="inline-block cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
          {busy ? "Saving…" : url ? "Change photo" : "Add photo"}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            disabled={busy || !familyId}
            onChange={handleFile}
          />
        </label>
      )}

      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
