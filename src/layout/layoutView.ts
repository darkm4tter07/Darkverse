// A top-down 2D plan of the built map, to scale, for checking widths, gaps and
// distances against reference images. Reads the same map files as the game.
// Open it at /layout.html while `npm run dev` is running.

import areaSurveyFile from '../../data/reality/area-survey.json';
import zonesFile from '../../data/reality/zones.json';
import { mapArea, parseDataFile } from '../config/worldConfig';
import { chunkSchema, manifestSchema, type Building, type RoadPiece } from '../schema/mapOutputSchemas';
import { areaSurveySchema, realityZonesSchema } from '../schema/realitySchemas';
import { distanceToSegment, isInsidePolygon, pointsFromFlat } from '../world/geometry';
import { toLatLon, toWorld, type WorldPoint } from '../world/projection';

const zones = parseDataFile('data/reality/zones.json', realityZonesSchema, zonesFile).zones;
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
// Drawing
// ---------------------------------------------------------------------------

function tracePath(points: WorldPoint[], close: boolean): void {
  context.beginPath();
  points.forEach((point, index) => {
    const screen = toScreen(point);
    if (index === 0) context.moveTo(screen.x, screen.y);
    else context.lineTo(screen.x, screen.y);
  });
  if (close) context.closePath();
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
    context.fillStyle = cssColour(`building-${building.source}`);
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

  context.setLineDash([6, 4]);
  context.lineWidth = 2;
  for (const zone of zones) {
    tracePath(zone.outline.map(({ lat, lon }) => toWorld(lat, lon)), true);
    context.strokeStyle = cssColour('zone');
    context.stroke();
  }
  tracePath([focusNorthEast, { x: focusSouthWest.x, z: focusNorthEast.z }, focusSouthWest, { x: focusNorthEast.x, z: focusSouthWest.z }], true);
  context.strokeStyle = cssColour('focus');
  context.stroke();
  context.setLineDash([]);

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
  drawScaleBar();
}

// ---------------------------------------------------------------------------
// Panel: legend, survey numbers, what's under the cursor, measurements
// ---------------------------------------------------------------------------

const swatch = (name: string) => `<span class="swatch" style="background: var(--${name})"></span>`;
document.querySelector<HTMLDivElement>('#legend')!.innerHTML = [
  `Road width: ${swatch('road-reality')}hand-corrected ${swatch('road-osm')}OSM tag ${swatch('road-measured')}measured ${swatch('road-rule')}guessed`,
  `Buildings: ${swatch('building-osm')}OSM ${swatch('building-satellite')}satellite ${swatch('building-generated')}generated`,
  `${swatch('focus')}focus area ${swatch('zone')}zones ${swatch('tree')}trees`,
].join('<br>');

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
  measured: 'measured from satellite outlines',
  rule: 'guessed from road type',
};

function describeWhatIsAt(point: WorldPoint): string {
  const buildingIndex = buildingOutlines.findIndex((outline) => isInsidePolygon(point.x, point.z, outline));
  if (buildingIndex !== -1) {
    const building = buildings[buildingIndex];
    return [
      `Building ${building.id}`,
      `source: ${building.source} · floors: ${building.floors} · ${building.shopFront ? 'shop' : 'home'} on ground floor`,
      `walls: ${building.wallColour}`,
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
  measurementReadout.textContent = `Distance: ${Math.hypot(end.x - start.x, end.z - start.z).toFixed(1)} m`;
}

// ---------------------------------------------------------------------------
// Mouse: drag to pan, scroll to zoom, click to measure
// ---------------------------------------------------------------------------

let dragStart: { x: number; y: number; centre: WorldPoint } | null = null;
let draggedFar = false;

canvas.addEventListener('mousedown', (event) => {
  dragStart = { x: event.clientX, y: event.clientY, centre: { ...view.centre } };
  draggedFar = false;
});

window.addEventListener('mousemove', (event) => {
  const point = toWorldPoint(event.clientX, event.clientY);
  const { lat, lon } = toLatLon(point.x, point.z);
  cursorReadout.textContent = `Cursor: ${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  if (dragStart) {
    const movedX = event.clientX - dragStart.x;
    const movedY = event.clientY - dragStart.y;
    // A few pixels of wobble still counts as a click, not a drag.
    if (Math.hypot(movedX, movedY) > 4) draggedFar = true;
    view.centre = { x: dragStart.centre.x - movedX / view.pixelsPerMetre, z: dragStart.centre.z - movedY / view.pixelsPerMetre };
    draw();
  } else if (event.target === canvas) {
    inspector.textContent = describeWhatIsAt(point);
  }
});

window.addEventListener('mouseup', (event) => {
  if (dragStart && !draggedFar && event.target === canvas) {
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

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  measurePoints.length = 0;
  showMeasurement();
  draw();
});

window.addEventListener('resize', draw);
fitFocusArea();
draw();
