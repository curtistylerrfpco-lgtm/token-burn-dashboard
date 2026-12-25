export const sourceColumns = [
  { key: "codex_tokens", label: "Codex", fidelity: "exact" },
  { key: "gemini_openclaw_tokens", label: "Gemini / OpenClaw", fidelity: "exact" },
  { key: "gemini_export_est", label: "Gemini export", fidelity: "estimated" },
  { key: "chatgpt_est", label: "ChatGPT", fidelity: "estimated" },
] as const;

export type SourceKey = (typeof sourceColumns)[number]["key"];

export type RawBurnRow = {
  date: string;
  codex_tokens?: number;
  gemini_openclaw_tokens?: number;
  gemini_worker_tokens?: number;
  gemini_export_est?: number;
  chatgpt_est?: number;
  total?: number;
  driver: string;
  evidence?: string;
};

export type BurnRow = Required<Pick<RawBurnRow, SourceKey>> &
  Omit<RawBurnRow, SourceKey | "total"> & {
    total: number;
  };

export function normalizeRows(rows: RawBurnRow[]): BurnRow[] {
  return rows
    .map((row) => {
      const codex = asNumber(row.codex_tokens);
      const geminiOpenClaw = asNumber(row.gemini_openclaw_tokens);
      const geminiExport = asNumber(row.gemini_export_est);
      const chatgpt = asNumber(row.chatgpt_est);
      const computedTotal = codex + geminiOpenClaw + geminiExport + chatgpt;

      return {
        date: row.date,
        codex_tokens: codex,
        gemini_openclaw_tokens: geminiOpenClaw,
        gemini_worker_tokens: asNumber(row.gemini_worker_tokens),
        gemini_export_est: geminiExport,
        chatgpt_est: chatgpt,
        total: asNumber(row.total) || computedTotal,
        driver: row.driver || "unlabeled",
        evidence: row.evidence || "",
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function sumSource(rows: BurnRow[], key: SourceKey) {
  return rows.reduce((sum, row) => sum + row[key], 0);
}

export function openClawSplit(rows: BurnRow[]) {
  const total = sumSource(rows, "gemini_openclaw_tokens");
  const worker = rows.reduce((sum, row) => sum + (row.gemini_worker_tokens ?? 0), 0);
  return { total, worker, sessions: total - worker };
}

// Each fresh meter value already includes the calls counted by the last export.
export function mergeWorkerDays(history: BurnRow[], daily: Record<string,number> = {}) {
  const byDate = new Map(history.map(row=>[row.date,row]));
  for (const [date,tokens] of Object.entries(daily)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(tokens) || tokens<=0) continue;
    const row=byDate.get(date);
    const delta=tokens-(row?.gemini_worker_tokens??0);
    if (delta<=0) continue;
    byDate.set(date,row ? {...row,gemini_worker_tokens:tokens,
      gemini_openclaw_tokens:row.gemini_openclaw_tokens+delta,total:row.total+delta} :
      {date,gemini_worker_tokens:tokens,gemini_openclaw_tokens:tokens,codex_tokens:0,
        gemini_export_est:0,chatgpt_est:0,total:tokens,driver:"research",evidence:"OpenClaw only · Other sources pending"});
  }
  return Array.from(byDate.values()).sort((a,b)=>a.date.localeCompare(b.date));
}

function asNumber(value: number | undefined) {
  return Number.isFinite(value) ? Number(value) : 0;
}
