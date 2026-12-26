// Small things are only drawn near the player: litter, dust, pipes, laundry, goods in shops. A few streets away nobody can make
// them out, but the graphics card would work just as hard on them. All of one kind stays one shape (one instruction to
// the graphics card); what is too far off is left out of its list. How near is in data/config/scene.json → smallThings.

import * as THREE from 'three';
import type { StandIn } from './standIns';

export interface NearOnly {
  /** Draws what is near this spot; everything if it is null (the map seen from above). */
  showNear(spot: THREE.Vector3 | null): void;
  /** Cards for what is too far off to be drawn as it is. Left out: far away there is nothing to see. */
  cardsFor?(spot: THREE.Vector3): StandIn[];
}

/** The near-only things in a group, wherever in it they are. */
export function nearOnlyIn(group: THREE.Object3D): NearOnly[] {
  const found: NearOnly[] = [];
  group.traverse((part) => {
    if (part.userData.nearOnly) found.push(part.userData.nearOnly as NearOnly);
  });
  return found;
}

/** Draws only these pieces, [first corner, how many], of a joined shape. `allCorners` is its full list. */
export function drawPieces(mesh: THREE.Mesh, allCorners: ArrayLike<number>, pieces: Array<[number, number]>): void {
  const corners = mesh.geometry.index!;
  let place = 0;
  for (const [first, count] of pieces) for (let corner = first; corner < first + count; corner++) corners.array[place++] = allCorners[corner];
  corners.needsUpdate = true;
  mesh.geometry.setDrawRange(0, place);
  mesh.visible = place > 0;
}

// A joined shape is cut into squares this big, and each is drawn or not as a whole. Not a game decision.
const SQUARE_METRES = 16;

/** For a shape joined from many small ones, its corners given in world places. */
export function drawJoinedOnlyNear<Joined extends THREE.Mesh>(mesh: Joined, withinMetres: number): Joined {
  const places = mesh.geometry.getAttribute('position');
  const cornersBefore = mesh.geometry.index;
  const cornerCount = cornersBefore?.count ?? places.count;
  const cornerAt = (index: number) => cornersBefore?.getX(index) ?? index;
  const squares = new Map<string, { x: number; z: number; corners: number[] }>();
  for (let first = 0; first < cornerCount; first += 3) {
    const triangle = [cornerAt(first), cornerAt(first + 1), cornerAt(first + 2)];
    const [column, row] = [Math.floor(places.getX(triangle[0]) / SQUARE_METRES), Math.floor(places.getZ(triangle[0]) / SQUARE_METRES)];
    const key = `${column}_${row}`;
    let square = squares.get(key);
    if (!square) squares.set(key, (square = { x: (column + 0.5) * SQUARE_METRES, z: (row + 0.5) * SQUARE_METRES, corners: [] }));
    square.corners.push(...triangle);
  }
  const pieces: Array<{ x: number; z: number; range: [number, number] }> = [];
  const allCorners: number[] = [];
  for (const { x, z, corners } of squares.values()) {
    pieces.push({ x, z, range: [allCorners.length, corners.length] });
    for (const corner of corners) allCorners.push(corner);
  }
  mesh.geometry.setIndex(allCorners);
  // Not asked yet: everything is still drawn.
  let shownBefore: string | null = null;
  const nearOnly: NearOnly = {
    showNear(spot) {
      const near = pieces.filter(({ x, z }) => !spot || Math.hypot(x - spot.x, z - spot.z) < withinMetres);
      const shownNow = near.map(({ range }) => range[0]).join();
      if (shownNow === shownBefore) return;
      shownBefore = shownNow;
      drawPieces(mesh, allCorners, near.map(({ range }) => range));
    },
  };
  mesh.userData.nearOnly = nearOnly;
  return mesh;
}

/** For copies of one shape. `farAsCards`: those further off are still drawn, as cards. */
export function drawCopiesOnlyNear<Copies extends THREE.InstancedMesh>(mesh: Copies, withinMetres: number, farAsCards = false): Copies {
  // Copied when first asked, not now: until then the copies may still be moved (nalaMeshes.ts → layOnTheLand).
  let all: { places: Float32Array; colours: Float32Array | null; surfaces: Float32Array | null } | null = null;
  const surfaceNumbers = () => (mesh.userData.hasOwnSurfaces ? (mesh.geometry.getAttribute('surfaceKind') as THREE.InstancedBufferAttribute) : null);
  const remember = () => {
    if (all) return all;
    // For all copies: what three looks at before it leaves the whole mesh out.
    mesh.computeBoundingSphere();
    all = { places: mesh.instanceMatrix.array.slice() as Float32Array, colours: (mesh.instanceColor?.array.slice() as Float32Array) ?? null, surfaces: (surfaceNumbers()?.array.slice() as Float32Array) ?? null };
    return all;
  };
  const nearOnly: NearOnly = {
    showNear(spot) {
      const { places, colours, surfaces } = remember();
      const surfaceAttribute = surfaceNumbers();
      let shown = 0;
      for (let copy = 0; copy < places.length / 16; copy++) {
        if (spot && Math.hypot(places[copy * 16 + 12] - spot.x, places[copy * 16 + 14] - spot.z) >= withinMetres) continue;
        mesh.instanceMatrix.array.set(places.subarray(copy * 16, copy * 16 + 16), shown * 16);
        if (colours) mesh.instanceColor!.array.set(colours.subarray(copy * 3, copy * 3 + 3), shown * 3);
        if (surfaces) surfaceAttribute!.array[shown] = surfaces[copy];
        shown += 1;
      }
      mesh.count = shown;
      mesh.visible = shown > 0;
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor, surfaceAttribute]) {
        if (!attribute || shown === 0) continue;
        // Only what is drawn has to go to the graphics card.
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, shown * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    },
  };
  if (farAsCards) {
    nearOnly.cardsFor = (spot) => {
      const { places, colours } = remember();
      const cards: StandIn[] = [];
      for (let copy = 0; copy < places.length / 16; copy++) {
        const place = places.subarray(copy * 16, copy * 16 + 16);
        const [x, z] = [place[12], place[14]];
        if (Math.hypot(x - spot.x, z - spot.z) < withinMetres) continue;
        cards.push({
          model: 0,
          x,
          y: place[13],
          z,
          turnRadians: Math.atan2(-place[2], place[0]),
          scale: Math.hypot(place[0], place[2]),
          heightTimes: place[5] / Math.hypot(place[0], place[2]),
          tint: colours ? new THREE.Color().fromArray(colours, copy * 3) : new THREE.Color(1, 1, 1),
        });
      }
      return cards;
    };
  }
  mesh.userData.nearOnly = nearOnly;
  return mesh;
}
