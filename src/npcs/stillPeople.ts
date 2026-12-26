// Draws the people who stay where they are: a shopkeeper inside the shop, a vendor
// standing by a loaded thela. The map builder decides who sits or stands where (chunk files →
// stillPeople); this only builds their figures. They use the same figure and looks as the walking crowd.

import * as THREE from 'three';
import { colourHex, npcSpawns, npcTypes, streetStyles } from '../config/worldConfig';
import { buildCharacterFigure } from '../player/characterModel';
import type { ChunkData } from '../schema/mapOutputSchemas';
import type { GroundHeight } from '../world/raisedGround';
import { randomLooksOf } from './crowd';
import { surfaceMaterial } from '../world/surfaces';

const stool = streetStyles.stillPeople.stool;
// One shape and one material for every stool on the map.
const stoolShape = new THREE.BoxGeometry(stool.widthMetres, stool.heightMetres, stool.widthMetres);
const stoolMaterial = surfaceMaterial('plastic', { color: colourHex(stool.colour) });

/** A chunk's people who stay put, or null when it has none. */
export function buildStillPeopleGroup(people: ChunkData['stillPeople'], groundHeightAt: GroundHeight): THREE.Group | null {
  if (people.length === 0) return null;
  const group = new THREE.Group();
  // All of a chunk's stools are one instanced mesh, so unloading the chunk leaves the shared stool shape alone.
  const sitters = people.filter((person) => person.pose === 'sitting');
  const stools = new THREE.InstancedMesh(stoolShape, stoolMaterial, sitters.length);
  stools.castShadow = true;
  const stoolPlace = new THREE.Object3D();
  for (const person of people) {
    // The same place always gets the same face and clothes.
    const figure = buildCharacterFigure(randomLooksOf(person.type, '', `${npcSpawns.seed}:still:${person.type}:${person.x}:${person.z}`), npcTypes.types[person.type]?.heightShare);
    const groundHeight = groundHeightAt(person.x, person.z) + person.upMetres;
    const isSitting = person.pose === 'sitting';
    if (isSitting) figure.setPose('resting');
    figure.animate(0, 0);
    // Sitting: the figure is lowered until its hips rest on the stool.
    figure.group.position.set(person.x, groundHeight + (isSitting ? stool.heightMetres - figure.hipHeightMetres : 0), person.z);
    // A figure faces -z (north) as built; headingDegrees turns clockwise from north.
    figure.group.rotation.y = (-person.headingDegrees * Math.PI) / 180;
    group.add(figure.group);
    if (isSitting) {
      stoolPlace.position.set(person.x, groundHeight + stool.heightMetres / 2, person.z);
      stoolPlace.rotation.y = figure.group.rotation.y;
      stoolPlace.updateMatrix();
      stools.setMatrixAt(sitters.indexOf(person), stoolPlace.matrix);
    }
  }
  if (sitters.length > 0) group.add(stools);
  return group;
}
