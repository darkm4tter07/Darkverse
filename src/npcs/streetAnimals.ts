// The animals that share the street: cows standing or sitting in the road, street dogs lying at
// the edge and trotting about. Generated from data/config/street-animals.json, the same every
// time for the same seed. Each has a home stretch of road and never leaves it: it rests, ambles
// to another spot on that road, rests again. Like people, only the nearest few are drawn and move.
// They are solid (traffic and people go round them) and nothing in the game can hurt them.

import * as THREE from 'three';
import { colourHex, streetAnimals } from '../config/worldConfig';
import { rectangle, type Circle } from '../player/collision';
import type { StreetAnimalKind } from '../schema/storySchemas';
import type { WorldPoint } from '../world/projection';
import type { GroundHeight } from '../world/raisedGround';
import { SeededRandom } from '../world/seededRandom';
import { shareOutAt } from './dayRhythm';
import type { RoadNetwork } from './roadNetwork';

const { drawing } = streetAnimals;

// Every part of every animal is this one box, stretched to size; materials are shared by colour.
const boxShape = new THREE.BoxGeometry(1, 1, 1);
const materialOfColour = new Map<string, THREE.MeshLambertMaterial>();
function materialOf(colourName: string): THREE.MeshLambertMaterial {
  let material = materialOfColour.get(colourName);
  if (!material) {
    material = new THREE.MeshLambertMaterial({ color: colourHex(colourName) });
    materialOfColour.set(colourName, material);
  }
  return material;
}

/** One box of an animal: `size` is width, height, length; `centre` is right, up, back (animals are built facing -z, north, like people). */
function boxPart(size: [number, number, number], centre: [number, number, number], colourName: string): THREE.Mesh {
  const part = new THREE.Mesh(boxShape, materialOf(colourName));
  part.scale.set(...size);
  part.position.set(...centre);
  part.castShadow = true;
  return part;
}

/** An animal as drawn: a body on four legs that can swing, which can also lie down. */
interface AnimalFigure {
  group: THREE.Group;
  /** Everything but the legs; it sinks to the ground when the animal lies down. */
  body: THREE.Group;
  /** Each leg hangs from a hinge at the belly: front-left, front-right, back-left, back-right. */
  legHinges: THREE.Group[];
}

function buildAnimalFigure(kind: StreetAnimalKind, coatColour: string): AnimalFigure {
  const shape = kind.shape;
  const group = new THREE.Group();
  const body = new THREE.Group();
  const backHeight = shape.legLengthMetres + shape.bodyHeightMetres;
  const noseEnd = -(shape.bodyLengthMetres / 2 + shape.neckLengthMetres);
  const headTop = backHeight - shape.headDropMetres;
  body.add(boxPart([shape.bodyWidthMetres, shape.bodyHeightMetres, shape.bodyLengthMetres], [0, shape.legLengthMetres + shape.bodyHeightMetres / 2, 0], coatColour));
  // The neck is a short box that reaches from the shoulders to the back of the head.
  const neckHeight = shape.headHeightMetres;
  body.add(boxPart([shape.headWidthMetres * 0.8, neckHeight, shape.neckLengthMetres + shape.headLengthMetres / 2], [0, headTop - neckHeight / 2, -(shape.bodyLengthMetres / 2) - shape.neckLengthMetres / 2], coatColour));
  body.add(boxPart([shape.headWidthMetres, shape.headHeightMetres, shape.headLengthMetres], [0, headTop - shape.headHeightMetres / 2, noseEnd - shape.headLengthMetres / 2], coatColour));
  if (shape.humpHeightMetres > 0) {
    body.add(boxPart([shape.bodyWidthMetres * 0.5, shape.humpHeightMetres, shape.bodyLengthMetres * 0.25], [0, backHeight + shape.humpHeightMetres / 2, -shape.bodyLengthMetres * 0.3], coatColour));
  }
  for (const side of [-1, 1]) {
    const earOut = side * (shape.headWidthMetres / 2 + shape.earMetres / 2);
    if (shape.earMetres > 0) body.add(boxPart([shape.earMetres, shape.earMetres * 0.6, shape.earMetres * 0.5], [earOut, headTop - shape.earMetres * 0.3, noseEnd - shape.earMetres * 0.5], kind.extrasColour));
    if (shape.hornLengthMetres > 0) {
      body.add(boxPart([shape.earMetres * 0.4, shape.hornLengthMetres, shape.earMetres * 0.4], [side * shape.headWidthMetres * 0.35, headTop + shape.hornLengthMetres / 2, noseEnd - shape.earMetres], kind.extrasColour));
    }
  }
  if (shape.tailLengthMetres > 0) {
    // The tail hangs from a hinge at the top of the rump, so one number says how high it is carried.
    const tailHinge = new THREE.Group();
    tailHinge.position.set(0, backHeight - shape.tailThicknessMetres, shape.bodyLengthMetres / 2);
    tailHinge.rotation.x = THREE.MathUtils.degToRad(shape.tailRaisedDegrees);
    tailHinge.add(boxPart([shape.tailThicknessMetres, shape.tailLengthMetres, shape.tailThicknessMetres], [0, -shape.tailLengthMetres / 2, shape.tailThicknessMetres / 2], coatColour));
    body.add(tailHinge);
  }
  const legHinges: THREE.Group[] = [];
  for (const frontOrBack of [-1, 1]) {
    for (const side of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(side * (shape.bodyWidthMetres / 2 - shape.legThicknessMetres / 2), shape.legLengthMetres, frontOrBack * (shape.bodyLengthMetres / 2 - shape.legThicknessMetres));
      hinge.add(boxPart([shape.legThicknessMetres, shape.legLengthMetres, shape.legThicknessMetres], [0, -shape.legLengthMetres / 2, 0], coatColour));
      legHinges.push(hinge);
      group.add(hinge);
    }
  }
  group.add(body);
  return { group, body, legHinges };
}

interface Animal {
  kind: StreetAnimalKind;
  coatColour: string;
  position: THREE.Vector3;
  headingDegrees: number;
  /** Its home stretch of road: from one network point to a neighbouring one. */
  fromPoint: number;
  toPoint: number;
  /** Which edge of that road it keeps to: -1 left, 1 right. */
  side: number;
  speed: number;
  /** Where it is walking to; null while it rests. */
  walkingTo: WorldPoint | null;
  isLyingDown: boolean;
  restSecondsLeft: number;
  stridePhase: number;
  random: SeededRandom;
  figure: AnimalFigure | null;
}

export class StreetAnimals {
  private readonly animals: Animal[] = [];
  // The animals being drawn right now: the nearest ones, picked again every so often.
  private nearestAnimals: Animal[] = [];
  private secondsUntilRecheck = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly network: RoadNetwork,
    private readonly groundHeightAt: GroundHeight,
  ) {
    this.populate();
  }

  /** Creates every animal in street-animals.json → kinds, each from its own seeded random numbers. */
  private populate(): void {
    for (const [kindId, kind] of Object.entries(streetAnimals.kinds)) {
      // Each stretch of road once (the network lists it from both ends), if it is this kind's sort of road and wide enough.
      const roads = this.network.neighbours.flatMap((links, fromPoint) =>
        links.filter((link) => link.point > fromPoint && kind.roadKinds.includes(link.kind) && link.clearHalfWidth >= kind.minRoadHalfWidthMetres).map((link) => ({ fromPoint, toPoint: link.point })),
      );
      if (roads.length === 0) continue;
      // By length of road, so a long straight road gets its share and a knot of short ones at a junction doesn't get a herd.
      const roadLengths = roads.map((road) => Math.hypot(this.network.points[road.toPoint].x - this.network.points[road.fromPoint].x, this.network.points[road.toPoint].z - this.network.points[road.fromPoint].z));
      for (let count = 0; count < kind.count; count++) {
        const random = new SeededRandom(`${streetAnimals.seed}:${kindId}:${count}`);
        const road = random.pickWeighted(roads, roadLengths);
        const animal: Animal = {
          kind,
          coatColour: kind.coatColours[Math.floor(random.next() * kind.coatColours.length)],
          position: new THREE.Vector3(),
          headingDegrees: random.between(0, 360),
          fromPoint: road.fromPoint,
          toPoint: road.toPoint,
          side: random.next() < 0.5 ? -1 : 1,
          speed: random.between(kind.walkMetresPerSecond.min, kind.walkMetresPerSecond.max),
          walkingTo: null,
          isLyingDown: random.next() < kind.liesDownChance,
          // Part-way through a rest, so they don't all get up at the same moment.
          restSecondsLeft: random.between(0, kind.restSeconds.max),
          stridePhase: 0,
          random,
          figure: null,
        };
        const start = this.spotOnTheirRoad(animal, random.next());
        animal.position.set(start.x, 0, start.z);
        this.animals.push(animal);
      }
    }
  }

  /** A spot on an animal's home road: `alongShare` of the way along it, on its own side, somewhere in the band it keeps to. */
  private spotOnTheirRoad(animal: Animal, alongShare: number): WorldPoint {
    const from = this.network.points[animal.fromPoint];
    const to = this.network.points[animal.toPoint];
    const halfWidth = this.network.neighbours[animal.fromPoint].find((link) => link.point === animal.toPoint)?.clearHalfWidth ?? animal.kind.solidRadiusMetres;
    const length = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const { sideShare, solidRadiusMetres } = animal.kind;
    // Never so near the edge that half of it is inside a wall.
    const fromMiddle = animal.side * Math.max(0, halfWidth - solidRadiusMetres) * animal.random.between(sideShare.min, sideShare.max);
    return {
      x: from.x + (to.x - from.x) * alongShare - ((to.z - from.z) / length) * fromMiddle,
      z: from.z + (to.z - from.z) * alongShare + ((to.x - from.x) / length) * fromMiddle,
    };
  }

  /** Works out which animals are nearest, and takes away the figures of the others. */
  private pickNearestAnimals(player: WorldPoint): void {
    const distanceOf = (animal: Animal) => Math.hypot(animal.position.x - player.x, animal.position.z - player.z);
    const nearest = this.animals
      .filter((animal) => distanceOf(animal) <= drawing.activeWithinMetres)
      .sort((one, other) => distanceOf(one) - distanceOf(other))
      .slice(0, drawing.drawnAtMostAnimals);
    const stillDrawn = new Set(nearest);
    for (const animal of this.nearestAnimals) {
      if (stillDrawn.has(animal) || !animal.figure) continue;
      // Shapes and materials are shared by all animals, so there is nothing to dispose of.
      this.scene.remove(animal.figure.group);
      animal.figure = null;
    }
    for (const animal of nearest) {
      if (animal.figure) continue;
      animal.figure = buildAnimalFigure(animal.kind, animal.coatColour);
      this.scene.add(animal.figure.group);
    }
    this.nearestAnimals = nearest;
  }

  /** `hourOfDay` is the game clock: dogs are up at night, cows by day (street-animals.json → walkChanceByHour). */
  update(secondsPassed: number, player: WorldPoint, hourOfDay: number): void {
    this.secondsUntilRecheck -= secondsPassed;
    if (this.secondsUntilRecheck <= 0) {
      this.secondsUntilRecheck = drawing.recheckEverySeconds;
      this.pickNearestAnimals(player);
    }
    for (const animal of this.nearestAnimals) {
      if (animal.walkingTo) this.walk(animal, animal.walkingTo, secondsPassed, player);
      else this.rest(animal, secondsPassed, hourOfDay);
      this.pose(animal);
    }
  }

  /** Stays put; when the rest is over it either sets off for another spot on its road or settles for another rest. */
  private rest(animal: Animal, secondsPassed: number, hourOfDay: number): void {
    animal.restSecondsLeft -= secondsPassed;
    if (animal.restSecondsLeft > 0) return;
    const { kind, random } = animal;
    if (random.next() >= shareOutAt(kind.walkChanceByHour, hourOfDay)) {
      animal.restSecondsLeft = random.between(kind.restSeconds.min, kind.restSeconds.max);
      return;
    }
    const from = this.network.points[animal.fromPoint];
    const to = this.network.points[animal.toPoint];
    const length = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const alongNow = ((animal.position.x - from.x) * (to.x - from.x) + (animal.position.z - from.z) * (to.z - from.z)) / (length * length);
    const roamShare = kind.roamMetres / length;
    animal.walkingTo = this.spotOnTheirRoad(animal, THREE.MathUtils.clamp(alongNow + random.between(-roamShare, roamShare), 0, 1));
    animal.isLyingDown = false;
  }

  /** Ambles towards the spot it chose, turning to face the way it goes; waits rather than walk into the player. */
  private walk(animal: Animal, walkingTo: WorldPoint, secondsPassed: number, player: WorldPoint): void {
    const gapX = walkingTo.x - animal.position.x;
    const gapZ = walkingTo.z - animal.position.z;
    const gap = Math.hypot(gapX, gapZ);
    if (gap <= streetAnimals.arriveWithinMetres) {
      animal.walkingTo = null;
      animal.restSecondsLeft = animal.random.between(animal.kind.restSeconds.min, animal.kind.restSeconds.max);
      animal.isLyingDown = animal.random.next() < animal.kind.liesDownChance;
      return;
    }
    const stepMetres = Math.min(gap, animal.speed * secondsPassed);
    const nextX = animal.position.x + (gapX / gap) * stepMetres;
    const nextZ = animal.position.z + (gapZ / gap) * stepMetres;
    if (Math.hypot(nextX - player.x, nextZ - player.z) < animal.kind.solidRadiusMetres + streetAnimals.keepClearOfPlayerMetres) return;
    animal.position.set(nextX, 0, nextZ);
    animal.stridePhase += (stepMetres / animal.kind.strideMetres) * Math.PI;
    // The short way round, e.g. from 350° to 10° is +20°, not -340°.
    const wantedDegrees = (Math.atan2(gapX, -gapZ) * 180) / Math.PI;
    const turnDegrees = ((((wantedDegrees - animal.headingDegrees + 180) % 360) + 360) % 360) - 180;
    const turnAllowed = streetAnimals.turnDegreesPerSecond * secondsPassed;
    animal.headingDegrees += THREE.MathUtils.clamp(turnDegrees, -turnAllowed, turnAllowed);
  }

  /** Puts the drawn figure where the animal is: on the ground's real height, legs swinging or folded away. */
  private pose(animal: Animal): void {
    const figure = animal.figure;
    if (!figure) return;
    figure.group.position.copy(animal.position).setY(this.groundHeightAt(animal.position.x, animal.position.z));
    figure.group.rotation.y = -THREE.MathUtils.degToRad(animal.headingDegrees);
    const isDown = animal.isLyingDown && !animal.walkingTo;
    // Lying down, the belly rests on the ground and the legs are tucked out of sight under it.
    figure.body.position.y = isDown ? -animal.kind.shape.legLengthMetres : 0;
    const swing = animal.walkingTo ? Math.sin(animal.stridePhase) * THREE.MathUtils.degToRad(streetAnimals.legSwingDegrees) : 0;
    for (const [index, hinge] of figure.legHinges.entries()) {
      hinge.visible = !isDown;
      // Diagonal pairs move together, the way four-legged animals walk: front-left with back-right.
      hinge.rotation.x = index === 0 || index === 3 ? swing : -swing;
    }
  }

  /** The nearby animals as circles, for traffic and people to keep out of. */
  circles(): Circle[] {
    return this.nearestAnimals.map((animal) => ({ x: animal.position.x, z: animal.position.z, radius: animal.kind.solidRadiusMetres }));
  }

  /** Outlines of the nearby animals, for the player to bump into. */
  outlines(): WorldPoint[][] {
    return this.nearestAnimals.map((animal) => rectangle(animal.position, animal.headingDegrees, animal.kind.shape.bodyLengthMetres, animal.kind.shape.bodyWidthMetres));
  }
}
