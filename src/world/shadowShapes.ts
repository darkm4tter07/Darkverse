// One joined shape that throws the shadow of many things. For the shadow picture every wall, roof and pole would have to be
// sent to the graphics card a second time, one by one, and on a slower computer it is the processor that has no time for that.
// These shapes are only ever drawn into the shadow picture, never into the picture itself.

import * as THREE from 'three';

const shadowOnlyMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
shadowOnlyMaterial.visible = false;

/** Call once: shows the shadow shapes while the shadow picture is drawn, and hides them again. */
export function showShadowShapesOnlyInShadows(renderer: THREE.WebGLRenderer): void {
  const { shadowMap } = renderer;
  const drawShadows = shadowMap.render;
  shadowMap.render = (...details) => {
    shadowOnlyMaterial.visible = true;
    drawShadows.apply(shadowMap, details);
    shadowOnlyMaterial.visible = false;
  };
}

/** A mesh that only throws a shadow. */
export function shadowMesh(geometry: THREE.BufferGeometry): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, shadowOnlyMaterial);
  mesh.castShadow = true;
  return mesh;
}

/** Joins the corners of these shapes, each moved to its place, into one with nothing but places. */
export function joinedPlaces(shapes: Array<{ geometry: THREE.BufferGeometry; placement: THREE.Matrix4 | null }>): THREE.BufferGeometry {
  const cornerCount = shapes.reduce((sum, { geometry }) => sum + (geometry.index?.count ?? geometry.getAttribute('position').count), 0);
  const places = new Float32Array(cornerCount * 3);
  const spot = new THREE.Vector3();
  let place = 0;
  for (const { geometry, placement } of shapes) {
    const corners = geometry.getAttribute('position');
    const count = geometry.index?.count ?? corners.count;
    for (let corner = 0; corner < count; corner++) {
      spot.fromBufferAttribute(corners, geometry.index?.getX(corner) ?? corner);
      if (placement) spot.applyMatrix4(placement);
      spot.toArray(places, place);
      place += 3;
    }
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.BufferAttribute(places, 3));
  return joined;
}

/** Everything solid in these groups that never changes throws its shadow through one joined shape from now on. Null when nothing throws any. */
export function joinShadowsOf(groups: THREE.Object3D[]): THREE.Mesh | null {
  const shapes: Array<{ geometry: THREE.BufferGeometry; placement: THREE.Matrix4 | null }> = [];
  for (const group of groups) {
    group.updateMatrixWorld(true);
    group.traverse((part) => {
      if (!(part instanceof THREE.Mesh) || !part.castShadow) return;
      const material = part.material as THREE.Material;
      // Things with holes need their picture for the shadow; what is only drawn near the player changes all the time.
      if (Array.isArray(part.material) || material.alphaTest > 0 || part.customDepthMaterial || part.userData.nearOnly) return;
      if (part instanceof THREE.InstancedMesh) {
        for (let copy = 0; copy < part.count; copy++) {
          const placement = new THREE.Matrix4();
          part.getMatrixAt(copy, placement);
          shapes.push({ geometry: part.geometry, placement: placement.premultiply(part.matrixWorld) });
        }
      } else shapes.push({ geometry: part.geometry, placement: part.matrixWorld.clone() });
      part.castShadow = false;
    });
  }
  return shapes.length > 0 ? shadowMesh(joinedPlaces(shapes)) : null;
}
