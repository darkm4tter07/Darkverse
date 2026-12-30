// What everything in the world is made of. surfaceMaterial() gives a material that adds, on top of a thing's own
// colour: bumps that catch the light (normal map), dull and shiny patches (roughness), stains, rust and rain
// streaks, sunlight through thin things, depth in the ground, and wet streets with puddles.
// Which kind of surface is which comes from data/config/surfaces.json; which colour is which kind from palettes.json.
//
// No thing needs a picture laid on it for this: the pictures are laid on from three sides, by where a spot is in the
// world (or on the model, for things that move). On the Low graphics level only stains, grain and rust run (plainDotWork).

import * as THREE from 'three';
import { colourHex, palettes, streetStyles, surfaces } from '../config/worldConfig';
import { richSurfacesAtPageLoad } from '../game/graphicsPreferences';
import { waitForAtStartup } from '../game/startupWork';
import { coverNearMetres, coverPictures } from './groundCover';
import type { DrawnSurfaces, PictureOrder } from './surfacePictures';

export const surfacesAreRich = richSurfacesAtPageLoad;
const kindNames = Object.keys(surfaces.kinds);
export type SurfaceMaterial = THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;

/** The number a kind of surface goes by on the graphics card. 0 is kept for "whatever the material is". */
export function surfaceNumber(kindName: string): number {
  const index = kindNames.indexOf(kindName);
  if (index < 0) throw new Error(`"${kindName}" is not a kind of surface in data/config/surfaces.json`);
  return index + 1;
}

const numberByHex = new Map<number, number>();
for (const [colourName, { hex, surface }] of Object.entries(palettes.colours)) {
  if (!surface) continue;
  if (!kindNames.includes(surface)) throw new Error(`palettes.json → ${colourName} → surface: "${surface}" is not in surfaces.json`);
  const dots = new THREE.Color(hex).getHex();
  // Two names for one colour: the first that says what it is made of counts.
  if (!numberByHex.has(dots)) numberByHex.set(dots, surfaceNumber(surface));
}
/** What a palette colour is made of; 0 for a mixed colour or one that does not say. */
export const surfaceOfColour = (colour: THREE.Color): number => numberByHex.get(colour.getHex()) ?? 0;
export const surfaceOfColourName = (colourName: string): number => {
  const { surface } = palettes.colours[colourName] ?? {};
  return surface ? surfaceNumber(surface) : 0;
};

/** Gives every corner of a shape the same kind of surface. */
export function setSurface(geometry: THREE.BufferGeometry, kindNumber: number): void {
  geometry.setAttribute('surfaceKind', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(kindNumber), 1));
}

// ---- Numbers every material shares ----

const { relief, wet, glow } = surfaces;
const kinds = Object.values(surfaces.kinds);
/** One picture per kind of surface, as one stack the graphics card can pick from. Plain grey (flat, no stains) until they are drawn. */
function pictureStack(): THREE.DataArrayTexture {
  const { picturePixels } = surfaces;
  const stack = new THREE.DataArrayTexture(new Uint8Array(picturePixels * picturePixels * 4 * kinds.length).fill(128), picturePixels, picturePixels, kinds.length);
  stack.wrapS = stack.wrapT = THREE.RepeatWrapping;
  stack.minFilter = THREE.LinearMipmapLinearFilter;
  stack.magFilter = THREE.LinearFilter;
  stack.generateMipmaps = true;
  stack.anisotropy = 4;
  stack.needsUpdate = true;
  return stack;
}
const colourVector = (name: string) => new THREE.Color(colourHex(name));
const NO_KIND = new THREE.Vector4();
const WHITE = new THREE.Color(1, 1, 1);

// The map tools use some of this file too, without a browser.
const canDrawPictures = typeof Worker !== 'undefined';
const sharedNumbers = {
  surfacePictures: { value: canDrawPictures ? pictureStack() : null },
  // One entry per kind, after an empty one for number 0.
  kindShape: { value: [NO_KIND, ...kinds.map((kind) => new THREE.Vector4(kind.tileMetres, 0, kind.shadeVariation, kind.reliefMetres))] },
  kindShine: { value: [NO_KIND, ...kinds.map((kind) => new THREE.Vector4(kind.roughness, kind.roughnessVariation, kind.metalness, kind.mirror))] },
  kindLook: { value: [NO_KIND, ...kinds.map((kind) => new THREE.Vector4(kind.glowThrough, kind.rustShare, kind.grime, kind.soaksUpWater))] },
  kindGlow: { value: [WHITE, ...kinds.map((kind) => (kind.glowTint ? colourVector(kind.glowTint) : WHITE))] },
  rustColour: { value: colourVector(surfaces.rustColour) },
  puddleColour: { value: colourVector(wet.puddleColour) },
  wetness: { value: wet.dryWetness },
  puddleShare: { value: wet.dryPuddleShare },
  glowPush: { value: 0 },
  groundDepth: { value: true },
  seconds: { value: 0 },
};
if (canDrawPictures) {
  // Drawn beside the game while the title is up; the page would stand still for seconds otherwise.
  const painter = new Worker(new URL('./surfacePicturesWorker.ts', import.meta.url), { type: 'module' });
  waitForAtStartup(
    new Promise<void>((resolve) => {
      painter.onmessage = ({ data }: MessageEvent<DrawnSurfaces>) => {
        const stack = sharedNumbers.surfacePictures.value!;
        stack.image.data = data.numbers;
        stack.needsUpdate = true;
        data.steepest.forEach((steepest, index) => (sharedNumbers.kindShape.value[index + 1].y = steepest));
        painter.terminate();
        resolve();
      };
      painter.onerror = (problem) => {
        console.error('The surface pictures could not be drawn; surfaces stay plain', problem.message);
        resolve();
      };
    }),
  );
  painter.postMessage({ picturePixels: surfaces.picturePixels, kinds: surfaces.kinds } satisfies PictureOrder);
}
/** The pictures, for the camera's haze and clouds. */
export const surfacePictureStack = sharedNumbers.surfacePictures;
/** Plain soft clouds, for everything that is bigger than one picture. */
export const CLOUD_LAYER = surfaceNumber('air') - 1;

/** Rain soaks the streets in seconds; they dry over minutes. `rainShare` is 0 to 1. */
export function wetTheStreets(rainShare: number, secondsPassed: number, startNow = false): void {
  sharedNumbers.seconds.value = (sharedNumbers.seconds.value + secondsPassed) % 10000;
  const wanted = Math.min(1, rainShare * 2);
  const { value: now } = sharedNumbers.wetness;
  const step = secondsPassed / (wanted > now ? wet.soakSeconds : wet.drySeconds);
  const next = startNow ? wanted : now + THREE.MathUtils.clamp(wanted - now, -step, step);
  sharedNumbers.wetness.value = Math.max(wet.dryWetness, next);
  sharedNumbers.puddleShare.value = THREE.MathUtils.lerp(wet.dryPuddleShare, wet.rainPuddleShare, next);
}
/** Whether the ground looked at closely has real depth: costly where the road fills the picture. */
export function giveGroundDepth(isDeep: boolean): void {
  sharedNumbers.groundDepth.value = isDeep;
}
export const wetnessNow = () => sharedNumbers.wetness.value;

/** How far the shadow test for glowing things is moved, as a share of the shadow camera's depth. */
export function setShadowDepth(shadowCameraDepthMetres: number, isReversed: boolean): void {
  sharedNumbers.glowPush.value = ((isReversed ? -1 : 1) * glow.shadowPushMetres) / shadowCameraDepthMetres;
}

// ---- What is added to three's own shader ----

// The open ground has the colour of what grows there (groundCover.ts).
const coverNumbers = /* glsl */ `
  #ifdef SURFACE_LAND
    uniform sampler2D coverNear;
    uniform sampler2D coverFar;
    uniform vec4 coverFarBox;
    uniform vec2 coverCentre;
    vec3 coverAt(vec2 spot) {
      vec4 near = texture(coverNear, spot / ${coverNearMetres.toFixed(1)});
      vec2 off = abs(spot - coverCentre);
      near *= step(max(off.x, off.y), ${(coverNearMetres / 2).toFixed(1)} - ${(coverNearMetres / 32).toFixed(1)});
      return near.rgb + texture(coverFar, (spot - coverFarBox.xy) / coverFarBox.zw).rgb * (1.0 - near.a);
    }
  #endif
`;
const coverWork = /* glsl */ `
    #ifdef SURFACE_LAND
      // The squares' edges wander, or a wood would end in a straight line.
      vec3 cover = coverAt(vSpot.xz + (texture(surfacePictures, vec3(vSpot.xz * ${(1 / 47).toFixed(4)}, ${CLOUD_LAYER.toFixed(1)})).ba - 0.5) * ${streetStyles.land.coverEdgeWandersMetres.toFixed(1)});
      diffuseColor.rgb *= cover;
      if (cover.g > cover.r) kind = SURFACE_GRASS;
    #endif
`;
const cornerNumbers = /* glsl */ `
  attribute float surfaceKind;
  flat varying float vSurfaceKind;
  varying vec3 vSpot;
  varying vec3 vFace;
  #ifdef SURFACE_MOVES
    varying vec3 vTurnX;
    varying vec3 vTurnY;
    varying vec3 vTurnZ;
  #endif
`;
const cornerWork = /* glsl */ `
  vSurfaceKind = surfaceKind;
  #ifdef SURFACE_MOVES
    // Laid on the model as it was made, so the picture rides along with it.
    vSpot = position;
    vFace = normal;
    mat3 surfaceTurn = mat3(modelViewMatrix);
    #ifdef USE_SKINNING
      surfaceTurn = surfaceTurn * mat3(bindMatrixInverse * skinMatrix * bindMatrix);
    #endif
    #ifdef SURFACE_BENDS
      surfaceTurn = surfaceTurn * surfaceBend;
    #endif
    vTurnX = surfaceTurn[0];
    vTurnY = surfaceTurn[1];
    vTurnZ = surfaceTurn[2];
  #else
    vec4 surfaceSpot = vec4(transformed, 1.0);
    vec3 surfaceFace = objectNormal;
    #ifdef USE_INSTANCING
      surfaceSpot = instanceMatrix * surfaceSpot;
      mat3 placed = mat3(instanceMatrix);
      surfaceFace = placed * (surfaceFace / vec3(dot(placed[0], placed[0]), dot(placed[1], placed[1]), dot(placed[2], placed[2])));
    #endif
    vSpot = (modelMatrix * surfaceSpot).xyz;
    vFace = mat3(modelMatrix) * surfaceFace;
  #endif
`;
const dotNumbers = /* glsl */ `
  #define SURFACE_KINDS ${kindNames.length + 1}
  uniform highp sampler2DArray surfacePictures;
  uniform vec4 kindShape[SURFACE_KINDS];
  uniform vec4 kindShine[SURFACE_KINDS];
  uniform vec4 kindLook[SURFACE_KINDS];
  uniform vec3 kindGlow[SURFACE_KINDS];
  uniform vec3 rustColour;
  uniform vec3 puddleColour;
  uniform float wetness;
  uniform float puddleShare;
  uniform float glowPush;
  uniform float seconds;
  uniform bool groundDepth;
  flat varying float vSurfaceKind;
  varying vec3 vSpot;
  varying vec3 vFace;
  #ifdef SURFACE_MOVES
    varying vec3 vTurnX;
    varying vec3 vTurnY;
    varying vec3 vTurnZ;
  #endif
  ${coverNumbers}
  // Filled in below, used further down in three's own code.
  vec4 surfaceLook = vec4(0.0);
  vec3 surfaceLean = vec3(0.0);
  vec3 surfaceGlow = vec3(0.0);
  float surfaceShine = 1.0;
  float surfaceMirror = 0.0;
`;
const dotWork = /* glsl */ `
  {
    int kind = int(vSurfaceKind + 0.5);
    if (kind == 0) kind = SURFACE_KIND;
    ${coverWork}
    vec4 shape = kindShape[kind];
    vec4 shine = kindShine[kind];
    surfaceLook = kindLook[kind];
    surfaceGlow = kindGlow[kind];
    float layer = float(kind - 1);
    vec3 face = normalize(vFace);
    vec3 sides = pow(abs(face), vec3(4.0));
    sides /= sides.x + sides.y + sides.z;
    vec3 spot = vSpot / shape.x;
    vec2 flatSpot = spot.xz;
    // Water drifts.
    if (kind == SURFACE_WATER) flatSpot += vec2(0.021, 0.034) * seconds;
    vec2 flatRight = dFdx(flatSpot);
    vec2 flatUp = dFdy(flatSpot);
    #ifdef SURFACE_GROUND
      // Displacement: go down along the line of sight until it meets the picture's height.
      vec3 toEye = cameraPosition - vSpot;
      float eyeMetres = length(toEye);
      float reliefMetres = shape.w * (1.0 - smoothstep(${relief.reachMetres.toFixed(1)} * 0.5, ${relief.reachMetres.toFixed(1)}, eyeMetres)) * step(0.9, face.y);
      if (reliefMetres > 0.001 && groundDepth) {
        vec2 slide = -toEye.xz / max(toEye.y, eyeMetres * 0.22) * reliefMetres / shape.x / float(${relief.steps});
        float level = 1.0;
        float above = 0.0;
        for (int stepDown = 0; stepDown < ${relief.steps}; stepDown++) {
          float height = textureGrad(surfacePictures, vec3(flatSpot, layer), flatRight, flatUp).b;
          if (height >= level) {
            float under = height - level;
            flatSpot -= slide * under / max(under + above, 0.0001);
            break;
          }
          above = level - height;
          level -= 1.0 / float(${relief.steps});
          flatSpot += slide;
        }
      }
    #endif
    vec4 sideX = texture(surfacePictures, vec3(spot.zy, layer));
    vec4 top = textureGrad(surfacePictures, vec3(flatSpot, layer), flatRight, flatUp);
    vec4 sideZ = texture(surfacePictures, vec3(spot.xy, layer));
    vec4 picture = sideX * sides.x + top * sides.y + sideZ * sides.z;
    vec3 leanX = vec3(0.0, sideX.g - 0.5, sideX.r - 0.5);
    vec3 leanY = vec3(top.r - 0.5, 0.0, top.g - 0.5);
    vec3 leanZ = vec3(sideZ.r - 0.5, sideZ.g - 0.5, 0.0);
    surfaceLean = (leanX * sides.x + leanY * sides.y + leanZ * sides.z) * 2.0 * shape.y;

    // Glass painted on a house front (its shine picture says where) is glass, not wall.
    float isWall = 1.0;
    #ifdef USE_ROUGHNESSMAP
      isWall = smoothstep(0.15, 0.6, texelRoughness.g);
    #endif
    surfaceLean *= isWall;

    // The same picture seen much larger breaks up the repeat: stains the size of a wall.
    vec2 wideSpot = mix(vec2(vSpot.x + vSpot.z, vSpot.y), vSpot.xz, sides.y);
    vec4 wide = texture(surfacePictures, vec3(wideSpot * 0.11, ${CLOUD_LAYER.toFixed(1)}));
    diffuseColor.rgb *= 1.0 + isWall * shape.z * ((picture.a - 0.5) * 1.5 + (wide.a - 0.5) * 1.1);
    // Hollows see less sky.
    diffuseColor.rgb *= 1.0 - isWall * shape.z * 0.9 * (1.0 - smoothstep(0.0, 0.5, picture.b));

    roughnessFactor = mix(0.06, clamp(shine.x + (picture.a - 0.5) * 2.0 * shine.y, 0.04, 1.0), isWall);
    metalnessFactor = shine.z * isWall;
    surfaceShine = mix(kindShine[SURFACE_GLASS].w, shine.w, isWall);

    #ifndef SURFACE_MOVES
      if (surfaceLook.z > 0.0 && sides.y < 0.5) {
        float streak = texture(surfacePictures, vec3(vec2(wideSpot.x * 0.8, wideSpot.y * 0.05), ${CLOUD_LAYER.toFixed(1)})).a;
        diffuseColor.rgb *= 1.0 - isWall * surfaceLook.z * 0.55 * smoothstep(0.52, 0.8, streak);
      }
    #endif
    if (surfaceLook.y > 0.0) {
      float rusted = smoothstep(1.0 - surfaceLook.y, 1.0 - surfaceLook.y + 0.12, wide.b * 0.55 + picture.a * 0.45) * isWall;
      diffuseColor.rgb = mix(diffuseColor.rgb, rustColour * (0.55 + 0.9 * picture.b), rusted * 0.9);
      roughnessFactor = mix(roughnessFactor, 0.95, rusted);
      metalnessFactor *= 1.0 - rusted;
    }

    // Rain.
    #ifdef SURFACE_MOVES
      float open = 0.6;
    #else
      float open = mix(0.45, 1.0, smoothstep(0.2, 0.9, face.y));
    #endif
    float soaked = wetness * open;
    #ifdef SURFACE_GROUND
      float hollow = texture(surfacePictures, vec3(vSpot.xz * 0.045, ${CLOUD_LAYER.toFixed(1)})).b * 0.62 + texture(surfacePictures, vec3(vSpot.zx * 0.16, ${CLOUD_LAYER.toFixed(1)})).b * 0.38;
      hollow -= (picture.b - 0.5) * 0.05;
      // A sloping road drains.
      float edge = mix(0.86, 0.36, puddleShare);
      float isLevel = smoothstep(0.985, 0.999, face.y);
      // Grass drinks its puddles, and open water has none.
      float holdsPuddles = kind == SURFACE_WATER || kind == SURFACE_GRASS ? 0.0 : isLevel;
      holdsPuddles *= 1.0 - smoothstep(${wet.puddlesFadeMetres.min.toFixed(1)}, ${wet.puddlesFadeMetres.max.toFixed(1)}, distance(vSpot, cameraPosition));
      surfaceMirror = smoothstep(edge, edge + 0.018, hollow) * holdsPuddles;
      soaked = max(soaked, smoothstep(edge - 0.1, edge, hollow) * holdsPuddles * 0.85);
    #endif
    diffuseColor.rgb *= mix(1.0, ${wet.darkenTo.toFixed(3)}, soaked * surfaceLook.w);
    roughnessFactor = mix(roughnessFactor, min(roughnessFactor, ${wet.wetRoughness.toFixed(3)}), soaked);
    #ifdef SURFACE_GROUND
      diffuseColor.rgb = mix(diffuseColor.rgb, puddleColour, surfaceMirror * 0.8);
      roughnessFactor = mix(roughnessFactor, 0.05, surfaceMirror);
      surfaceLean *= 1.0 - surfaceMirror;
      // Wet tar mirrors a little everywhere; the camera reads how much from what would be the transparency.
      surfaceMirror = kind == SURFACE_WATER ? 0.8 : max(surfaceMirror, soaked * holdsPuddles * 0.22);
    #endif
  }
`;
const leanWork = /* glsl */ `
  {
    #ifdef SURFACE_MOVES
      vec3 lean = vTurnX * surfaceLean.x + vTurnY * surfaceLean.y + vTurnZ * surfaceLean.z;
    #else
      vec3 lean = mat3(viewMatrix) * surfaceLean;
    #endif
    normal = normalize(normal - (lean - dot(lean, normal) * normal));
  }
`;
const glowWork = /* glsl */ `
  reflectedLight.indirectSpecular *= surfaceShine;
  #if NUM_DIR_LIGHTS > 0
    if (surfaceLook.x > 0.0) {
      // Subsurface scattering, the short way: sunlight that went in at the back and comes out here.
      vec3 toSun = directionalLights[0].direction;
      float reached = 1.0;
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        vec4 sunwards = vDirectionalShadowCoord[0];
        sunwards.z -= glowPush;
        if (receiveShadow) reached = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, sunwards);
      #endif
      float through = pow(saturate(dot(normalize(vViewPosition), -normalize(toSun + normal * 0.3))), ${glow.sharpness.toFixed(1)}) * 1.4 + 0.55 * saturate(-dot(normal, toSun));
      reflectedLight.directDiffuse += directionalLights[0].color * reached * through * surfaceLook.x * ${glow.strength.toFixed(2)} * RECIPROCAL_PI * diffuseColor.rgb * surfaceGlow;
    }
  #endif
`;

// ---- The Low graphics level: only stains, grain and rust, laid on the plain colour with two looks at a picture ----

const plainCornerNumbers = /* glsl */ `
  attribute float surfaceKind;
  flat varying float vSurfaceKind;
  varying vec3 vSpot;
  varying vec3 vFace;
`;
const plainCornerWork = /* glsl */ `
  vSurfaceKind = surfaceKind;
  #ifdef SURFACE_MOVES
    vSpot = position;
    vFace = normal;
  #else
    vec4 surfaceSpot = vec4(transformed, 1.0);
    vec3 surfaceFace = objectNormal;
    #ifdef USE_INSTANCING
      surfaceSpot = instanceMatrix * surfaceSpot;
      surfaceFace = mat3(instanceMatrix) * surfaceFace;
    #endif
    vSpot = (modelMatrix * surfaceSpot).xyz;
    vFace = mat3(modelMatrix) * surfaceFace;
  #endif
`;
const plainDotNumbers = /* glsl */ `
  #define SURFACE_KINDS ${kindNames.length + 1}
  uniform highp sampler2DArray surfacePictures;
  uniform vec4 kindShape[SURFACE_KINDS];
  uniform vec4 kindLook[SURFACE_KINDS];
  uniform vec3 rustColour;
  flat varying float vSurfaceKind;
  varying vec3 vSpot;
  varying vec3 vFace;
  ${coverNumbers}
`;
const plainDotWork = /* glsl */ `
  {
    int kind = int(vSurfaceKind + 0.5);
    if (kind == 0) kind = SURFACE_KIND;
    ${coverWork}
    vec4 shape = kindShape[kind];
    // From the one side it faces most; the higher levels blend three.
    vec3 face = abs(vFace);
    bool isFlat = face.y > max(face.x, face.z);
    vec2 across = isFlat ? vSpot.xz : (face.x > face.z ? vSpot.zy : vSpot.xy);
    vec4 grain = texture(surfacePictures, vec3(across / shape.x, float(kind - 1)));
    vec4 wide = texture(surfacePictures, vec3(across / shape.x * 0.11, ${CLOUD_LAYER.toFixed(1)}));
    float light = 1.0 + shape.z * ((grain.a - 0.5) * 1.5 + (wide.a - 0.5) * 1.1);
    light *= 1.0 - shape.z * 0.9 * (1.0 - smoothstep(0.0, 0.5, grain.b));
    // Bumps, faked: the side of each that looks up and to the right is a little brighter.
    light += (grain.r + grain.g - 1.0) * ${relief.fakeOnLow.toFixed(3)};
    // Rain leaves the foot and the streaks of a wall darker.
    if (!isFlat && kindLook[kind].z > 0.0) light *= 1.0 - kindLook[kind].z * 0.45 * smoothstep(0.52, 0.8, wide.b);
    diffuseColor.rgb *= max(light, 0.0);
    float rustShare = kindLook[kind].y;
    if (rustShare > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, rustColour * (0.55 + 0.9 * grain.b), 0.9 * smoothstep(1.0 - rustShare, 1.12 - rustShare, wide.b * 0.55 + grain.a * 0.45));
  }
`;

const ownLightWork = /* glsl */ `
  #ifdef SURFACE_SHINES
    totalEmissiveRadiance *= diffuseColor.rgb;
  #endif
`;

interface SurfaceOptions {
  /** The thing moves: its pictures are laid on the model, not on the world. */
  moves?: boolean;
  /** Streets and open earth: they get depth close by, and puddles. */
  isGround?: boolean;
  /** The open ground of the whole city: its colour comes from what grows there. */
  isLand?: boolean;
  /** Its own light (emissive) has the colour of each corner: a lit room, not a white lamp. */
  shinesInItsColour?: boolean;
  /** A change of its own to three's shader, made before this one (peopleDrawing.ts); it has to set `mat3 surfaceBend`. */
  bends?: (shader: THREE.WebGLProgramParametersWithUniforms) => void;
}

/** A material for things made of `kindName`, except where their corners say another kind (surfaceKind). */
export function surfaceMaterial(kindName: string, parameters: THREE.MeshLambertMaterialParameters & { roughnessMap?: THREE.Texture }, options: SurfaceOptions = {}): SurfaceMaterial {
  const { moves = false, isGround = false, isLand = false, shinesInItsColour = false, bends } = options;
  if (!surfacesAreRich) {
    const { roughnessMap: _notOnLow, ...plainParameters } = parameters;
    // Pictures of how far things stand out come with the shine picture; plain colours do without both.
    if (parameters.roughnessMap) delete plainParameters.bumpMap;
    const plain = new THREE.MeshLambertMaterial(plainParameters);
    plain.defines = { SURFACE_KIND: surfaceNumber(kindName), SURFACE_GRASS: surfaceNumber('grass'), ...(isLand && { SURFACE_LAND: '' }), ...(moves && { SURFACE_MOVES: '' }), ...(shinesInItsColour && { SURFACE_SHINES: '' }) };
    plain.onBeforeCompile = (shader) => {
      bends?.(shader);
      Object.assign(shader.uniforms, sharedNumbers, isLand ? coverPictures : {});
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${plainCornerNumbers}`).replace('#include <project_vertex>', `#include <project_vertex>\n${plainCornerWork}`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${plainDotNumbers}`).replace('#include <color_fragment>', `#include <color_fragment>\n${plainDotWork}`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${ownLightWork}`);
    };
    plain.customProgramCacheKey = () => `plain-surface:${bends ? 'bends' : ''}`;
    return plain;
  }
  const material = new THREE.MeshStandardMaterial(parameters);
  material.defines = {
    ...material.defines,
    SURFACE_KIND: surfaceNumber(kindName),
    SURFACE_GLASS: surfaceNumber('glass'),
    SURFACE_WATER: surfaceNumber('water'),
    SURFACE_GRASS: surfaceNumber('grass'),
    ...(moves && { SURFACE_MOVES: '' }),
    ...(isGround && { SURFACE_GROUND: '' }),
    ...(isLand && { SURFACE_LAND: '' }),
    ...(shinesInItsColour && { SURFACE_SHINES: '' }),
    ...(bends && { SURFACE_BENDS: '' }),
  };
  material.onBeforeCompile = (shader) => {
    bends?.(shader);
    Object.assign(shader.uniforms, sharedNumbers, isLand ? coverPictures : {});
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${cornerNumbers}`).replace('#include <project_vertex>', `#include <project_vertex>\n${cornerWork}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${dotNumbers}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${dotWork}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${leanWork}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${ownLightWork}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${glowWork}`)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n#ifdef SURFACE_GROUND\n  gl_FragColor.a = 1.0 - surfaceMirror;\n#endif');
  };
  // Without this three would take two materials with different changes for the same.
  material.customProgramCacheKey = () => `surface:${bends ? 'bends' : ''}`;
  return material;
}

// ---- Telling the graphics card which corner is made of what ----

const oneColour = new THREE.Color();

/** For a shape whose corners carry colours: each corner is made of what its colour is made of (palettes.json). */
export function surfacesByColour<Geometry extends THREE.BufferGeometry>(geometry: Geometry): Geometry {
  const colours = geometry.getAttribute('color');
  if (!colours) return geometry;
  const numbers = new Float32Array(colours.count);
  let lastNumber = 0;
  for (let corner = 0; corner < colours.count; corner++) {
    const [red, green, blue] = [colours.getX(corner), colours.getY(corner), colours.getZ(corner)];
    // Corners of one piece follow each other, so most have the colour of the one before.
    if (corner === 0 || red !== oneColour.r || green !== oneColour.g || blue !== oneColour.b) lastNumber = surfaceOfColour(oneColour.setRGB(red, green, blue));
    numbers[corner] = lastNumber;
  }
  geometry.setAttribute('surfaceKind', new THREE.BufferAttribute(numbers, 1));
  return geometry;
}

/** The same for many copies of one shape, each with its own colour. The mesh gets a shape of its own that shares its corners with the original. */
export function instanceSurfacesByColour<InstancedMesh extends THREE.InstancedMesh>(mesh: InstancedMesh): InstancedMesh {
  if (!mesh.instanceColor) return mesh;
  const numbers = new Float32Array(mesh.count);
  for (let copy = 0; copy < mesh.count; copy++) {
    mesh.getColorAt(copy, oneColour);
    numbers[copy] = surfaceOfColour(oneColour);
  }
  mesh.geometry = shareCorners(mesh.geometry);
  mesh.geometry.setAttribute('surfaceKind', new THREE.InstancedBufferAttribute(numbers, 1));
  mesh.userData.hasOwnSurfaces = true;
  return mesh;
}

function shareCorners(original: THREE.BufferGeometry): THREE.BufferGeometry {
  const sharing = new THREE.BufferGeometry();
  sharing.setIndex(original.index);
  for (const [name, attribute] of Object.entries(original.attributes)) sharing.setAttribute(name, attribute);
  for (const { start, count, materialIndex } of original.groups) sharing.addGroup(start, count, materialIndex);
  sharing.boundingBox = original.boundingBox;
  sharing.boundingSphere = original.boundingSphere;
  return sharing;
}

/** Frees what instanceSurfacesByColour made. The shared corners are taken out first: freeing them would break every other mesh of that shape. */
export function freeInstanceSurfaces(mesh: THREE.InstancedMesh): void {
  if (!mesh.userData.hasOwnSurfaces) return;
  mesh.geometry.setIndex(null);
  for (const name of Object.keys(mesh.geometry.attributes)) if (name !== 'surfaceKind') mesh.geometry.deleteAttribute(name);
  mesh.geometry.dispose();
}
