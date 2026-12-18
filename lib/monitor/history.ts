import rows from "../../data/daily-burn.sample.json";
import source from "../../data/source-status.json";
import { normalizeRows } from "../burn-data";

export const historyData = { rows: normalizeRows(rows), updated: source.refreshed_at.slice(0,10) };
