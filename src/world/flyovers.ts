// Draws the roads on pillars: a concrete deck with a low wall along each side, pillars with a
// crossbeam, and ramps that are closed at the sides while they are too low to pass under. Where they
// run and how high is decided by the map builder (manifest → flyovers); how they look is in
// data/config/street-styles.json → flyovers.

import * as THREE from 'three';
import { colourHex, generationRules, streetStyles } from '../config/worldConfig';
import type { Flyover } from '../schema/mapOutputSchemas';
import { nearestPointOnSegment } from './geometry';
import type { WorldPoint } from './projection';
import type { GroundHeight } from './raisedGround';
import { createSurfaceMaterial } from './roadTextures';
import { unitBox } from './streetFurniture';
import { surfaceMaterial } from './surfaces';

const style = streetStyles.flyovers;
const { solidBelowMetres } = generationRules.flyovers;
const roadHeightMetres = streetStyles.surfaceHeightsMetres.road;

/** One place along a flyover: its middle, which way is left, and the heights of the road and of the ground under it. */
interface CrossSection {
  middle: WorldPoint;
  left: WorldPoint;
  roadMetres: number;
  undersideMetres: number;
  alongMetres: number;
}

/** Four-cornered flat pieces of one material. */
class Pieces {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];

  add(corners: THREE.Vector3[], uvs: Array<[number, number]> = [[0, 0], [0, 0], [0, 0], [0, 0]]): void {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      this.positions.push(corners[corner].x, corners[corner].y, corners[corner].z);
      this.uvs.push(...uvs[corner]);
    }
  }

  toMesh(material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** True where a wall standing at `spot` would stand on the road of another flyover: where a ramp joins the main road there is none. */
function standsOnAnother(spot: THREE.Vector3, others: Array<{ sections: CrossSection[]; halfWidthMetres: number }>): boolean {
  return others.some(({ sections, halfWidthMetres }) =>
    sections.slice(0, -1).some((near, index) => {
      const far = sections[index + 1];
      const onLine = nearestPointOnSegment(spot.x, spot.z, near.middle, far.middle);
      const isLevelWithIt = Math.abs(spot.y - (near.roadMetres + far.roadMetres) / 2) < style.deckThicknessMetres;
      return isLevelWithIt && Math.hypot(onLine.x - spot.x, onLine.z - spot.z) < halfWidthMetres - style.parapet.thicknessMetres;
    }),
  );
}

function crossSectionsOf(flyover: Flyover, groundHeightAt: GroundHeight): CrossSection[] {
  const pointCount = flyover.heightsMetres.length;
  const pointAt = (index: number): WorldPoint => ({ x: flyover.centreLine[index * 2], z: flyover.centreLine[index * 2 + 1] });
  let alongMetres = 0;
  return flyover.heightsMetres.map((aboveGroundMetres, index) => {
    const middle = pointAt(index);
    const before = pointAt(Math.max(0, index - 1));
    const after = pointAt(Math.min(pointCount - 1, index + 1));
    const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    alongMetres += Math.hypot(middle.x - before.x, middle.z - before.z);
    const groundMetres = groundHeightAt(middle.x, middle.z);
    const roadMetres = groundMetres + aboveGroundMetres + roadHeightMetres;
    return {
      middle,
      left: { x: (after.z - before.z) / length, z: -(after.x - before.x) / length },
      roadMetres,
      // A low ramp is filled with earth down to the ground; a high one has air under its deck.
      undersideMetres: aboveGroundMetres < solidBelowMetres ? groundMetres : roadMetres - style.deckThicknessMetres,
      alongMetres,
    };
  });
}

/** The two tracks of a railway viaduct: a bed of dark stones each, with two rails on it. */
function buildTracks(sections: CrossSection[]): THREE.Group {
  const { fromMiddleMetres, bedWidthMetres, bedHeightMetres, bedColour, railGaugeMetres, railWidthMetres, railHeightMetres, railColour } = style.tracks;
  const beds = new Pieces();
  const rails = new Pieces();
  const spot = ({ middle, left, roadMetres }: CrossSection, leftMetres: number, upMetres: number) => new THREE.Vector3(middle.x + left.x * leftMetres, roadMetres + upMetres, middle.z + left.z * leftMetres);
  const addStrip = (pieces: Pieces, near: CrossSection, far: CrossSection, middleMetres: number, widthMetres: number, bottomMetres: number, topMetres: number) => {
    const [leftSide, rightSide] = [middleMetres + widthMetres / 2, middleMetres - widthMetres / 2];
    pieces.add([spot(near, leftSide, topMetres), spot(near, rightSide, topMetres), spot(far, rightSide, topMetres), spot(far, leftSide, topMetres)]);
    for (const side of [leftSide, rightSide]) pieces.add([spot(near, side, bottomMetres), spot(far, side, bottomMetres), spot(far, side, topMetres), spot(near, side, topMetres)]);
  };
  for (let index = 0; index + 1 < sections.length; index++) {
    const [near, far] = [sections[index], sections[index + 1]];
    for (const track of [fromMiddleMetres, -fromMiddleMetres]) {
      addStrip(beds, near, far, track, bedWidthMetres, 0, bedHeightMetres);
      for (const rail of [railGaugeMetres / 2, -railGaugeMetres / 2]) addStrip(rails, near, far, track + rail, railWidthMetres, bedHeightMetres, bedHeightMetres + railHeightMetres);
    }
  }
  const paint = (colour: string) => surfaceMaterial('concrete', { color: new THREE.Color(colourHex(colour)), side: THREE.DoubleSide });
  return new THREE.Group().add(beds.toMesh(paint(bedColour)), rails.toMesh(paint(railColour)));
}

/** Shows the flyovers of a group that some part of comes near the spot, and hides the rest. */
export function showFlyoversNear(group: THREE.Group, spot: WorldPoint, isSeenFromHighUp: boolean): void {
  for (const flyover of group.children) {
    const centreLine = flyover.userData.centreLine as WorldPoint[];
    flyover.visible = isSeenFromHighUp || centreLine.some((point) => Math.hypot(point.x - spot.x, point.z - spot.z) < style.shownWithinMetres);
  }
}

/** All the flyovers, or all the railway viaducts, each as a group of its own. They are not in the chunks, since one crosses many of them. */
export function buildFlyoversGroup(flyovers: Flyover[], groundHeightAt: GroundHeight, carries: 'road' | 'railway' = 'road'): THREE.Group {
  const concreteMaterial = surfaceMaterial('concrete', { color: new THREE.Color(colourHex(style.concreteColour)), side: THREE.DoubleSide });
  const deckMaterial = carries === 'road' ? createSurfaceMaterial('main', { color: new THREE.Color(colourHex(style.deckColour)) }) : concreteMaterial;
  const group = new THREE.Group();
  const allSections = flyovers.map((flyover) => ({ sections: crossSectionsOf(flyover, groundHeightAt), halfWidthMetres: flyover.halfWidthMetres }));

  for (const [flyoverIndex, flyover] of flyovers.entries()) {
    const deck = new Pieces();
    const concrete = new Pieces();
    const boxes: THREE.Matrix4[] = [];
    const flyoverGroup = new THREE.Group();
    group.add(flyoverGroup);
    const half = flyover.halfWidthMetres;
    const { heightMetres: parapetMetres, thicknessMetres } = style.parapet;
    const { sections } = allSections[flyoverIndex];
    const others = allSections.filter((_other, index) => index !== flyoverIndex);
    const spot = ({ middle, left }: CrossSection, leftMetres: number, height: number) => new THREE.Vector3(middle.x + left.x * leftMetres, height, middle.z + left.z * leftMetres);

    for (let index = 0; index + 1 < sections.length; index++) {
      const [near, far] = [sections[index], sections[index + 1]];
      deck.add(
        [spot(near, half, near.roadMetres), spot(near, -half, near.roadMetres), spot(far, -half, far.roadMetres), spot(far, half, far.roadMetres)],
        // The picture's middle line runs down the middle of the road, as on the ground (meshBuilders.ts → addThickLine).
        [[half, near.alongMetres], [-half, near.alongMetres], [-half, far.alongMetres], [half, far.alongMetres]],
      );
      concrete.add([spot(near, half, near.undersideMetres), spot(far, half, far.undersideMetres), spot(far, -half, far.undersideMetres), spot(near, -half, near.undersideMetres)]);
      for (const side of [half, -half]) {
        const inner = side - Math.sign(side) * thicknessMetres;
        // The side of the deck itself.
        concrete.add([spot(near, side, near.undersideMetres), spot(far, side, far.undersideMetres), spot(far, side, far.roadMetres), spot(near, side, near.roadMetres)]);
        // No wall where the ramp meets the ground, or nobody could turn off it.
        const wallMetres = (section: CrossSection) => (section.roadMetres - groundHeightAt(section.middle.x, section.middle.z) > parapetMetres ? parapetMetres : 0);
        if (wallMetres(near) === 0 && wallMetres(far) === 0) continue;
        // In short pieces, so the wall opens just where another flyover joins and not a whole section early.
        const pieceCount = Math.max(1, Math.round((far.alongMetres - near.alongMetres) / style.parapet.pieceMetres));
        const wallSpot = (share: number, leftMetres: number, isTop: boolean) =>
          spot(near, leftMetres, near.roadMetres + (isTop ? wallMetres(near) : 0)).lerp(spot(far, leftMetres, far.roadMetres + (isTop ? wallMetres(far) : 0)), share);
        for (let piece = 0; piece < pieceCount; piece++) {
          const [from, to] = [piece / pieceCount, (piece + 1) / pieceCount];
          if (standsOnAnother(wallSpot((from + to) / 2, side, false), others)) continue;
          concrete.add([wallSpot(from, side, false), wallSpot(to, side, false), wallSpot(to, side, true), wallSpot(from, side, true)]);
          concrete.add([wallSpot(from, inner, false), wallSpot(to, inner, false), wallSpot(to, inner, true), wallSpot(from, inner, true)]);
          concrete.add([wallSpot(from, side, true), wallSpot(to, side, true), wallSpot(to, inner, true), wallSpot(from, inner, true)]);
        }
      }
    }
    flyoverGroup.userData.centreLine = sections.map((section) => section.middle);
    flyoverGroup.add(deck.toMesh(deckMaterial), concrete.toMesh(concreteMaterial));
    if (carries === 'railway') flyoverGroup.add(buildTracks(sections));

    for (let pillar = 0; pillar < flyover.pillars.length; pillar += 3) {
      const [x, z, headingDegrees] = flyover.pillars.slice(pillar, pillar + 3);
      const nearest = sections.reduce((best, section) => (Math.hypot(section.middle.x - x, section.middle.z - z) < Math.hypot(best.middle.x - x, best.middle.z - z) ? section : best));
      const groundMetres = groundHeightAt(x, z);
      const beamBottom = nearest.undersideMetres - style.crossbeam.heightMetres;
      const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(headingDegrees));
      // As built the box's x runs across the road and its z along it (heading 0 = north = -z).
      const addBox = (bottom: number, top: number, across: number, along: number) =>
        boxes.push(new THREE.Matrix4().compose(new THREE.Vector3(x, (bottom + top) / 2, z), turn, new THREE.Vector3(across, top - bottom, along)));
      addBox(groundMetres, beamBottom, style.pillar.widthMetres, style.pillar.depthMetres);
      addBox(beamBottom, nearest.undersideMetres, half * 2 * style.crossbeam.shareOfRoadWidth, style.pillar.depthMetres);
    }
    if (boxes.length > 0) {
      const pillars = new THREE.InstancedMesh(unitBox, concreteMaterial, boxes.length);
      boxes.forEach((box, index) => pillars.setMatrixAt(index, box));
      pillars.castShadow = true;
      pillars.receiveShadow = true;
      flyoverGroup.add(pillars);
    }
  }
  return group;
}
