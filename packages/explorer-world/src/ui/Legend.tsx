/**
 * The legend: what each ring and shape on the map is, by its silhouette
 * (`scene/silhouettes.ts`) in its kind's colour and the kind's noun, for
 * the kinds of part on the map, under their sides (client code, the
 * backend, outside both). A ring inside a district is a group of its parts, which has
 * no kind of its own. It is a folded chip until the viewer opens it, and
 * folds itself while a part is open or a story is on.
 */
import { useEffect, useMemo, useState } from "react";
import type { Shape } from "../presentation.ts";
import { usePlayback, world } from "../store.ts";
import { topIsland } from "../scene/look.ts";
import { ICON, silhouetteOf } from "../scene/silhouettes.ts";
import { useStory } from "./Story.tsx";

interface Row {
  shape: Shape;
  color: string;
  noun: string;
}

const FOLDED = "explorer.legend.folded";

/** The rows of one side: its rings first, from the outside in, then its parts. */
function rows(onSide: (id: string) => boolean): Row[] {
  const out: Row[] = [];
  const seen = new Set<string>();
  const add = (kind: string, color?: string, ring = false) => {
    const look = silhouetteOf(kind);
    if (!look || seen.has(kind) || look.shape === "state") return;
    seen.add(kind);
    out.push({
      shape: look.shape,
      // A ring in the colour it is drawn in; a part in its kind's.
      color: (ring ? color : look.color) ?? color ?? "#9fb6ff",
      noun: look.noun,
    });
  };
  const islands = world.layout.islands.filter((i) => onSide(i.id));
  for (const i of islands) {
    const kind = world.index.part.get(i.id)?.kind;
    if (kind) add(kind, i.color, true);
  }
  if (islands.some((i) => i.clusters.length > 1))
    out.push({ shape: "island", color: "#8aa0c8", noun: "group of its parts" });
  for (const p of world.layout.parts.values()) {
    if (p.shape === "island" || !onSide(p.id)) continue;
    const kind = world.index.part.get(p.id)?.kind;
    if (kind) add(kind, p.color);
  }
  return out;
}

/**
 * The sides: client code (islands of the client zone), the backend, and
 * what is outside both (callers and outside services, standing on no
 * island of either).
 */
function sides(): { side: string; rows: Row[] }[] {
  const sideOf = (id: string) => {
    const top = topIsland(id);
    const zone = top
      ? world.layout.islands.find((i) => i.id === top)?.zone
      : undefined;
    return !top || zone === "external"
      ? "outside"
      : zone === "client"
        ? "client"
        : "backend";
  };
  return [
    { side: "Client side", rows: rows((id) => sideOf(id) === "client") },
    { side: "Backend", rows: rows((id) => sideOf(id) === "backend") },
    { side: "Outside", rows: rows((id) => sideOf(id) === "outside") },
  ].filter((s) => s.rows.length);
}

export function Legend() {
  const version = usePlayback((s) => s.layoutVersion);
  const list = useMemo(() => {
    void version;
    return sides();
  }, [version]);
  // Folded unless the viewer unfolded it; folded too while a part is open
  // or a story is on, so it never stands over what is shown.
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(FOLDED) !== "0";
    } catch {
      return true;
    }
  });
  const busy = usePlayback((s) => s.open !== null);
  const story = useStory((s) => s.story !== null && s.at >= 0);
  // Opened by hand while it folded itself: until the part closes or the
  // story ends.
  const [peek, setPeek] = useState(false);
  const away = busy || story;
  useEffect(() => setPeek(false), [away]);
  const shut = away ? !peek : folded;
  const fold = () => {
    if (away) return setPeek(!peek);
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
      <button className="legend-title" onClick={fold} aria-expanded={!shut}>
        What the shapes are
      </button>
      {!shut &&
        list.map(({ side, rows }) => (
          <section key={side}>
            <h3>{side}</h3>
            <ul>
              {rows.map((r) => (
                <li key={`${r.shape}|${r.noun}`}>
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                    <path d={ICON[r.shape]} fill={r.color} fillRule="evenodd" />
                  </svg>
                  {r.noun}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}
