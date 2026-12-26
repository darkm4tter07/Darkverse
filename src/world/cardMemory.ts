// What the page holds in memory next to the graphics card.

import * as THREE from 'three';

/**
 * The same numbers in a smaller kind. `most` is what stands for 1 in that kind.
 * Each corner gets room for a fourth number that is never read, because graphics cards want every corner to start at a multiple of four bytes.
 */
function inSmallerNumbers(numbers: THREE.BufferAttribute, smaller: Int8Array | Uint16Array, most: number): THREE.InterleavedBufferAttribute {
  const { array, count, itemSize } = numbers;
  for (let corner = 0; corner < count; corner++) {
    for (let part = 0; part < itemSize; part++) smaller[corner * 4 + part] = Math.round(Math.min(1, array[corner * itemSize + part]) * most);
  }
  return new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(smaller, 4), itemSize, 0, true);
}

/**
 * Which way a corner faces and its colour look the same in smaller numbers: 12 bytes a corner instead of 24. Only for shapes nothing is worked out from any more.
 * Colours get two bytes a part: with one, the darkest of them came out visibly different.
 */
function packShape(geometry: THREE.BufferGeometry): void {
  const { normal, color } = geometry.attributes;
  if (normal instanceof THREE.BufferAttribute && normal.array instanceof Float32Array) geometry.setAttribute('normal', inSmallerNumbers(normal, new Int8Array(normal.count * 4), 127));
  if (color instanceof THREE.BufferAttribute && color.array instanceof Float32Array) geometry.setAttribute('color', inSmallerNumbers(color, new Uint16Array(color.count * 4), 65535));
}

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
      packShape(geometry);
      for (const attribute of Object.values(geometry.attributes)) {
        const numbers = attribute instanceof THREE.InterleavedBufferAttribute ? attribute.data : attribute;
        numbers.onUpload(() => (numbers.array = numbers.array.slice(0, 0)));
      }
    });
  }
}

/**
 * The page lets go of a drawn picture once the graphics card has it. Only for pictures made for one chunk, which are drawn again with it.
 * `isFinished`: when the last thing has been drawn on it, for its letters wait for their font.
 */
export function keepPictureOnlyOnTheCard(picture: THREE.CanvasTexture, isFinished: Promise<void>): void {
  void isFinished.then(() => {
    // An empty canvas gives its memory back at once; iPhones otherwise hold on to it for a long time.
    picture.onUpdate = () => (picture.image.width = picture.image.height = 0);
    picture.needsUpdate = true;
  });
}
