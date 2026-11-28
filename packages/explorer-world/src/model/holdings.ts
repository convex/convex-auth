/**
 * What a part holds while a recording plays: the values of its fields, the
 * keys it keeps in storage, the locks it takes, the listeners it attaches,
 * each as short text at a moment of shown time, and the calls it has made
 * that are not answered yet.
 *
 * A value comes only from a step that running code reported, through the
 * project's table ({@link HoldingsTable}): a rule names a step (and, if it
 * must, the part that reported it and values of its detail) and writes the
 * value from the step's detail. Before any rule applied, a holding is not
 * known; nothing has a default the code did not report. When two reports
 * disagree, the later one wins, and the earlier one stays visible as what
 * set it before.
 *
 * The model knows no project: the names of steps, parts and fields are all
 * in the table.
 */
import type { PlacedItem } from "./schedule.ts";

export type Scalar = string | number | boolean | null;

/** A project's table of holdings: what each part holds, and how reports set it. */
export interface HoldingsTable {
  /** By the id of the part that holds them. */
  holders: Record<string, HoldingDef[]>;
  /** Pairs of holdings that should agree when both are known. */
  agree?: AgreeDef[];
}

export interface HoldingDef {
  /** Unique within its part. */
  id: string;
  /** Its name on screen. */
  name: string;
  kind: "state" | "key" | "lock" | "listener";
  /**
   * "document": it lives in the memory of the page's document, and is not
   * known again once the page leaves the document (a reload) until a report
   * sets it. "storage" (the default): it outlives the document.
   */
  lives?: "document" | "storage";
  /**
   * Where it lives in the source, for a click to lead there: a class field
   * (`AuthClient.#accessToken`) or what the structure's `holds` names (a
   * storage key, a lock's key).
   */
  place?: string;
  /** The rules that set its value; for one step, the first that applies wins. */
  sets: SetRule[];
  /** Calls about it that are asked by one step and answered by another. */
  calls?: CallRule[];
  /** Steps that came in through it (an event a listener received). */
  through?: StepMatch[];
}

/** Which reported steps a rule is about. */
export interface StepMatch {
  step: string;
  /** The part that reported it, when the step's name is not enough. */
  reporter?: string;
  /** Values its detail must have; null matches a field the detail lacks. */
  when?: Record<string, Scalar>;
}

export interface SetRule extends StepMatch {
  /**
   * The value, as text: `{field}` is filled from the step's detail, and, for
   * the step that answers a call, `{asked.field}` from the step that asked
   * it. A rule whose fields the reports do not give does not apply.
   */
  value: string;
  /** A fact to show small beside the value, filled the same way. */
  note?: string;
  /** What an {@link AgreeDef} compares, filled the same way (`{tokens}`). */
  compare?: string;
  /** The part it is tied to while it has this value, filled the same way (`store:{area}`). */
  tie?: string;
}

export interface CallRule {
  /** The step that asks the call, and the one that answers it. */
  asked: StepMatch;
  answered: StepMatch;
  /** The detail fields whose values pair an answer with its question (`call`). */
  match: string[];
  /** What was asked, filled from the asking step (`read`, `write tokens {tokens}`). */
  what: string;
}

export interface AgreeDef {
  /** Its name on screen. */
  name: string;
  /** Two holdings, as `part#holding`. */
  pair: [string, string];
}

/** The reported step that set a value, or asked a call. */
export interface Source {
  /** When it plays, in shown time. */
  at: number;
  /** Its index in the timeline's `items`, which the list line is made from. */
  item: number;
  /** The step's name; for a page leaving its document, "page.newDocument". */
  step: string;
  /** The part that reported it. */
  reporter: string;
  /** The operation it belongs to, when reported. */
  op?: string;
}

export interface Change {
  holding: string;
  /** Null when the page left the document that held it. */
  value: string | null;
  note: string | null;
  compare: string | null;
  tie: string | null;
  source: Source;
}

/** A holding at a moment. */
export interface HoldingAt {
  id: string;
  name: string;
  kind: HoldingDef["kind"];
  place?: string;
  /** Its value, or null when no report set it yet. */
  value: string | null;
  /** Its value, or "not known yet": a few plain words, for a first-time viewer. */
  text: string;
  /** A fact about the value to show small beside it, when the rule gives one. */
  note: string | null;
  /**
   * The step that set it, and the value and step before. For a holding the
   * page dropped with its document, the page event that left it (`step` is
   * then absent from the item: see {@link Source.step}).
   */
  setBy: Source | null;
  before: { value: string | null; setBy: Source } | null;
  /** The value an agreement compares, when its rule gives one. */
  compare: string | null;
  /** The part it is tied to now, if any. */
  tie: string | null;
  /** What came in through it until now, newest last. */
  through: Source[];
}

/** A call that was asked and not answered yet. */
export interface OpenCall {
  holding: string;
  what: string;
  asked: Source;
}

export interface OutOfStep {
  name: string;
  pair: [string, string];
  /** The compared values, null when not known. */
  values: [string | null, string | null];
  /** Whether they differ; null until both are known. */
  differ: boolean | null;
  /**
   * Whether the pair has settled: no call is open on either holding, and
   * each operation that last set one of them has reported its last step.
   * Differing and settled is out of step; differing and not settled is
   * catching up.
   */
  settled: boolean;
}

export interface PartHoldings {
  part: string;
  /** The page, or null when the part has holdings on none. */
  page: string | null;
  t: number;
  holdings: HoldingAt[];
  open: OpenCall[];
  /** The pairs that involve this part. */
  agree: OutOfStep[];
}

/**
 * Holdings are per page: two tabs of an app each hold their own. A call
 * that leaves `page` out means the only page the part has holdings on, and
 * throws when it has several.
 */
export interface Holdings {
  /** What `part` holds on `page` at shown time `t`. */
  at(part: string, t: number, page?: string): PartHoldings;
  /** Every change of the part's holdings on `page`, in order: for flashes. */
  changes(part: string, page?: string): Change[];
  /** The parts the table names. */
  parts: string[];
  /** The pages a part has holdings on, in the order they first had one. */
  pages(part: string): string[];
}

export const NOT_KNOWN = "not known yet";

type Detail = Record<string, Scalar>;

function matches(m: StepMatch, item: PlacedItem["item"]): boolean {
  if (item.step !== m.step) return false;
  if (m.reporter !== undefined && item.part !== m.reporter) return false;
  const detail = (item.report?.detail ?? {}) as Detail;
  return Object.entries(m.when ?? {}).every(
    ([k, want]) => (detail[k] ?? null) === want,
  );
}

/** Fill `{field}` and `{asked.field}`; null when a field is not given. */
export function fill(
  template: string,
  detail: Detail,
  asked: Detail | null,
): string | null {
  let missing = false;
  const text = template.replace(/\{([\w.]+)\}/g, (_, name: string) => {
    const [from, field] = name.startsWith("asked.")
      ? [asked, name.slice(6)]
      : [detail, name];
    const v = from?.[field];
    if (v === undefined || v === null) {
      missing = true;
      return "";
    }
    return String(v);
  });
  return missing ? null : text;
}

/** The document load a step ran in, so call numbers pair within one. */
function scopeOf(item: PlacedItem["item"]): string {
  if (item.op) return item.op.replace(/\|[^|]*$/, "");
  return item.order?.page ?? "";
}

/** The page an item happened on. */
function pageOf(item: PlacedItem["item"]): string {
  return item.order?.page ?? item.op?.split("|")[0] ?? item.part;
}

/** Build the holdings of a recording from its placed items (shown order). */
export function holdingsOf(
  items: readonly PlacedItem[],
  table: HoldingsTable,
): Holdings {
  // All by `part@page`.
  const at = (part: string, page: string) => `${part}@${page}`;
  const changes = new Map<string, Change[]>();
  const through = new Map<string, Source[]>();
  const calls = new Map<string, (OpenCall & { closedAt: number | null })[]>();
  // The questions not answered yet, by part, page, holding, rule, document and match.
  const pending = new Map<
    string,
    { detail: Detail; call: OpenCall & { closedAt: number | null } }
  >();
  const pagesOf = new Map<string, string[]>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T) =>
    map.set(key, [...(map.get(key) ?? []), value]);

  // When each operation reported its last step.
  const opEnd = new Map<string, number>();
  for (const p of items)
    if (p.item.op && p.item.step)
      opEnd.set(p.item.op, Math.max(opEnd.get(p.item.op) ?? -Infinity, p.at));

  const order = items
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.item.step !== undefined || p.item.newDocument)
    .sort((a, b) => a.p.at - b.p.at || a.i - b.i);

  for (const [part, defs] of Object.entries(table.holders)) {
    for (const { p, i } of order) {
      const item = p.item;
      const page = pageOf(item);
      const here = at(part, page);
      if (item.newDocument) {
        for (const def of defs)
          if (
            def.lives === "document" &&
            (changes.get(here)?.findLast((c) => c.holding === def.id)?.value ??
              null) !== null
          )
            push(changes, here, {
              holding: def.id,
              value: null,
              note: null,
              compare: null,
              tie: null,
              source: {
                at: p.at,
                item: i,
                step: "page.newDocument",
                reporter: item.part,
              },
            });
        continue;
      }
      const detail = (item.report?.detail ?? {}) as Detail;
      const source: Source = {
        at: p.at,
        item: i,
        step: item.step!,
        reporter: item.part,
        ...(item.op ? { op: item.op } : {}),
      };
      for (const def of defs) {
        const answer: { asked: Detail | null } = { asked: null };
        (def.calls ?? []).forEach((rule, r) => {
          const key = (d: Detail) =>
            [
              here,
              def.id,
              r,
              scopeOf(item),
              ...rule.match.map((f) => String(d[f])),
            ].join("|");
          if (matches(rule.asked, item)) {
            const what = fill(rule.what, detail, null);
            if (what === null) return;
            const call = {
              holding: def.id,
              what,
              asked: source,
              closedAt: null,
            };
            push(calls, here, call);
            pending.set(key(detail), { detail, call });
          } else if (matches(rule.answered, item)) {
            const open = pending.get(key(detail));
            if (!open) return;
            pending.delete(key(detail));
            open.call.closedAt = p.at;
            answer.asked = open.detail;
          }
        });
        for (const rule of def.sets) {
          if (!matches(rule, item)) continue;
          const { asked } = answer;
          const value = fill(rule.value, detail, asked);
          if (value === null) continue;
          push(changes, here, {
            holding: def.id,
            value,
            note: rule.note ? fill(rule.note, detail, asked) : null,
            compare: rule.compare ? fill(rule.compare, detail, asked) : null,
            tie: rule.tie ? fill(rule.tie, detail, asked) : null,
            source,
          });
          break;
        }
        if ((def.through ?? []).some((m) => matches(m, item)))
          push(through, `${here}#${def.id}`, source);
      }
      if (changes.has(here) && !pagesOf.get(part)?.includes(page))
        push(pagesOf, part, page);
    }
  }

  /** The page asked for, or the only page the part has holdings on. */
  const pageFor = (part: string, page?: string): string | null => {
    if (page !== undefined) return page;
    const pages = pagesOf.get(part) ?? [];
    if (pages.length > 1)
      throw new Error(
        `${part} has holdings on ${pages.length} pages (${pages.join(", ")}): name one`,
      );
    return pages[0] ?? null;
  };

  const holdingAt = (here: string, def: HoldingDef, t: number): HoldingAt => {
    const own = (changes.get(here) ?? []).filter(
      (c) => c.holding === def.id && c.source.at <= t,
    );
    const last = own.at(-1) ?? null;
    const prev = own.at(-2) ?? null;
    return {
      id: def.id,
      name: def.name,
      kind: def.kind,
      ...(def.place ? { place: def.place } : {}),
      value: last?.value ?? null,
      text: last?.value ?? NOT_KNOWN,
      note: last?.note ?? null,
      setBy: last?.source ?? null,
      before: prev ? { value: prev.value, setBy: prev.source } : null,
      compare: last?.compare ?? null,
      tie: last?.tie ?? null,
      through: (through.get(`${here}#${def.id}`) ?? []).filter(
        (s) => s.at <= t,
      ),
    };
  };

  const openAt = (here: string, t: number) =>
    (calls.get(here) ?? []).filter(
      (c) => c.asked.at <= t && (c.closedAt === null || c.closedAt > t),
    );

  /** A pair's holding at `t`: its compared value, and whether it is settled. */
  const refAt = (ref: string, page: string, t: number) => {
    const [part, id] = ref.split("#");
    const def = table.holders[part]?.find((d) => d.id === id);
    if (!def) return { value: null, settled: true };
    const here = at(part, page);
    const h = holdingAt(here, def, t);
    const op = h.setBy?.op;
    return {
      value: h.compare,
      settled:
        !openAt(here, t).some((c) => c.holding === id) &&
        (op === undefined || (opEnd.get(op) ?? -Infinity) <= t),
    };
  };

  return {
    parts: Object.keys(table.holders),
    pages: (part) => pagesOf.get(part) ?? [],
    changes: (part, page) => {
      const p = pageFor(part, page);
      return p === null ? [] : (changes.get(at(part, p)) ?? []);
    },
    at(part, t, page) {
      const p = pageFor(part, page);
      const here = at(part, p ?? "");
      const defs = table.holders[part] ?? [];
      return {
        part,
        page: p,
        t,
        holdings: defs.map((d) => holdingAt(here, d, t)),
        open: openAt(here, t).map(({ holding, what, asked }) => ({
          holding,
          what,
          asked,
        })),
        agree: (table.agree ?? [])
          .filter((a) => a.pair.some((r) => r.startsWith(`${part}#`)))
          .map((a) => {
            const [x, y] = a.pair.map((r) => refAt(r, p ?? "", t));
            const values: [string | null, string | null] = [x.value, y.value];
            return {
              name: a.name,
              pair: a.pair,
              values,
              differ:
                values[0] === null || values[1] === null
                  ? null
                  : values[0] !== values[1],
              settled: x.settled && y.settled,
            };
          }),
      };
    },
  };
}
