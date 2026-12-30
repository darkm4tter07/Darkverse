// Wear pictures for roads and open ground: grain, stains, cracks, repair patches,
// slab joints. Drawn in code from data/config/street-styles.json → roadSurface, the
// same way house fronts are (facadeTextures.ts), so no outside images are needed.
//
// The pictures are greys over white on purpose: the material multiplies them by the
// road's own colour, so white means "show the road colour here".

import * as THREE from 'three';
import { colourHex, palettes, streetStyles } from '../config/worldConfig';
import type { SurfaceKind, SurfaceWear } from '../schema/configSchemas';
import { SeededRandom } from './seededRandom';
import { surfaceMaterial, type SurfaceMaterial } from './surfaces';

const { tileMetres, texturePixels, wear: wearBySurface } = streetStyles.roadSurface;
const pixelsPerMetre = texturePixels / tileMetres;

type Draw = (context: CanvasRenderingContext2D) => void;

/**
 * Draws something that may hang over the edge of the picture, and draws it again on the
 * opposite edges. Without this the picture would show a seam every time it repeats.
 */
function drawWrapped(context: CanvasRenderingContext2D, draw: Draw): void {
  for (const shiftX of [-texturePixels, 0, texturePixels]) {
    for (const shiftY of [-texturePixels, 0, texturePixels]) {
      context.save();
      context.translate(shiftX, shiftY);
      draw(context);
      context.restore();
    }
  }
}

function softBlobs(context: CanvasRenderingContext2D, random: SeededRandom, blobs: SurfaceWear['stains']): void {
  const colour = colourHex(blobs.colour);
  for (let blob = 0; blob < blobs.count; blob++) {
    const centreX = random.next() * texturePixels;
    const centreY = random.next() * texturePixels;
    const radius = random.between(blobs.radiusMetres.min, blobs.radiusMetres.max) * pixelsPerMetre;
    // Stains are rarely round: squash each one a little, in a random direction.
    const squash = random.between(0.45, 1);
    const turn = random.between(0, Math.PI);
    const strength = blobs.strength * random.between(0.5, 1);
    drawWrapped(context, (wrapped) => {
      wrapped.translate(centreX, centreY);
      wrapped.rotate(turn);
      wrapped.scale(1, squash);
      const fade = wrapped.createRadialGradient(0, 0, 0, 0, 0, radius);
      fade.addColorStop(0, colour);
      // The same colour with two more hex digits: fully see-through.
      fade.addColorStop(1, `${colour}00`);
      wrapped.globalAlpha = strength;
      wrapped.fillStyle = fade;
      wrapped.fillRect(-radius, -radius, radius * 2, radius * 2);
    });
  }
}

function drawWear(context: CanvasRenderingContext2D, surface: SurfaceKind, wear: SurfaceWear): void {
  // Seeded so a road looks the same every time the game loads.
  const random = new SeededRandom(`road-wear:${surface}`);
  const shade = (darkness: number) => `rgba(0, 0, 0, ${darkness})`;
  const base = Math.round(wear.baseBrightness * 255);
  context.fillStyle = `rgb(${base}, ${base}, ${base})`;
  context.fillRect(0, 0, texturePixels, texturePixels);

  softBlobs(context, random, wear.dustDrifts);
  softBlobs(context, random, wear.stains);

  for (let patch = 0; patch < wear.repairPatches.count; patch++) {
    const centreX = random.next() * texturePixels;
    const centreY = random.next() * texturePixels;
    const length = random.between(wear.repairPatches.sizeMetres.min, wear.repairPatches.sizeMetres.max) * pixelsPerMetre;
    const width = random.between(wear.repairPatches.sizeMetres.min, wear.repairPatches.sizeMetres.max) * pixelsPerMetre * 0.6;
    // Trenches are dug along or across the road, never quite straight.
    const turn = (random.next() < 0.5 ? 0 : Math.PI / 2) + random.between(-0.12, 0.12);
    const darkness = wear.repairPatches.darkness * random.between(0.6, 1);
    drawWrapped(context, (wrapped) => {
      wrapped.translate(centreX, centreY);
      wrapped.rotate(turn);
      wrapped.fillStyle = shade(darkness);
      wrapped.fillRect(-length / 2, -width / 2, length, width);
      // A thin darker outline: the cut edge of the old road.
      wrapped.strokeStyle = shade(darkness * 0.8);
      wrapped.lineWidth = 1;
      wrapped.strokeRect(-length / 2, -width / 2, length, width);
    });
  }

  if (wear.slabJoints) {
    const jointCount = Math.max(1, Math.round(tileMetres / wear.slabJoints.everyMetres));
    const jointPixels = Math.max(1, wear.slabJoints.widthMetres * pixelsPerMetre);
    context.fillStyle = shade(wear.slabJoints.darkness);
    // Up the picture is along the road, so these lines run across it.
    for (let joint = 0; joint < jointCount; joint++) context.fillRect(0, (joint / jointCount) * texturePixels, texturePixels, jointPixels);
    // Paving blocks have joints both ways; poured road slabs (several metres long) only across.
    if (wear.slabJoints.everyMetres < 1) {
      for (let joint = 0; joint < jointCount; joint++) context.fillRect((joint / jointCount) * texturePixels, 0, jointPixels, texturePixels);
    }
  }

  for (let crack = 0; crack < wear.cracks.count; crack++) {
    const startX = random.next() * texturePixels;
    const startY = random.next() * texturePixels;
    const length = random.between(wear.cracks.lengthMetres.min, wear.cracks.lengthMetres.max) * pixelsPerMetre;
    // A crack wanders: many short steps, each turning a little from the last.
    const stepPixels = 0.12 * pixelsPerMetre;
    let heading = random.between(0, Math.PI * 2);
    const path: Array<[number, number]> = [[startX, startY]];
    for (let walked = 0; walked < length; walked += stepPixels) {
      heading += random.between(-0.55, 0.55);
      const [lastX, lastY] = path[path.length - 1];
      path.push([lastX + Math.cos(heading) * stepPixels, lastY + Math.sin(heading) * stepPixels]);
    }
    const darkness = wear.cracks.darkness * random.between(0.6, 1);
    drawWrapped(context, (wrapped) => {
      wrapped.strokeStyle = shade(darkness);
      wrapped.lineWidth = Math.max(1, wear.cracks.widthMetres * pixelsPerMetre);
      wrapped.lineJoin = 'round';
      wrapped.beginPath();
      path.forEach(([x, y], index) => (index === 0 ? wrapped.moveTo(x, y) : wrapped.lineTo(x, y)));
      wrapped.stroke();
    });
  }

  const grainCount = Math.round(wear.grain.perSquareMetre * tileMetres * tileMetres);
  for (let speck = 0; speck < grainCount; speck++) {
    const size = Math.max(1, random.between(wear.grain.sizeMetres.min, wear.grain.sizeMetres.max) * pixelsPerMetre);
    const isLight = random.next() < 0.5;
    context.fillStyle = isLight ? `rgba(255, 255, 255, ${wear.grain.strength})` : shade(wear.grain.strength);
    context.fillRect(random.next() * texturePixels, random.next() * texturePixels, size, size);
  }

  if (wear.centreLine) {
    const { dashMetres, gapMetres, widthMetres, colour, opacity } = wear.centreLine;
    const dashCount = Math.max(1, Math.round(tileMetres / (dashMetres + gapMetres)));
    const dashPixels = (texturePixels / dashCount) * (dashMetres / (dashMetres + gapMetres));
    const linePixels = widthMetres * pixelsPerMetre;
    context.fillStyle = colourHex(colour);
    for (let dash = 0; dash < dashCount; dash++) {
      // Each dash fades by a different amount; road paint never wears evenly.
      context.globalAlpha = opacity * random.between(0.4, 1);
      const top = (dash / dashCount) * texturePixels;
      // The road's middle is the picture's left edge (see RoadSurfaceBuilder), so half the line goes on each side.
      context.fillRect(0, top, linePixels / 2, dashPixels);
      context.fillRect(texturePixels - linePixels / 2, top, linePixels / 2, dashPixels);
    }
    context.globalAlpha = 1;
  }
}

function repeatingTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // Surface UVs are in metres, so this makes the picture cover tileMetres each way.
  texture.repeat.set(1 / tileMetres, 1 / tileMetres);
  // Roads are mostly seen at a low angle, where this keeps far-off cracks from smearing.
  texture.anisotropy = 8;
  return texture;
}

/** What a road or the ground is made of: whatever its colour is made of. */
const kindOfSurface = (surface: SurfaceKind): string => palettes.colours[surface === 'ground' ? streetStyles.groundColour : streetStyles.roadColours[surface]].surface ?? 'dirt';

/**
 * The material for one kind of surface. Roads pass `vertexColors` (each road piece carries
 * its own colour); the ground passes a plain `color`. `isLand`: that is laid over the colour of what grows there.
 */
export function createSurfaceMaterial(surface: SurfaceKind, colouring: { vertexColors: true } | { color: THREE.Color }, isLand = false): SurfaceMaterial {
  const wear = wearBySurface[surface];
  const canvas = document.createElement('canvas');
  canvas.width = texturePixels;
  canvas.height = texturePixels;
  drawWear(canvas.getContext('2d')!, surface, wear);

  const material = surfaceMaterial(kindOfSurface(surface), { ...colouring, map: repeatingTexture(canvas, THREE.SRGBColorSpace) }, { isGround: true, isLand });
  if (wear.bumpScale > 0) {
    // The same picture read as heights (dark = lower), so cracks and joints catch the sun.
    // Height data must not be colour-corrected, hence its own texture with no colour space.
    material.bumpMap = repeatingTexture(canvas, THREE.NoColorSpace);
    material.bumpScale = wear.bumpScale;
  }
  return material;
}
