// All the flyovers, or all the viaducts of the metro, from afar: only the deck with its walls and plain pillars, in one mesh.

import * as THREE from 'three';
import { colourHex, streetStyles } from '../config/worldConfig';
import type { CrossSection } from './flyovers';
import { PartsByChunk } from './partsByChunk';

const style = streetStyles.flyovers;
const farMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
const bytesOf = (colourName: string) => [...new THREE.Color(colourHex(colourName)).toArray().map((share) => Math.round(share * 255)), 255];

export class FarFlyovers {
  readonly mesh: THREE.Mesh;
  private readonly parts: PartsByChunk;

  constructor(flyovers: Array<{ sections: CrossSection[]; halfWidthMetres: number; pillars: number[] }>, carries: 'road' | 'railway', groundHeightAt: (x: number, z: number) => number) {
    const places: number[] = [];
    const colours: number[] = [];
    const triangles: number[] = [];
    const [concrete, road] = [bytesOf(style.concreteColour), bytesOf(carries === 'road' ? style.deckColour : style.tracks.bedColour)];
    const { heightMetres: wallMetres } = style.parapet;
    /** A strip from section to section between two lines along the road. */
    const addStrip = (sections: CrossSection[], one: (section: CrossSection) => [number, number], other: (section: CrossSection) => [number, number], colour: number[]) => {
      const first = places.length / 3;
      sections.forEach((section, index) => {
        for (const [leftMetres, height] of [one(section), other(section)]) {
          places.push(section.middle.x + section.left.x * leftMetres, height, section.middle.z + section.left.z * leftMetres);
          colours.push(...colour);
        }
        const last = first + index * 2;
        if (index > 0) triangles.push(last - 2, last - 1, last, last - 1, last + 1, last);
      });
    };
    const starts: number[] = [];
    for (const { sections, halfWidthMetres: half, pillars } of flyovers) {
      starts.push(triangles.length);
      const top = ({ roadMetres, undersideMetres }: CrossSection) => roadMetres + (roadMetres - undersideMetres > wallMetres ? wallMetres : 0);
      addStrip(sections, ({ roadMetres }) => [half, roadMetres], ({ roadMetres }) => [-half, roadMetres], road);
      addStrip(sections, ({ undersideMetres }) => [half, undersideMetres], ({ undersideMetres }) => [-half, undersideMetres], concrete);
      for (const side of [half, -half]) addStrip(sections, ({ undersideMetres }) => [side, undersideMetres], (section) => [side, top(section)], concrete);
      for (let pillar = 0; pillar < pillars.length; pillar += 3) {
        const [x, z] = [pillars[pillar], pillars[pillar + 1]];
        const nearest = sections.reduce((best, section) => (Math.hypot(section.middle.x - x, section.middle.z - z) < Math.hypot(best.middle.x - x, best.middle.z - z) ? section : best));
        const [reach, bottom] = [style.pillar.depthMetres / 2, groundHeightAt(x, z)];
        const first = places.length / 3;
        for (const [east, south] of [[reach, reach], [-reach, reach], [-reach, -reach], [reach, -reach]]) {
          places.push(x + east, bottom, z + south, x + east, nearest.undersideMetres, z + south);
          colours.push(...concrete, ...concrete);
        }
        for (let side = 0; side < 4; side++) {
          const [here, next] = [first + side * 2, first + ((side + 1) % 4) * 2];
          triangles.push(here, next, here + 1, next, next + 1, here + 1);
        }
      }
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
    shape.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(colours), 4, true));
    const index = new THREE.Uint32BufferAttribute(triangles, 1);
    shape.setIndex(index);
    this.mesh = new THREE.Mesh(shape, farMaterial);
    this.mesh.frustumCulled = false;
    this.parts = new PartsByChunk(index);
    starts.forEach((from, number) => this.parts.add(String(number), from, starts[number + 1] ?? triangles.length));
  }

  show(number: number, isShown: boolean): void {
    this.parts.hide(String(number), !isShown);
  }
}
