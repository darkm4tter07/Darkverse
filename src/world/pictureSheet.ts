// Many small pictures on one big one, so that everything showing them is a single instruction to the graphics card.

/** Where one thing is on the sheet, in dots from its top left corner. */
export interface SheetPlace<Thing> {
  thing: Thing;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Puts things on a sheet row by row, the tallest first. `gapDots` stay free between them, or seen from afar they would run into each other. */
export function layOutSheet<Thing>(things: Array<{ thing: Thing; width: number; height: number }>, sheetWidth: number, gapDots: number): { places: Array<SheetPlace<Thing>>; heightDots: number } {
  const places: Array<SheetPlace<Thing>> = [];
  let [left, top, rowHeight] = [0, 0, 0];
  for (const { thing, width, height } of [...things].sort((one, other) => other.height - one.height)) {
    if (left + width > sheetWidth) [left, top, rowHeight] = [0, top + rowHeight + gapDots, 0];
    places.push({ thing, left, top, width, height });
    left += width + gapDots;
    rowHeight = Math.max(rowHeight, height);
  }
  return { places, heightDots: top + rowHeight };
}
