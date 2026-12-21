export const confidence = ["Unknown", "Possible", "Probable", "Verified", "Disputed"] as const;
export const kinds = ["Birth", "Death", "Residence", "Marriage", "Immigration", "Occupation", "Other", "Parent of", "Spouse of"] as const;
export const priorities = ["High", "Normal", "Low"] as const;
export function relationship(kind: string) {
  return kind === "Parent of" || kind === "Spouse of";
}

export type Person = { id: number; name: string; notes: string };
export type Evidence = {
  id: number; person: number; relative: number | null; kind: string; date: string;
  place: string; details: string; confidence: string; citation: string;
};
export type Task = {
  id: number; person: number; question: string; priority: typeof priorities[number];
  fiveHour: number; weekly: number; state: "queued" | "held" | "running" | "failed" | "completed" | "cancelled";
};
export type Entry = {
  id: number; person: number; task: number | null; question: string | null; summary: string;
  outcome: string; created: number; fiveHour: number | null; weekly: number | null;
};
export type Extraction = {
  id: number; task: number | null; source: string; excerpt: string; result: string; started: number | null;
  state: "pending" | "running" | "review" | "failed" | "reviewed" | "cancelled";
  micros: number; input: number | null; output: number | null;
};
export type ArchiveSearch = {
  id:number; task:number; archive:"nl"|"ns"; kind:"birth"|"marriage"|"death";
  first:string; last:string; region:string; start:number; end:number;
  state:"pending"|"running"|"complete"|"failed"|"cancelled";
  found:number; added:number; message:string; started:number|null;
};
export type GeminiSummary = {
  month: string; micros: number; limit: number; tokens: number; jobs: Extraction[]; enabled: boolean;
  searches: ArchiveSearch[];
};
export type Workspace = { people: Person[]; evidence: Evidence[]; tasks: Task[]; journal: Entry[]; gemini: GeminiSummary };
