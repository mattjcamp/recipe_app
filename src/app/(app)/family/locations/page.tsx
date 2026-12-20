import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import type { Location } from "@/lib/database.types";
import LocationManager from "./LocationManager";

export default async function LocationsPage() {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const supabase = await createClient();
  const { data } = await supabase
    .from("locations")
    .select("*")
    .order("created_at", { ascending: true });

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">Locations</h1>
      <LocationManager
        initial={(data as Location[]) ?? []}
        familyId={family.familyId}
      />
    </div>
  );
}
