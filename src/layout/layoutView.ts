// A top-down 2D plan of the built map, to scale, for checking widths, gaps and
// distances against reference images. Reads the same map files as the game.
// Open it at /layout.html while `npm run dev` is running.

import areaSurveyFile from '../../data/reality/area-survey.json';
import blocksFile from '../../data/reality/blocks.json';
import zonesFile from '../../data/reality/zones.json';
import { generationRules, mapArea, parseDataFile } from '../config/worldConfig';
import { chunkSchema, manifestSchema, type Building, type RoadPiece } from '../schema/mapOutputSchemas';
import { areaSurveySchema, observedRoadWidthsSchema, paintedRoadsSchema, realityBlocksSchema, realityZonesSchema, type ObservedRoadWidths, type PaintedRoads } from '../schema/realitySchemas';
import { distanceToSegment, isInsidePolygon, pointsFromFlat } from '../world/geometry';
import { toLatLon, toWorld, type WorldPoint } from '../world/projection';

const zones = parseDataFile('data/reality/zones.json', realityZonesSchema, zonesFile).zones;
const blocks = parseDataFile('data/reality/blocks.json', realityBlocksSchema, blocksFile).blocks;
const survey = parseDataFile('data/reality/area-survey.json', areaSurveySchema, areaSurveyFile);

const canvas = document.querySelector<HTMLCanvasElement>('#layout')!;
const context = canvas.getContext('2d')!;
const cursorReadout = document.querySelector<HTMLDivElement>('#cursor')!;
const inspector = document.querySelector<HTMLDivElement>('#inspector')!;
const measurementReadout = document.querySelector<HTMLDivElement>('#measurement')!;

/** Tool colours live in layout.html's stylesheet, so they're edited there, not here. */
const styles = getComputedStyle(document.documentElement);
const cssColour = (name: string) => styles.getPropertyValue(`--${name}`).trim();

// ---------------------------------------------------------------------------
// Loading the whole built map (it's small; the game streams it, this tool doesn't need to)
// ---------------------------------------------------------------------------

const manifest = manifestSchema.parse(await (await fetch('/chunks/manifest.json')).json());
const chunks = await Promise.all(manifest.chunkKeys.map(async (key) => chunkSchema.parse(await (await fetch(`/chunks/${key}.json`)).json())));
const roads: RoadPiece[] = chunks.flatMap((chunk) => chunk.roads);
const buildings: Building[] = chunks.flatMap((chunk) => chunk.buildings);
const trees: number[] = chunks.flatMap((chunk) => chunk.trees);
const fencePieces: number[] = chunks.flatMap((chunk) => Object.values(chunk.fences).flat());
const roadsideThings = chunks.flatMap((chunk) => chunk.roadsideThings);

const pointsOf = pointsFromFlat;
const buildingOutlines = buildings.map((building) => pointsOf(building.footprint));

// ---------------------------------------------------------------------------
// The view: which world point is in the middle of the screen, and how many pixels per metre
// ---------------------------------------------------------------------------

const focusSouthWest = toWorld(mapArea.focusArea.south, mapArea.focusArea.west);
const focusNorthEast = toWorld(mapArea.focusArea.north, mapArea.focusArea.east);
const view = {
  centre: { x: (focusSouthWest.x + focusNorthEast.x) / 2, z: (focusSouthWest.z + focusNorthEast.z) / 2 },
  pixelsPerMetre: 1,
};

function fitFocusArea(): void {
  const widthMetres = focusNorthEast.x - focusSouthWest.x;
  const heightMetres = focusSouthWest.z - focusNorthEast.z;
  view.pixelsPerMetre = 0.92 * Math.min(window.innerWidth / widthMetres, window.innerHeight / heightMetres);
}

const toScreen = (point: WorldPoint) => ({
  x: (point.x - view.centre.x) * view.pixelsPerMetre + canvas.clientWidth / 2,
  y: (point.z - view.centre.z) * view.pixelsPerMetre + canvas.clientHeight / 2,
});
const toWorldPoint = (screenX: number, screenY: number): WorldPoint => ({
  x: (screenX - canvas.clientWidth / 2) / view.pixelsPerMetre + view.centre.x,
  z: (screenY - canvas.clientHeight / 2) / view.pixelsPerMetre + view.centre.z,
});

// ---------------------------------------------------------------------------
// Road widths marked by a person (data/reality/observed-road-widths.json). The dev server reads and
// writes the file for this page: see vite.config.ts → observed-road-widths.
// ---------------------------------------------------------------------------

const markedSpots: ObservedRoadWidths['spots'] = observedRoadWidthsSchema.parse(await (await fetch('/observed-road-widths')).json()).spots;

/** One change to a list the dev server keeps in a data file: add an item, or take the last one back. */
type ChangeToSavedList<Item> = { add: Item } | { takeBackLast: true };

/** Sends the change and brings `list` up to date with the file, which another open page may have added to. False if it could not be saved. */
async function changeSavedList<Item>(address: string, list: Item[], change: ChangeToSavedList<Item>): Promise<boolean> {
  const answer = await fetch(address, { method: 'POST', body: JSON.stringify(change) });
  if (!answer.ok) return false;
  list.splice(0, list.length, ...((await answer.json()) as Item[]));
  return true;
}

const COULD_NOT_SAVE = 'Could not save. Is npm run dev still running?';

async function changeMarkedSpots(change: ChangeToSavedList<ObservedRoadWidths['spots'][number]>, said: string): Promise<void> {
  const isSaved = await changeSavedList('/observed-road-widths', markedSpots, change);
  measurementReadout.textContent = isSaved ? `${said} ${markedSpots.length} widths marked so far.\nRun npm run map:build to see them on the map.` : COULD_NOT_SAVE;
  draw();
}

/** The two points just clicked, taken as the two edges of a road: its middle and its width there. */
function markMeasuredWidth(): void {
  if (measurePoints.length !== 2) return;
  const [oneEdge, otherEdge] = measurePoints;
  const middle = toLatLon((oneEdge.x + otherEdge.x) / 2, (oneEdge.z + otherEdge.z) / 2);
  // Six decimals of a degree is about 10 cm, and widths are kept to 10 cm: finer than a click can be.
  const spot = { lat: Number(middle.lat.toFixed(6)), lon: Number(middle.lon.toFixed(6)), widthMetres: Number(Math.hypot(otherEdge.x - oneEdge.x, otherEdge.z - oneEdge.z).toFixed(1)) };
  measurePoints.length = 0;
  void changeMarkedSpots({ add: spot }, 'Saved.');
}

function takeBackLastMark(): void {
  if (markedSpots.length === 0) return;
  void changeMarkedSpots({ takeBackLast: true }, 'Took the last one back.');
}

// ---------------------------------------------------------------------------
// Painting the road surface (data/reality/painted-roads.json): a marker and an eraser whose brush has a
// real size on the ground, so a 3 m brush lays a 3 m strip at any zoom.
// ---------------------------------------------------------------------------

type Stroke = PaintedRoads['strokes'][number];
const brushRules = generationRules.paintedRoads.brush;
const paintedStrokes: Stroke[] = paintedRoadsSchema.parse(await (await fetch('/painted-roads')).json()).strokes;
const toolReadout = document.querySelector<HTMLDivElement>('#tool')!;

/** What a left drag does: measuring is the plan's own two-click ruler; the other two paint. */
let toolInHand: 'ruler' | Stroke['tool'] = 'ruler';
let brushMetres = brushRules.startMetres;
let strokeBeingDrawn: Stroke | null = null;
let brushIsAt: WorldPoint | null = null;
let isSpaceHeld = false;

function showToolInHand(): void {
  toolReadout.textContent = toolInHand === 'ruler' ? '' : `In hand: ${toolInHand}, ${brushMetres.toFixed(1)} m wide`;
}

function pickUp(tool: typeof toolInHand): void {
  toolInHand = tool;
  showToolInHand();
  draw();
}

function resizeBrush(byMetres: number): void {
  brushMetres = Math.min(brushRules.widestMetres, Math.max(brushRules.smallestMetres, brushMetres + byMetres));
  showToolInHand();
  draw();
}

/** Seven decimals of a degree is about a centimetre: finer than any brush. */
function addToStroke(stroke: Stroke, point: WorldPoint): void {
  const { lat, lon } = toLatLon(point.x, point.z);
  stroke.line.push(Number(lat.toFixed(7)), Number(lon.toFixed(7)));
}

function lastPointOf(stroke: Stroke): WorldPoint {
  return toWorld(stroke.line[stroke.line.length - 2], stroke.line[stroke.line.length - 1]);
}

async function changePaint(change: ChangeToSavedList<Stroke>): Promise<void> {
  const isSaved = await changeSavedList('/painted-roads', paintedStrokes, change);
  measurementReadout.textContent = isSaved ? `Paint saved (${paintedStrokes.length} strokes).\nRun npm run map:build to see the roads follow it.` : COULD_NOT_SAVE;
  draw();
}

function takeBackLastStroke(): void {
  if (paintedStrokes.length > 0) void changePaint({ takeBackLast: true });
}

/**
 * The paint, drawn on a sheet of its own first: only there can the eraser rub paint out
 * without also rubbing out the picture underneath. The sheet is then laid over the plan see-through.
 */
const paintSheet = document.createElement('canvas');
/** The paint can be hidden (V) to compare the rebuilt roads with the bare picture underneath. */
let paintShown = true;

function drawPaint(): void {
  paintSheet.width = canvas.width;
  paintSheet.height = canvas.height;
  const sheet = paintSheet.getContext('2d')!;
  sheet.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
  sheet.lineCap = 'round';
  sheet.lineJoin = 'round';
  sheet.strokeStyle = cssColour('paint');
  for (const stroke of strokeBeingDrawn ? [...paintedStrokes, strokeBeingDrawn] : paintedStrokes) {
    sheet.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    sheet.lineWidth = stroke.widthMetres * view.pixelsPerMetre;
    sheet.beginPath();
    for (let index = 0; index < stroke.line.length; index += 2) {
      const screen = toScreen(toWorld(stroke.line[index], stroke.line[index + 1]));
      if (index === 0) sheet.moveTo(screen.x, screen.y);
      // A single dab is drawn as a line to its own start, which a round brush turns into a dot.
      if (index > 0 || stroke.line.length === 2) sheet.lineTo(screen.x, screen.y);
    }
    sheet.stroke();
  }
  context.globalAlpha = Number(cssColour('paint-see-through'));
  context.drawImage(paintSheet, 0, 0, canvas.clientWidth, canvas.clientHeight);
  context.globalAlpha = 1;
}

/** The brush under the cursor, at its true size, with that size written beside it. */
function drawBrush(): void {
  if (toolInHand === 'ruler' || !brushIsAt) return;
  const screen = toScreen(brushIsAt);
  const radius = (brushMetres / 2) * view.pixelsPerMetre;
  context.beginPath();
  context.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
  context.strokeStyle = cssColour('brush-ring');
  context.lineWidth = 1.5;
  context.setLineDash(toolInHand === 'eraser' ? [4, 3] : []);
  context.stroke();
  context.setLineDash([]);
  drawLabel(`${toolInHand} ${brushMetres.toFixed(1)} m`, toWorldPoint(screen.x, screen.y - radius - 12));
}

// ---------------------------------------------------------------------------
// The satellite picture underneath (data/config/map-area.json → referencePicture).
// Look-only: it is drawn here for checking, and nothing from it is saved anywhere.
// ---------------------------------------------------------------------------

const referencePicture = mapArea.referencePicture;
const attribution = document.querySelector<HTMLDivElement>('#attribution')!;
const mapDataCredit = attribution.textContent;
let pictureShown = false;
const pictureTiles = new Map<string, HTMLImageElement>();

// Web maps cut the world into a square grid of tiles that doubles at every level ("Web Mercator").
// These four are that grid's standard formulas, and the length is the Earth's equator: facts, not design choices.
const EQUATOR_METRES = 40_075_016.686;
const tileColumnAt = (lon: number, level: number) => ((lon + 180) / 360) * 2 ** level;
function tileRowAt(lat: number, level: number): number {
  const latRadians = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(latRadians) + 1 / Math.cos(latRadians)) / Math.PI) / 2) * 2 ** level;
}
const lonOfTileColumn = (column: number, level: number) => (column / 2 ** level) * 360 - 180;
const latOfTileRow = (row: number, level: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / 2 ** level))) * 180) / Math.PI;

function pictureTile(level: number, row: number, column: number): HTMLImageElement {
  const address = referencePicture.tileUrl.replace('{level}', String(level)).replace('{row}', String(row)).replace('{column}', String(column));
  let tile = pictureTiles.get(address);
  if (!tile) {
    tile = new Image();
    tile.onload = draw;
    tile.src = address;
    pictureTiles.set(address, tile);
  }
  return tile;
}

function drawPicture(): void {
  const topLeftOfScreen = toWorldPoint(0, 0);
  const bottomRightOfScreen = toWorldPoint(canvas.clientWidth, canvas.clientHeight);
  const northWest = toLatLon(topLeftOfScreen.x, topLeftOfScreen.z);
  const southEast = toLatLon(bottomRightOfScreen.x, bottomRightOfScreen.z);
  // The first level whose pixels are no bigger than the screen's, so the picture is as sharp as it can be shown.
  const equatorMetresHere = EQUATOR_METRES * Math.cos((mapArea.centre.lat * Math.PI) / 180);
  const sharpLevel = Math.ceil(Math.log2((equatorMetresHere * view.pixelsPerMetre) / referencePicture.tilePixels));
  const level = Math.min(referencePicture.deepestLevel, Math.max(0, sharpLevel));

  for (let column = Math.floor(tileColumnAt(northWest.lon, level)); column <= Math.floor(tileColumnAt(southEast.lon, level)); column++) {
    for (let row = Math.floor(tileRowAt(northWest.lat, level)); row <= Math.floor(tileRowAt(southEast.lat, level)); row++) {
      const tile = pictureTile(level, row, column);
      if (!tile.complete || tile.naturalWidth === 0) continue;
      const topLeft = toScreen(toWorld(latOfTileRow(row, level), lonOfTileColumn(column, level)));
      const bottomRight = toScreen(toWorld(latOfTileRow(row + 1, level), lonOfTileColumn(column + 1, level)));
      context.drawImage(tile, topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y);
    }
  }
}

/**
 * Over the picture, a road is drawn as its two edges only, so the real ground between them stays visible
 * and the road's width can be judged against it. Houses and the rest of our map are left out for the same reason.
 */
const roadEdgesCanvas = document.createElement('canvas');
function drawRoadEdges(): void {
  roadEdgesCanvas.width = canvas.width;
  roadEdgesCanvas.height = canvas.height;
  const edges = roadEdgesCanvas.getContext('2d')!;
  edges.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
  edges.lineJoin = 'round';
  // Each road is drawn a little wider than it is, then its inside is wiped out again: what is left is its two edges.
  for (const road of roads) {
    tracePath(pointsOf(road.points), false, edges);
    edges.strokeStyle = cssColour(`road-${road.widthSource}`);
    edges.lineWidth = road.widthMetres * view.pixelsPerMetre + referencePicture.roadEdgePixels * 2;
    edges.stroke();
  }
  edges.globalCompositeOperation = 'destination-out';
  for (const road of roads) {
    tracePath(pointsOf(road.points), false, edges);
    edges.lineWidth = road.widthMetres * view.pixelsPerMetre;
    edges.stroke();
  }
  context.drawImage(roadEdgesCanvas, 0, 0, canvas.clientWidth, canvas.clientHeight);
}

function showPicture(shown: boolean): void {
  pictureShown = shown;
  attribution.textContent = shown ? `${mapDataCredit} · ${referencePicture.credit}` : mapDataCredit;
  draw();
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function tracePath(points: WorldPoint[], close: boolean, onto: CanvasRenderingContext2D = context): void {
  onto.beginPath();
  points.forEach((point, index) => {
    const screen = toScreen(point);
    if (index === 0) onto.moveTo(screen.x, screen.y);
    else onto.lineTo(screen.x, screen.y);
  });
  if (close) onto.closePath();
}

function drawLabel(text: string, at: WorldPoint): void {
  const screen = toScreen(at);
  context.font = '11px system-ui, sans-serif';
  const width = context.measureText(text).width + 6;
  context.fillStyle = cssColour('label-background');
  context.fillRect(screen.x - width / 2, screen.y - 8, width, 15);
  context.fillStyle = cssColour('label-text');
  context.textAlign = 'center';
  context.fillText(text, screen.x, screen.y + 3);
}

/** One label per OSM road, on its longest piece, so each width is shown once. */
function longestPieceOfEachRoad(): RoadPiece[] {
  const longest = new Map<number, { piece: RoadPiece; length: number }>();
  for (const piece of roads) {
    const points = pointsOf(piece.points);
    let length = 0;
    for (let index = 0; index < points.length - 1; index++) length += Math.hypot(points[index + 1].x - points[index].x, points[index + 1].z - points[index].z);
    if (length > (longest.get(piece.osmWayId)?.length ?? 0)) longest.set(piece.osmWayId, { piece, length });
  }
  return [...longest.values()].map((entry) => entry.piece);
}
const labelledRoadPieces = longestPieceOfEachRoad();

function drawScaleBar(): void {
  // The biggest "round" length that fits in about 150 pixels.
  const roundLengths = [1, 2, 5, 10, 20, 50, 100, 200, 500];
  const lengthMetres = roundLengths.filter((length) => length * view.pixelsPerMetre <= 150).pop() ?? 1;
  const barPixels = lengthMetres * view.pixelsPerMetre;
  const left = canvas.clientWidth - barPixels - 24;
  const bottom = canvas.clientHeight - 30;
  context.fillStyle = cssColour('label-text');
  context.fillRect(left, bottom, barPixels, 4);
  context.font = '12px system-ui, sans-serif';
  context.textAlign = 'center';
  context.fillText(`${lengthMetres} m`, left + barPixels / 2, bottom - 6);
  context.fillText('N ↑', canvas.clientWidth - 24, 24);
}

const measurePoints: WorldPoint[] = [];

function draw(): void {
  const pixelRatio = window.devicePixelRatio;
  canvas.width = canvas.clientWidth * pixelRatio;
  canvas.height = canvas.clientHeight * pixelRatio;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.fillStyle = cssColour('ground');
  context.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);

  if (pictureShown) {
    drawPicture();
    drawRoadEdges();
  } else {
    drawFilledMap();
  }
  drawRoadside();
  drawNotesOnTop();
}

/** What data/reality/roadside.json placed: fences as thin lines, single things (flagpole, hoarding…) as small squares. */
function drawRoadside(): void {
  context.strokeStyle = cssColour('fence');
  context.lineWidth = 1.5;
  context.beginPath();
  // Each piece is [middleX, middleZ, headingDegrees, lengthMetres]; compass heading 0 = north = -z.
  for (let index = 0; index < fencePieces.length; index += 4) {
    const headingRadians = (fencePieces[index + 2] * Math.PI) / 180;
    const halfLength = fencePieces[index + 3] / 2;
    const halfAlong = { x: Math.sin(headingRadians) * halfLength, z: -Math.cos(headingRadians) * halfLength };
    const from = toScreen({ x: fencePieces[index] - halfAlong.x, z: fencePieces[index + 1] - halfAlong.z });
    const to = toScreen({ x: fencePieces[index] + halfAlong.x, z: fencePieces[index + 1] + halfAlong.z });
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
  }
  context.stroke();
  context.fillStyle = cssColour('roadside-thing');
  const squareSize = Math.max(5, 2 * view.pixelsPerMetre);
  for (const thing of roadsideThings) {
    const screen = toScreen(thing);
    context.fillRect(screen.x - squareSize / 2, screen.y - squareSize / 2, squareSize, squareSize);
  }
}

/** The facts about a building that C steps through; each building is then filled by where that fact comes from. */
const BUILDING_FACTS = ['outline', 'floors', 'looks', 'shop or home'] as const;
let factColoured: (typeof BUILDING_FACTS)[number] = 'outline';
function buildingColourName(building: Building): string {
  if (factColoured === 'floors') return `fact-${building.floorsSource}`;
  if (factColoured === 'looks') return `fact-${building.looksSource}`;
  if (factColoured === 'shop or home') return `fact-${building.useSource}`;
  return `building-${building.source}`;
}

/** Our own map as filled shapes: land, water, roads, houses, trees. */
function drawFilledMap(): void {
  for (const area of manifest.areas) {
    tracePath(pointsOf(area.outline), true);
    context.fillStyle = cssColour(area.kind);
    context.fill();
  }
  context.lineCap = 'round';
  context.lineJoin = 'round';
  // The nala's dug-out stretch is kept apart from the water lines in the map files; on the plan it is one more line, in its own colour.
  const nalaLine = manifest.nala ? [{ points: manifest.nala.centreLine, widthMetres: manifest.nala.waterWidthMetres, isNala: true }] : [];
  for (const waterLine of [...manifest.waterLines, ...nalaLine]) {
    tracePath(pointsOf(waterLine.points), false);
    context.strokeStyle = cssColour(waterLine.isNala ? 'nala' : 'water');
    context.lineWidth = waterLine.widthMetres * view.pixelsPerMetre;
    context.stroke();
  }
  for (const road of roads) {
    tracePath(pointsOf(road.points), false);
    context.strokeStyle = cssColour(`road-${road.widthSource}`);
    context.lineWidth = Math.max(1, road.widthMetres * view.pixelsPerMetre);
    context.stroke();
  }

  buildings.forEach((building, index) => {
    tracePath(buildingOutlines[index], true);
    context.fillStyle = cssColour(buildingColourName(building));
    context.fill();
    if (view.pixelsPerMetre > 1.5) {
      context.strokeStyle = cssColour('building-edge');
      context.lineWidth = 0.6;
      context.stroke();
    }
  });

  context.fillStyle = cssColour('tree');
  for (let index = 0; index < trees.length; index += 3) {
    const screen = toScreen({ x: trees[index], z: trees[index + 1] });
    context.beginPath();
    context.arc(screen.x, screen.y, Math.max(1.5, 1.2 * view.pixelsPerMetre), 0, Math.PI * 2);
    context.fill();
  }

}

/** What is drawn over either the map or the picture: zone and focus outlines, width labels, the measuring line, the scale. */
function drawNotesOnTop(): void {
  if (paintShown) drawPaint();
  context.setLineDash([6, 4]);
  context.lineWidth = 2;
  for (const zone of zones) {
    tracePath(zone.outline.map(({ lat, lon }) => toWorld(lat, lon)), true);
    context.strokeStyle = cssColour('zone');
    context.stroke();
  }
  for (const block of blocks) {
    tracePath(block.outline.map(({ lat, lon }) => toWorld(lat, lon)), true);
    context.strokeStyle = cssColour('block');
    context.stroke();
  }
  tracePath([focusNorthEast, { x: focusSouthWest.x, z: focusNorthEast.z }, focusSouthWest, { x: focusNorthEast.x, z: focusSouthWest.z }], true);
  context.strokeStyle = cssColour('focus');
  context.stroke();
  context.setLineDash([]);

  // A marked spot is a ring as wide as the road was marked there, whichever way the road runs.
  context.strokeStyle = cssColour('spot');
  context.lineWidth = 2;
  for (const spot of markedSpots) {
    const screen = toScreen(toWorld(spot.lat, spot.lon));
    context.beginPath();
    context.arc(screen.x, screen.y, Math.max(2, (spot.widthMetres / 2) * view.pixelsPerMetre), 0, Math.PI * 2);
    context.stroke();
  }

  // Road widths are only readable once zoomed in a little.
  if (view.pixelsPerMetre >= 1.6) {
    for (const piece of labelledRoadPieces) {
      const points = pointsOf(piece.points);
      const middle = points[Math.floor((points.length - 1) / 2)];
      const next = points[Math.floor((points.length - 1) / 2) + 1] ?? middle;
      drawLabel(`${piece.widthMetres} m`, { x: (middle.x + next.x) / 2, z: (middle.z + next.z) / 2 });
    }
  }

  if (measurePoints.length > 0) {
    tracePath(measurePoints, false);
    context.strokeStyle = cssColour('measure');
    context.lineWidth = 2;
    context.stroke();
    for (const point of measurePoints) {
      const screen = toScreen(point);
      context.fillStyle = cssColour('measure');
      context.beginPath();
      context.arc(screen.x, screen.y, 4, 0, Math.PI * 2);
      context.fill();
    }
  }
  drawBrush();
  drawScaleBar();
}

// ---------------------------------------------------------------------------
// Panel: legend, survey numbers, what's under the cursor, measurements
// ---------------------------------------------------------------------------

const swatch = (name: string) => `<span class="swatch" style="background: var(--${name})"></span>`;
function showLegend(): void {
  document.querySelector<HTMLDivElement>('#legend')!.innerHTML = [
    `Road width: ${swatch('road-reality')}hand-corrected ${swatch('road-osm')}OSM tag ${swatch('road-observed')}marked on the picture ${swatch('road-estimated')}estimated ${swatch('road-measured')}measured ${swatch('road-rule')}guessed`,
    factColoured === 'outline'
      ? `Buildings, by outline: ${swatch('building-osm')}OSM ${swatch('building-satellite')}satellite ${swatch('building-traced')}traced by hand ${swatch('building-generated')}invented`
      : `Buildings, by ${factColoured}: ${swatch('fact-owner')}owner ${swatch('fact-picture')}picture ${swatch('fact-estimated')}estimated ${swatch('fact-guessed')}guessed`,
    `${swatch('focus')}focus area ${swatch('block')}blocks being made true ${swatch('zone')}zones ${swatch('tree')}trees ${swatch('fence')}fences ${swatch('roadside-thing')}flagpole, hoarding…`,
  ].join('<br>');
}
showLegend();

document.querySelector<HTMLDivElement>('#survey')!.textContent = [
  `Survey of the focus area (${survey.buildingsSurveyed} real houses):`,
  `frontage ${survey.frontageMetres.p25}–${survey.frontageMetres.p75} m (median ${survey.frontageMetres.median})`,
  `depth ${survey.depthMetres.p25}–${survey.depthMetres.p75} m (median ${survey.depthMetres.median})`,
  `gap to neighbour: median ${survey.gapToNeighbourMetres.median} m, ${Math.round(survey.shareAttached * 100)}% share a wall`,
  ...Object.entries(survey.roadWidthsMetres).map(([kind, widths]) => `${kind} width ${widths.p25}–${widths.p75} m (median ${widths.median}, ${widths.count} roads)`),
].join('\n');

const WIDTH_SOURCE_DESCRIPTIONS: Record<RoadPiece['widthSource'], string> = {
  reality: 'hand-corrected (data/reality/roads.json)',
  osm: 'from the OSM width tag',
  observed: 'marked on the satellite picture (data/reality/observed-road-widths.json)',
  estimated: 'painted where trees or shadow hide the edges, so estimated',
  measured: 'measured from satellite outlines',
  rule: 'guessed from road type',
};

function describeWhatIsAt(point: WorldPoint): string {
  const buildingIndex = buildingOutlines.findIndex((outline) => isInsidePolygon(point.x, point.z, outline));
  if (buildingIndex !== -1) {
    const building = buildings[buildingIndex];
    return [
      `Building ${building.id}`,
      `outline: ${building.source} · floors: ${building.floors} (${building.floorsSource}) · ${building.shopFront ? 'shop' : 'home'} on ground floor (${building.useSource})`,
      `walls: ${building.wallColour} (${building.looksSource})`,
    ].join('\n');
  }
  const road = roads.find((piece) => {
    const points = pointsOf(piece.points);
    return points.some((start, index) => index < points.length - 1 && distanceToSegment(point.x, point.z, start, points[index + 1]) <= piece.widthMetres / 2);
  });
  if (road) return [`Road: OSM way ${road.osmWayId} (${road.kind})`, `width ${road.widthMetres} m · ${WIDTH_SOURCE_DESCRIPTIONS[road.widthSource]}`].join('\n');
  return 'Nothing here (open ground).';
}

function showMeasurement(): void {
  if (measurePoints.length < 2) {
    measurementReadout.textContent = measurePoints.length === 1 ? 'Click a second point to measure.' : '';
    return;
  }
  const [start, end] = measurePoints;
  measurementReadout.textContent = `Distance: ${Math.hypot(end.x - start.x, end.z - start.z).toFixed(1)} m\nIf these are the two edges of a road, S saves this as its width here.`;
}

// ---------------------------------------------------------------------------
// Mouse: drag to pan, scroll to zoom, click to measure
// ---------------------------------------------------------------------------

let dragStart: { x: number; y: number; centre: WorldPoint } | null = null;
let draggedFar = false;

canvas.addEventListener('mousedown', (event) => {
  // With a brush in hand a drag paints; holding Space makes it move the map as usual.
  if (toolInHand !== 'ruler' && !isSpaceHeld) {
    strokeBeingDrawn = { tool: toolInHand, widthMetres: brushMetres, line: [] };
    addToStroke(strokeBeingDrawn, toWorldPoint(event.clientX, event.clientY));
    draw();
    return;
  }
  dragStart = { x: event.clientX, y: event.clientY, centre: { ...view.centre } };
  draggedFar = false;
});

window.addEventListener('mousemove', (event) => {
  const point = toWorldPoint(event.clientX, event.clientY);
  const { lat, lon } = toLatLon(point.x, point.z);
  cursorReadout.textContent = `Cursor: ${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  brushIsAt = point;
  if (strokeBeingDrawn) {
    // Points closer together than a quarter of the brush add nothing but file size.
    const last = lastPointOf(strokeBeingDrawn);
    if (Math.hypot(point.x - last.x, point.z - last.z) >= brushMetres / 4) addToStroke(strokeBeingDrawn, point);
    draw();
  } else if (dragStart) {
    const movedX = event.clientX - dragStart.x;
    const movedY = event.clientY - dragStart.y;
    // A few pixels of wobble still counts as a click, not a drag.
    if (Math.hypot(movedX, movedY) > 4) draggedFar = true;
    view.centre = { x: dragStart.centre.x - movedX / view.pixelsPerMetre, z: dragStart.centre.z - movedY / view.pixelsPerMetre };
    draw();
  } else if (toolInHand !== 'ruler') {
    draw();
  } else if (event.target === canvas) {
    inspector.textContent = describeWhatIsAt(point);
  }
});

window.addEventListener('mouseup', (event) => {
  if (strokeBeingDrawn) {
    // Shown at once; the dev server's answer then replaces the list with what is in the file.
    paintedStrokes.push(strokeBeingDrawn);
    void changePaint({ add: strokeBeingDrawn });
    strokeBeingDrawn = null;
    draw();
    return;
  }
  if (dragStart && !draggedFar && event.target === canvas && toolInHand === 'ruler') {
    if (measurePoints.length === 2) measurePoints.length = 0;
    measurePoints.push(toWorldPoint(event.clientX, event.clientY));
    showMeasurement();
    draw();
  }
  dragStart = null;
});

canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    // Zoom around the cursor, so the point under it stays put.
    const before = toWorldPoint(event.clientX, event.clientY);
    view.pixelsPerMetre = Math.min(40, Math.max(0.3, view.pixelsPerMetre * Math.exp(-event.deltaY * 0.0015)));
    const after = toWorldPoint(event.clientX, event.clientY);
    view.centre = { x: view.centre.x + before.x - after.x, z: view.centre.z + before.z - after.z };
    draw();
  },
  { passive: false },
);

const panel = document.querySelector<HTMLDivElement>('#panel')!;
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (key === 'p') showPicture(!pictureShown);
  if (key === 'h') panel.hidden = !panel.hidden;
  if (key === 'v') {
    paintShown = !paintShown;
    draw();
  }
  if (key === 'c') {
    factColoured = BUILDING_FACTS[(BUILDING_FACTS.indexOf(factColoured) + 1) % BUILDING_FACTS.length];
    showLegend();
    draw();
  }
  if (key === 's') markMeasuredWidth();
  if (key === 'm') pickUp('marker');
  if (key === 'e') pickUp('eraser');
  if (key === '[') resizeBrush(-brushRules.stepMetres);
  if (key === ']') resizeBrush(brushRules.stepMetres);
  // Z takes back the last thing done with the tool in hand: a stroke of paint, or a marked width.
  if (key === 'z' && toolInHand !== 'ruler') takeBackLastStroke();
  else if (key === 'z') takeBackLastMark();
  if (event.key === ' ') {
    isSpaceHeld = true;
    event.preventDefault();
  }
  if (event.key !== 'Escape') return;
  toolInHand = 'ruler';
  showToolInHand();
  measurePoints.length = 0;
  showMeasurement();
  draw();
});

/**
 * A link can open the plan on one spot: /layout.html#lat,lon,pixelsPerMetre (the zoom is optional).
 * The same idea as the game's own map links, so a place can be pointed at in a message.
 */
function showPlaceFromAddress(): void {
  const [lat, lon, pixelsPerMetre] = window.location.hash.slice(1).split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  view.centre = toWorld(lat, lon);
  if (Number.isFinite(pixelsPerMetre) && pixelsPerMetre > 0) view.pixelsPerMetre = pixelsPerMetre;
}

window.addEventListener('keyup', (event) => {
  if (event.key === ' ') isSpaceHeld = false;
});

window.addEventListener('resize', draw);
window.addEventListener('hashchange', () => {
  showPlaceFromAddress();
  draw();
});
fitFocusArea();
showPlaceFromAddress();
draw();
