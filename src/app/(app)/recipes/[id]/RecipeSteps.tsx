"use client";

import { bulletIds } from "@/components/SimpleMarkdown";
import TimedSteps from "@/components/TimedSteps";
import { useCrossedOff } from "@/lib/useCrossedOff";

// The recipe's instructions. Bulleted lines ("- ...") can be crossed off while
// cooking, the same way ingredients can, and any time can be tapped to start a
// timer; everything else is plain markdown.
export default function RecipeSteps({
  recipeId,
  title,
  text,
}: {
  recipeId: string;
  title: string;
  text: string;
}) {
  const { crossed, toggle, clear } = useCrossedOff(
    `recipe-steps-done:${recipeId}`,
  );
  const ids = bulletIds(text);
  const doneCount = ids.filter((id) => crossed.has(id)).length;

  return (
    <div>
      {doneCount > 0 && (
        <div className="mb-2 flex items-center justify-between px-1 text-sm text-slate-500">
          <span>
            {doneCount} of {ids.length} done
          </span>
          <button
            type="button"
            onClick={clear}
            className="rounded-md px-2 py-1 font-medium text-emerald-700 hover:bg-emerald-50"
          >
            Clear checks
          </button>
        </div>
      )}
      <TimedSteps
        recipeId={recipeId}
        title={title}
        text={text}
        crossOff={{ crossed, toggle }}
      />
    </div>
  );
}
