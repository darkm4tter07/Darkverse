// The people in the quests (Sharma aunty, Ramesh bhaiya, …): standing where each
// quest file in data/story/ says, with their props (like Ramesh's thela).

import * as THREE from 'three';
import { colourHex, npcSpawns, progression, streetStyles } from '../config/worldConfig';
import type { Quest } from '../schema/storySchemas';
import { buildCharacterFigure, type CharacterFigure } from '../player/characterModel';
import { rectangle } from '../player/collision';
import { toWorld, type WorldPoint } from '../world/projection';
import type { GroundHeight } from '../world/raisedGround';
import { buildParkedVehiclesGroup } from '../world/streetFurniture';

export interface QuestCharacter {
  quest: Quest;
  characterId: string;
  name: string;
  position: THREE.Vector3;
  standingHeadingDegrees: number;
  figure: CharacterFigure;
  isTalking: boolean;
  /** Props standing with them, as outlines for bumping into. */
  propOutlines: WorldPoint[][];
}

const { questMarker } = progression;

export class QuestCast {
  readonly characters: QuestCharacter[] = [];
  // One marker, moved to whoever the current quest step needs.
  private readonly marker: THREE.Mesh;
  private markerTarget: QuestCharacter | null = null;

  constructor(scene: THREE.Scene, quests: Quest[], groundHeightAt: GroundHeight) {
    this.marker = new THREE.Mesh(
      new THREE.OctahedronGeometry(questMarker.widthMetres / 2),
      // Unlit, so it stays bright and easy to spot in shade.
      new THREE.MeshBasicMaterial({ color: colourHex(questMarker.colour) }),
    );
    this.marker.scale.y = questMarker.heightMetres / questMarker.widthMetres;
    this.marker.visible = false;
    scene.add(this.marker);

    for (const quest of quests) {
      for (const [characterId, character] of Object.entries(quest.characters)) {
        const spot = toWorld(character.standAt.lat, character.standAt.lon);
        const figure = buildCharacterFigure({ name: character.name, ...character.looks });
        const groundHeight = groundHeightAt(spot.x, spot.z);
        figure.group.position.set(spot.x, groundHeight, spot.z);
        figure.group.rotation.y = -THREE.MathUtils.degToRad(character.standAt.headingDegrees);
        figure.animate(0, 0);
        scene.add(figure.group);

        const propOutlines: WorldPoint[][] = [];
        for (const [index, prop] of character.props.entries()) {
          const at = toWorld(prop.at.lat, prop.at.lon);
          const group = buildParkedVehiclesGroup([{ id: `${quest.id}:${characterId}:prop-${index}`, type: prop.vehicle, x: at.x, z: at.z, headingDegrees: prop.at.headingDegrees, colour: prop.colour }], groundHeightAt);
          if (group) scene.add(group);
          const model = streetStyles.vehicles[prop.vehicle];
          propOutlines.push(rectangle(at, prop.at.headingDegrees, model.lengthMetres, model.widthMetres));
        }

        this.characters.push({
          quest,
          characterId,
          name: character.name,
          position: new THREE.Vector3(spot.x, groundHeight, spot.z),
          standingHeadingDegrees: character.standAt.headingDegrees,
          figure,
          isTalking: false,
          propOutlines,
        });
      }
    }
  }

  /** Puts the marker over this character (null hides it). */
  markTarget(target: QuestCharacter | null): void {
    this.markerTarget = target;
    this.marker.visible = target !== null;
  }

  /** Each frame: face the player while talking, otherwise stand as placed; the marker bobs and spins. */
  update(player: WorldPoint, timeSeconds: number): void {
    if (this.markerTarget) {
      const { position, figure } = this.markerTarget;
      const bob = Math.sin(timeSeconds * questMarker.bobsPerSecond * Math.PI * 2) * questMarker.bobMetres;
      this.marker.position.set(position.x, position.y + figure.heightMetres + questMarker.aboveHeadMetres + questMarker.heightMetres / 2 + bob, position.z);
      this.marker.rotation.y = timeSeconds * questMarker.turnsPerSecond * Math.PI * 2;
    }
    for (const character of this.characters) {
      const heading = character.isTalking
        ? (Math.atan2(player.x - character.position.x, -(player.z - character.position.z)) * 180) / Math.PI
        : character.standingHeadingDegrees;
      character.figure.group.rotation.y = -THREE.MathUtils.degToRad(heading);
    }
  }

  /** Outlines of the characters and their props, for bumping into. */
  outlines(): WorldPoint[][] {
    const width = npcSpawns.crowd.bodyWidthMetres;
    return this.characters.flatMap((character) => [rectangle(character.position, character.standingHeadingDegrees, width, width), ...character.propOutlines]);
  }

  /** The nearest quest character within `reach` of the player, or null. */
  nearestTo(player: WorldPoint, reach: number): QuestCharacter | null {
    let nearest: QuestCharacter | null = null;
    let nearestDistance = reach;
    for (const character of this.characters) {
      const distance = Math.hypot(character.position.x - player.x, character.position.z - player.z);
      if (distance <= nearestDistance) {
        nearest = character;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  find(questId: string, characterId: string): QuestCharacter | undefined {
    return this.characters.find((character) => character.quest.id === questId && character.characterId === characterId);
  }
}
