// Turns chunk data (plain numbers from the map files) into three.js meshes.
// How things look comes from data/config/street-styles.json and building-styles.json.

import * as THREE from 'three';
import { buildingStyles, colourHex, streetStyles } from '../config/worldConfig';
import type { Area, Building, RoadPiece, WaterLine } from '../schema/mapOutputSchemas';
import { buildingHeight } from './buildingMeshes';
import type { WorldPoint } from './projection';
import { createSurfaceMaterial } from './roadTextures';

const surfaceHeightsMetres = streetStyles.surfaceHeightsMetres;
const treeStyle = streetStyles.trees;

function colourOf(colourName: string): THREE.Color {
  return new THREE.Color(colourHex(colourName));
}

// Shared by every chunk so loading a chunk never creates new materials.
const flatSurfaceMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
const waterTankMaterial = new THREE.MeshLambertMaterial();
const waterTankGeometry = new THREE.CylinderGeometry(
  buildingStyles.waterTank.radiusMetres,
  buildingStyles.waterTank.radiusMetres,
  buildingStyles.waterTank.heightMetres,
  buildingStyles.waterTank.sides,
);

// Unit-sized tree parts, scaled per tree. The trunk's base sits at y = 0.
const treeTrunkGeometry = new THREE.CylinderGeometry(treeStyle.trunkRadiusMetres.top, treeStyle.trunkRadiusMetres.bottom, 1, treeStyle.trunkSides).translate(0, 0.5, 0);
const treeCanopyGeometry = new THREE.IcosahedronGeometry(1, treeStyle.canopyDetail);
const treeTrunkMaterial = new THREE.MeshLambertMaterial({ color: colourOf(treeStyle.trunkColour) });
const treeCanopyMaterial = new THREE.MeshLambertMaterial();

/** A corner of a flat triangle: where it is, and which spot of the surface picture goes there (in metres). */
interface SurfaceCorner {
  x: number;
  z: number;
  u: number;
  v: number;
}

/** Collects flat, upward-facing triangles with one colour each, then makes one geometry. */
class FlatSurfaceBuilder {
  private positions: number[] = [];
  private colours: number[] = [];
  private uvs: number[] = [];
  private materialRuns: Array<{ firstCorner: number; cornerCount: number; materialIndex: number }> = [];

  private get cornerCount(): number {
    return this.positions.length / 3;
  }

  private addCorners(first: SurfaceCorner, second: SurfaceCorner, third: SurfaceCorner, height: number, colour: THREE.Color): void {
    // A triangle faces up only if its corners go round in one direction. Flip the
    // ones that don't, or they're lit from underneath and come out almost black.
    const facesUp = (second.z - first.z) * (third.x - first.x) - (second.x - first.x) * (third.z - first.z) > 0;
    for (const corner of facesUp ? [first, second, third] : [first, third, second]) {
      this.positions.push(corner.x, height, corner.z);
      this.uvs.push(corner.u, corner.v);
      this.colours.push(colour.r, colour.g, colour.b);
    }
  }

  addTriangle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, height: number, colour: THREE.Color): void {
    this.addCorners({ x: ax, z: az, u: ax, v: az }, { x: bx, z: bz, u: bx, v: bz }, { x: cx, z: cz, u: cx, v: cz }, height, colour);
  }

  addPolygon(outline: number[], height: number, colour: THREE.Color): void {
    const contour: THREE.Vector2[] = [];
    for (let index = 0; index < outline.length; index += 2) contour.push(new THREE.Vector2(outline[index], outline[index + 1]));
    for (const [first, second, third] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      this.addTriangle(contour[first].x, contour[first].y, contour[second].x, contour[second].y, contour[third].x, contour[third].y, height, colour);
    }
  }

  /**
   * A strip of the given width along a line, with round joints so bends have no gaps.
   * The surface picture runs along the line: u is metres sideways from the middle, v is
   * metres travelled, so cracks and slab joints follow the road round every bend.
   * `pictureShift` slides the picture, so two roads don't show the same marks side by side.
   */
  addThickLine(points: number[], widthMetres: number, height: number, colour: THREE.Color, pictureShift = { sideways: 0, along: 0 }): void {
    const halfWidth = widthMetres / 2;
    let travelled = pictureShift.along;
    // The direction the line was last heading, for the round joint at each point.
    let forwardX = 1;
    let forwardZ = 0;

    const addJoint = (centreX: number, centreZ: number) => {
      const sides = streetStyles.roundJointSides;
      const rimCorner = (side: number): SurfaceCorner => {
        const offsetX = Math.cos((side / sides) * Math.PI * 2) * halfWidth;
        const offsetZ = Math.sin((side / sides) * Math.PI * 2) * halfWidth;
        return {
          x: centreX + offsetX,
          z: centreZ + offsetZ,
          u: pictureShift.sideways + offsetZ * forwardX - offsetX * forwardZ,
          v: travelled + offsetX * forwardX + offsetZ * forwardZ,
        };
      };
      const centre = { x: centreX, z: centreZ, u: pictureShift.sideways, v: travelled };
      for (let side = 0; side < sides; side++) this.addCorners(centre, rimCorner(side), rimCorner(side + 1), height, colour);
    };

    for (let index = 0; index + 3 < points.length; index += 2) {
      const [startX, startZ, endX, endZ] = [points[index], points[index + 1], points[index + 2], points[index + 3]];
      const length = Math.hypot(endX - startX, endZ - startZ);
      if (length === 0) continue;
      forwardX = (endX - startX) / length;
      forwardZ = (endZ - startZ) / length;
      if (index === 0) addJoint(startX, startZ);

      const sideX = -forwardZ * halfWidth;
      const sideZ = forwardX * halfWidth;
      const [leftU, rightU] = [pictureShift.sideways + halfWidth, pictureShift.sideways - halfWidth];
      const startLeft = { x: startX + sideX, z: startZ + sideZ, u: leftU, v: travelled };
      const startRight = { x: startX - sideX, z: startZ - sideZ, u: rightU, v: travelled };
      travelled += length;
      const endLeft = { x: endX + sideX, z: endZ + sideZ, u: leftU, v: travelled };
      const endRight = { x: endX - sideX, z: endZ - sideZ, u: rightU, v: travelled };
      this.addCorners(startLeft, endLeft, endRight, height, colour);
      this.addCorners(startLeft, endRight, startRight, height, colour);
      addJoint(endX, endZ);
    }
  }

  /** Everything added since the last call is drawn with this material (its place in the list given to toMesh). */
  useMaterialForCornersSoFar(materialIndex: number): void {
    const lastRun = this.materialRuns[this.materialRuns.length - 1];
    const firstCorner = lastRun ? lastRun.firstCorner + lastRun.cornerCount : 0;
    this.materialRuns.push({ firstCorner, cornerCount: this.cornerCount - firstCorner, materialIndex });
  }

  toMesh(materials: THREE.Material | THREE.Material[] = flatSurfaceMaterial): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    const normals = new Float32Array(this.positions.length);
    for (let index = 1; index < normals.length; index += 3) normals[index] = 1;
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    for (const run of this.materialRuns) geometry.addGroup(run.firstCorner, run.cornerCount, run.materialIndex);
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.receiveShadow = true;
    return mesh;
  }
}

// One wear picture per kind of road, plus the plain dust shoulder under them all.
const roadDrawOrder = streetStyles.roadSurface.drawOrder;
const roadMaterials = [new THREE.MeshLambertMaterial({ vertexColors: true }), ...roadDrawOrder.map((kind) => createSurfaceMaterial(kind, { vertexColors: true }))];
// Where two roads cross, both lie at the same height. If each recorded its own depth, the
// graphics card would pick a different winner pixel by pixel, frame by frame: flickering.
// So roads are painted in a fixed order without recording depth (the later one simply
// covers the earlier), and then drawn once more, invisibly, only to record their depth
// for everything else in the scene.
for (const material of roadMaterials) material.depthWrite = false;
const roadDepthOnlyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
// Before everything else (the default order is 0): paint first, then record depth.
const ROADS_PAINT_ORDER = -2;
const ROADS_DEPTH_ORDER = -1;

export function buildRoadsMesh(roads: RoadPiece[]): THREE.Mesh {
  const builder = new FlatSurfaceBuilder();
  const { shoulder, tileMetres } = streetStyles.roadSurface;

  for (const road of roads) {
    const extraWidth = shoulder.extraWidthMetres[road.kind];
    if (extraWidth > 0) builder.addThickLine(road.points, road.widthMetres + extraWidth, shoulder.heightMetres, colourOf(shoulder.colour));
  }
  builder.useMaterialForCornersSoFar(0);

  // One kind at a time, in drawOrder, so the bigger road is painted over the smaller one at a junction.
  roadDrawOrder.forEach((kind, orderIndex) => {
    for (const road of roads) {
      if (road.kind !== kind) continue;
      // A different slide of the picture for every OSM road. Roads with a centre line keep it in the middle.
      const sideways = streetStyles.roadSurface.wear[kind].centreLine ? 0 : (road.osmWayId * 0.37) % tileMetres;
      const pictureShift = { sideways, along: (road.osmWayId * 0.61) % tileMetres };
      builder.addThickLine(road.points, road.widthMetres, surfaceHeightsMetres.road, colourOf(streetStyles.roadColours[kind]), pictureShift);
    }
    builder.useMaterialForCornersSoFar(orderIndex + 1);
  });
  const roadsMesh = builder.toMesh(roadMaterials);
  roadsMesh.renderOrder = ROADS_PAINT_ORDER;
  const depthOnly = new THREE.Mesh(roadsMesh.geometry, roadDepthOnlyMaterial);
  depthOnly.renderOrder = ROADS_DEPTH_ORDER;
  roadsMesh.add(depthOnly);
  return roadsMesh;
}

export function buildAreasMesh(areas: Area[], waterLines: WaterLine[]): THREE.Mesh {
  const builder = new FlatSurfaceBuilder();
  for (const area of areas) {
    const height = area.kind === 'park' ? surfaceHeightsMetres.park : surfaceHeightsMetres.water;
    builder.addPolygon(area.outline, height, colourOf(streetStyles.areaColours[area.kind]));
  }
  for (const waterLine of waterLines) {
    const colourName = waterLine.isNala ? streetStyles.nala.waterColour : streetStyles.areaColours.water;
    builder.addThickLine(waterLine.points, waterLine.widthMetres, surfaceHeightsMetres.water, colourOf(colourName));
  }
  return builder.toMesh();
}

/** The ground under everything. `dugOut` is the outline of a channel cut into it (the nala), which gets its own ground lower down. */
export function buildGroundMesh(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, dugOut: WorldPoint[] | null): THREE.Mesh {
  // Covers the map box and well past it, so the edge of the map doesn't look like a cliff.
  const halfSize = (Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) * streetStyles.groundSizeTimesMap) / 2;
  const middleX = (bounds.minX + bounds.maxX) / 2;
  const middleZ = (bounds.minZ + bounds.maxZ) / 2;
  // Drawn as a flat shape standing upright (x across, -z up), then laid down: that way south stays +z on the ground.
  const upright = (point: WorldPoint) => new THREE.Vector2(point.x, -point.z);
  const square = new THREE.Shape(
    [
      { x: middleX - halfSize, z: middleZ - halfSize },
      { x: middleX + halfSize, z: middleZ - halfSize },
      { x: middleX + halfSize, z: middleZ + halfSize },
      { x: middleX - halfSize, z: middleZ + halfSize },
    ].map(upright),
  );
  if (dugOut) square.holes.push(new THREE.Path(dugOut.map(upright)));
  // A shape's UVs are its own x and y, which are metres already: what the wear picture wants.
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(square), createSurfaceMaterial('ground', { color: colourOf(streetStyles.groundColour) }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  return ground;
}

/** The plastic tanks on nearly every roof here. One instanced mesh per chunk. */
export function buildWaterTanksMesh(buildings: Building[]): THREE.InstancedMesh | null {
  const buildingsWithTanks = buildings.filter((building) => building.waterTank !== null);
  if (buildingsWithTanks.length === 0) return null;

  const tanks = new THREE.InstancedMesh(waterTankGeometry, waterTankMaterial, buildingsWithTanks.length);
  const placement = new THREE.Matrix4();
  const tankHalfHeight = buildingStyles.waterTank.heightMetres / 2;
  buildingsWithTanks.forEach((building, index) => {
    const tank = building.waterTank!;
    placement.makeTranslation(tank.x, buildingHeight(building) + tankHalfHeight, tank.z);
    tanks.setMatrixAt(index, placement);
    tanks.setColorAt(index, colourOf(tank.colour));
  });
  tanks.castShadow = true;
  return tanks;
}

/** Trunks and canopies for a chunk's trees, as two instanced meshes in a group. */
export function buildTreesGroup(trees: number[]): THREE.Group | null {
  const treeCount = trees.length / 3;
  if (treeCount === 0) return null;

  const trunks = new THREE.InstancedMesh(treeTrunkGeometry, treeTrunkMaterial, treeCount);
  const canopies = new THREE.InstancedMesh(treeCanopyGeometry, treeCanopyMaterial, treeCount);
  const placement = new THREE.Matrix4();
  for (let tree = 0; tree < treeCount; tree++) {
    const [x, z, height] = [trees[tree * 3], trees[tree * 3 + 1], trees[tree * 3 + 2]];
    const trunkHeight = height * treeStyle.trunkShareOfHeight;
    placement.makeScale(1, trunkHeight, 1).setPosition(x, 0, z);
    trunks.setMatrixAt(tree, placement);

    const canopyRadius = height * treeStyle.canopyRadiusShareOfHeight;
    // The canopy's centre sits a little below its top edge so it hides the trunk's end.
    placement.makeScale(canopyRadius, canopyRadius * treeStyle.canopyFlattening, canopyRadius).setPosition(x, trunkHeight + canopyRadius * 0.7, z);
    canopies.setMatrixAt(tree, placement);
    // Tree height is already random, so it doubles as a cheap way to vary the green.
    const greenName = treeStyle.canopyColours[Math.floor(height * 10) % treeStyle.canopyColours.length];
    canopies.setColorAt(tree, colourOf(greenName));
  }
  trunks.castShadow = true;
  canopies.castShadow = true;

  const group = new THREE.Group();
  group.add(trunks, canopies);
  return group;
}
