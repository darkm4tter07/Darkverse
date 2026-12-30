// Something drawn in one go for a whole tile of the outer city, of which single chunks can be taken out: where the streets
// themselves stand, their stand-in from afar has to go.

import type * as THREE from 'three';

interface Part {
  from: number;
  /** What belongs there, while it is out of sight. */
  kept: ArrayLike<number>;
  isHidden: boolean;
}

export class PartsByChunk {
  private readonly parts = new Map<string, Part[]>();

  /** `numbers`: a list in which nothing but zeros means nothing to draw: places of corners, sizes. */
  constructor(private readonly numbers: Pick<THREE.BufferAttribute, 'array' | 'addUpdateRange' | 'needsUpdate'>) {}

  get chunkKeys(): Iterable<string> {
    return this.parts.keys();
  }

  /** The numbers from `from` up to `to` belong to this chunk. */
  add(chunkKey: string, from: number, to: number): void {
    if (to <= from) return;
    this.parts.set(chunkKey, [...(this.parts.get(chunkKey) ?? []), { from, kept: this.numbers.array.slice(from, to), isHidden: false }]);
  }

  hide(chunkKey: string, isHidden: boolean): void {
    for (const part of this.parts.get(chunkKey) ?? []) {
      if (part.isHidden === isHidden) continue;
      part.isHidden = isHidden;
      if (isHidden) this.numbers.array.fill(0, part.from, part.from + part.kept.length);
      else this.numbers.array.set(part.kept, part.from);
      this.numbers.addUpdateRange(part.from, part.kept.length);
      this.numbers.needsUpdate = true;
    }
  }
}
