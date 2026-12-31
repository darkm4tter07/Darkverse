// Metro cars one can look into, drawn instead of the simple ones of landmarks.json close to the player: rounded, with
// windows, seats and poles inside, and doors that open. What they are made of: data/famous/metro-train.json. Each part of
// all cars of a line is one mesh, drawn once for every car.

import * as THREE from 'three';
import { colourHex, landmarks, parseDataFile, scene } from '../config/worldConfig';
import { famousPlaceSchema, type FamousGroups } from '../schema/famousPlaceSchema';
import { FamousBuilder, type FamousSection } from './famousBuilder';
import { clearMaterial, lampMaterial, readPlaceFile, stationMaterial } from './famousPlaces';
import type { WorldPoint } from './projection';

const { closeUp, windowLightColour } = landmarks.trains;
const { lineColours } = landmarks.metroStations;

export interface CloseCar {
  isHead: boolean;
  /** Its line, as in metroStations → lineColours. */
  line: string;
  place: THREE.Matrix4;
  openShare: number;
  opensTowards: WorldPoint[];
}

const windowMaterial = clearMaterial.clone();
windowMaterial.emissive.set(colourHex(windowLightColour));
windowMaterial.emissiveIntensity = 0;

/** By night one sees from outside that there is light inside. */
export function lightCloseWindows(brightness: number): void {
  windowGlow = brightness;
}
let windowGlow = 0;

const FILE = 'metro-train';
/** A car is built in the middle of one of the squares of the builder, or it would come in pieces. */
const BUILT_AT_METRES = scene.famousPlaces.sectionMetres / 2;
/** Four trains. Not a game decision. */
const CARS_AT_MOST = 24;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Copies of one shape in all its materials. */
class Copies {
  private meshes: THREE.InstancedMesh[] = [];
  private number = 0;

  constructor(private readonly group: THREE.Group, private readonly atMost: number) {}

  addSection({ shape, isLit, isClear }: FamousSection): void {
    const mesh = new THREE.InstancedMesh(shape, isLit ? lampMaterial : isClear ? windowMaterial : stationMaterial, this.atMost);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = !isLit && !isClear;
    mesh.receiveShadow = true;
    this.meshes.push(mesh);
    this.group.add(mesh);
  }

  begin(): void {
    this.number = 0;
  }

  put(place: THREE.Matrix4): void {
    if (this.number === this.atMost) return;
    for (const mesh of this.meshes) mesh.setMatrixAt(this.number, place);
    this.number++;
  }

  end(): void {
    for (const mesh of this.meshes) {
      mesh.count = this.number;
      mesh.visible = this.number > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

/** The shapes of one line, whose colour is on them. */
interface CarsOfLine {
  head: Copies;
  car: Copies;
  leaf: Copies;
}

export class TrainCars {
  readonly group = new THREE.Group();
  /** False until the description is there. */
  areReady = false;
  private groups: FamousGroups = {};
  private readonly lines = new Map<string, CarsOfLine>();

  constructor() {
    readPlaceFile(FILE)
      .then((contents) => {
        this.groups = parseDataFile(`data/famous/${FILE}.json`, famousPlaceSchema, contents).groups ?? {};
        this.areReady = true;
      })
      .catch((error) => console.error('The metro cars failed to load; the simple ones stay', error));
  }

  private copiesOf(groupName: string, line: string, atMost: number): Copies {
    const copies = new Copies(this.group, atMost);
    const things = [{ make: 'group' as const, group: groupName }];
    new FamousBuilder(FILE, this.groups, { 'metro-violet': lineColours[line] })
      .build([{ things, from: new THREE.Matrix4().makeTranslation(BUILT_AT_METRES, 0, BUILT_AT_METRES) }], nextFrame, (section) => {
        section.shape.translate(-BUILT_AT_METRES, 0, -BUILT_AT_METRES);
        copies.addSection(section);
      })
      .catch((error) => console.error('A metro car could not be built', error));
    return copies;
  }

  draw(cars: CloseCar[], isSeenFromInside: boolean): void {
    // Whoever looks out would see nothing but the glow.
    windowMaterial.emissiveIntensity = isSeenFromInside ? 0 : windowGlow;
    for (const { line } of cars) {
      if (this.lines.has(line)) continue;
      const leavesOfCar = closeUp.doors.alongMetres.length * 4;
      this.lines.set(line, { head: this.copiesOf('head', line, CARS_AT_MOST), car: this.copiesOf('car', line, CARS_AT_MOST), leaf: this.copiesOf('door-leaf', line, CARS_AT_MOST * leavesOfCar) });
    }
    for (const { head, car, leaf } of this.lines.values()) for (const copies of [head, car, leaf]) copies.begin();
    for (const car of cars) {
      const { head, car: middle, leaf } = this.lines.get(car.line)!;
      (car.isHead ? head : middle).put(car.place);
      this.putDoors(car, leaf);
    }
    for (const { head, car, leaf } of this.lines.values()) for (const copies of [head, car, leaf]) copies.end();
  }

  private putDoors({ place, openShare, opensTowards }: CloseCar, leaf: Copies): void {
    const { alongMetres, acrossMetres, slidesOutMetres, floorMetres, leafMetres } = closeUp.doors;
    const across = new THREE.Vector3().setFromMatrixColumn(place, 2);
    for (const side of [1, -1]) {
      const isOpening = openShare > 0 && opensTowards.some(({ x, z }) => (x * across.x + z * across.z) * side > 0);
      // Out of the wall first, then along it.
      const out = isOpening ? Math.min(1, openShare * 4) * slidesOutMetres : 0;
      const along = isOpening ? Math.max(0, (openShare - 0.25) / 0.75) * leafMetres : 0;
      for (const door of alongMetres) {
        for (const end of [1, -1]) leaf.put(place.clone().multiply(new THREE.Matrix4().makeTranslation(door + end * (leafMetres / 2 + along), floorMetres, side * (acrossMetres + out))));
      }
    }
  }
}
