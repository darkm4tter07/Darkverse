// The full-screen 2D map on the pause menu's Map tab: the whole colony seen from above, north up.
// Drag to pan, scroll or pinch to zoom. The player's arrow and the quest dot are the mini-map's.
// The streets and buildings are read from the same chunk files the 3D world uses, the first time the map opens.

import { gameFileAddress } from '../config/gameFiles';
import { character } from '../config/worldConfig';
import { chunkSchema, type MapManifest } from '../schema/mapOutputSchemas';
import type { RoadKind } from '../schema/common';
import { centreOf, pointsFromFlat } from '../world/geometry';
import type { OuterCity } from '../world/outerCity';
import { cornerOfTile, tileKeyAt, tileSizeMetres, toMetres, unpackLine } from '../world/outerPlaces';
import { regionAt } from '../world/placeNames';
import { isWithin } from '../world/mapBounds';
import type { WorldPoint } from '../world/projection';
import { drawName, drawPlayerArrow, drawQuestDot, drawStreetsAndBuildings, readMapColours, type FlatMapAreas, type FlatMapChunk, type MapColours } from './mapDrawing';

const settings = character.fullMap;
const NO_AREAS: FlatMapAreas = { areas: [], waterLines: [], nala: null };
const MAP_CENTRE: WorldPoint = { x: 0, z: 0 };

/** The stretch of a road its name is written along. */
interface NamedStretch {
  name: string;
  kind: RoadKind;
  /** In the city round the detailed map: there are so many names that they must keep clear of each other. */
  isOuter: boolean;
  region: string;
  from: WorldPoint;
  to: WorldPoint;
  metres: number;
}

export class FullMap {
  private readonly context: CanvasRenderingContext2D;
  private readonly colours: MapColours;
  private readonly chunks: FlatMapChunk[] = [];
  // The stretches of road that have a name, longest first: that is where a name fits best.
  private namedStretches: NamedStretch[] = [];
  /** The bigger roads of the whole city, as one drawing for each width. */
  private readonly bigRoads = new Map<number, Path2D>();
  private areas: FlatMapAreas;
  /** Galis and houses of the outer city, read where the map is zoomed in; null = still under way. */
  private readonly outerTiles = new Map<string, FlatMapChunk | null>();
  private hasStartedLoading = false;
  // The world point in the middle of the screen, and how much of the world shows around it.
  private centre: WorldPoint = { x: 0, z: 0 };
  private pixelsPerMetre = 1;
  // Nothing moves while the game is paused, so the map is only drawn again when something changed.
  private needsRedraw = true;
  // Fingers (or the mouse button) currently held down on the map, by pointer id.
  private readonly heldPointers = new Map<number, { x: number; y: number }>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly manifest: MapManifest,
    detailedAreas: FlatMapAreas,
    private readonly outerCity: OuterCity,
  ) {
    this.areas = detailedAreas;
    this.context = canvas.getContext('2d')!;
    this.colours = readMapColours(canvas);
    canvas.addEventListener('pointerdown', (event) => this.holdPointer(event));
    canvas.addEventListener('pointermove', (event) => this.movePointer(event));
    for (const eventName of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(eventName, (event) => this.heldPointers.delete(event.pointerId));
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const notches = event.deltaY > 0 ? -1 : 1;
        this.zoomAbout(event.clientX, event.clientY, settings.zoomPerScrollNotch ** notches);
      },
      { passive: false },
    );
  }

  get visible(): boolean {
    return !this.canvas.hidden;
  }

  set visible(isVisible: boolean) {
    if (isVisible === this.visible) return;
    this.canvas.hidden = !isVisible;
    this.heldPointers.clear();
    this.needsRedraw = true;
    if (isVisible) this.loadWholeMap();
  }

  /** Puts this spot in the middle of the screen, at the zoom the map opens with. */
  centreOn(spot: WorldPoint): void {
    this.centre = { x: spot.x, z: spot.z };
    this.pixelsPerMetre = Math.min(window.innerWidth, window.innerHeight) / 2 / settings.startRangeMetres;
    this.keepInsideTheMap();
  }

  draw(player: WorldPoint, playerHeadingDegrees: number, targets: WorldPoint[] = []): void {
    const { context, canvas, colours } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pixelRatio = window.devicePixelRatio;
    if (canvas.width !== Math.round(width * pixelRatio) || canvas.height !== Math.round(height * pixelRatio)) {
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      this.keepInsideTheMap();
    }
    if (!this.needsRedraw) return;
    this.needsRedraw = false;

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = colours.ground;
    context.fillRect(0, 0, width, height);

    // From here on, draw in world metres. North (-z) is up, so no turning is needed.
    context.save();
    context.translate(width / 2, height / 2);
    context.scale(this.pixelsPerMetre, this.pixelsPerMetre);
    context.translate(-this.centre.x, -this.centre.z);
    // A little more than the screen, so a road that starts just off it is still drawn.
    const reachX = width / this.pixelsPerMetre;
    const reachZ = height / this.pixelsPerMetre;
    const isNear = (x: number, z: number) => Math.abs(x - this.centre.x) < reachX && Math.abs(z - this.centre.z) < reachZ;
    drawStreetsAndBuildings(context, this.areas, [], colours, isNear);
    const showsOuterStreets = this.pixelsPerMetre >= settings.outerCity.streetsFromPixelsPerMetre;
    if (showsOuterStreets) this.readOuterTiles(reachX / 2, reachZ / 2);
    else {
      context.strokeStyle = colours.road;
      for (const [widthMetres, roads] of this.bigRoads) {
        context.lineWidth = Math.max(widthMetres, settings.outerCity.thinnestRoadPixels / this.pixelsPerMetre);
        context.stroke(roads);
      }
    }
    const streets = [
      ...(this.pixelsPerMetre >= settings.outerCity.detailedMapFromPixelsPerMetre ? this.chunks : []),
      ...(showsOuterStreets ? [...this.outerTiles.values()].filter((tile) => tile !== null) : []),
    ];
    drawStreetsAndBuildings(context, NO_AREAS, streets, colours, isNear);
    context.restore();

    const onScreen = (spot: WorldPoint) => ({
      x: width / 2 + (spot.x - this.centre.x) * this.pixelsPerMetre,
      y: height / 2 + (spot.z - this.centre.z) * this.pixelsPerMetre,
    });
    this.drawNames(onScreen, isNear);
    for (const target of targets) {
      // A quest that is off the screen keeps its dot at the nearest edge, so the way to it is still shown.
      const dot = onScreen(target);
      const margin = settings.questDotEdgeMarginPixels;
      drawQuestDot(context, colours, Math.min(Math.max(dot.x, margin), width - margin), Math.min(Math.max(dot.y, margin), height - margin));
    }
    const arrow = onScreen(player);
    drawPlayerArrow(context, colours, arrow.x, arrow.y, playerHeadingDegrees);
  }

  /** Regions while zoomed out, roads always, galis once zoomed in; each along its road, and only where it fits. */
  private drawNames(onScreen: (spot: WorldPoint) => { x: number; y: number }, isNear: (x: number, z: number) => boolean): void {
    const { context, colours, pixelsPerMetre } = this;
    const { regionPixels, roadPixels, regionsUntilPixelsPerMetre, galisFromPixelsPerMetre, sameNameApartPixels } = settings.names;
    const drawnAt = new Map<string, Array<{ x: number; y: number }>>();
    const { fontFamily } = getComputedStyle(this.canvas);
    context.font = `600 ${roadPixels}px ${fontFamily}`;
    for (const stretch of this.namedStretches) {
      const { name, region } = stretch;
      const isGali = stretch.kind === 'gali';
      if ((isGali && pixelsPerMetre < galisFromPixelsPerMetre) || !isNear(stretch.from.x, stretch.from.z)) continue;
      // A stretch ends at the edge of its chunk, but a big road goes on past it: only a gali has to be as long as its name.
      if (isGali && stretch.metres * pixelsPerMetre < context.measureText(name).width + roadPixels) continue;
      const [from, to] = [onScreen(stretch.from), onScreen(stretch.to)];
      const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      // Every region has its own Gali 1.
      const key = isGali ? `${region}: ${name}` : name;
      const sameName = drawnAt.get(key) ?? [];
      if (sameName.some((spot) => Math.hypot(spot.x - middle.x, spot.y - middle.y) < sameNameApartPixels)) continue;
      const { namesApartPixels, streetsFromPixelsPerMetre } = settings.outerCity;
      if (stretch.isOuter ? stretch.kind !== 'main' && pixelsPerMetre < streetsFromPixelsPerMetre : pixelsPerMetre < settings.outerCity.detailedMapFromPixelsPerMetre) continue;
      if (stretch.isOuter && [...drawnAt.values()].flat().some((spot) => Math.hypot(spot.x - middle.x, spot.y - middle.y) < namesApartPixels)) continue;
      drawnAt.set(key, [...sameName, middle]);
      // Turned along the road, but never upside down.
      const [left, right] = from.x <= to.x ? [from, to] : [to, from];
      drawName(context, colours, name, middle, Math.atan2(right.y - left.y, right.x - left.x));
    }
    if (pixelsPerMetre > regionsUntilPixelsPerMetre || pixelsPerMetre < settings.outerCity.detailedMapFromPixelsPerMetre) return;
    context.font = `700 ${regionPixels}px ${fontFamily}`;
    const { bounds } = this.manifest;
    const regionsDrawnAt: Array<{ x: number; y: number }> = [];
    for (const { name, outline } of this.manifest.regions) {
      // Some regions reach far beyond the map: their name goes in the middle of what is on it.
      const corners = pointsFromFlat(outline).map(({ x, z }) => ({ x: Math.min(Math.max(x, bounds.minX), bounds.maxX), z: Math.min(Math.max(z, bounds.minZ), bounds.maxZ) }));
      const middle = onScreen(centreOf(corners));
      // Seen with the whole city the regions are so small that their names would lie on top of each other.
      if (pixelsPerMetre < settings.outerCity.streetsFromPixelsPerMetre && regionsDrawnAt.some((spot) => Math.hypot(spot.x - middle.x, spot.y - middle.y) < settings.outerCity.namesApartPixels)) continue;
      regionsDrawnAt.push(middle);
      drawName(context, colours, name, middle);
    }
  }

  /** Reads every chunk's streets and buildings once; the map fills in as they arrive. */
  private loadWholeMap(): void {
    if (this.hasStartedLoading) return;
    this.hasStartedLoading = true;
    this.loadOverview();
    for (const chunkKey of this.manifest.chunkKeys) {
      void fetch(gameFileAddress(`chunks/${chunkKey}.json`))
        .then((response) => response.json())
        .then((chunkFile) => {
          const chunk = chunkSchema.parse(chunkFile);
          // Only what a flat map draws is kept; the rest of all the chunk files would be a lot to hold on to.
          this.chunks.push({
            roads: chunk.roads.map((road) => ({ points: road.points, widthMetres: road.widthMetres })),
            buildings: chunk.buildings.map((building) => ({ footprint: building.footprint })),
          });
          for (const { name, kind, points } of chunk.roads) {
            if (!name) continue;
            this.addNamedStretch(name, kind, points, false);
          }
          this.sortNames();
          this.needsRedraw = true;
        });
    }
  }

  private addNamedStretch(name: string, kind: RoadKind, points: number[], isOuter: boolean): void {
    const [from, to] = [{ x: points[0], z: points[1] }, { x: points.at(-2)!, z: points.at(-1)! }];
    const region = isOuter ? '' : (regionAt({ x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 }, this.manifest.regions)?.name ?? '');
    this.namedStretches.push({ name, kind, isOuter, region, from, to, metres: Math.hypot(to.x - from.x, to.z - from.z) });
  }

  private sortNames(): void {
    this.namedStretches.sort((one, other) => Number(one.isOuter) - Number(other.isOuter) || other.metres - one.metres);
  }

  /** Reads the bigger roads, parks and water of the whole city. */
  private loadOverview(): void {
    this.outerCity.overview().then(
      (overview) => {
        for (const { kind, width, name, line } of overview.roads) {
          const points = unpackLine(line, MAP_CENTRE);
          const widthMetres = toMetres(width);
          if (!this.bigRoads.has(widthMetres)) this.bigRoads.set(widthMetres, new Path2D());
          const roads = this.bigRoads.get(widthMetres)!;
          roads.moveTo(points[0], points[1]);
          for (let index = 2; index < points.length; index += 2) roads.lineTo(points[index], points[index + 1]);
          // The detailed map has names of its own.
          if (name && !isWithin(this.manifest.bounds, { x: points[0], z: points[1] })) this.addNamedStretch(name, kind, points, true);
        }
        this.sortNames();
        this.areas = {
          nala: this.areas.nala,
          areas: [...overview.areas.map(({ kind, outline }) => ({ kind, outline: unpackLine(outline, MAP_CENTRE) })), ...this.areas.areas],
          waterLines: [...overview.waterLines.map(({ width, isNala, line }) => ({ widthMetres: toMetres(width), points: unpackLine(line, MAP_CENTRE), isNala })), ...this.areas.waterLines],
        };
        this.needsRedraw = true;
      },
      // Without signal the map still shows the detailed part, and tries again the next time it is opened.
      () => (this.hasStartedLoading = this.chunks.length > 0),
    );
  }

  /** Galis and houses of the outer city that are on the screen now, `reach` metres to each side of its middle. */
  private readOuterTiles(reachX: number, reachZ: number): void {
    const onScreen = new Set<string>();
    for (let x = this.centre.x - reachX; x < this.centre.x + reachX + tileSizeMetres; x += tileSizeMetres) {
      for (let z = this.centre.z - reachZ; z < this.centre.z + reachZ + tileSizeMetres; z += tileSizeMetres) {
        const key = tileKeyAt(x, z);
        const corner = cornerOfTile(key);
        if (this.outerCity.hasTile(key) && corner.x < this.centre.x + reachX && corner.z < this.centre.z + reachZ) onScreen.add(key);
      }
    }
    for (const key of onScreen) {
      if (this.outerTiles.has(key)) continue;
      this.outerTiles.set(key, null);
      this.outerCity.flatTile(key).then(
        (tile) => {
          this.outerTiles.set(key, tile);
          this.needsRedraw = true;
        },
        () => this.outerTiles.delete(key),
      );
    }
    for (const key of this.outerTiles.keys()) if (this.outerTiles.size > settings.outerCity.tilesKept && !onScreen.has(key)) this.outerTiles.delete(key);
  }

  private holdPointer(event: PointerEvent): void {
    this.canvas.setPointerCapture(event.pointerId);
    this.heldPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  private movePointer(event: PointerEvent): void {
    const before = this.heldPointers.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    const otherFinger = [...this.heldPointers].find(([pointerId]) => pointerId !== event.pointerId)?.[1];
    if (otherFinger) {
      // Two fingers: the map grows or shrinks as they move apart or together, about the point between them.
      const spreadBefore = Math.hypot(before.x - otherFinger.x, before.y - otherFinger.y);
      const spreadNow = Math.hypot(now.x - otherFinger.x, now.y - otherFinger.y);
      if (spreadBefore > 0) this.zoomAbout((now.x + otherFinger.x) / 2, (now.y + otherFinger.y) / 2, spreadNow / spreadBefore);
    } else {
      // One finger or the mouse: the map follows it.
      this.centre.x -= (now.x - before.x) / this.pixelsPerMetre;
      this.centre.z -= (now.y - before.y) / this.pixelsPerMetre;
      this.keepInsideTheMap();
    }
    this.heldPointers.set(event.pointerId, now);
  }

  /** Zooms so the world point under (screenX, screenY) stays under it. */
  private zoomAbout(screenX: number, screenY: number, factor: number): void {
    const fromMiddleX = screenX - this.canvas.clientWidth / 2;
    const fromMiddleY = screenY - this.canvas.clientHeight / 2;
    const worldX = this.centre.x + fromMiddleX / this.pixelsPerMetre;
    const worldZ = this.centre.z + fromMiddleY / this.pixelsPerMetre;
    this.pixelsPerMetre *= factor;
    this.keepInsideTheMap();
    this.centre.x = worldX - fromMiddleX / this.pixelsPerMetre;
    this.centre.z = worldZ - fromMiddleY / this.pixelsPerMetre;
    this.keepInsideTheMap();
  }

  /** Stops the zoom at "the whole colony fits" and at the closest allowed, and the middle of the screen at the map's edges. */
  private keepInsideTheMap(): void {
    const { bounds } = this.outerCity;
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    const wholeMapFits = Math.min(width / (bounds.maxX - bounds.minX), height / (bounds.maxZ - bounds.minZ));
    const closest = Math.min(width, height) / 2 / settings.closestRangeMetres;
    this.pixelsPerMetre = Math.min(Math.max(this.pixelsPerMetre, wholeMapFits), closest);
    this.centre.x = Math.min(Math.max(this.centre.x, bounds.minX), bounds.maxX);
    this.centre.z = Math.min(Math.max(this.centre.z, bounds.minZ), bounds.maxZ);
    this.needsRedraw = true;
  }
}
