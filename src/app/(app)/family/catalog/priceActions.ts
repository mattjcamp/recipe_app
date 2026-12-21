"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import { normalizePriceUnit } from "@/lib/unitPrice";

export type PriceFormState = { error?: string; ok?: number };

function parseMoney(raw: FormDataEntryValue | null): number | null {
  const s = String(raw ?? "").replace(/[$,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

function parseSize(raw: FormDataEntryValue | null): number | null | "bad" {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  // "1/2" gallon, "1.5"
  const frac = s.match(/^(\d+)\/(\d+)$/);
  const n = frac ? Number(frac[1]) / Number(frac[2]) : Number(s);
  return isFinite(n) && n > 0 ? n : "bad";
}

// Log a price seen for a catalog item: store, price, pack size, date.
export async function addItemPrice(
  _prev: PriceFormState,
  formData: FormData,
): Promise<PriceFormState> {
  const ingredientId = String(formData.get("ingredient_id") || "");
  const store = String(formData.get("store") || "").trim().replace(/\s+/g, " ");
  const price = parseMoney(formData.get("price"));
  const size = parseSize(formData.get("size"));
  const unit = normalizePriceUnit(String(formData.get("unit") || ""));
  const seenOn = String(formData.get("seen_on") || "").trim();
  const notes = String(formData.get("notes") || "").trim() || null;

  if (!ingredientId) return { error: "Missing item." };
  if (!store) return { error: "Which store?" };
  if (price == null) return { error: "Enter the price, like 8.99." };
  if (size === "bad") return { error: "Size should be a number, like 16.9." };
  if (size != null && !unit) return { error: "Pick a unit for the size." };
  if (seenOn && !/^\d{4}-\d{2}-\d{2}$/.test(seenOn)) return { error: "That date doesn't look right." };

  const family = await getCurrentFamily();
  if (!family) return { error: "Not signed in." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { error } = await supabase.from("item_prices").insert({
    family_id: family.familyId,
    ingredient_id: ingredientId,
    store,
    price,
    size,
    unit: size != null ? unit : null,
    ...(seenOn ? { seen_on: seenOn } : {}),
    notes,
    created_by: user?.id ?? null,
  });
  if (error) {
    return {
      error:
        error.code === "PGRST205" || error.code === "42P01"
          ? "Prices aren't set up in the database yet (run supabase/item_prices.sql)."
          : error.message,
    };
  }

  revalidatePath(`/family/catalog/${ingredientId}`);
  return { ok: Date.now() };
}

export async function deleteItemPrice(formData: FormData) {
  const id = String(formData.get("id") || "");
  const ingredientId = String(formData.get("ingredient_id") || "");
  if (!id) return;
  const supabase = await createClient();
  await supabase.from("item_prices").delete().eq("id", id);
  if (ingredientId) revalidatePath(`/family/catalog/${ingredientId}`);
}
