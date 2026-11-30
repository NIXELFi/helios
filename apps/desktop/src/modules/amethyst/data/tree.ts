import type { KbNote } from "../types";

export interface TreeNode {
  name: string;
  path: string; // dir path or note id
  isDir: boolean;
  note?: KbNote;
  children: TreeNode[];
}

export function buildTree(notes: KbNote[]): TreeNode {
  const root: TreeNode = { name: "", path: "", isDir: true, children: [] };
  const dirMap = new Map<string, TreeNode>([["", root]]);
  const ensureDir = (dir: string): TreeNode => {
    if (dirMap.has(dir)) return dirMap.get(dir)!;
    const parentPath = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
    const parent = ensureDir(parentPath);
    const node: TreeNode = {
      name: dir.split("/").pop() ?? dir,
      path: dir,
      isDir: true,
      children: [],
    };
    parent.children.push(node);
    dirMap.set(dir, node);
    return node;
  };
  for (const n of notes) {
    const parent = ensureDir(n.dir);
    parent.children.push({ name: n.title, path: n.id, isDir: false, note: n, children: [] });
  }
  const sortRec = (node: TreeNode) => {
    node.children.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    });
    node.children.forEach(sortRec);
  };
  sortRec(root);
  return root;
}
