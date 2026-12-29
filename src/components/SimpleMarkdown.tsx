import React from "react";

// Inline formatting: **bold**, *italic* / _italic_, `code`. Renders to React
// elements (text is escaped by React, so this is XSS-safe).
export function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|_([^_]+)_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[2] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}${i}`}>{m[2]}</strong>);
    } else if (m[3] !== undefined) {
      nodes.push(
        <code
          key={`${keyPrefix}${i}`}
          className="rounded bg-slate-100 px-1 text-[0.9em]"
        >
          {m[3]}
        </code>,
      );
    } else {
      nodes.push(<em key={`${keyPrefix}${i}`}>{m[4] ?? m[5]}</em>);
    }
    last = regex.lastIndex;
    i++;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const BULLET = /^\s*[-*]\s+/;

// Identifies a bullet by its wording, plus a count so repeated lines stay
// separate. Unlike a line number, this survives edits elsewhere in the text.
function bulletIdMaker() {
  const seen = new Map<string, number>();
  return (item: string) => {
    const n = seen.get(item) ?? 0;
    seen.set(item, n + 1);
    return `${n}:${item}`;
  };
}

// The id of every bullet in the text, in order.
export function bulletIds(text: string): string[] {
  const idOf = bulletIdMaker();
  return (text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => BULLET.test(l))
    .map((l) => idOf(l.replace(BULLET, "")));
}

// Minimal markdown: headings (#, ##, ###), bullet lists (- / *), paragraphs
// with line breaks, and the inline formatting above. Intentionally does NOT
// auto-number — typed numbers (e.g. "1.") render literally.
//
// With `crossOff`, bullets become checkbox rows that can be crossed off.
export default function SimpleMarkdown({
  text,
  crossOff,
}: {
  text: string;
  crossOff?: { crossed: Set<string>; toggle: (id: string) => void };
}) {
  const idOf = bulletIdMaker();
  const lines = (text ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i++;
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const cls =
        heading[1].length === 1
          ? "text-lg font-semibold"
          : "text-base font-semibold";
      blocks.push(
        <p key={key} className={`mt-3 first:mt-0 ${cls}`}>
          {renderInline(heading[2], `h${key}-`)}
        </p>,
      );
      key++;
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      if (crossOff) {
        blocks.push(
          <ul key={key} className="my-3 flex flex-col gap-2 first:mt-0 last:mb-0">
            {items.map((it, idx) => {
              const id = idOf(it);
              const done = crossOff.crossed.has(id);
              return (
                <li key={id}>
                  <label
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-4 py-3 ${
                      done ? "bg-slate-50" : "bg-white"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={done}
                      onChange={() => crossOff.toggle(id)}
                      className="h-7 w-7 shrink-0 accent-emerald-600 sm:h-5 sm:w-5"
                    />
                    <span
                      className={`min-w-0 flex-1 ${done ? "text-slate-400 line-through" : ""}`}
                    >
                      {renderInline(it, `l${key}-${idx}-`)}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>,
        );
        key++;
        continue;
      }
      blocks.push(
        <ul key={key} className="ml-5 list-disc space-y-1">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `l${key}-${idx}-`)}</li>
          ))}
        </ul>,
      );
      key++;
      continue;
    }

    // paragraph: consecutive plain lines joined with line breaks
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key} className="mt-2 first:mt-0">
        {para.map((p, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(p, `p${key}-${idx}-`)}
          </React.Fragment>
        ))}
      </p>,
    );
    key++;
  }

  return <div className="text-slate-700">{blocks}</div>;
}

// Plain-text version of the same markdown subset, for places that can't render
// formatting (e.g. link-preview meta descriptions).
export function markdownToPlain(text: string): string {
  return (text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^(#{1,3})\s+/, "").replace(/^\s*[-*]\s+/, ""))
    .filter((l) => l.trim() !== "")
    .join(" ")
    .replace(/\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|_([^_]+)_/g, (_m, a, b, c, d) => a ?? b ?? c ?? d)
    .trim();
}
