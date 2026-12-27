// The shops on a road-facing wall. In opening hours most of them are a real recess in the
// wall: shelves at the back, and at the front what that kind of shop has there. After closing time a
// shutter covers it. The wall round them is the house's own. Every size, colour and name comes from data/config/building-styles.json → shopGroundFloor.

import * as THREE from 'three';
import { buildingStyles, colourHex } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { createShopTextures, shopfrontLayout } from './facadeTextures';
import { SeededRandom } from './seededRandom';
import type { ShopBays } from './shopBays';
import { addBlock, UNTINTED, type SurfaceCollector, type WallFrame } from './surfaceCollector';
import { surfaceMaterial } from './surfaces';

const { floorHeightMetres, bayWidthMetres, shopGroundFloor } = buildingStyles;
const { signboard, highBoard, boardKinds, shutterTints, inside, shops, openHours } = shopGroundFloor;
type Shop = (typeof shops)[number];

// Shutters and signboards keep their own paint; the corner colours only darken the inside of a shop.
const { picture, glow } = createShopTextures();
export const shopfrontMaterial = surfaceMaterial('smooth-paint', { vertexColors: true, map: picture, emissive: 0xffffff, emissiveMap: glow, emissiveIntensity: 0 });
/** The shutters of the shops that open. Not drawn at all while they are up. */
export const nightShutterMaterial = surfaceMaterial('smooth-paint', { vertexColors: true, map: picture });

/** The rooms and goods of the shops put in by hand (handmadeFronts.ts): plain colours, lit by the same lamps. */
export const litRoomMaterial = surfaceMaterial('plaster', { vertexColors: true, side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0 }, { shinesInItsColour: true });

/** Opens or closes the shops for the hour of the game clock; their lamps get stronger as it gets dark (`litShare` 0 by day, 1 at night). */
export function openShops(hourOfDay: number, litShare: number): void {
  const areOpen = hourOfDay >= openHours.from && hourOfDay < openHours.to;
  nightShutterMaterial.visible = !areOpen;
  shopfrontMaterial.emissiveIntensity = areOpen ? THREE.MathUtils.lerp(inside.glowByDay, inside.glowAtNight, litShare) : 0;
  litRoomMaterial.emissiveIntensity = shopfrontMaterial.emissiveIntensity * inside.plainRoomGlowShare;
}

/** The colour of a surface that much darker than its picture. */
const darkenedBy = (darkness: number) => new THREE.Color().setScalar(1 - darkness);
const sideShade = darkenedBy(inside.sideDarkness);
const ceilingShade = darkenedBy(inside.ceilingDarkness);

const colourOf = (name: string) => new THREE.Color(colourHex(name));

/** The inside of one open shop, in metres along the real wall and up from the house's floor. */
interface ShopRoom {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/** What stands or hangs at the front of an open shop: the thing that tells one kind of shop from another at a glance. */
function addGoods(stock: SurfaceCollector, frame: WallFrame, { left, right, bottom, top }: ShopRoom, shop: Shop, random: SeededRandom): void {
  const width = right - left;
  const block = (along: [number, number], inward: [number, number], up: [number, number], colour: THREE.Color | string, hasBack = false) =>
    addBlock(stock, frame, { along, inward, up }, typeof colour === 'string' ? colourOf(colour) : colour, hasBack);
  const goods = () => colourOf(random.pick(shop.goodsColours));
  const { widthShare, heightMetres: counterHeight, depthMetres: counterDepth, backFromFrontMetres, colour: counterColour } = inside.counter;
  const counterTop = bottom + counterHeight;
  const addCounter = (share: number, colour: string = counterColour) => block([left, left + width * share], [backFromFrontMetres, backFromFrontMetres + counterDepth], [bottom, counterTop], colour);

  switch (shop.front) {
    case 'counter':
      addCounter(widthShare);
      break;
    case 'crates': {
      const { count, heightMetres, depthMetres, colour } = inside.crates;
      const crateWidth = width / count;
      for (let crate = 0; crate < count; crate++) {
        const crateLeft = left + crate * crateWidth;
        const crateTop = bottom + random.between(heightMetres.min, heightMetres.max);
        block([crateLeft + 0.02, crateLeft + crateWidth - 0.02], [0.06, 0.06 + depthMetres], [bottom, crateTop], colour);
        // What is heaped in it, a little narrower and standing proud of the rim.
        block([crateLeft + 0.07, crateLeft + crateWidth - 0.07], [0.11, 0.01 + depthMetres], [crateTop, crateTop + 0.09], shop.crateColours[crate % shop.crateColours.length]);
      }
      break;
    }
    case 'packets': {
      // Strings of crisps and shampoo packets hang down from the top of the opening, jars stand on the counter.
      addCounter(0.7);
      for (let along = left + 0.06; along < right - 0.2; along += 0.2) {
        if (random.next() < 0.3) continue;
        const strip = goods();
        const length = random.between(0.5, 1.15);
        for (let down = 0; down < length; down += 0.17) block([along, along + 0.15], [0.02, 0.05], [top - down - 0.15, top - down], down % 0.34 < 0.17 ? strip : strip.clone().multiplyScalar(0.75));
      }
      for (let along = left + 0.08; along < left + width * 0.7 - 0.2; along += 0.24) block([along, along + 0.17], [backFromFrontMetres + 0.08, backFromFrontMetres + 0.25], [counterTop, counterTop + 0.22], goods(), true);
      break;
    }
    case 'garments': {
      // A rail across the opening, full of clothes, and more folded on a table.
      const rail = top - 0.2;
      block([left, right], [0.1, 0.13], [rail, rail + 0.03], 'steel-rail', true);
      for (let along = left + 0.05; along < right - 0.35; along += random.between(0.24, 0.42)) block([along, along + random.between(0.2, 0.38)], [0.08, 0.15], [rail - random.between(0.7, 1.25), rail], goods(), true);
      break;
    }
    case 'glass': {
      // A glass front in a white frame: the door stands open.
      const doorLeft = right - Math.min(0.95, width * 0.4);
      block([left, doorLeft], [0.03, 0.05], [bottom, bottom + 0.55], 'house-whitewash', true);
      for (const along of [left, (left + doorLeft) / 2, doorLeft]) block([along, along + 0.06], [0.02, 0.07], [bottom, top], 'house-whitewash', true);
      block([left, right], [0.02, 0.07], [top - 0.35, top - 0.28], 'house-whitewash', true);
      block([left + 0.06, doorLeft], [0.4, 0.85], [bottom, bottom + 0.95], 'glass-door');
      break;
    }
    case 'workshop': {
      // A bench, a vice, and iron leaning against the wall.
      block([left + 0.1, left + width * 0.6], [0.75, 1.25], [bottom + 0.7, bottom + 0.78], 'cart-wood', true);
      for (const along of [left + 0.12, left + width * 0.6 - 0.1]) block([along, along + 0.08], [0.8, 0.88], [bottom, bottom + 0.7], 'cart-wood', true);
      block([left + width * 0.25, left + width * 0.25 + 0.2], [0.8, 1], [bottom + 0.78, bottom + 1], 'engine-metal', true);
      for (let rod = 0; rod < 7; rod++) {
        const along = right - 0.12 - rod * 0.09;
        block([along, along + 0.04], [0.5 + rod * 0.06, 0.54 + rod * 0.06], [bottom, bottom + random.between(1.2, 2)], rod % 2 === 0 ? 'rust-patch' : 'pipe-grey', true);
      }
      break;
    }
    case 'sacks': {
      const SACK = { along: 0.55, up: 0.2 };
      const rowCount = Math.floor((width - 0.2) / SACK.along);
      for (let row = 0; row < rowCount; row++) {
        const layers = Math.round(random.between(2, 7));
        for (let layer = 0; layer < layers; layer++) {
          const shift = random.between(-0.04, 0.04);
          const sack = colourOf(random.pick(['cream-plaster', 'mortar', 'cement-raw', 'plastic-white'])).multiplyScalar(random.between(0.8, 1));
          block([left + 0.1 + row * SACK.along + shift, left + 0.06 + (row + 1) * SACK.along + shift], [0.45 + shift, 1.1], [bottom + layer * SACK.up, bottom + (layer + 0.93) * SACK.up], sack);
        }
      }
      break;
    }
    case 'stove': {
      // A tiled counter right at the front, a big pan on the fire, snacks behind glass.
      block([left, left + width * 0.8], [0.02, 0.6], [bottom, bottom + 0.8], random.pick(['white-tile', 'red-tile', 'cement-raw', 'cladding-rust']));
      const pan = left + width * 0.2;
      block([pan - 0.3, pan + 0.3], [0.05, 0.55], [bottom + 0.8, bottom + 0.98], 'engine-metal', true);
      block([pan - 0.24, pan + 0.24], [0.1, 0.5], [bottom + 0.98, bottom + 1], 'fruit-orange', true);
      block([left + width * 0.45, left + width * 0.78], [0.1, 0.5], [bottom + 0.8, bottom + 1.3], 'glass-door', true);
      break;
    }
    case 'furniture': {
      const cloth = colourOf(random.pick(['house-maroon', 'house-chocolate', 'laundry-blue', 'trim-green']));
      const sofaRight = left + width * 0.65;
      block([left + 0.08, sofaRight], [0.15, 0.8], [bottom, bottom + 0.42], cloth);
      block([left + 0.08, sofaRight], [0.8, 0.98], [bottom, bottom + 0.9], cloth);
      for (const along of [left + 0.08, sofaRight - 0.16]) block([along, along + 0.16], [0.15, 0.8], [bottom + 0.42, bottom + 0.62], cloth);
      block([sofaRight + 0.1, right - 0.05], [0.5, 1.1], [bottom, bottom + 1.85], 'cart-wood');
      break;
    }
  }
}

/** Which boards a house has over its shops; one with its real name on a board (roadside.json → signs) needs none of ours. */
function boardKindOf(building: Building, random: SeededRandom): (typeof boardKinds)[number]['value'] {
  const kind = random.pickWeighted(boardKinds, boardKinds.map((option) => option.weight)).value;
  return building.hasNamedBoard ? 'none' : kind;
}

/** The road-facing ground floor of a building with shops. `firstShop` is the first one's place in the list of shops; `wallColour` tints the house's own wall round them. */
export function addShopFront(
  collectors: { shops: SurfaceCollector; shutters: SurfaceCollector; stock: SurfaceCollector; wall: SurfaceCollector },
  { frame, stretch, isOpen }: ShopBays,
  building: Building,
  firstShop: number,
  wallColour: THREE.Color,
): void {
  const { opening, board } = shopfrontLayout();
  const { spotAt, outward, right } = frame;
  // Seeded by building, so the same stock lies there on every visit.
  const random = new SeededRandom(`shops:${building.id}`);
  const boardKind = boardKindOf(building, random);
  // A house's shutters were put in together: mostly all alike, faded a little differently.
  const shutterTint = colourOf(random.pick(shutterTints));
  /** How far in front of the wall the big boards hang: on the balcony if there is one, or else flat on the wall. */
  const highBoardOut = building.balconies && building.floors > 1 ? buildingStyles.balcony.depthMetres + 0.06 : 0.1;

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
    const below = new THREE.Vector3(0, -1, 0);

    if (boardKind === 'over the shutter') {
      // The board stands out from the wall: its face, and thin edges in the board's own colour.
      const standsOut = signboard.standsOutMetres;
      addFront(collectors.shops, board.left, board.right, board.bottom, board.top, -standsOut);
      const boardCorner: [number, number] = [pictureLeft + board.left + 0.03, board.bottom + 0.04];
      const boardColourOnly = [boardCorner, boardCorner, boardCorner, boardCorner];
      const [boardLeft, boardRight] = [alongAt(board.left), alongAt(board.right)];
      collectors.shops.addPiece([spotAt(boardLeft, -standsOut, board.bottom), spotAt(boardRight, -standsOut, board.bottom), spotAt(boardRight, 0, board.bottom), spotAt(boardLeft, 0, board.bottom)], below, ceilingShade, boardColourOnly);
      for (const [along, facing] of [[boardLeft, right.clone().negate()], [boardRight, right]] as const) {
        collectors.shops.addPiece([spotAt(along, -standsOut, board.bottom), spotAt(along, 0, board.bottom), spotAt(along, 0, board.top), spotAt(along, -standsOut, board.top)], facing, sideShade, boardColourOnly);
      }
    } else if (boardKind === 'high' && (bay === 0 || random.next() < 0.7)) {
      const { bottomMetres, heightMetres } = highBoard;
      const [boardLeft, boardRight] = [alongAt(0.06), alongAt(bayWidthMetres - 0.06)];
      const level = floorHeightMetres * 2;
      const [bottom, top] = [bottomMetres, bottomMetres + heightMetres];
      collectors.shops.addPiece(
        [spotAt(boardLeft, -highBoardOut, bottom), spotAt(boardRight, -highBoardOut, bottom), spotAt(boardRight, -highBoardOut, top), spotAt(boardLeft, -highBoardOut, top)],
        outward,
        UNTINTED,
        [[pictureLeft + 0.06, level], [pictureLeft + bayWidthMetres - 0.06, level], [pictureLeft + bayWidthMetres - 0.06, level + heightMetres], [pictureLeft + 0.06, level + heightMetres]],
      );
    }

    // The house's own wall round the opening, and the step under it.
    const addWall = (left: number, rightEnd: number, bottom: number, top: number) => {
      const [from, to] = [alongAt(left), alongAt(rightEnd)];
      collectors.wall.addPiece([spotAt(from, 0, bottom), spotAt(to, 0, bottom), spotAt(to, 0, top), spotAt(from, 0, top)], outward, wallColour, [[from, bottom], [to, bottom], [to, top], [from, top]]);
    };
    addWall(0, opening.left, 0, floorHeightMetres);
    addWall(opening.right, bayWidthMetres, 0, floorHeightMetres);
    addWall(opening.left, opening.right, opening.top, floorHeightMetres);
    addFront(collectors.shops, opening.left, opening.right, 0, opening.bottom, 0);
    if (!isOpen[bay]) {
      addFront(collectors.shops, opening.left, opening.right, opening.bottom, opening.top, 0, 0, shutterTint);
      continue;
    }
    addFront(collectors.shutters, opening.left, opening.right, opening.bottom, opening.top, 0.05, 0, shutterTint);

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
    addGoods(collectors.stock, frame, { left, right: rightEnd, bottom: opening.bottom, top: opening.top }, shop, random);
  }
}
