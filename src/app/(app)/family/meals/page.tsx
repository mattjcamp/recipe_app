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
      <h1 className="mb-4 mt-1 text-xl font-semibold">Meals</h1>
      <MealList
        initial={(data as Meal[]) ?? []}
        familyId={family.familyId}
      />
    </div>
  );
}
