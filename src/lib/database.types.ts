// Hand-written subset of the DB types matching supabase/schema.sql.
// For a full generated version run:
//   supabase gen types typescript --project-id <ref> > src/lib/database.types.ts

export type Role = "owner" | "member";
export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

export interface Family {
  id: string;
  name: string;
  slug: string | null; // public URL slug, assigned on first recipe publish
  created_at: string;
  updated_at: string;
}

export interface Profile {
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  last_seen_at: string | null; // last time they used the app
}

export interface FamilyMember {
  id: string;
  family_id: string;
  user_id: string;
  role: Role;
}

export interface Meal {
  id: string;
  family_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface MealRecipe {
  id: string;
  meal_id: string;
  // Exactly one of these three is set.
  recipe_id: string | null;
  ingredient_id: string | null;
  note: string | null; // markdown
  sort_order: number;
  created_at: string;
}

export interface MealPlanEntry {
  id: string;
  family_id: string;
  day_of_week: number; // 0=Sun .. 6=Sat
  meal_id: string | null;
  recipe_id: string | null;
  ingredient_id: string | null; // an Item Catalog item
  note: string | null; // markdown
  sort_order: number;
  created_at: string;
}

export interface Location {
  id: string;
  family_id: string;
  store: string | null;
  aisle: string | null;
  aisle_num: string | null;
  created_at: string;
  updated_at: string;
}

export interface FamilyInvite {
  id: string;
  family_id: string;
  email: string;
  token: string;
  invited_by: string | null;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export interface Ingredient {
  id: string;
  family_id: string;
  name: string;
  default_unit: string | null;
  quantity: number | null;
  category: string | null;
  aisle: string | null;
  notes: string | null;
  image_path: string | null;
  location_id: string | null;
  aliases: string[] | null; // names merged into this item (auto-link only)
  recipe_id: string | null; // homemade: made from this recipe, never bought
}

export interface Recipe {
  id: string;
  family_id: string;
  created_by: string | null;
  title: string;
  description: string | null;
  category: string | null; // first of `categories`, kept in step by a trigger
  categories: string[]; // every category the recipe is in, in picked order
  servings: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  image_url: string | null;
  source_url: string | null;
  instructions: string; // markdown text
  is_pinned: boolean; // pinned to the top of the recipe list
  published: boolean; // shared as a public web page
  slug: string | null; // URL slug, assigned on first publish
  nutrition?: unknown; // saved macro estimate (see lib/recipeNutrition.ts), or null
  created_at: string;
  updated_at: string;
}

// A family's named recipe category. Pinned ones list first everywhere.
export interface RecipeCategory {
  id: string;
  family_id: string;
  name: string;
  pinned: boolean;
  created_at: string;
}

export interface RecipeIngredient {
  id: string;
  recipe_id: string;
  ingredient_id: string | null;
  free_text: string | null;
  quantity: string | null; // free text to allow fractions like "1/4"
  unit: string | null;
  note: string | null;
  is_heading: boolean;
  made_here: boolean; // made in an earlier step (e.g. levain): not bought, no catalog item
  sort_order: number;
}

export interface GroceryList {
  id: string;
  family_id: string;
  name: string;
  kind: "grocery" | "pantry";
  is_archived: boolean;
  is_favorite: boolean;
  created_at: string;
  updated_at: string;
}

export interface GroceryListItem {
  id: string;
  list_id: string;
  ingredient_id: string | null;
  free_text: string | null;
  quantity: number | null;
  unit: string | null;
  is_checked: boolean;
  image_path: string | null;
  notes: string | null;
  aisle: string | null;
  location_id: string | null;
  added_by: string | null;
  origin: "manual" | "recipe" | "pantry";
  created_at: string;
  updated_at: string;
}
