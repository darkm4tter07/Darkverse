// Turns chunk data (plain numbers from the map files) into three.js meshes.
// How things look comes from data/config/street-styles.json and building-styles.json.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildingStyles, colourHex, generationRules, streetStyles } from '../config/worldConfig';
import type { Area, Building, RoadPiece, WalkingNetwork, WaterLine } from '../schema/mapOutputSchemas';
import { buildingBaseHeight, buildingHeight } from './buildingMeshes';
import type { WorldPoint } from './projection';
import type { Bounds } from './mapBounds';
import { edgeLineMetres } from './lanes';
import type { GroundHeight, GroundToFollow, RaisedGround } from './raisedGround';
import { surfacesNear, type RoadSurface } from './roadDust';
import { createSurfaceMaterial } from './roadTextures';
import { SeededRandom } from './seededRandom';
import { distanceToSegment, pointsFromFlat } from './geometry';
import { foliagePicture, type TreeSpot } from './grownTrees';
import { groupsOf } from './roadDetails';
import { surfaceMaterial, surfacesByColour, surfacesAreRich } from './surfaces';
import { directionOfHeading } from './viewAngles';

const surfaceHeightsMetres = streetStyles.surfaceHeightsMetres;
const raisedGroundStyle = streetStyles.raisedGround;
const treeStyle = streetStyles.trees;

function colourOf(colourName: string): THREE.Color {
  return new THREE.Color(colourHex(colourName));
}

// Shared by every chunk so loading a chunk never creates new materials.
const flatSurfaceMaterial = surfaceMaterial('dirt', { vertexColors: true }, { isGround: true });
const waterTankMaterial = surfaceMaterial('plastic', {});
/** A tank stands on its roof, so its bottom is left out: nobody can see it. */
function buildWaterTankShape(sides: number): THREE.BufferGeometry {
  const { radiusMetres, heightMetres } = buildingStyles.waterTank;
  const shape = new THREE.CylinderGeometry(radiusMetres, radiusMetres, heightMetres, sides);
  // CylinderGeometry lists its triangles as wall, top, bottom.
  const [wall, top] = shape.groups;
  shape.setIndex([...shape.getIndex()!.array].slice(0, wall.count + top.count));
  shape.clearGroups();
  return shape;
}
const waterTankGeometry = buildWaterTankShape(buildingStyles.waterTank.sides);
const farWaterTankGeometry = buildWaterTankShape(buildingStyles.waterTank.farSides);

// Unit-sized tree parts, scaled per tree. The trunk's base sits at y = 0.
const treeTrunkGeometry = new THREE.CylinderGeometry(treeStyle.trunkRadiusMetres.top, treeStyle.trunkRadiusMetres.bottom, 1, treeStyle.trunkSides).translate(0, 0.5, 0);
/** Several uneven balls of leaves in one shape, darker towards the bottom. Every tree shares it, turned its own way. */
function buildCanopyShape(canopyDetail: number): THREE.BufferGeometry {
  const { canopyLobes, canopyUnevenness, canopyUndersideBrightness } = treeStyle;
  const lobes = canopyLobes.map(({ offset, radius }, lobeIndex) => {
    const lobe = new THREE.IcosahedronGeometry(1, canopyDetail);
    const corners = lobe.getAttribute('position');
    const shades: number[] = [];
    const corner = new THREE.Vector3();
    for (let index = 0; index < corners.count; index++) {
      corner.fromBufferAttribute(corners, index);
      // Seeded by where the corner is, so triangles that share a corner move together and no gap opens.
      const random = new SeededRandom(`leaves:${lobeIndex}:${corner.toArray().map((part) => part.toFixed(2)).join()}`);
      corner.multiplyScalar(radius * (1 + random.between(-canopyUnevenness, canopyUnevenness))).add(new THREE.Vector3(...offset));
      corners.setXYZ(index, corner.x, corner.y, corner.z);
      const brightness = THREE.MathUtils.lerp(canopyUndersideBrightness, 1, THREE.MathUtils.smoothstep(corner.y, -0.6, 0.6));
      shades.push(brightness, brightness, brightness);
    }
    lobe.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
    lobe.computeVertexNormals();
    return lobe;
  });
  return mergeGeometries(lobes);
}
const treeCanopyGeometry = buildCanopyShape(treeStyle.canopyDetail);
const farTreeCanopyGeometry = buildCanopyShape(treeStyle.farCanopyDetail);
const treeTrunkMaterial = surfaceMaterial('bark', { color: colourOf(treeStyle.trunkColour) });
// The same leaf mask as the grown trees near the player (grownTrees.ts), so a round crown gets a leafy edge.
const farFoliage = foliagePicture.clone();
farFoliage.repeat.setScalar(treeStyle.grown.farPictureRepeats);
const treeCanopyMaterial = surfaceMaterial('leaf', { vertexColors: true, ...(surfacesAreRich && { map: farFoliage, alphaTest: treeStyle.grown.maskBelow }) });

/** A corner of a flat triangle: where it is, and which spot of the surface picture goes there (in metres). */
interface SurfaceCorner {
  x: number;
  z: number;
  u: number;
  v: number;
}

/** The spot halfway between two corners, on the ground and on the surface picture alike. */
function halfwayBetween(first: SurfaceCorner, second: SurfaceCorner): SurfaceCorner {
  return { x: (first.x + second.x) / 2, z: (first.z + second.z) / 2, u: (first.u + second.u) / 2, v: (first.v + second.v) / 2 };
}

/**
 * Collects upward-facing triangles with one colour each, then makes one geometry.
 * Everything lies `height` above the ground given, and bends with it.
 */
class FlatSurfaceBuilder {
  private positions: number[] = [];
  private colours: number[] = [];
  private uvs: number[] = [];
  private normals: number[] = [];
  private materialRuns: Array<{ firstCorner: number; cornerCount: number; materialIndex: number }> = [];

  /** How high the ground is and which way it faces at the corners so far: about six triangles meet at each, and working it out is most of the work. */
  private readonly groundAtCorners = new Map<number, Map<number, { heightMetres: number; facing: THREE.Vector3 }>>();

  constructor(private readonly ground: GroundToFollow) {}

  private groundAt(x: number, z: number): { heightMetres: number; facing: THREE.Vector3 } {
    let alongZ = this.groundAtCorners.get(x);
    if (!alongZ) this.groundAtCorners.set(x, (alongZ = new Map()));
    let here = alongZ.get(z);
    if (!here) {
      // The way the surface faces: straight up on the flat, leaning downhill on a ramp or bank,
      // so the sun lights a slope differently from level ground and the eye can read it.
      const slope = this.ground.slopeAt(x, z);
      here = { heightMetres: this.ground.heightAt(x, z), facing: new THREE.Vector3(-slope.risePerMetreEast, 1, -slope.risePerMetreSouth).normalize() };
      alongZ.set(z, here);
    }
    return here;
  }

  private get cornerCount(): number {
    return this.positions.length / 3;
  }

  private addCorners(first: SurfaceCorner, second: SurfaceCorner, third: SurfaceCorner, height: number, colour: THREE.Color): void {
    // A big flat triangle would cut straight through a slope. It is halved across its longest side, again and
    // again, until every piece is small enough to bend with the ground. Each side is judged on its own, so two
    // triangles that share one always halve it alike and no gap opens between them.
    const sides = [
      { from: first, to: second, opposite: third },
      { from: second, to: third, opposite: first },
      { from: third, to: first, opposite: second },
    ];
    let longest: (typeof sides)[number] | null = null;
    let longestMetres = 0;
    for (const side of sides) {
      const lengthMetres = Math.hypot(side.to.x - side.from.x, side.to.z - side.from.z);
      if (lengthMetres <= longestMetres || lengthMetres <= this.ground.longestPieceNear((side.from.x + side.to.x) / 2, (side.from.z + side.to.z) / 2, lengthMetres / 2)) continue;
      longest = side;
      longestMetres = lengthMetres;
    }
    if (longest) {
      const halfway = halfwayBetween(longest.from, longest.to);
      this.addCorners(longest.from, halfway, longest.opposite, height, colour);
      this.addCorners(halfway, longest.to, longest.opposite, height, colour);
      return;
    }
    // A triangle faces up only if its corners go round in one direction. Flip the
    // ones that don't, or they're lit from underneath and come out almost black.
    const facesUp = (second.z - first.z) * (third.x - first.x) - (second.x - first.x) * (third.z - first.z) > 0;
    for (const corner of facesUp ? [first, second, third] : [first, third, second]) {
      const { heightMetres, facing } = this.groundAt(corner.x, corner.z);
      this.positions.push(corner.x, height + heightMetres, corner.z);
      this.normals.push(facing.x, facing.y, facing.z);
      this.uvs.push(corner.u, corner.v);
      this.colours.push(colour.r, colour.g, colour.b);
    }
  }

  addTriangle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, height: number, colour: THREE.Color): void {
    this.addCorners({ x: ax, z: az, u: ax, v: az }, { x: bx, z: bz, u: bx, v: bz }, { x: cx, z: cz, u: cx, v: cz }, height, colour);
  }

  addPolygon(outline: number[], height: number, colour: THREE.Color, holes: WorldPoint[][] = []): void {
    const contour: THREE.Vector2[] = [];
    for (let index = 0; index < outline.length; index += 2) contour.push(new THREE.Vector2(outline[index], outline[index + 1]));
    const holeContours = holes.map((hole) => hole.map((point) => new THREE.Vector2(point.x, point.z)));
    // The triangles number the corners of the outline first, then those of each hole.
    const corners = [contour, ...holeContours].flat();
    for (const [first, second, third] of THREE.ShapeUtils.triangulateShape(contour, holeContours)) {
      this.addTriangle(corners[first].x, corners[first].y, corners[second].x, corners[second].y, corners[third].x, corners[third].y, height, colour);
    }
  }

  /**
   * A strip of the given width along a line, with round joints so bends have no gaps.
   * The surface picture runs along the line: u is metres sideways from the middle, v is
   * metres travelled, so cracks and slab joints follow the road round every bend.
   * `pictureShift` slides the picture, so two roads don't show the same marks side by side.
   */
  /** One flat four-cornered piece, its corners going round it. */
  addFlatPiece([first, second, third, fourth]: [SurfaceCorner, SurfaceCorner, SurfaceCorner, SurfaceCorner], height: number, colour: THREE.Color): void {
    this.addCorners(first, second, third, height, colour);
    this.addCorners(first, third, fourth, height, colour);
  }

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

  /** Hangs a strip down from every side of a triangle that lies on the edge of the piece. */
  addSkirts(isOnEdge: (x: number, z: number) => boolean, metresDown: number): void {
    const cornersBefore = this.cornerCount;
    for (let corner = 0; corner < cornersBefore; corner++) {
      const next = corner % 3 === 2 ? corner - 2 : corner + 1;
      const [fromX, fromY, fromZ, toX, toY, toZ] = [corner, next].flatMap((number) => this.positions.slice(number * 3, number * 3 + 3));
      if (!(fromX === toX || fromZ === toZ) || !isOnEdge(fromX, fromZ) || !isOnEdge(toX, toZ) || !isOnEdge((fromX + toX) / 2, (fromZ + toZ) / 2)) continue;
      const strip = [[fromX, fromY, fromZ], [fromX, fromY - metresDown, fromZ], [toX, toY, toZ], [toX, toY, toZ], [fromX, fromY - metresDown, fromZ], [toX, toY - metresDown, toZ]];
      for (const [x, y, z] of strip) {
        this.positions.push(x, y, z);
        this.normals.push(0, 1, 0);
        this.uvs.push(x, z);
        this.colours.push(1, 1, 1);
      }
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
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    for (const run of this.materialRuns) geometry.addGroup(run.firstCorner, run.cornerCount, run.materialIndex);
    const mesh = new THREE.Mesh(surfacesByColour(geometry), materials);
    mesh.receiveShadow = true;
    return mesh;
  }
}

// One wear picture per kind of road, plus the plain dust shoulder under them all.
const roadDrawOrder = streetStyles.roadSurface.drawOrder;
const roadMaterials = [surfaceMaterial('dirt', { vertexColors: true }, { isGround: true }), ...roadDrawOrder.map((kind) => createSurfaceMaterial(kind, { vertexColors: true }))];
// Where two roads cross, both lie at the same height. If each recorded its own depth, the
// graphics card would pick a different winner pixel by pixel, frame by frame: flickering.
// So roads are painted in a fixed order without recording depth (the later one simply
// covers the earlier), and then drawn once more, invisibly, only to record their depth
// for everything else in the scene.
// White lane paint. Within one mesh the graphics library draws the materials in the order they were made, so this one has to come last.
const lanePaintMaterial = surfaceMaterial('smooth-paint', { vertexColors: true }, { isGround: true });
const lanePaintIndex = roadMaterials.push(lanePaintMaterial) - 1;
for (const material of roadMaterials) material.depthWrite = false;
const roadDepthOnlyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
// Before everything else (the default order is 0): paint first, then record depth.
const ROADS_PAINT_ORDER = -2;
const ROADS_DEPTH_ORDER = -1;
// Over the roads, but before their depth is recorded.
const PAVED_PAINT_ORDER = -1.5;

/** Whether a road about as big as this one lies across it: the middle of a junction has no lines. */
function crosses(road: RoadPiece, { start, end, halfWidth }: RoadSurface): boolean {
  const { fromDegrees, fromWidthShare } = streetStyles.roadSurface.laneLines.stopAtCrossing;
  if (halfWidth * 2 < road.widthMetres * fromWidthShare) return false;
  const line = pointsFromFlat(road.points);
  const other = { x: end.x - start.x, z: end.z - start.z };
  const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
  // Measured against the stretch of the road that is nearest: further on it may have turned.
  let [nearestMetres, sineOfAngle] = [Infinity, 0];
  for (let index = 0; index + 1 < line.length; index++) {
    const [from, to] = [line[index], line[index + 1]];
    const metres = distanceToSegment(middle.x, middle.z, from, to);
    const lengths = Math.hypot(to.x - from.x, to.z - from.z) * Math.hypot(other.x, other.z);
    if (metres < nearestMetres && lengths > 0) [nearestMetres, sineOfAngle] = [metres, Math.abs((to.x - from.x) * other.z - (to.z - from.z) * other.x) / lengths];
  }
  return sineOfAngle > Math.sin((fromDegrees * Math.PI) / 180);
}

/** White paint: dashes between the lanes and a line along both edges. Roads record no depth while they are painted, so the lines can lie flat on the tar. */
function addLaneLines(builder: FlatSurfaceBuilder, road: RoadPiece, lanes: number, widerRoads: RoadSurface[]): void {
  const { laneLines } = streetStyles.roadSurface;
  const colour = colourOf(laneLines.colour);
  const edgeMetres = edgeLineMetres(road.widthMetres);
  const line = pointsFromFlat(road.points);
  // Where it runs into a wider road or crosses one about as big, its paint stops at that road's edge.
  const isOnWiderRoad = (spot: WorldPoint) => widerRoads.some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth);
  let travelled = 0;
  line.slice(1).forEach((end, index) => {
    const start = line[index];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
    if (lengthMetres === 0) return;
    const along = { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres };
    const addPaint = (sideways: number, from: number, to: number) => {
      const middle = (from + to) / 2;
      if (isOnWiderRoad({ x: start.x + along.x * middle - along.z * sideways, z: start.z + along.z * middle + along.x * sideways })) return;
      const spotAt = (metres: number, side: number) => ({ x: start.x + along.x * metres - along.z * (sideways + side * laneLines.widthMetres / 2), z: start.z + along.z * metres + along.x * (sideways + side * laneLines.widthMetres / 2), u: 0, v: 0 });
      builder.addFlatPiece([spotAt(from, 1), spotAt(to, 1), spotAt(to, -1), spotAt(from, -1)], surfaceHeightsMetres.road, colour);
    };
    // In short pieces only where it may have to stop.
    const pieceCount = widerRoads.length > 0 ? Math.ceil(lengthMetres / laneLines.dashMetres) : 1;
    for (const side of [edgeMetres, -edgeMetres]) for (let piece = 0; piece < pieceCount; piece++) addPaint(side, (lengthMetres * piece) / pieceCount, (lengthMetres * (piece + 1)) / pieceCount);
    const everyMetres = laneLines.dashMetres + laneLines.gapMetres;
    for (let lane = 1; lane < lanes; lane++) {
      const sideways = -edgeMetres + (2 * edgeMetres * lane) / lanes;
      // The dashes keep their beat from one straight piece to the next.
      for (let dash = Math.floor(travelled / everyMetres) * everyMetres - travelled; dash < lengthMetres; dash += everyMetres) {
        const [from, to] = [Math.max(0, dash), Math.min(lengthMetres, dash + laneLines.dashMetres)];
        if (to > from) addPaint(sideways, from, to);
      }
    }
    travelled += lengthMetres;
  });
}

/** What is painted across a road (walking-network.json → zebras, and the stop lines of its signals). */
export interface CrossPaint {
  x: number;
  z: number;
  headingDegrees: number;
  halfWidthMetres: number;
  /** 'zebra', or a stop line: over the whole of a one-way road, else over the left half. */
  kind: 'zebra' | 'stop line' | 'stop line on the left';
}

export function crossPaintsOf({ signals, zebras }: Pick<WalkingNetwork, 'signals' | 'zebras'>): CrossPaint[] {
  const paints = signals.flatMap(({ approaches }) => approaches.map(({ x, z, headingDegrees, halfWidthMetres, isOneWay }): CrossPaint => ({ x, z, headingDegrees, halfWidthMetres, kind: isOneWay ? 'stop line' : 'stop line on the left' })));
  for (const [x, z, headingDegrees, halfWidthMetres] of groupsOf(zebras, 4)) paints.push({ x, z, headingDegrees, halfWidthMetres, kind: 'zebra' });
  return paints;
}

function addCrossPaint(builder: FlatSurfaceBuilder, { x, z, headingDegrees, halfWidthMetres, kind }: CrossPaint): void {
  const { laneLines, crossings } = streetStyles.roadSurface;
  const colour = colourOf(laneLines.colour);
  const along = directionOfHeading(headingDegrees);
  const edgeMetres = edgeLineMetres(halfWidthMetres * 2);
  const addBar = (fromLeft: number, toLeft: number, alongMetres: number) => {
    const corner = (left: number, ahead: number) => ({ x: x + along.x * ahead + along.z * left, z: z + along.z * ahead - along.x * left, u: 0, v: 0 });
    builder.addFlatPiece([corner(fromLeft, -alongMetres / 2), corner(fromLeft, alongMetres / 2), corner(toLeft, alongMetres / 2), corner(toLeft, -alongMetres / 2)], surfaceHeightsMetres.road, colour);
  };
  if (kind !== 'zebra') return addBar(kind === 'stop line' ? -edgeMetres : 0, edgeMetres, crossings.stopLineMetres);
  const everyMetres = crossings.barMetres + crossings.gapMetres;
  const barCount = Math.floor((edgeMetres * 2 + crossings.gapMetres) / everyMetres);
  const firstMetres = -(barCount * everyMetres - crossings.gapMetres) / 2;
  for (let bar = 0; bar < barCount; bar++) addBar(firstMetres + bar * everyMetres, firstMetres + bar * everyMetres + crossings.barMetres, generationRules.junctions.zebraDepthMetres);
}

/** The roads on the ground; those on pillars are drawn by flyovers.ts. `allSurfaces`: see roadSurfacesOf (roadDust.ts). */
export function buildRoadsMesh(allRoads: RoadPiece[], allSurfaces: RoadSurface[], crossPaints: CrossPaint[], raisedGround: RaisedGround): THREE.Mesh {
  const roads = allRoads.filter((road) => !road.isFlyover);
  const builder = new FlatSurfaceBuilder(raisedGround);
  const { shoulder, tileMetres } = streetStyles.roadSurface;

  for (const road of roads) {
    const extraWidth = shoulder.extraWidthMetres[road.kind];
    if (extraWidth > 0) builder.addThickLine(road.points, road.widthMetres + extraWidth, shoulder.heightMetres, colourOf(shoulder.colour));
  }
  builder.useMaterialForCornersSoFar(0);

  // One kind at a time, in drawOrder, so the bigger road is painted over the smaller one at a junction.
  roadDrawOrder.forEach((kind, orderIndex) => {
    for (const road of roads) {
      if (road.kind !== kind || road.lanes) continue;
      // A different slide of the picture for every OSM road. Roads with a centre line keep it in the middle.
      const sideways = streetStyles.roadSurface.wear[kind].centreLine ? 0 : (road.osmWayId * 0.37) % tileMetres;
      const pictureShift = { sideways, along: (road.osmWayId * 0.61) % tileMetres };
      builder.addThickLine(road.points, road.widthMetres, surfaceHeightsMetres.road, colourOf(streetStyles.roadColours[kind]), pictureShift);
    }
    builder.useMaterialForCornersSoFar(orderIndex + 1);
  });
  // Roads with painted lanes come last, over every road that joins them: main-road tar, but the picture without the line down its middle.
  const roadsWithLanes = roads.filter((road) => road.lanes);
  for (const road of roadsWithLanes) builder.addThickLine(road.points, road.widthMetres, surfaceHeightsMetres.road, colourOf(streetStyles.roadColours.main), { sideways: 0, along: (road.osmWayId * 0.61) % tileMetres });
  builder.useMaterialForCornersSoFar(roadDrawOrder.indexOf('local') + 1);
  for (const road of roadsWithLanes) addLaneLines(builder, road, road.lanes!, surfacesNear([road], allSurfaces).filter((surface) => surface.halfWidth > road.widthMetres / 2 + 0.1 || crosses(road, surface)));
  for (const paint of crossPaints) addCrossPaint(builder, paint);
  builder.useMaterialForCornersSoFar(lanePaintIndex);
  const roadsMesh = builder.toMesh(roadMaterials);
  roadsMesh.renderOrder = ROADS_PAINT_ORDER;
  const depthOnly = new THREE.Mesh(roadsMesh.geometry, roadDepthOnlyMaterial);
  depthOnly.renderOrder = ROADS_DEPTH_ORDER;
  roadsMesh.add(depthOnly);
  return roadsMesh;
}

/** Wide tar surfaces such as a toll plaza. They have the main road's colour but not its centre line, which would run across the lanes, and are painted over the roads that cross them, so no seam or dust strip shows between the lanes. */
export function buildPavedGroundMesh(areas: Area[], raisedGround: RaisedGround): THREE.Mesh {
  const builder = new FlatSurfaceBuilder(raisedGround);
  for (const area of areas) if (area.kind === 'paved') builder.addPolygon(area.outline, surfaceHeightsMetres.road, colourOf(streetStyles.roadColours.main));
  const paved = builder.toMesh(roadMaterials[roadDrawOrder.indexOf('local') + 1]);
  paved.renderOrder = PAVED_PAINT_ORDER;
  const depthOnly = new THREE.Mesh(paved.geometry, roadDepthOnlyMaterial);
  depthOnly.renderOrder = ROADS_DEPTH_ORDER;
  paved.add(depthOnly);
  return paved;
}

/** Parks and wetland. */
export function buildAreasMesh(areas: Area[], raisedGround: RaisedGround): THREE.Mesh {
  const builder = new FlatSurfaceBuilder(raisedGround);
  for (const area of areas) {
    // Paved ground is part of the road: buildPavedGroundMesh.
    if (area.kind === 'paved') continue;
    if (area.kind === 'water') continue;
    const height = area.kind === 'wetland' ? surfaceHeightsMetres.water : surfaceHeightsMetres.park;
    builder.addPolygon(area.outline, height, colourOf(streetStyles.areaColours[area.kind]));
  }
  return builder.toMesh();
}

// As dark as the nala of the detailed map, whose water one can see into a little and which therefore mirrors nothing. Out here
// the bed is plain light ground, so nothing of it may show.
const outerNalaMaterial = surfaceMaterial('water', { vertexColors: true, transparent: true, opacity: 1 });

/** The top of the canals, rivers and ponds. It goes on level under their banks, so its edge is wherever the ground rises out of it. */
export function buildWaterGroup(areas: Area[], waterLines: WaterLine[], raisedGround: RaisedGround): THREE.Group {
  const water = new THREE.Group();
  for (const isNala of [false, true]) {
    const lines = waterLines.filter((waterLine) => Boolean(waterLine.isNala) === isNala);
    const outlines = isNala ? [] : areas.filter(({ kind }) => kind === 'water');
    if (lines.length + outlines.length === 0) continue;
    const builder = new FlatSurfaceBuilder(raisedGround.waterSurface(isNala));
    const colour = colourOf(isNala ? streetStyles.nala.waterColour : streetStyles.areaColours.water);
    for (const { outline } of outlines) builder.addPolygon(outline, 0, colour);
    for (const { points, widthMetres } of lines) builder.addThickLine(points, widthMetres, 0, colour);
    const sheet = builder.toMesh(isNala ? outerNalaMaterial : undefined);
    // Where it runs into the nala of the detailed map, that one's water is painted over it, not beside it.
    if (isNala) sheet.renderOrder = -1;
    water.add(sheet);
  }
  return water;
}

// The flat ground and the banks share it, so one runs into the other without a seam.
const groundMaterial = createSurfaceMaterial('ground', { color: colourOf(streetStyles.groundColour) });
export const coarseLandMaterial = groundMaterial;

/**
 * One rectangle of the open ground. `dugOut` is the outline of a channel in it (the nala), which gets its own ground lower down.
 * `skirtMetres`: along its edges it hangs down this far, so that no gap shows where a coarser piece begins.
 */
export function buildLandMesh({ minX, maxX, minZ, maxZ }: Bounds, ground: GroundToFollow, skirtMetres: number, dugOut: WorldPoint[] | null = null): THREE.Mesh {
  // It follows the land only: the banks of the raised roads are laid on top of it.
  const builder = new FlatSurfaceBuilder(ground);
  builder.addPolygon([minX, minZ, maxX, minZ, maxX, maxZ, minX, maxZ], 0, new THREE.Color(1, 1, 1), dugOut ? [dugOut] : []);
  builder.addSkirts((x, z) => x === minX || x === maxX || z === minZ || z === maxZ, skirtMetres);
  const land = builder.toMesh(groundMaterial);
  // Every triangle has corners of its own so far. Its neighbours have the same ones: stored once, the ground takes a fifth of the memory.
  land.geometry.deleteAttribute('color');
  land.geometry = mergeVertices(land.geometry);
  return land;
}

/** The banks of one part of the map are one mesh, so the ones behind the camera are not drawn. */
const BANKS_TOGETHER_METRES = 200;

/**
 * The banks under the raised roads and galis: a net of small squares laid over the flat ground, each corner
 * at the ground's height there.
 */
export function buildBanksMeshes(raisedGround: RaisedGround): THREE.Mesh[] {
  const { squareMetres, sinkMetres } = raisedGroundStyle;
  const netsByPart = new Map<string, { positions: number[]; uvs: number[]; cornerNumbers: number[]; cornerAt: Map<string, number> }>();
  for (const box of raisedGround.boxes) {
    const part = `${Math.floor((box.minX + box.maxX) / 2 / BANKS_TOGETHER_METRES)},${Math.floor((box.minZ + box.maxZ) / 2 / BANKS_TOGETHER_METRES)}`;
    if (!netsByPart.has(part)) netsByPart.set(part, { positions: [], uvs: [], cornerNumbers: [], cornerAt: new Map() });
    const net = netsByPart.get(part)!;
    // Every net has its corners on the same lines, so where two banks meet they share their squares.
    const [firstColumn, lastColumn] = [Math.floor(box.minX / squareMetres), Math.ceil(box.maxX / squareMetres)];
    const [firstRow, lastRow] = [Math.floor(box.minZ / squareMetres), Math.ceil(box.maxZ / squareMetres)];
    const isRaised = (column: number, row: number) => raisedGround.bankHeightAt(column * squareMetres, row * squareMetres) > 0;
    const cornerNumberAt = (column: number, row: number) => {
      const corner = `${column},${row}`;
      let number = net.cornerAt.get(corner);
      if (number === undefined) {
        const [x, z] = [column * squareMetres, row * squareMetres];
        number = net.positions.length / 3;
        net.cornerAt.set(corner, number);
        net.positions.push(x, raisedGround.heightAt(x, z) - sinkMetres, z);
        // The same picture spots as the flat ground (see buildGroundMesh), so the wear runs on unbroken.
        net.uvs.push(x, z);
      }
      return number;
    };
    let raisedAbove = Array.from({ length: lastColumn - firstColumn + 1 }, (_, index) => isRaised(firstColumn + index, firstRow));
    for (let row = firstRow; row < lastRow; row++) {
      const raisedBelow = raisedAbove.map((_, index) => isRaised(firstColumn + index, row + 1));
      for (let index = 0; index + 1 < raisedAbove.length; index++) {
        // Most squares of the box are flat ground, which is drawn already.
        if (!raisedAbove[index] && !raisedAbove[index + 1] && !raisedBelow[index] && !raisedBelow[index + 1]) continue;
        const column = firstColumn + index;
        const corners = [cornerNumberAt(column, row), cornerNumberAt(column, row + 1), cornerNumberAt(column + 1, row), cornerNumberAt(column + 1, row + 1)];
        net.cornerNumbers.push(corners[0], corners[1], corners[2], corners[2], corners[1], corners[3]);
      }
      raisedAbove = raisedBelow;
    }
  }
  return [...netsByPart.values()].filter(({ cornerNumbers }) => cornerNumbers.length > 0).map(({ positions, uvs, cornerNumbers }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(cornerNumbers);
    // Unlike the roads on top, the open slope is lit by its real tilt: that shading is what makes the bank read as a bank.
    geometry.computeVertexNormals();
    const banks = new THREE.Mesh(geometry, groundMaterial);
    banks.receiveShadow = true;
    return banks;
  });
}

/** The plastic tanks on nearly every roof here. One instanced mesh per chunk. */
export function buildWaterTanksMesh(buildings: Building[], groundHeightAt: GroundHeight): THREE.InstancedMesh | null {
  const buildingsWithTanks = buildings.filter((building) => building.waterTank !== null);
  if (buildingsWithTanks.length === 0) return null;

  const tanks = new THREE.InstancedMesh(waterTankGeometry, waterTankMaterial, buildingsWithTanks.length);
  const placement = new THREE.Matrix4();
  const tankHalfHeight = buildingStyles.waterTank.heightMetres / 2;
  buildingsWithTanks.forEach((building, index) => {
    const tank = building.waterTank!;
    placement.makeTranslation(tank.x, buildingBaseHeight(building, groundHeightAt) + buildingHeight(building) + tankHalfHeight, tank.z);
    tanks.setMatrixAt(index, placement);
    tanks.setColorAt(index, colourOf(tank.colour));
  });
  tanks.castShadow = true;
  return tanks;
}

/** Rounder tanks near the player, simple ones far away. */
export function shapeWaterTanksFor(tanks: THREE.InstancedMesh, isFar: boolean): void {
  tanks.geometry = isFar ? farWaterTankGeometry : waterTankGeometry;
}

/** Trunks and canopies for a chunk's trees, as two instanced meshes in a group. */
export function buildTreesGroup(trees: number[], groundHeightAt: GroundHeight): { group: THREE.Group; canopies: THREE.InstancedMesh; spots: TreeSpot[] } | null {
  const treeCount = trees.length / 3;
  if (treeCount === 0) return null;

  const trunks = new THREE.InstancedMesh(treeTrunkGeometry, treeTrunkMaterial, treeCount);
  const canopies = new THREE.InstancedMesh(treeCanopyGeometry, treeCanopyMaterial, treeCount);
  const spots: TreeSpot[] = [];
  const placement = new THREE.Matrix4();
  for (let tree = 0; tree < treeCount; tree++) {
    const [x, z, height] = [trees[tree * 3], trees[tree * 3 + 1], trees[tree * 3 + 2]];
    const trunkHeight = height * treeStyle.trunkShareOfHeight;
    const groundHeight = groundHeightAt(x, z);
    const canopyRadius = height * treeStyle.canopyRadiusShareOfHeight;
    // The trunk goes on up into the canopy; ending below it, the leaves would float.
    placement.makeScale(1, trunkHeight + canopyRadius * 0.5, 1).setPosition(x, groundHeight, z);
    trunks.setMatrixAt(tree, placement);

    // Where it stands decides which way it is turned, so no two neighbours show the same side.
    placement.makeRotationY(x * 1.7 + z * 2.3).scale(new THREE.Vector3(canopyRadius, canopyRadius * treeStyle.canopyFlattening, canopyRadius)).setPosition(x, groundHeight + trunkHeight + canopyRadius * 0.7, z);
    canopies.setMatrixAt(tree, placement);
    // Tree height is already random, so it doubles as a cheap way to vary the green.
    const greenName = treeStyle.canopyColours[Math.floor(height * 10) % treeStyle.canopyColours.length];
    const green = colourOf(greenName);
    canopies.setColorAt(tree, green);
    spots.push({ x, y: groundHeight, z, heightMetres: height, colour: green });
  }
  trunks.castShadow = true;
  canopies.castShadow = true;
  trunks.computeBoundingSphere();
  canopies.computeBoundingSphere();

  const group = new THREE.Group();
  group.add(trunks, canopies);
  return { group, canopies, spots };
}

/** Gives a chunk's trees the full shape near the player and the simple one far away. */
export function shapeCanopiesFor(canopies: THREE.InstancedMesh, isFar: boolean): void {
  canopies.geometry = isFar ? farTreeCanopyGeometry : treeCanopyGeometry;
}
