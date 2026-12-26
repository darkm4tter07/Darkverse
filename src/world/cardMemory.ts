// What the page holds in memory next to the graphics card.

import * as THREE from 'three';

/**
 * The page lets go of these shapes' corners once the graphics card has them: kept twice, they were most of the memory of the page,
 * and phones close a page that takes too much. Only for shapes made for one chunk. Which corners are drawn (the index) still changes, so that stays.
 */
export function keepOnlyOnTheCard(parts: Array<THREE.Object3D | null>): void {
  for (const part of parts) {
    part?.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh) return;
      const geometry = object.geometry as THREE.BufferGeometry;
      // Later there are no corners left to work it out from.
      geometry.computeBoundingSphere();
      for (const numbers of Object.values(geometry.attributes)) {
        if (numbers instanceof THREE.BufferAttribute) numbers.onUpload(() => (numbers.array = numbers.array.slice(0, 0)));
      }
    });
  }
}
