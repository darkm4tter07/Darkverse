// The roads of the outer city from afar: flat ribbons, where the streets themselves are not built. One mesh for a whole tile.
// Numbers: data/config/scene.json → outerCity → farRoads.

import * as THREE from 'three';
import { colourHex, scene as sceneSettings, streetStyles } from '../config/worldConfig';
import type { RoadPiece } from '../schema/mapOutputSchemas';
import { pointsFromFlat } from './geometry';
import { PartsByChunk } from './partsByChunk';
import type { WorldPoint } from './projection';

const { fromWidthMetres, liftMetres } = sceneSettings.outerCity.farRoads;
// The ground under them is coarse out there; drawn a little nearer than they are, they win against it.
const farRoadMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });

export function buildFarRoads(roadsByChunk: Array<{ key: string; roads: RoadPiece[] }>, corner: WorldPoint, heightAt: (x: number, z: number) => number): { mesh: THREE.Mesh; parts: PartsByChunk } | null {
  const places: number[] = [];
  const colours: number[] = [];
  const triangles: number[] = [];
  const chunks: Array<{ key: string; from: number }> = [];
  for (const { key, roads } of roadsByChunk) {
    chunks.push({ key, from: triangles.length });
    for (const { kind, widthMetres, points, isFlyover } of roads) {
      if (widthMetres < fromWidthMetres || isFlyover) continue;
      const line = pointsFromFlat(points);
      const colour = new THREE.Color(colourHex(streetStyles.roadColours[kind])).toArray().map((share) => Math.round(share * 255));
      const first = places.length / 3;
      line.forEach((point, index) => {
        const [before, after] = [line[index - 1] ?? point, line[index + 1] ?? point];
        const metres = Math.hypot(after.x - before.x, after.z - before.z) || 1;
        const left = { x: (after.z - before.z) / metres, z: -(after.x - before.x) / metres };
        const height = heightAt(point.x, point.z) + liftMetres[kind];
        for (const side of [widthMetres / 2, -widthMetres / 2]) {
          places.push(point.x + left.x * side - corner.x, height, point.z + left.z * side - corner.z);
          colours.push(...colour, 255);
        }
        if (index === 0) return;
        const last = first + index * 2;
        triangles.push(last - 2, last - 1, last, last - 1, last + 1, last);
      });
    }
  }
  if (triangles.length === 0) return null;
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  shape.setAttribute('normal', new THREE.BufferAttribute(new Int8Array((places.length / 3) * 4).map((_, index) => (index % 4 === 1 ? 127 : 0)), 4, true));
  shape.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(colours), 4, true));
  const index = new THREE.Uint32BufferAttribute(triangles, 1);
  shape.setIndex(index);
  const mesh = new THREE.Mesh(shape, farRoadMaterial);
  mesh.position.set(corner.x, 0, corner.z);
  const parts = new PartsByChunk(index);
  chunks.forEach(({ key, from }, chunk) => parts.add(key, from, chunks[chunk + 1]?.from ?? triangles.length));
  return { mesh, parts };
}
