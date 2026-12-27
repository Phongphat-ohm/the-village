import {
  makeBlockId,
  type CardBlock,
  type LeafCardBlock,
} from "../types/couponCard";
import type { DropTargetSpec } from "../components/shop/designer/useBlockDragDrop";

export function findBlockRecursive(blocks: CardBlock[], id: string): CardBlock | null {
  for (const b of blocks) {
    if (b.id === id) return b;
    if (b.kind === "box") {
      const found = findBlockRecursive(b.blocks, id);
      if (found) return found;
    } else if (b.kind === "columns") {
      for (const col of b.columns) {
        const found = col.blocks.find((c) => c.id === id);
        if (found) return found;
      }
    }
  }
  return null;
}

export function isDescendantBlock(
  blocks: CardBlock[],
  ancestorId: string,
  possibleDescendantId: string
): boolean {
  if (ancestorId === possibleDescendantId) return true;
  const ancestor = findBlockRecursive(blocks, ancestorId);
  if (!ancestor) return false;
  if (ancestor.kind === "box") {
    return findBlockRecursive(ancestor.blocks, possibleDescendantId) !== null;
  }
  if (ancestor.kind === "columns") {
    return ancestor.columns.some((col) =>
      col.blocks.some((c) => c.id === possibleDescendantId)
    );
  }
  return false;
}

export function updateBlockRecursive(
  blocks: CardBlock[],
  id: string,
  updated: CardBlock
): CardBlock[] {
  return blocks.map((b) => {
    if (b.id === id) return updated;
    if (b.kind === "box") {
      return { ...b, blocks: updateBlockRecursive(b.blocks, id, updated) };
    }
    if (b.kind === "columns" && updated.kind !== "columns" && updated.kind !== "box") {
      return {
        ...b,
        columns: b.columns.map((col) => ({
          ...col,
          blocks: col.blocks.map((c) => (c.id === id ? (updated as LeafCardBlock) : c)),
        })),
      };
    }
    return b;
  });
}

export function removeBlockRecursive(blocks: CardBlock[], id: string): CardBlock[] {
  return blocks
    .filter((b) => b.id !== id)
    .map((b) => {
      if (b.kind === "box") {
        return { ...b, blocks: removeBlockRecursive(b.blocks, id) };
      }
      if (b.kind === "columns") {
        return {
          ...b,
          columns: b.columns.map((col) => ({
            ...col,
            blocks: col.blocks.filter((c) => c.id !== id),
          })),
        };
      }
      return b;
    });
}

export function cloneBlockWithFreshIds(blk: CardBlock): CardBlock {
  const copy = structuredClone(blk);
  copy.id = makeBlockId();
  if (copy.kind === "box") {
    copy.blocks = copy.blocks.map(cloneBlockWithFreshIds);
  } else if (copy.kind === "columns") {
    copy.columns = copy.columns.map((col) => ({
      ...col,
      id: makeBlockId("col"),
      blocks: col.blocks.map((c) => ({ ...structuredClone(c), id: makeBlockId() })),
    }));
  }
  return copy;
}

export function duplicateBlockRecursive(
  blocks: CardBlock[],
  id: string
): { blocks: CardBlock[]; newId: string | null } {
  let newId: string | null = null;

  const walk = (list: CardBlock[]): CardBlock[] => {
    const out: CardBlock[] = [];
    for (const b of list) {
      if (b.id === id) {
        const cloned = cloneBlockWithFreshIds(b);
        newId = cloned.id;
        out.push(b, cloned);
        continue;
      }
      if (b.kind === "box") {
        out.push({ ...b, blocks: walk(b.blocks) });
      } else if (b.kind === "columns") {
        out.push({
          ...b,
          columns: b.columns.map((col) => {
            const idx = col.blocks.findIndex((c) => c.id === id);
            if (idx < 0) return col;
            const cloned = { ...structuredClone(col.blocks[idx]), id: makeBlockId() };
            newId = cloned.id;
            const next = [...col.blocks];
            next.splice(idx + 1, 0, cloned);
            return { ...col, blocks: next };
          }),
        });
      } else {
        out.push(b);
      }
    }
    return out;
  };

  return { blocks: walk(blocks), newId };
}

export function moveBlockRecursive(
  blocks: CardBlock[],
  id: string,
  dir: -1 | 1
): CardBlock[] {
  const idx = blocks.findIndex((b) => b.id === id);
  if (idx >= 0) {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= blocks.length) return blocks;
    const next = [...blocks];
    const [item] = next.splice(idx, 1);
    next.splice(targetIdx, 0, item);
    return next;
  }

  return blocks.map((b) => {
    if (b.kind === "box") {
      return { ...b, blocks: moveBlockRecursive(b.blocks, id, dir) };
    }
    if (b.kind === "columns") {
      return {
        ...b,
        columns: b.columns.map((col) => {
          const ci = col.blocks.findIndex((c) => c.id === id);
          if (ci < 0) return col;
          const t = ci + dir;
          if (t < 0 || t >= col.blocks.length) return col;
          const next = [...col.blocks];
          const [item] = next.splice(ci, 1);
          next.splice(t, 0, item);
          return { ...col, blocks: next };
        }),
      };
    }
    return b;
  });
}

export function extractBlockRecursive(
  blocks: CardBlock[],
  id: string
): { extracted: CardBlock | null; remaining: CardBlock[] } {
  let extracted: CardBlock | null = null;

  const walk = (list: CardBlock[]): CardBlock[] => {
    const out: CardBlock[] = [];
    for (const b of list) {
      if (b.id === id) {
        extracted = b;
        continue;
      }
      if (b.kind === "box") {
        out.push({ ...b, blocks: walk(b.blocks) });
      } else if (b.kind === "columns") {
        out.push({
          ...b,
          columns: b.columns.map((col) => {
            const found = col.blocks.find((c) => c.id === id);
            if (found) extracted = found;
            return { ...col, blocks: col.blocks.filter((c) => c.id !== id) };
          }),
        });
      } else {
        out.push(b);
      }
    }
    return out;
  };

  const remaining = walk(blocks);
  return { extracted, remaining };
}

export function insertBlockAtTargetRecursive(
  blocks: CardBlock[],
  target: DropTargetSpec,
  item: CardBlock
): CardBlock[] {
  if (target.zone === "root") {
    const next = [...blocks];
    next.splice(Math.min(target.index, next.length), 0, item);
    return next;
  }

  if (target.zone === "box") {
    const walkBox = (list: CardBlock[]): CardBlock[] =>
      list.map((b) => {
        if (b.id === target.boxBlockId && b.kind === "box") {
          const next = [...b.blocks];
          next.splice(Math.min(target.index, next.length), 0, item);
          return { ...b, blocks: next };
        }
        if (b.kind === "box") {
          return { ...b, blocks: walkBox(b.blocks) };
        }
        return b;
      });
    return walkBox(blocks);
  }

  // target.zone === "column" — columns only accept leaf blocks
  if (item.kind === "columns" || item.kind === "box") return blocks;
  const leaf = item as LeafCardBlock;
  const walkCols = (list: CardBlock[]): CardBlock[] =>
    list.map((b) => {
      if (b.id === target.columnsBlockId && b.kind === "columns") {
        return {
          ...b,
          columns: b.columns.map((col) => {
            if (col.id !== target.columnId) return col;
            const next = [...col.blocks];
            next.splice(Math.min(target.index, next.length), 0, leaf);
            return { ...col, blocks: next };
          }),
        };
      }
      if (b.kind === "box") {
        return { ...b, blocks: walkCols(b.blocks) };
      }
      return b;
    });
  return walkCols(blocks);
}

export function flattenBlockIds(blocks: CardBlock[]): string[] {
  const ids: string[] = [];
  for (const b of blocks) {
    ids.push(b.id);
    if (b.kind === "box") {
      ids.push(...flattenBlockIds(b.blocks));
    } else if (b.kind === "columns") {
      for (const col of b.columns) {
        for (const c of col.blocks) ids.push(c.id);
      }
    }
  }
  return ids;
}
