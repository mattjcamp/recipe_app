"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Ingredient, Recipe, RecipeIngredient } from "@/lib/database.types";
import { idbBulkPut, idbGetAll } from "@/lib/offline/idb";
import { useOnline } from "@/lib/useOnline";
import {
  QUERY_TIMEOUT_MS,
  raceDeadline,
  withDeadline,
} from "@/lib/offline/deadline";
import {
  cacheRecipe,
  forgetRecipe,
  getCachedPhotoUrl,
  getCachedRecipe,
  getCachedRecipeIngredients,
  replaceRecipeIngredients,
  signAndCachePhoto,
} from "@/lib/offline/recipes";
import SimpleMarkdown from "@/components/SimpleMarkdown";
import RecipePhoto from "./RecipePhoto";
import AddToPlan from "./AddToPlan";
import RecipeIngredients from "./RecipeIngredients";
import ShareRecipe from "./ShareRecipe";

type Supabase = ReturnType<typeof createClient>;

// The signed-in user's family id, or null if it couldn't be fetched in time.
async function loadFamilyId(supabase: Supabase): Promise<string | null> {
  const session = await raceDeadline(
    supabase.auth.getSession().then((r) => r.data.session),
    QUERY_TIMEOUT_MS,
    null,
  );
  const userId = session?.user?.id;
  if (!userId) return null;
  const { data, error } = await withDeadline((signal) =>
    supabase
      .from("family_members")
      .select("family_id")
      .eq("user_id", userId)
      .limit(1)
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (error) return null;
  return (data as { family_id: string } | null)?.family_id ?? "";
}

// The family's public slug; undefined if it couldn't be fetched in time.
async function loadFamilySlug(
  supabase: Supabase,
  familyId: string,
): Promise<string | null | undefined> {
  const { data, error } = await withDeadline((signal) =>
    supabase
      .from("families")
      .select("slug")
      .eq("id", familyId)
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (error) return undefined;
  return (data as { slug: string | null } | null)?.slug ?? null;
}

// Offline-first recipe detail. Everything needed to actually cook — title,
// photo, ingredients, steps, notes — comes from the local cookbook cache, so
// the page opens instantly and works with no connection. The actions that
// write (edit, photo upload, add to plan, share) are online-only and simply
// disappear when there's no connection.
export default function RecipeDetail({ recipeId }: { recipeId: string }) {
  const online = useOnline();
  // undefined = still loading, null = not found / not cached.
  const [recipe, setRecipe] = useState<Recipe | null | undefined>(undefined);
  const [ings, setIngs] = useState<RecipeIngredient[]>([]);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoReady, setPhotoReady] = useState(false);
  const [familyId, setFamilyId] = useState<string>("");
  const [familySlug, setFamilySlug] = useState<string | null>(null);
  // Catalog item names (cached locally so they show offline too).
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const apply = (rows: Pick<Ingredient, "id" | "name">[]) => {
      if (active && rows.length)
        setNames(Object.fromEntries(rows.map((r) => [r.id, r.name])));
    };
    (async () => {
      apply(await idbGetAll<Ingredient>("ingredients"));
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const { data, error } = await withDeadline((signal) =>
        createClient().from("ingredients").select("*").abortSignal(signal),
      );
      if (!error && data) {
        await idbBulkPut("ingredients", data as Ingredient[]);
        apply(data as Ingredient[]);
      }
    })();
    return () => {
      active = false;
    };
  }, [recipeId, online]);

  useEffect(() => {
    let active = true;

    (async () => {
      const isOnline = typeof navigator === "undefined" || navigator.onLine;
      const supabase = createClient();

      // --- 1. everything local, at once ------------------------------------
      // Recipe, ingredients and the last signed photo URL all come from
      // IndexedDB and go on screen before any network call is made. On one
      // bar, the cooking-relevant parts of the page are therefore never
      // waiting on the server.
      const [cachedRecipe, cachedIngs] = await Promise.all([
        getCachedRecipe(recipeId),
        getCachedRecipeIngredients(recipeId),
      ]);
      const cachedUrl = cachedRecipe
        ? await getCachedPhotoUrl(cachedRecipe.image_url)
        : null;
      if (!active) return;
      if (cachedRecipe) {
        setRecipe(cachedRecipe);
        if (cachedIngs.length) setIngs(cachedIngs);
        if (cachedUrl) setPhotoUrl(cachedUrl);
        // With a cached photo (or no photo at all) there's nothing to wait for.
        if (cachedUrl || !cachedRecipe.image_url) setPhotoReady(true);
      }

      if (!isOnline) {
        setRecipe(cachedRecipe ?? null);
        setPhotoReady(true);
        return;
      }

      // --- 2. refresh from the network, in parallel, under deadlines -------
      // A timed-out query comes back as `{ error }` and leaves the cached copy
      // on screen untouched.
      const recipeQ = withDeadline((signal) =>
        supabase
          .from("recipes")
          .select("*")
          .eq("id", recipeId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      const ingsQ = withDeadline((signal) =>
        supabase
          .from("recipe_ingredients")
          .select("*")
          .eq("recipe_id", recipeId)
          .order("sort_order", { ascending: true })
          .abortSignal(signal),
      );
      const signPhoto = (path: string | null) =>
        path
          ? raceDeadline(signAndCachePhoto(path), QUERY_TIMEOUT_MS, null)
          : Promise.resolve(null);
      // Start signing the cached photo path now; re-sign below only if the
      // fresh recipe turns out to point at a different photo.
      const photoQ = signPhoto(cachedRecipe?.image_url ?? null);
      const familyIdQ = loadFamilyId(supabase);
      const slugQ = cachedRecipe
        ? loadFamilySlug(supabase, cachedRecipe.family_id)
        : null;

      // Recipe
      let r: Recipe | undefined = cachedRecipe;
      const { data, error } = await recipeQ;
      const fresh = (data as Recipe | null) ?? null;
      if (fresh) {
        await cacheRecipe(fresh);
        r = fresh;
      } else if (!error) {
        // The server answered and the recipe is gone: drop the stale copy.
        await forgetRecipe(recipeId);
        r = undefined;
      }
      if (!active) return;
      setRecipe(r ?? null);
      if (!r) {
        setPhotoReady(true);
        return;
      }

      // Ingredients — only replace the cache on a real answer. A timeout must
      // never be mistaken for "this recipe has no ingredients".
      const { data: ingRows, error: ingError } = await ingsQ;
      if (!ingError) {
        const freshIngs = (ingRows as RecipeIngredient[]) ?? [];
        await replaceRecipeIngredients(recipeId, freshIngs);
        if (active) setIngs(freshIngs);
      }

      // Photo
      const photoUrl =
        r.image_url === (cachedRecipe?.image_url ?? null)
          ? await photoQ
          : await signPhoto(r.image_url);
      if (!active) return;
      if (photoUrl) setPhotoUrl(photoUrl);
      else if (r.image_url !== (cachedRecipe?.image_url ?? null))
        setPhotoUrl(null); // photo changed/removed and couldn't be re-signed
      setPhotoReady(true);

      // Family context (only needed by the online-only actions)
      const [fid, slug] = await Promise.all([
        familyIdQ,
        slugQ && r.family_id === cachedRecipe?.family_id
          ? slugQ
          : loadFamilySlug(supabase, r.family_id),
      ]);
      if (!active) return;
      if (fid !== null) setFamilyId(fid);
      if (slug !== undefined) setFamilySlug(slug);
    })();

    return () => {
      active = false;
    };
  }, [recipeId, online]);

  if (recipe === undefined) {
    return <p className="text-sm text-slate-500">Loading…</p>;
  }

  if (recipe === null) {
    return (
      <div>
        <Link href="/recipes" className="text-sm text-slate-500">
          ← All recipes
        </Link>
        <p className="mt-4 text-sm text-slate-500">
          {online
            ? "This recipe no longer exists."
            : "This recipe isn't saved for offline use yet. Reconnect to view it."}
        </p>
      </div>
    );
  }

  const r = recipe;
  const unlinked = ings.filter(
    (i) => !i.is_heading && !i.ingredient_id && (i.free_text ?? "").trim(),
  ).length;

  return (
    <div>
      <div className="flex items-center justify-between">
        <Link href="/recipes" className="text-sm text-slate-500">
          ← All recipes
        </Link>
        {online ? (
          <Link
            href={`/recipes/${r.id}/edit`}
            className="text-sm font-medium text-emerald-700 hover:underline"
          >
            Edit
          </Link>
        ) : (
          <span className="text-xs text-slate-400">Offline</span>
        )}
      </div>
      <h1 className="mb-1 mt-1 text-2xl font-semibold">{r.title}</h1>
      {r.category && <p className="mb-4 text-sm text-slate-500">{r.category}</p>}
      {!r.category && <div className="mb-4" />}

      {r.source_url && online && (
        <p className="-mt-3 mb-4 text-sm">
          <a
            href={r.source_url}
            target="_blank"
            rel="noreferrer"
            className="text-emerald-700 hover:underline"
          >
            View original source ↗
          </a>
        </p>
      )}

      {online && familyId && (
        <AddToPlan recipeId={r.id} familyId={familyId} />
      )}

      {/* Remount once the signed photo URL resolves so it shows as the initial
          image. Waiting on photoReady avoids a flash of the empty state. */}
      {photoReady &&
        (online && familyId ? (
          <RecipePhoto
            key={photoUrl ?? "no-photo"}
            recipeId={r.id}
            familyId={familyId}
            initialUrl={photoUrl}
          />
        ) : (
          photoUrl && (
            <div className="mb-5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl}
                alt="Recipe"
                className="h-48 w-full rounded-lg object-cover"
              />
            </div>
          )
        ))}

      <section className="mb-6">
        <h2 className="mb-2 font-semibold">Ingredients</h2>
        {unlinked > 0 && (
          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            ⚠ {unlinked === 1 ? "1 ingredient isn't" : `${unlinked} ingredients aren't`}{" "}
            linked to a catalog item, so the pantry and grocery list can&apos;t
            match {unlinked === 1 ? "it" : "them"}.{" "}
            {online && (
              <Link
                href={`/recipes/${r.id}/link`}
                className="font-medium text-amber-900 underline"
              >
                Link {unlinked === 1 ? "it" : "them"}
              </Link>
            )}
          </div>
        )}
        {ings.length === 0 ? (
          <p className="text-sm text-slate-500">No ingredients listed.</p>
        ) : (
          <RecipeIngredients ings={ings} names={names} />
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-2 font-semibold">Steps</h2>
        {r.instructions.trim() === "" ? (
          <p className="text-sm text-slate-500">No steps listed.</p>
        ) : (
          <SimpleMarkdown text={r.instructions} />
        )}
      </section>

      {r.description && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold">Notes</h2>
          <p className="whitespace-pre-wrap text-slate-700">{r.description}</p>
        </section>
      )}

      {online && (
        <ShareRecipe
          recipeId={r.id}
          initialPublished={r.published}
          familySlug={familySlug}
          recipeSlug={r.slug}
        />
      )}
    </div>
  );
}
