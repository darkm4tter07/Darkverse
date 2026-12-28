// Dust and dried mud blown over the edges of the roads, so that a road fades into the ground
// beside it instead of ending in a clean line. How thick and how far onto the road is in
// data/config/street-styles.json → roadSurface → edgeDust.

import * as THREE from 'three';
import { colourHex, streetStyles, scene as sceneSettings } from '../config/worldConfig';
import { drawJoinedOnlyNear } from './nearOnly';
import type { RoadPiece, WalkingNetwork } from '../schema/mapOutputSchemas';
import { distanceToSegment, isInsidePolygon, pointsFromFlat } from './geometry';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';
import { SeededRandom } from './seededRandom';
import { surfaceMaterial } from './surfaces';

const { edgeDust } = streetStyles.roadSurface;
const dustHeightMetres = streetStyles.surfaceHeightsMetres.road + edgeDust.aboveRoadMetres;

const dustMaterial = surfaceMaterial('dirt', {
  vertexColors: true,
  transparent: true,
  depthWrite: false,
  // It lies a hair above the road; this keeps the two from flickering through each other far away.
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});

/** One place along the edge of a road: past the edge (no dust), at the edge (thickest) and in on the road (no dust again). */
type AcrossTheEdge = Array<{ x: number; z: number; opacity: number }>;

/** A straight stretch of road surface on the ground. */
export interface RoadSurface {
  start: WorldPoint;
  end: WorldPoint;
  halfWidth: number;
}

/** Every road on the ground of the whole map: a chunk only knows its own, and the road it crosses is often in the next one. */
export function roadSurfacesOf({ points, links, linkHalfWidths, flyoverLinks }: WalkingNetwork): RoadSurface[] {
  const onFlyover = new Set(flyoverLinks);
  const spots = pointsFromFlat(points);
  return linkHalfWidths.flatMap((halfWidth, link) => (onFlyover.has(link) ? [] : [{ start: spots[links[link * 2]], end: spots[links[link * 2 + 1]], halfWidth }]));
}

/** The surfaces of a chunk's own roads: the network of the detailed map knows nothing of the streets outside it. */
export const surfacesOfRoads = (roads: RoadPiece[]): RoadSurface[] =>
  roads.filter((road) => !road.isFlyover).flatMap(({ points, widthMetres }) => pointsFromFlat(points).flatMap((start, index, line) => (line[index + 1] ? [{ start, end: line[index + 1], halfWidth: widthMetres / 2 }] : [])));

/** The surfaces that come anywhere near these roads, so that every spot is only compared with a few. */
export function surfacesNear(roads: RoadPiece[], allSurfaces: RoadSurface[]): RoadSurface[] {
  const spots = roads.flatMap((road) => pointsFromFlat(road.points));
  const reachMetres = Math.max(0, ...roads.map((road) => road.widthMetres / 2));
  const [minX, maxX] = [Math.min(...spots.map((spot) => spot.x)) - reachMetres, Math.max(...spots.map((spot) => spot.x)) + reachMetres];
  const [minZ, maxZ] = [Math.min(...spots.map((spot) => spot.z)) - reachMetres, Math.max(...spots.map((spot) => spot.z)) + reachMetres];
  return allSurfaces.filter(
    ({ start, end, halfWidth }) =>
      Math.min(start.x, end.x) - halfWidth < maxX && Math.max(start.x, end.x) + halfWidth > minX && Math.min(start.z, end.z) - halfWidth < maxZ && Math.max(start.z, end.z) + halfWidth > minZ,
  );
}

/** The dusty edges of a chunk's roads as one mesh; null when none of them gets any. `allSurfaces`: see roadSurfacesOf; `paving`: outlines of paved ground, where no road has an edge. */
export function buildRoadDustMesh(allRoads: RoadPiece[], allSurfaces: RoadSurface[], paving: WorldPoint[][], raisedGround: RaisedGround): THREE.Mesh | null {
  const roads = allRoads.filter((road) => !road.isFlyover).map((road) => ({ ...road, line: pointsFromFlat(road.points) }));
  const nearby = surfacesNear(roads, allSurfaces);
  /** Well inside the surface of a road (its own edge never is): at a crossing no edge may run on across the middle. */
  const isOnARoad = (spot: WorldPoint) => nearby.some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth - 0.2) || paving.some((outline) => isInsidePolygon(spot.x, spot.z, outline));

  const colour = new THREE.Color(colourHex(edgeDust.colour));
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const addCorner = ({ x, z, opacity }: AcrossTheEdge[number]) => {
    positions.push(x, raisedGround.heightAt(x, z) + dustHeightMetres, z);
    normals.push(0, 1, 0);
    colours.push(colour.r, colour.g, colour.b, opacity);
  };

  for (const road of roads) {
    if (!edgeDust.roadKinds.includes(road.kind) || road.lanes) continue;
    const random = new SeededRandom(`road-dust:${road.osmWayId}:${road.points[0]}:${road.points[1]}`);
    const half = road.widthMetres / 2;
    for (let index = 0; index + 1 < road.line.length; index++) {
      const [start, end] = [road.line[index], road.line[index + 1]];
      const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
      if (lengthMetres === 0) continue;
      const left = { x: (end.z - start.z) / lengthMetres, z: -(end.x - start.x) / lengthMetres };
      // On a bank the road is cut into shorter pieces than the dust would be, and long ones would sink into it.
      const longestPiece = raisedGround.longestPieceNear((start.x + end.x) / 2, (start.z + end.z) / 2, lengthMetres / 2);
      const stepCount = Math.max(1, Math.round(lengthMetres / edgeDust.everyMetres), Math.ceil(lengthMetres / longestPiece));
      for (const side of [1, -1]) {
        let before: AcrossTheEdge | null = null;
        for (let step = 0; step <= stepCount; step++) {
          const share = step / stepCount;
          const middle = { x: start.x + (end.x - start.x) * share, z: start.z + (end.z - start.z) * share };
          const spotAt = (outMetres: number) => ({ x: middle.x + left.x * side * outMetres, z: middle.z + left.z * side * outMetres });
          const edge = spotAt(half);
          const opacity = isOnARoad(edge) ? 0 : random.between(edgeDust.strength.min, edgeDust.strength.max);
          const here: AcrossTheEdge = [
            { ...spotAt(half + edgeDust.pastRoadMetres), opacity: 0 },
            { ...edge, opacity },
            { ...spotAt(half - road.widthMetres * random.between(edgeDust.ontoRoadShareOfWidth.min, edgeDust.ontoRoadShareOfWidth.max)), opacity: 0 },
          ];
          if (before && (opacity > 0 || before[1].opacity > 0)) {
            for (const strip of [0, 1]) {
              const [nearOuter, nearInner, farInner, farOuter] = [before[strip], before[strip + 1], here[strip + 1], here[strip]];
              // The corners must go round the same way seen from above on both sides, or one side faces the ground.
              const corners = side === 1 ? [nearOuter, nearInner, farInner, nearOuter, farInner, farOuter] : [nearOuter, farInner, nearInner, nearOuter, farOuter, farInner];
              corners.forEach(addCorner);
            }
          }
          before = here;
        }
      }
    }
  }
  if (positions.length === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  // Four numbers a corner: the last one is how thick the dust lies there.
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 4));
  const mesh = new THREE.Mesh(geometry, dustMaterial);
  mesh.receiveShadow = true;
  return drawJoinedOnlyNear(mesh, sceneSettings.smallThings.dustWithinMetres);
}
