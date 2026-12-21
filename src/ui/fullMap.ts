// The full-screen 2D map on the pause menu's Map tab: the whole colony seen from above, north up.
// Drag to pan, scroll or pinch to zoom. The player's arrow and the quest dot are the mini-map's.
// The streets and buildings are read from the same chunk files the 3D world uses, the first time the map opens.

import { character } from '../config/worldConfig';
import { chunkSchema, type MapManifest } from '../schema/mapOutputSchemas';
import type { WorldPoint } from '../world/projection';
import { drawPlayerArrow, drawQuestDot, drawStreetsAndBuildings, readMapColours, type FlatMapChunk, type MapColours } from './mapDrawing';

const settings = character.fullMap;

export class FullMap {
  private readonly context: CanvasRenderingContext2D;
  private readonly colours: MapColours;
  private readonly chunks: FlatMapChunk[] = [];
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
  ) {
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
    drawStreetsAndBuildings(context, this.manifest, this.chunks, colours, isNear);
    context.restore();

    const onScreen = (spot: WorldPoint) => ({
      x: width / 2 + (spot.x - this.centre.x) * this.pixelsPerMetre,
      y: height / 2 + (spot.z - this.centre.z) * this.pixelsPerMetre,
    });
    for (const target of targets) {
      // A quest that is off the screen keeps its dot at the nearest edge, so the way to it is still shown.
      const dot = onScreen(target);
      const margin = settings.questDotEdgeMarginPixels;
      drawQuestDot(context, colours, Math.min(Math.max(dot.x, margin), width - margin), Math.min(Math.max(dot.y, margin), height - margin));
    }
    const arrow = onScreen(player);
    drawPlayerArrow(context, colours, arrow.x, arrow.y, playerHeadingDegrees);
  }

  /** Reads every chunk's streets and buildings once; the map fills in as they arrive. */
  private loadWholeMap(): void {
    if (this.hasStartedLoading) return;
    this.hasStartedLoading = true;
    for (const chunkKey of this.manifest.chunkKeys) {
      void fetch(`${import.meta.env.BASE_URL}chunks/${chunkKey}.json`)
        .then((response) => response.json())
        .then((chunkFile) => {
          const chunk = chunkSchema.parse(chunkFile);
          // Only what a flat map draws is kept; the rest of 72 chunk files would be a lot to hold on to.
          this.chunks.push({
            roads: chunk.roads.map((road) => ({ points: road.points, widthMetres: road.widthMetres })),
            buildings: chunk.buildings.map((building) => ({ footprint: building.footprint })),
          });
          this.needsRedraw = true;
        });
    }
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
    const { bounds } = this.manifest;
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
