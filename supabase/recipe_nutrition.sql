-- =============================================================================
-- Recipe App — saved nutrition (macro) estimates for a recipe.
--
--   recipes.nutrition  jsonb  Claude's estimate for the whole recipe, saved so
--                             the detail screen can show it without calling the
--                             API again. Null until someone taps "Calculate".
--                             Shape (see src/lib/recipeNutrition.ts):
--                               { servings, servings_basis, total: {calories,
--                                 protein_g, carbs_g, fat_g, saturated_fat_g,
--                                 fiber_g, sugar_g, sodium_mg}, assumptions,
--                                 ingredients_signature, model, calculated_at }
--
-- Rides along with the recipe row, so it is cached offline, backed up and
-- restored with everything else. Family members can already update their
-- recipes (RLS), so no new policy is needed.
--
-- Safe to run more than once. Apply after schema.sql.
-- =============================================================================

alter table recipes add column if not exists nutrition jsonb;

-- Make PostgREST pick up the new column straight away.
notify pgrst, 'reload schema';
