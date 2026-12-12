import type { Ingredient } from "@/lib/database.types";

// The Item Catalog is the single source for how an item looks: its name,
// photo, notes and store location. Recipe lines, pantry items and list items
// only point at a catalog item (ingredient_id) and keep their own quantity and
// unit. A row's own copies of those fields are used only when it isn't linked
// (an unknown item typed onto the grocery list) or its item is unavailable.

export type CatalogLook = Pick<
  Ingredient,
  "id" | "name" | "image_path" | "notes" | "location_id"
>;
export type CatalogMap = Map<string, CatalogLook>;

type RowLike = {
  ingredient_id: string | null;
  free_text: string | null;
  image_path?: string | null;
  notes?: string | null;
  location_id?: string | null;
};

export type ItemLook = {
  name: string;
  image_path: string | null;
  notes: string | null;
  location_id: string | null;
  linked: boolean;
  catalogId: string | null;
};

export function catalogMap(rows: CatalogLook[]): CatalogMap {
  return new Map(rows.map((r) => [r.id, r]));
}

export function lookOf(row: RowLike, catalog: CatalogMap): ItemLook {
  const item = row.ingredient_id ? catalog.get(row.ingredient_id) : undefined;
  if (item) {
    return {
      name: item.name,
      image_path: item.image_path,
      notes: item.notes,
      location_id: item.location_id,
      linked: true,
      catalogId: item.id,
    };
  }
  return {
    name: row.free_text ?? "",
    image_path: row.image_path ?? null,
    notes: row.notes ?? null,
    location_id: row.location_id ?? null,
    linked: false,
    catalogId: null,
  };
}
