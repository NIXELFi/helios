export type SetupPlace =
  | { at: "sheet" }
  | { at: "setup"; id: string }
  | { at: "ride" }
  | { at: "study" }
  | { at: "sim" }
  | { at: "course"; id?: string | null };
