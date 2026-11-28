/**
 * What Convex Auth's parts hold while a recording plays, and which reported
 * steps set it (see `src/model/holdings.ts`): the table is `holdings.json`.
 */
import type { HoldingsTable } from "../../src/model/holdings.ts";
import table from "./holdings.json";

export const holdings = table as unknown as HoldingsTable;
