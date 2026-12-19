import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import type { Meal } from "@/lib/database.types";
import MealList from "./MealList";

export default async function MealsPage() {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const supabase = await createClient();
  const { data } = await supabase
    .from("meals")
    .select("*")
    .order("created_at", { ascending: true });

  return (
    <div>
      <h1 className="mb-1 mt-1 text-xl font-semibold">Meals</h1>
      <p className="mb-4 text-sm text-slate-500">
        A meal groups recipes, items from the catalog and notes together
        (e.g. a main, a side, tortilla chips and &quot;thaw the chicken
        tonight&quot;). Add a meal to a day on the Plan tab.
      </p>
      <MealList
        initial={(data as Meal[]) ?? []}
        familyId={family.familyId}
      />
    </div>
  );
}
