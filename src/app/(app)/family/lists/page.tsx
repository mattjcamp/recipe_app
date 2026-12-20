import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import type { GroceryList } from "@/lib/database.types";
import ListManager from "./ListManager";

export default async function ManageListsPage() {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const supabase = await createClient();
  const { data } = await supabase
    .from("grocery_lists")
    .select("*")
    .eq("kind", "grocery")
    .eq("is_archived", false)
    .order("created_at", { ascending: true });

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">Grocery lists</h1>
      <ListManager
        initial={(data as GroceryList[]) ?? []}
        familyId={family.familyId}
      />
    </div>
  );
}
