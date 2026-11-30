/**
 * Amethyst, the team's notes on disk. Read only: nothing here writes to the folder.
 * Place type (`open("amethyst", place)`):
 *   { home: true }
 *   { note: id, heading?: string, find?: string }   a note, a heading in it, words to mark
 *   { list: dir }                                   every note under a folder, "" is all
 *   { graph: noteId | null }
 */
import { lazy } from "react";
import type { NextModule } from "../shell";
import { NotesProvider } from "./Provider";

export const module: NextModule = {
  id: "amethyst",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: NotesProvider,
  rank: 60,
};
