// What moves in a place one can walk into: escalators, and doors that open for some and not for others. The place itself
// is one big shape that stands still (famousBuilder.ts). Numbers: data/config/landmarks.json → metroStations → doors.

import * as THREE from 'three';
import { colourHex, landmarks } from '../config/worldConfig';
import type { BuiltDoor, BuiltEscalator, HighWall } from './famousBuilder';
import { ShapeWriter } from './famousShapes';
import { paintedMaterial } from './landmarkMeshes';
import type { WorldPoint } from './projection';
import { surfaceOfColour } from './surfaces';

const { doors: doorRules, escalatorMetresPerSecond } = landmarks.metroStations;

interface Feet extends WorldPoint {
  y: number;
}
type OpensFor = BuiltDoor['opens'];

/** Nobody is let through before it is this far open, and one that is all but shut still shows its leaves. Not game decisions. */
const PASSABLE_FROM_SHARE = 0.6;
const LEAF_AT_LEAST_SHARE = 0.04;
/** Two floors are further apart than this. */
const SAME_FLOOR_METRES = 1.5;

const paintOf = (colour: string) => {
  const { r, g, b } = new THREE.Color(colourHex(colour));
  return { r, g, b, surface: surfaceOfColour(new THREE.Color(r, g, b)) };
};

interface Door extends BuiltDoor {
  x: number;
  y: number;
  z: number;
  fromWorld: THREE.Matrix4;
  openShare: number;
  shutsAt: number;
  /** Where its two leaves are in the list of their colour. */
  leaves: { mesh: THREE.InstancedMesh; first: number };
}

interface Escalator extends BuiltEscalator {
  fromWorld: THREE.Matrix4;
  /** Which way it carries people, level, in metres a second. */
  carries: WorldPoint;
  /** So many steps go by in a second. */
  stepsPerSecond: number;
  mesh: THREE.InstancedMesh;
  number: number;
}

const byKey = <Item>(items: Item[], keyOf: (item: Item) => string): Item[][] => {
  const lists = new Map<string, Item[]>();
  for (const item of items) lists.set(keyOf(item), [...(lists.get(keyOf(item)) ?? []), item]);
  return [...lists.values()];
};

/** A mirrored copy of a mesh would be drawn inside out; both sides of these are alike, so they need no mirror. */
const unmirrored = (place: THREE.Matrix4) => (place.determinant() < 0 ? place.clone().scale(new THREE.Vector3(1, 1, -1)) : place);

export class MovingParts {
  private readonly doors: Door[] = [];
  private readonly escalators: Escalator[] = [];
  private seconds = 0;

  constructor(doors: BuiltDoor[], escalators: BuiltEscalator[], group: THREE.Group) {
    for (const alike of byKey(doors, ({ colour }) => colour)) {
      const writer = new ShapeWriter();
      writer.begin(new THREE.Matrix4(), paintOf(alike[0].colour));
      writer.box(1, 1, 1);
      const mesh = new THREE.InstancedMesh(writer.toGeometry(), paintedMaterial, alike.length * 2);
      alike.map((door) => ({ ...door, place: unmirrored(door.place) })).forEach((door, index) => {
        const { x, y, z } = new THREE.Vector3().setFromMatrixPosition(door.place);
        this.doors.push({ ...door, x, y, z, fromWorld: door.place.clone().invert(), openShare: 0, shutsAt: 0, leaves: { mesh, first: index * 2 } });
        this.drawLeaves(this.doors.at(-1)!);
      });
      this.show(mesh, group);
    }
    for (const alike of byKey(escalators, ({ size, steps, colour, isDown }) => [...size, steps, colour, isDown].join())) {
      const { size: [length, height], steps } = alike[0];
      const mesh = new THREE.InstancedMesh(stepsShape(alike[0]), paintedMaterial, alike.length);
      alike.map((escalator) => ({ ...escalator, place: unmirrored(escalator.place) })).forEach((escalator, number) => {
        const { place, isDown } = escalator;
        const along = new THREE.Vector3(1, 0, 0).transformDirection(place);
        const stretchedLength = new THREE.Vector3(length, 0, 0).applyMatrix4(place).distanceTo(new THREE.Vector3().setFromMatrixPosition(place));
        const stretchedHeight = height * new THREE.Vector3().setFromMatrixColumn(place, 1).length();
        // The speed is that of the steps, along the slope.
        const levelSpeed = (escalatorMetresPerSecond * stretchedLength) / Math.hypot(stretchedLength, stretchedHeight);
        const way = isDown ? -1 : 1;
        const levelMetres = Math.hypot(along.x, along.z);
        this.escalators.push({ ...escalator, fromWorld: place.clone().invert(), carries: { x: (along.x / levelMetres) * levelSpeed * way, z: (along.z / levelMetres) * levelSpeed * way }, stepsPerSecond: (levelSpeed / stretchedLength) * steps * way, mesh, number });
        mesh.setMatrixAt(number, place);
      });
      this.show(mesh, group);
    }
  }

  private show(mesh: THREE.InstancedMesh, group: THREE.Group): void {
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  /** `isClose`: near enough to see the steps go by. */
  update(secondsPassed: number, isClose: boolean): void {
    this.seconds += secondsPassed;
    for (const door of this.doors) {
      const wanted = door.shutsAt > this.seconds ? 1 : 0;
      if (door.openShare === wanted) continue;
      door.openShare = THREE.MathUtils.clamp(door.openShare + (Math.sign(wanted - door.openShare) * secondsPassed) / doorRules.opensInSeconds, 0, 1);
      this.drawLeaves(door);
    }
    if (!isClose) return;
    for (const { mesh, number, place, stepsPerSecond, size: [length, height], steps } of this.escalators) {
      // One step looks like the next: after each it starts again from where it was.
      const share = THREE.MathUtils.euclideanModulo(this.seconds * stepsPerSecond, 1) / steps;
      mesh.setMatrixAt(number, place.clone().multiply(new THREE.Matrix4().makeTranslation(share * length, share * height, 0)));
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private drawLeaves({ place, size: [thickness, height, width], openShare, leaves: { mesh, first } }: Door): void {
    const leafMetres = (width / 2) * Math.max(LEAF_AT_LEAST_SHARE, 1 - openShare);
    [-1, 1].forEach((side, leaf) => mesh.setMatrixAt(first + leaf, place.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, side * (width / 2 - leafMetres / 2))).scale(new THREE.Vector3(thickness, height, leafMetres))));
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** The shut ones that are in the way there. */
  wallsAround({ x, z }: WorldPoint, reachMetres: number): HighWall[] {
    return this.doors.filter((door) => door.openShare < PASSABLE_FROM_SHARE && Math.hypot(door.x - x, door.z - z) < reachMetres + door.size[2]).map(({ wall }) => wall);
  }

  /** How fast the escalator under somebody carries them. */
  carries(feet: Feet): WorldPoint | null {
    for (const { fromWorld, size: [length, height, width], carries } of this.escalators) {
      const { x, y, z } = new THREE.Vector3(feet.x, feet.y, feet.z).applyMatrix4(fromWorld);
      if (Math.abs(x) < length / 2 && Math.abs(z) < width / 2 && Math.abs(y - (x / length + 0.5) * height) < 1) return carries;
    }
    return null;
  }

  private doorsNear(feet: Feet, withinMetres: number, opensFor: OpensFor): Array<{ door: Door; metres: number }> {
    return this.doors
      .filter(({ opens, y }) => opens === opensFor && Math.abs(y - feet.y) < SAME_FLOOR_METRES)
      .map((door) => ({ door, metres: Math.hypot(door.x - feet.x, door.z - feet.z) }))
      .filter(({ metres }) => metres < withinMetres)
      .sort((one, other) => one.metres - other.metres);
  }

  /** Opens the nearest one of its kind, or keeps it open. */
  open(opensFor: OpensFor, feet: Feet, withinMetres: number): void {
    const nearest = this.doorsNear(feet, withinMetres, opensFor)[0];
    if (nearest) nearest.door.shutsAt = this.seconds + doorRules.staysOpenSeconds;
  }

  openAllNear(opensFor: OpensFor, isThere: (door: WorldPoint) => boolean): void {
    for (const door of this.doors) if (door.opens === opensFor && isThere(door)) door.shutsAt = this.seconds + PASSABLE_FROM_SHARE;
  }

  isShutNear(opensFor: OpensFor, feet: Feet, withinMetres: number): boolean {
    const nearest = this.doorsNear(feet, withinMetres, opensFor)[0];
    return nearest !== undefined && nearest.door.shutsAt <= this.seconds;
  }

  /** The way out opens by itself for whoever comes from inside, and no door shuts on somebody standing in it. */
  makeWayFor(feet: Feet): void {
    const EXIT_OPENS_WITHIN_METRES = 1.6;
    for (const { door } of this.doorsNear(feet, EXIT_OPENS_WITHIN_METRES, 'exit')) if (new THREE.Vector3(feet.x, feet.y, feet.z).applyMatrix4(door.fromWorld).x > 0) door.shutsAt = this.seconds + doorRules.staysOpenSeconds;
    const IN_THE_DOOR_METRES = 0.55;
    for (const door of this.doors) if (door.openShare > 0 && Math.abs(door.y - feet.y) < SAME_FLOOR_METRES && Math.hypot(door.x - feet.x, door.z - feet.z) < IN_THE_DOOR_METRES) door.shutsAt = Math.max(door.shutsAt, this.seconds + doorRules.opensInSeconds);
  }

  dispose(): void {
    for (const mesh of new Set([...this.doors.map(({ leaves }) => leaves.mesh), ...this.escalators.map((escalator) => escalator.mesh)])) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }
}

/** All steps of an escalator, a step further back than where they end up: they come out of the floor and go into the next one. */
function stepsShape({ size: [length, height, width], steps, colour, edgeColour }: BuiltEscalator): THREE.BufferGeometry {
  const EDGE_METRES = 0.03;
  const writer = new ShapeWriter();
  const [run, rise] = [length / steps, height / steps];
  for (const [paint, isEdge] of [[paintOf(colour), false], [paintOf(edgeColour), true]] as const) {
    writer.begin(new THREE.Matrix4(), paint);
    for (let step = 0; step < steps; step++) {
      const [x, top] = [(step - 1) * run - length / 2, step * rise];
      if (isEdge) writer.box(EDGE_METRES, EDGE_METRES / 2, width, { x: x + EDGE_METRES / 2, y: top });
      else writer.box(run, rise * 2, width, { x: x + run / 2, y: top - rise * 2 });
    }
  }
  return writer.toGeometry();
}
