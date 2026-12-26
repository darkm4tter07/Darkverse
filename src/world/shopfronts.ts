// The shops on a road-facing wall. In opening hours most of them are a real recess in the
// wall: shelves at the back, a counter or crates of goods at the front. After closing time a
// shutter covers it. Every size, colour and name comes from data/config/building-styles.json → shopGroundFloor.

import * as THREE from 'three';
import { buildingStyles, colourHex } from '../config/worldConfig';
import { createShopTextures, shopfrontLayout } from './facadeTextures';
import { SeededRandom } from './seededRandom';
import type { ShopBays } from './shopBays';
import { addBlock, UNTINTED, type SurfaceCollector } from './surfaceCollector';
import { surfaceMaterial } from './surfaces';

const { floorHeightMetres, bayWidthMetres, shopGroundFloor } = buildingStyles;
const { signboard, inside, shops, openHours } = shopGroundFloor;

// Shutters and signboards keep their own paint; the corner colours only darken the inside of a shop.
const { picture, glow } = createShopTextures();
export const shopfrontMaterial = surfaceMaterial('smooth-paint', { vertexColors: true, map: picture, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0 });
/** The shutters of the shops that open. Not drawn at all while they are up. */
export const nightShutterMaterial = surfaceMaterial('smooth-paint', { vertexColors: true, map: picture });

/** Opens or closes the shops for the hour of the game clock; their lamps get stronger as it gets dark (`litShare` 0 by day, 1 at night). */
export function openShops(hourOfDay: number, litShare: number): void {
  const areOpen = hourOfDay >= openHours.from && hourOfDay < openHours.to;
  nightShutterMaterial.visible = !areOpen;
  shopfrontMaterial.emissiveIntensity = areOpen ? THREE.MathUtils.lerp(inside.glowByDay, inside.glowAtNight, litShare) : 0;
}

/** The colour of a surface that much darker than its picture. */
const darkenedBy = (darkness: number) => new THREE.Color().setScalar(1 - darkness);
const sideShade = darkenedBy(inside.sideDarkness);
const ceilingShade = darkenedBy(inside.ceilingDarkness);

/** The road-facing ground floor of a building with shops. `firstShop` is the first one's place in the list of shops. */
export function addShopFront(collectors: { shops: SurfaceCollector; shutters: SurfaceCollector; stock: SurfaceCollector }, { frame, stretch, isOpen }: ShopBays, buildingId: string, firstShop: number): void {
  const { opening, board } = shopfrontLayout();
  const { spotAt, outward, right } = frame;
  // Seeded by building, so the same stock lies there on every visit.
  const random = new SeededRandom(`shops:${buildingId}`);

  for (let bay = 0; bay < isOpen.length; bay++) {
    const shopIndex = (firstShop + bay) % shops.length;
    const shop = shops[shopIndex];
    const pictureLeft = shopIndex * bayWidthMetres;
    /** Metres from the left of this shop's own bay, as in the picture → metres along the real wall. */
    const alongAt = (inBay: number) => (bay * bayWidthMetres + inBay) * stretch;
    /** A flat piece facing the street, showing the same spot of the picture (`picturedHigher` = 1: the inside of the shop). */
    const addFront = (collector: SurfaceCollector, left: number, rightEnd: number, bottom: number, top: number, inMetres: number, picturedHigher: 0 | 1 = 0, colour = UNTINTED) => {
      const lift = picturedHigher * floorHeightMetres;
      const vBottom = picturedHigher ? bottom - opening.bottom + lift : bottom;
      const vTop = vBottom + top - bottom;
      collector.addPiece(
        [spotAt(alongAt(left), inMetres, bottom), spotAt(alongAt(rightEnd), inMetres, bottom), spotAt(alongAt(rightEnd), inMetres, top), spotAt(alongAt(left), inMetres, top)],
        outward,
        colour,
        [[pictureLeft + left, vBottom], [pictureLeft + rightEnd, vBottom], [pictureLeft + rightEnd, vTop], [pictureLeft + left, vTop]],
      );
    };

    // The board stands out from the wall: its face, and thin edges in the board's own colour.
    const standsOut = signboard.standsOutMetres;
    addFront(collectors.shops, board.left, board.right, board.bottom, board.top, -standsOut);
    const boardCorner: [number, number] = [pictureLeft + board.left + 0.03, board.bottom + 0.04];
    const boardColourOnly = [boardCorner, boardCorner, boardCorner, boardCorner];
    const [boardLeft, boardRight] = [alongAt(board.left), alongAt(board.right)];
    const below = new THREE.Vector3(0, -1, 0);
    collectors.shops.addPiece([spotAt(boardLeft, -standsOut, board.bottom), spotAt(boardRight, -standsOut, board.bottom), spotAt(boardRight, 0, board.bottom), spotAt(boardLeft, 0, board.bottom)], below, ceilingShade, boardColourOnly);
    for (const [along, facing] of [[boardLeft, right.clone().negate()], [boardRight, right]] as const) {
      collectors.shops.addPiece([spotAt(along, -standsOut, board.bottom), spotAt(along, 0, board.bottom), spotAt(along, 0, board.top), spotAt(along, -standsOut, board.top)], facing, sideShade, boardColourOnly);
    }

    if (!isOpen[bay]) {
      addFront(collectors.shops, 0, bayWidthMetres, 0, floorHeightMetres, 0);
      continue;
    }

    // The wall round the opening.
    addFront(collectors.shops, 0, opening.left, 0, floorHeightMetres, 0);
    addFront(collectors.shops, opening.right, bayWidthMetres, 0, floorHeightMetres, 0);
    addFront(collectors.shops, opening.left, opening.right, 0, opening.bottom, 0);
    addFront(collectors.shops, opening.left, opening.right, opening.top, floorHeightMetres, 0);
    addFront(collectors.shutters, opening.left, opening.right, opening.bottom, opening.top, 0.05);

    // The room behind it.
    addFront(collectors.shops, opening.left, opening.right, opening.bottom, opening.top, inside.depthMetres, 1);
    // Bare wall inside the shop, above its shelves: the plain colour for the sides, floor and ceiling.
    const bareWall: [number, number] = [pictureLeft + bayWidthMetres / 2, floorHeightMetres * 2 - 0.3];
    const bareWallOnly = [bareWall, bareWall, bareWall, bareWall];
    const [left, rightEnd] = [alongAt(opening.left), alongAt(opening.right)];
    const depth = inside.depthMetres;
    // The side walls carry shelves too: a stretch of the back wall's picture, as wide as the shop is deep.
    const shelvesTop = floorHeightMetres + opening.top - opening.bottom;
    const [shelvesLeft, shelvesRight] = [pictureLeft + opening.left, pictureLeft + opening.left + depth];
    const sideShelves: Array<[number, number]> = [[shelvesLeft, floorHeightMetres], [shelvesRight, floorHeightMetres], [shelvesRight, shelvesTop], [shelvesLeft, shelvesTop]];
    for (const [along, facing] of [[left, right], [rightEnd, right.clone().negate()]] as const) {
      collectors.shops.addPiece([spotAt(along, 0, opening.bottom), spotAt(along, depth, opening.bottom), spotAt(along, depth, opening.top), spotAt(along, 0, opening.top)], facing, sideShade, sideShelves);
    }
    for (const [level, facing, shadeOfIt] of [[opening.bottom, new THREE.Vector3(0, 1, 0), sideShade], [opening.top, below, ceilingShade]] as const) {
      collectors.shops.addPiece([spotAt(left, 0, level), spotAt(rightEnd, 0, level), spotAt(rightEnd, depth, level), spotAt(left, depth, level)], facing, shadeOfIt, bareWallOnly);
    }

    if (shop.front === 'counter') {
      const { widthShare, heightMetres, depthMetres, backFromFrontMetres, colour } = inside.counter;
      const counterRight = left + (rightEnd - left) * widthShare;
      const place = { along: [left, counterRight] as [number, number], inward: [backFromFrontMetres, backFromFrontMetres + depthMetres] as [number, number] };
      addBlock(collectors.stock, frame, { ...place, up: [opening.bottom, opening.bottom + heightMetres] }, new THREE.Color(colourHex(colour)));
    } else {
      const { count, heightMetres, depthMetres, colour } = inside.crates;
      const crateWidth = (rightEnd - left) / count;
      for (let crate = 0; crate < count; crate++) {
        const crateLeft = left + crate * crateWidth;
        const top = opening.bottom + random.between(heightMetres.min, heightMetres.max);
        addBlock(collectors.stock, frame, { along: [crateLeft + 0.02, crateLeft + crateWidth - 0.02], inward: [0.06, 0.06 + depthMetres], up: [opening.bottom, top] }, new THREE.Color(colourHex(colour)));
        // What is heaped in it, a little narrower and standing proud of the rim.
        const heaped = new THREE.Color(colourHex(shop.crateColours[crate % shop.crateColours.length]));
        addBlock(collectors.stock, frame, { along: [crateLeft + 0.07, crateLeft + crateWidth - 0.07], inward: [0.11, 0.01 + depthMetres], up: [top, top + 0.09] }, heaped);
      }
    }
  }
}
