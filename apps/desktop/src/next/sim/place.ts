export type SimPlace =
  | { at: "board"; track?: string }
  | { at: "runs"; mine?: boolean; run?: string | null }
  | { at: "run"; run: string }
  | { at: "launch"; track?: string };
