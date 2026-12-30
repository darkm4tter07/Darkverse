// Trees near the player, with real branches: each one splits into smaller copies of itself, down to twigs with leaves.
// The leaves are flat cards with a leaf-shaped hole mask (alpha mask), so light and sky show between them.
// They were grown beforehand by tools/grow-trees.ts with ez-tree; the rest of the map's trees keep their simple shape
// (meshBuilders.ts). Numbers: data/config/street-styles.json → trees → grown.

import { gameFileAddress } from '../config/gameFiles';
import * as THREE from 'three';
import { colourHex, streetStyles } from '../config/worldConfig';
import { SeededRandom } from './seededRandom';
import { graphicsLevel } from '../game/graphicsPreferences';
import { waitForAtStartup } from '../game/startupWork';
import { StandIns, type ModelPart, type StandIn } from './standIns';
import { surfaceMaterial } from './surfaces';
import { loadModelFile } from './modelFiles';

const treeStyle = streetStyles.trees;
const rules = treeStyle.grown;
const TREES_FILE = 'models/trees.glb';

/** One tree of the map. */
export interface TreeSpot {
  x: number;
  y: number;
  z: number;
  heightMetres: number;
  colour: THREE.Color;
}

/** Draws leaves on a clear picture. White: the tree's own green is laid over it. */
function drawLeaves(paint: (context: CanvasRenderingContext2D, pixels: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = rules.leafPicturePixels;
  paint(canvas.getContext('2d')!, canvas.width);
  const picture = new THREE.CanvasTexture(canvas);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
  return picture;
}

function drawLeaf(context: CanvasRenderingContext2D, x: number, y: number, length: number, angle: number, lightness: number): void {
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.fillStyle = `hsl(75, 18%, ${lightness}%)`;
  context.beginPath();
  context.moveTo(0, 0);
  context.quadraticCurveTo(length * 0.45, -length * 0.24, length, 0);
  context.quadraticCurveTo(length * 0.45, length * 0.24, 0, 0);
  context.fill();
  // The rib down its middle.
  context.strokeStyle = 'rgba(255, 255, 220, 0.5)';
  context.lineWidth = Math.max(1, length * 0.03);
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(length * 0.9, 0);
  context.stroke();
  context.restore();
}

/** A twig with leaflets on both sides, as on a neem. */
const twigPicture = drawLeaves((context, pixels) => {
  const random = new SeededRandom('leaf-twig');
  context.strokeStyle = '#8a7a5a';
  context.lineWidth = pixels * 0.018;
  context.beginPath();
  context.moveTo(pixels / 2, pixels);
  context.lineTo(pixels / 2, pixels * 0.12);
  context.stroke();
  for (let pair = 0; pair < rules.leafletPairs; pair++) {
    const y = pixels * (0.94 - (pair / rules.leafletPairs) * 0.8);
    for (const side of [1, -1]) {
      const length = pixels * random.between(0.32, 0.46) * (1 - 0.35 * (pair / rules.leafletPairs));
      drawLeaf(context, pixels / 2, y, length, side === 1 ? random.between(-0.75, -0.2) : Math.PI + random.between(0.2, 0.75), random.between(68, 96));
    }
  }
  drawLeaf(context, pixels / 2, pixels * 0.18, pixels * 0.2, -Math.PI / 2, 92);
});

/** Leaves over each other with a few gaps: for the simple round trees far away, whose edge it makes ragged. */
export const foliagePicture = drawLeaves((context, pixels) => {
  const random = new SeededRandom('leaf-cover');
  for (let leaf = 0; leaf < rules.leavesInFarPicture; leaf++) {
    const [x, y, length, angle, lightness] = [random.next() * pixels, random.next() * pixels, pixels * random.between(0.09, 0.17), random.between(0, Math.PI * 2), random.between(55, 98)];
    // Drawn again past each edge, so the picture repeats without a seam.
    for (const right of [-pixels, 0, pixels]) for (const down of [-pixels, 0, pixels]) drawLeaf(context, x + right, y + down, length, angle, lightness);
  }
});

const woodMaterial = surfaceMaterial('bark', { color: new THREE.Color(colourHex(treeStyle.trunkColour)) });
const leafMaterial = surfaceMaterial('leaf', { map: twigPicture, alphaTest: rules.maskBelow, side: THREE.DoubleSide, vertexColors: true });
/** The green of a tree this tall. */
export const canopyColour = (heightMetres: number): THREE.Color => canopyColours[Math.floor(heightMetres * 10) % canopyColours.length];
const canopyColours = treeStyle.canopyColours.map((name) => new THREE.Color(colourHex(name)));

/** Where a tree stands decides which of the grown ones it is and how it is turned, so it is the same one on every visit. */
const luckOf = (tree: TreeSpot) => Math.abs(Math.round(tree.x * 13 + tree.z * 7));

/** The map's trees with branches and leaves: the nearest ones real, the others cards with a picture of the same tree. */
export class GrownTrees {
  readonly group = new THREE.Group();
  /** Wood and leaves of each different tree; empty until the file has arrived. */
  private meshes: THREE.InstancedMesh[][] = [];
  private farTrees: StandIns | null = null;
  private readonly areGrown: Promise<void>;

  constructor(renderer: THREE.WebGLRenderer, whenGrown: () => void) {
    // Nobody waits for it, and without it every tree just keeps its simple shape.
    const grown = this.load(renderer);
    this.areGrown = grown;
    waitForAtStartup(grown);
    grown.then(whenGrown, (error: unknown) => console.error(`${TREES_FILE} failed to load; trees stay simple`, error));
  }

  private async load(renderer: THREE.WebGLRenderer): Promise<void> {
    const { scene } = await loadModelFile(gameFileAddress(TREES_FILE));
    const shapeOf = (name: string) => (scene.getObjectByName(name) as THREE.Mesh | undefined)?.geometry;
    this.meshes = rules.trees.map((_, tree) => {
      const [wood, leaves] = [shapeOf(`tree-${tree}-wood`), shapeOf(`tree-${tree}-leaves`)];
      if (!wood || !leaves) throw new Error(`${TREES_FILE} has no tree ${tree}; run npm run trees:grow`);
      const pair = [new THREE.InstancedMesh(wood, woodMaterial, rules.drawnAtMost), new THREE.InstancedMesh(leaves, leafMaterial, rules.drawnAtMost)];
      for (const mesh of pair) {
        mesh.count = 0;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // Its copies move about the map with the player; three's own test only knows where they were at first.
        mesh.frustumCulled = false;
        this.group.add(mesh);
      }
      return pair;
    });
    const models = this.meshes.map(([wood, leaves]): ModelPart[] => [
      { geometry: wood.geometry, colour: new THREE.Color(colourHex(treeStyle.trunkColour)), isTinted: false },
      { geometry: leaves.geometry, mask: twigPicture, isTinted: true },
    ]);
    this.farTrees = new StandIns(renderer, models, streetStyles.standIns.trees.picturePixels, 'leaf');
    this.group.add(this.farTrees.mesh);
  }

  private cardOf(tree: TreeSpot): StandIn {
    return { model: luckOf(tree) % this.meshes.length, x: tree.x, y: tree.y - rules.sinkMetres, z: tree.z, turnRadians: luckOf(tree), scale: tree.heightMetres, tint: tree.colour };
  }

  /** Trees too far off to ever be more than cards, as one mesh; null without the file. */
  async farCards(trees: TreeSpot[]): Promise<ReturnType<StandIns['fixed']> | null> {
    await this.areGrown.catch(() => undefined);
    return this.farTrees && trees.length > 0 ? this.farTrees.fixed(trees.map((tree) => this.cardOf(tree))) : null;
  }

  /** Draws all these trees, and says so; false means they need their simple shapes: not grown yet, or seen from above. */
  update(from: THREE.Vector3, trees: TreeSpot[], isSeenFromAbove: boolean): boolean {
    this.group.visible = this.farTrees !== null && !isSeenFromAbove;
    if (!this.farTrees || isSeenFromAbove) return false;
    const distanceTo = (tree: TreeSpot) => Math.hypot(tree.x - from.x, tree.z - from.z);
    const nearest = trees
      .filter((tree) => distanceTo(tree) < rules.withinMetres)
      .sort((first, second) => distanceTo(first) - distanceTo(second))
      .slice(0, Math.min(rules.drawnAtMost, graphicsLevel().grownTreesAtMost));

    const counts = this.meshes.map(() => 0);
    const placement = new THREE.Matrix4();
    for (const tree of nearest) {
      const luck = luckOf(tree);
      const kind = luck % this.meshes.length;
      const place = counts[kind]++;
      placement.makeRotationY(luck).scale(new THREE.Vector3(1, 1, 1).multiplyScalar(tree.heightMetres)).setPosition(tree.x, tree.y - rules.sinkMetres, tree.z);
      const [wood, leaves] = this.meshes[kind];
      wood.setMatrixAt(place, placement);
      leaves.setMatrixAt(place, placement);
      leaves.setColorAt(place, tree.colour);
    }
    this.meshes.forEach(([wood, leaves], kind) => {
      for (const mesh of [wood, leaves]) {
        mesh.count = counts[kind];
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
      if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
    });

    const isReal = new Set(nearest);
    this.farTrees.show(
      trees
        .filter((tree) => !isReal.has(tree))
        .map((tree) => this.cardOf(tree)),
    );
    return true;
  }
}
