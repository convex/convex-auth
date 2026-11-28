/**
 * The legend: what each ring and shape on the map is, by its silhouette
 * (`scene/silhouettes.ts`) in its kind's colour and the kind's noun, for
 * the kinds of part on the map in the client's region. A ring inside a
 * district is a group of its parts, which has no kind of its own. A click
 * on its title folds it to a chip.
 */
import { useMemo, useState } from "react";
import type { Shape } from "../presentation.ts";
import { usePlayback, world } from "../store.ts";
import { topIsland } from "../scene/look.ts";
import { ICON, silhouetteOf } from "../scene/silhouettes.ts";

interface Row {
  shape: Shape;
  color: string;
  noun: string;
}

const FOLDED = "explorer.legend.folded";

function rows(): Row[] {
  const client = world.presentation.client;
  const out: Row[] = [];
  const seen = new Set<string>();
  const add = (kind: string) => {
    const look = silhouetteOf(kind);
    if (!look || seen.has(kind) || look.shape === "state") return;
    seen.add(kind);
    out.push({
      shape: look.shape,
      color: look.color ?? "#9fb6ff",
      noun: look.noun,
    });
  };
  // Rings first, from the outside in, then the parts.
  const parts = world.graph.parts.filter(
    (p) =>
      world.layout.parts.has(p.id) &&
      (p.id === client || topIsland(p.id) === client),
  );
  const isRing = (kind: string) => silhouetteOf(kind)?.shape === "island";
  for (const i of world.layout.islands)
    if (i.id === client || topIsland(i.id) === client) {
      const kind = world.index.part.get(i.id)?.kind;
      if (kind) add(kind);
    }
  if (
    world.layout.islands.some(
      (i) => topIsland(i.id) === client && i.clusters.length > 1,
    )
  )
    out.push({ shape: "island", color: "#8aa0c8", noun: "group of its parts" });
  for (const p of parts) if (!isRing(p.kind)) add(p.kind);
  return out;
}

export function Legend() {
  const version = usePlayback((s) => s.layoutVersion);
  const list = useMemo(() => {
    void version;
    return rows();
  }, [version]);
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(FOLDED) === "1";
    } catch {
      return false;
    }
  });
  const fold = () => {
    setFolded(!folded);
    try {
      localStorage.setItem(FOLDED, folded ? "0" : "1");
    } catch {
      // Kept for this page only.
    }
  };
  if (!list.length) return null;
  return (
    <div className="legend panel">
      <button className="legend-title" onClick={fold} aria-expanded={!folded}>
        What the shapes are
      </button>
      {!folded && (
        <ul>
          {list.map((r) => (
            <li key={`${r.shape}|${r.noun}`}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                <path d={ICON[r.shape]} fill={r.color} fillRule="evenodd" />
              </svg>
              {r.noun}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
