// What the round mini-map and the full 2D map draw the same way: parks and water, roads,
// building outlines, the player's arrow and the quest dot.
// The colours are in style.css (they're screen styling, not the game world).

import type { Building, MapManifest, RoadPiece } from '../schema/mapOutputSchemas';

export type MapColours = Record<'ground' | 'road' | 'building' | 'water' | 'nala' | 'park' | 'player' | 'north' | 'target', string>;

/** The part of a chunk a flat map needs; a whole chunk file fits too. */
export interface FlatMapChunk {
  roads: Array<Pick<RoadPiece, 'points' | 'widthMetres'>>;
  buildings: Array<Pick<Building, 'footprint'>>;
}

/** Parks, water and paved ground, from the detailed map and the city round it. */
export type FlatMapAreas = Pick<MapManifest, 'areas' | 'waterLines' | 'nala'>;

/** Reads the --mini-map-… colours that style.css gives a map's canvas. */
export function readMapColours(canvas: HTMLCanvasElement): MapColours {
  const styles = getComputedStyle(canvas);
  const colour = (name: string) => styles.getPropertyValue(`--mini-map-${name}`).trim();
  return { ground: colour('ground'), road: colour('road'), building: colour('building'), water: colour('water'), nala: colour('nala'), park: colour('park'), player: colour('player'), north: colour('north'), target: colour('target') };
}

/**
 * Parks, water, roads and buildings. The context must already be set up to draw in world metres.
 * `isNear` says whether something starting at that point is worth drawing at all.
 */
export function drawStreetsAndBuildings(context: CanvasRenderingContext2D, flatAreas: FlatMapAreas, chunks: Iterable<FlatMapChunk>, colours: MapColours, isNear: (x: number, z: number) => boolean): void {
  const tracePolygon = (flat: number[]) => {
    context.beginPath();
    for (let index = 0; index < flat.length; index += 2) {
      if (index === 0) context.moveTo(flat[0], flat[1]);
      else context.lineTo(flat[index], flat[index + 1]);
    }
    context.closePath();
  };

  for (const area of flatAreas.areas) {
    tracePolygon(area.outline);
    context.fillStyle = area.kind === 'park' ? colours.park : area.kind === 'paved' || area.kind === 'cement' ? colours.road : colours.water;
    context.fill();
  }
  context.lineCap = 'round';
  context.lineJoin = 'round';
  // The nala's dug-out stretch is kept apart from the water lines in the map files; on a flat map it is one more line, in its own colour.
  const nalaLine = flatAreas.nala ? [{ points: flatAreas.nala.centreLine, widthMetres: flatAreas.nala.waterWidthMetres, isNala: true }] : [];
  for (const waterLine of [...flatAreas.waterLines, ...nalaLine]) {
    context.beginPath();
    for (let index = 0; index < waterLine.points.length; index += 2) context.lineTo(waterLine.points[index], waterLine.points[index + 1]);
    context.strokeStyle = waterLine.isNala ? colours.nala : colours.water;
    context.lineWidth = waterLine.widthMetres;
    context.stroke();
  }

  const chunkList = [...chunks];
  context.strokeStyle = colours.road;
  for (const chunk of chunkList) {
    for (const road of chunk.roads) {
      if (!isNear(road.points[0], road.points[1])) continue;
      context.beginPath();
      for (let index = 0; index < road.points.length; index += 2) context.lineTo(road.points[index], road.points[index + 1]);
      context.lineWidth = road.widthMetres;
      context.stroke();
    }
  }
  context.fillStyle = colours.building;
  for (const chunk of chunkList) {
    for (const building of chunk.buildings) {
      if (!isNear(building.footprint[0], building.footprint[1])) continue;
      tracePolygon(building.footprint);
      context.fill();
    }
  }
}

/** A name in the middle of `spot`, in screen pixels, with a dark edge so that it reads over roads and houses. */
export function drawName(context: CanvasRenderingContext2D, colours: MapColours, name: string, spot: { x: number; y: number }, turnRadians = 0): void {
  context.save();
  context.translate(spot.x, spot.y);
  context.rotate(turnRadians);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = 4;
  context.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  context.strokeText(name, 0, 0);
  context.fillStyle = colours.north;
  context.fillText(name, 0, 0);
  context.restore();
}

/** The player's arrow, centred on (x, y) in screen pixels; a turn of 0 points up the screen. */
export function drawPlayerArrow(context: CanvasRenderingContext2D, colours: MapColours, x: number, y: number, turnDegrees: number): void {
  context.save();
  context.translate(x, y);
  context.rotate((turnDegrees * Math.PI) / 180);
  context.beginPath();
  context.moveTo(0, -8);
  context.lineTo(6, 7);
  context.lineTo(0, 3);
  context.lineTo(-6, 7);
  context.closePath();
  context.fillStyle = colours.player;
  context.fill();
  context.restore();
}

/** The dot for where the current quest wants the player, at (x, y) in screen pixels. */
export function drawQuestDot(context: CanvasRenderingContext2D, colours: MapColours, x: number, y: number): void {
  context.beginPath();
  context.arc(x, y, 5, 0, Math.PI * 2);
  context.fillStyle = colours.target;
  context.fill();
  context.strokeStyle = colours.north;
  context.lineWidth = 1.5;
  context.stroke();
}
