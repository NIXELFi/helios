export type PaddockPlace =
  | { at: "season" }
  | { at: "day"; id: string; run?: string | null }
  | { at: "tires"; set?: string | null }
  | { at: "parts"; id?: string | null }
  | { at: "cycles"; id?: string | null; /** Only this test day. */ day?: string | null }
  | { at: "problems"; id?: string | null }
  | { at: "import" };
