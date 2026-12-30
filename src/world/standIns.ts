// Stand-ins for things far away ("impostors"): instead of the real shape, a flat card with a picture of it.
// The pictures are taken once, when the page opens: every model from several sides, all on one sheet. A card turns to
// face the camera and shows the side the camera would see. A second sheet says which way each dot faces, so a card is
// lit like the real thing, at any hour. All cards of a family are one instruction to the graphics card.
// Numbers: data/config/street-styles.json → standIns.

import * as THREE from 'three';
import { streetStyles, surfaces } from '../config/worldConfig';
import { surfacesAreRich } from './surfaces';

const { sides, emptyEdgeShare, maskBelow, shadeTestPastEdgeMetres, trees: treeRules } = streetStyles.standIns;

/** One shape of a model, with what it takes to photograph it. */
export interface ModelPart {
  geometry: THREE.BufferGeometry;
  /** For a shape without colours of its own. */
  colour?: THREE.Color;
  /** Leaves: a picture with holes. */
  mask?: THREE.Texture;
  /** Takes the colour of each single vehicle or tree. */
  isTinted: boolean;
}

/** One card: which model, where, and how big compared with the model as it was made. */
export interface StandIn {
  model: number;
  x: number;
  y: number;
  z: number;
  /** The turn about the upright axis that the real thing has, in radians. */
  turnRadians: number;
  scale: number;
  /** Stretched upwards by this on top of that; left out = 1. */
  heightTimes?: number;
  tint: THREE.Color;
}

export const NUMBERS_PER_CARD = 11;

/** Where the camera is, seen from the card; the sun's shadow camera looks along one direction instead. */
const cardCorner = /* glsl */ `
  attribute vec4 cardSpot;
  attribute vec4 cardShape;
  attribute vec3 cardTint;
  varying vec2 vCard;
  flat varying vec4 vCardSide;
  flat varying vec3 vCardTint;
`;
const cardWork = /* glsl */ `
  vec3 toEye = projectionMatrix[2].w == 0.0
    ? vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z)
    : -(transpose(mat3(viewMatrix)) * viewMatrix[3].xyz) - cardSpot.xyz;
  vec2 facing = normalize(toEye.xz + vec2(0.0001, 0.0));
  float turnCos = cos(cardSpot.w);
  float turnSin = sin(cardSpot.w);
  // The same direction on the model as it was made. Its left side is its right side mirrored.
  float around = atan(turnSin * facing.x + turnCos * facing.y, turnCos * facing.x - turnSin * facing.y) / PI;
  vCard = vec2(position.x * (around < 0.0 ? -1.0 : 1.0), position.y);
  vCardSide = vec4(min(floor(abs(around) * ${sides}.0), ${sides - 1}.0), cardShape.z, turnCos, turnSin);
  vCardTint = around < 0.0 ? -cardTint - 1.0 : cardTint;
  transformed = cardSpot.xyz + vec3(facing.y * position.x * cardShape.x, position.y * cardShape.y, -facing.x * position.x * cardShape.x);
`;
const cardDot = (models: number) => /* glsl */ `
  uniform sampler2D cardColours;
  uniform sampler2D cardFacings;
  varying vec2 vCard;
  flat varying vec4 vCardSide;
  flat varying vec3 vCardTint;
  vec2 cardPlace() {
    vec2 within = vec2(vCard.x * 0.5 + 0.5, vCard.y) * ${(1 - 2 * emptyEdgeShare).toFixed(4)} + ${emptyEdgeShare.toFixed(4)};
    return (vCardSide.xy + within) / vec2(${sides}.0, ${models}.0);
  }
`;

/** Photographs models, and draws as many cards of them as asked. */
export class StandIns {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  /** Half the width and the height of each model, as made: the size of its card. */
  private readonly sizes: { halfWidth: number; height: number }[];
  private numbers = new THREE.InstancedInterleavedBuffer(new Float32Array(0), NUMBERS_PER_CARD);

  constructor(renderer: THREE.WebGLRenderer, models: ModelPart[][], [pixelsWide, pixelsHigh]: [number, number], surfaceKind: string) {
    this.sizes = models.map((parts) => sizeOf(parts));
    const sheet = photograph(renderer, models, this.sizes, pixelsWide, pixelsHigh);

    const corners = new THREE.InstancedBufferGeometry();
    corners.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    corners.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    corners.setIndex([0, 1, 2, 0, 2, 3]);
    corners.instanceCount = 0;

    const pictures = { cardColours: { value: sheet.textures[0] }, cardFacings: { value: sheet.textures[1] } };
    const material = surfacesAreRich ? new THREE.MeshStandardMaterial({ roughness: surfaces.kinds[surfaceKind].roughness }) : new THREE.MeshLambertMaterial();
    // The side that looks at the sun throws the shadow; three would take the back, which a card does not have.
    material.shadowSide = THREE.FrontSide;
    const towardsSun = renderer.capabilities.reversedDepthBuffer ? '1.0' : '-1.0';
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, pictures);
      addCards(shader);
      // In the shade or not is asked once for the whole card, a little towards the sun: at the card itself its own shadow would lie on it.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <shadowmap_vertex>',
        /* glsl */ `
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          vec3 sunwards = normalize(vec3(directionalShadowMatrix[0][0].z, directionalShadowMatrix[0][1].z, directionalShadowMatrix[0][2].z)) * ${towardsSun};
          worldPosition = vec4(cardSpot.xyz + vec3(0.0, cardShape.y * 0.5, 0.0) + sunwards * (cardShape.x + ${shadeTestPastEdgeMetres.toFixed(3)}), 1.0);
        #endif
        #include <shadowmap_vertex>`,
      );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${cardDot(models.length)}`)
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec4 cardPicture = texture2D(cardColours, cardPlace());
          if (cardPicture.a < ${maskBelow.toFixed(3)}) discard;
          vec4 cardFacing = texture2D(cardFacings, cardPlace()) / cardPicture.a;
          // Stored as square roots, which keeps dark colours apart.
          vec3 cardColour = cardPicture.rgb / cardPicture.a;
          bool isMirrored = vCardTint.r < 0.0;
          diffuseColor.rgb *= cardColour * cardColour * mix(vec3(1.0), isMirrored ? -vCardTint - 1.0 : vCardTint, clamp(cardFacing.a, 0.0, 1.0));`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          vec3 modelFacing = cardFacing.xyz * 2.0 - 1.0;
          if (isMirrored) modelFacing.z = -modelFacing.z;
          vec3 worldFacing = vec3(vCardSide.z * modelFacing.x + vCardSide.w * modelFacing.z, modelFacing.y, vCardSide.z * modelFacing.z - vCardSide.w * modelFacing.x);
          normal = normalize((viewMatrix * vec4(worldFacing, 0.0)).xyz);`,
        );
    };
    // One program per number of models: the number is written into the shader.
    material.customProgramCacheKey = () => `stand-ins ${models.length}`;

    this.mesh = new THREE.Mesh(corners, material);
    // The cards stand all over the map, not where this mesh is.
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    const shadowMaterial = new THREE.MeshDepthMaterial();
    shadowMaterial.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, pictures);
      addCards(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${cardDot(models.length)}`)
        .replace('#include <map_fragment>', `if (texture2D(cardColours, cardPlace()).a < ${maskBelow.toFixed(3)}) discard;`);
    };
    shadowMaterial.customProgramCacheKey = () => `stand-in shadows ${models.length}`;
    this.mesh.customDepthMaterial = shadowMaterial;
  }

  /** Cards that stay where they are, as a mesh of their own with the same pictures. `numbers`: NUMBERS_PER_CARD for each, all zero = no card. */
  fixed(cards: StandIn[]): { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; numbers: THREE.InstancedInterleavedBuffer } {
    const { index, attributes } = this.mesh.geometry;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(index);
    geometry.setAttribute('position', attributes.position);
    geometry.setAttribute('normal', attributes.normal);
    const numbers = new THREE.InstancedInterleavedBuffer(new Float32Array(cards.length * NUMBERS_PER_CARD), NUMBERS_PER_CARD);
    this.write(cards, geometry, numbers);
    geometry.instanceCount = cards.length;
    const around = new THREE.Box3().setFromPoints(cards.map(({ x, y, z }) => new THREE.Vector3(x, y, z)));
    geometry.boundingSphere = around.getBoundingSphere(new THREE.Sphere());
    geometry.boundingSphere.radius += Math.max(...cards.map(({ model, scale }) => this.sizes[model].height * scale));
    return { mesh: new THREE.Mesh(geometry, this.mesh.material), numbers };
  }

  private write(cards: StandIn[], geometry: THREE.InstancedBufferGeometry, numbers: THREE.InstancedInterleavedBuffer): void {
    if (!geometry.attributes.cardSpot || (geometry.attributes.cardSpot as THREE.InterleavedBufferAttribute).data !== numbers) {
      geometry.setAttribute('cardSpot', new THREE.InterleavedBufferAttribute(numbers, 4, 0));
      geometry.setAttribute('cardShape', new THREE.InterleavedBufferAttribute(numbers, 4, 4));
      geometry.setAttribute('cardTint', new THREE.InterleavedBufferAttribute(numbers, 3, 8));
    }
    cards.forEach(({ model, x, y, z, turnRadians, scale, heightTimes = 1, tint }, index) => {
      const { halfWidth, height } = this.sizes[model];
      numbers.array.set([x, y, z, turnRadians, halfWidth * scale, height * scale * heightTimes, model, 0, tint.r, tint.g, tint.b], index * NUMBERS_PER_CARD);
    });
    numbers.needsUpdate = true;
  }

  /** From now on these cards are drawn, and no others. */
  show(cards: StandIn[]): void {
    const { geometry } = this.mesh;
    if (cards.length * NUMBERS_PER_CARD > this.numbers.array.length) {
      // A little to spare, or every few steps would need a bigger list.
      this.numbers = new THREE.InstancedInterleavedBuffer(new Float32Array(Math.ceil(cards.length * 1.3) * NUMBERS_PER_CARD), NUMBERS_PER_CARD);
      geometry.dispose();
    }
    this.write(cards, geometry, this.numbers);
    geometry.instanceCount = cards.length;
    this.mesh.visible = cards.length > 0;
  }
}

function addCards(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${cardCorner}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${cardWork}`);
}

function sizeOf(parts: ModelPart[]): { halfWidth: number; height: number } {
  let halfWidth = 0;
  let height = 0;
  for (const { geometry } of parts) {
    const corners = geometry.getAttribute('position');
    for (let corner = 0; corner < corners.count; corner++) {
      halfWidth = Math.max(halfWidth, Math.hypot(corners.getX(corner), corners.getZ(corner)));
      height = Math.max(height, corners.getY(corner));
    }
  }
  return { halfWidth, height };
}

/** One sheet with a row for each model and a column for each side it is seen from. */
function photograph(renderer: THREE.WebGLRenderer, models: ModelPart[][], sizes: { halfWidth: number; height: number }[], pixelsWide: number, pixelsHigh: number): THREE.WebGLRenderTarget {
  const [sheetWidth, sheetHeight] = [pixelsWide * sides, pixelsHigh * models.length];
  // Smooth edges take several times the memory of the pictures themselves, so they are drawn on a sheet that is thrown away.
  const draft = new THREE.WebGLRenderTarget(sheetWidth, sheetHeight, { count: 2, samples: 4 });
  const sheet = new THREE.WebGLRenderTarget(sheetWidth, sheetHeight, {
    count: 2,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const materials: THREE.Material[] = [];
  const studio = new THREE.Scene();
  const filled = 1 - 2 * emptyEdgeShare;
  models.forEach((parts, model) => {
    const { halfWidth, height } = sizes[model];
    for (const { geometry, colour, mask, isTinted } of parts) {
      const material = photoMaterial(colour, mask, isTinted);
      materials.push(material);
      for (let side = 0; side < sides; side++) {
        const around = ((side + 0.5) / sides) * Math.PI;
        const [eyeX, eyeZ] = [Math.cos(around), Math.sin(around)];
        const across = filled / 2 / halfWidth;
        const up = filled / height;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.matrixAutoUpdate = false;
        // Turned so that this side looks at the camera, and shrunk into its place on the sheet.
        mesh.matrix.set(eyeZ * across, 0, -eyeX * across, side + 0.5, 0, up, 0, model + emptyEdgeShare, (eyeX * 0.5) / halfWidth, 0, (eyeZ * 0.5) / halfWidth, 0, 0, 0, 0, 1);
        mesh.frustumCulled = false;
        studio.add(mesh);
      }
    }
  });
  const studioCamera = new THREE.OrthographicCamera(0, sides, models.length, 0, 0, 2);
  studioCamera.position.z = 1;

  const colourBefore = renderer.getClearColor(new THREE.Color());
  const alphaBefore = renderer.getClearAlpha();
  const targetBefore = renderer.getRenderTarget();
  renderer.setRenderTarget(draft);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(studio, studioCamera);
  renderer.setRenderTarget(targetBefore);
  renderer.setClearColor(colourBefore, alphaBefore);
  renderer.initRenderTarget(sheet);
  draft.textures.forEach((picture, index) => renderer.copyTextureToTexture(picture, sheet.textures[index]));
  draft.dispose();
  for (const material of materials) material.dispose();
  return sheet;
}

/** Writes a model's plain colour, unlit, on the first sheet and which way it faces on the second. */
function photoMaterial(colour: THREE.Color | undefined, mask: THREE.Texture | undefined, isTinted: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    vertexColors: !colour,
    defines: { ...(mask && { HAS_MASK: '' }) },
    uniforms: { plainColour: { value: colour ?? new THREE.Color(1, 1, 1) }, mask: { value: mask ?? null } },
    vertexShader: /* glsl */ `
      out vec3 vColour;
      out vec3 vFacing;
      out vec2 vSpot;
      out vec3 vFromCrown;
      uniform vec3 plainColour;
      void main() {
        vColour = plainColour;
        #ifdef USE_COLOR
          vColour *= color;
        #endif
        vFacing = normal;
        vSpot = uv;
        vFromCrown = position - vec3(0.0, ${treeRules.crownMiddleShareOfHeight.toFixed(3)}, 0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      in vec3 vColour;
      in vec3 vFacing;
      in vec2 vSpot;
      in vec3 vFromCrown;
      uniform sampler2D mask;
      layout(location = 0) out vec4 colourSheet;
      layout(location = 1) out vec4 facingSheet;
      void main() {
        vec3 colour = vColour;
        #ifdef HAS_MASK
          vec4 leaf = texture(mask, vSpot);
          if (leaf.a < ${streetStyles.trees.grown.maskBelow.toFixed(3)}) discard;
          colour *= leaf.rgb;
        #endif
        vec3 facing = normalize(vFacing) * (gl_FrontFacing ? 1.0 : -1.0);
        #ifdef HAS_MASK
          // Lit leaf by leaf, half of a small picture would be black; as a ball, the crown has a sunny and a shady side.
          facing = normalize(facing * ${treeRules.singleLeafLightShare.toFixed(3)} + normalize(vFromCrown));
        #endif
        colourSheet = vec4(sqrt(colour), 1.0);
        facingSheet = vec4(facing * 0.5 + 0.5, ${isTinted ? '1.0' : '0.0'});
      }`,
  });
}
