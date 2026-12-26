// Reads what the player is asking for: keyboard (WASD/arrows, Shift to run), mouse or
// finger drag to turn the camera, scroll to zoom, and on phones the controls in touchControls.ts.

import { character } from '../config/worldConfig';
import { isTouchScreen } from '../game/controlPreferences';
import { TouchControls } from './touchControls';

export interface Movement {
  /** -1 (back) to 1 (forward), relative to where the camera faces. */
  forward: number;
  /** -1 (left) to 1 (right). */
  right: number;
  running: boolean;
}

export interface CameraChanges {
  turnDegrees: number;
  tiltDegrees: number;
  zoomFactor: number;
}

// How much a drag of one pixel turns the camera: character.json → camera.dragDegreesPerPixel.
const DEGREES_PER_PIXEL = character.camera.dragDegreesPerPixel;

export class PlayerInput {
  enabled = true;
  private readonly keysDown = new Set<string>();
  /** Through the player's eyes a click hands the mouse to the game, and moving it looks around, until Esc. */
  private mouseMayLook = false;
  /** The thumbs' controls; null where there is no touch screen. */
  readonly touch: TouchControls | null = null;
  private pending: CameraChanges = { turnDegrees: 0, tiltDegrees: 0, zoomFactor: 1 };
  // One-press actions (F to get in or out, E to talk, H for the horn, Space to jump, C to crouch, V for the view), kept until the game asks for them.
  private actionPressed = false;
  private talkPressed = false;
  private hornPressed = false;
  private jumpPressed = false;
  private crouchPressed = false;
  private viewPressed = false;

  constructor(canvas: HTMLCanvasElement, touchControls: HTMLElement) {
    window.addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement) return;
      this.keysDown.add(event.code);
      // Space would also scroll the page or press the last button clicked.
      if (event.code === 'Space' && this.enabled) event.preventDefault();
      // Holding a key down repeats it; one press should be one action. Presses while the
      // game isn't listening (talking, menus) are dropped, so they don't fire afterwards.
      if (event.repeat || !this.enabled) return;
      if (event.code === 'KeyF') this.actionPressed = true;
      if (event.code === 'KeyE') this.talkPressed = true;
      if (event.code === 'KeyH') this.hornPressed = true;
      if (event.code === 'Space') this.jumpPressed = true;
      if (event.code === 'KeyC') this.crouchPressed = true;
      if (event.code === 'KeyV') this.viewPressed = true;
    });
    window.addEventListener('keyup', (event) => this.keysDown.delete(event.code));
    // Letting go of the window (alt-tab) shouldn't leave a key stuck "down".
    window.addEventListener('blur', () => this.keysDown.clear());

    let dragging: { pointerId: number; x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (event) => {
      if (!this.enabled) return;
      if (document.pointerLockElement === canvas) return;
      dragging = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
      // Only after setPointerCapture, which fails once the mouse is asked for. Some browsers refuse the mouse, or do so shortly after Esc; dragging works then.
      if (this.mouseMayLook) void Promise.resolve(canvas.requestPointerLock()).catch(() => undefined);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (document.pointerLockElement === canvas) {
        if (this.enabled) this.look(event.movementX, event.movementY, character.camera.firstPerson.lookDegreesPerPixel);
        return;
      }
      if (!dragging || event.pointerId !== dragging.pointerId) return;
      this.look(event.clientX - dragging.x, event.clientY - dragging.y, event.pointerType === 'touch' ? DEGREES_PER_PIXEL.finger : DEGREES_PER_PIXEL.mouse);
      dragging = { ...dragging, x: event.clientX, y: event.clientY };
    });
    const stopDragging = () => (dragging = null);
    canvas.addEventListener('pointerup', stopDragging);
    canvas.addEventListener('pointercancel', stopDragging);
    canvas.addEventListener(
      'wheel',
      (event) => {
        if (!this.enabled) return;
        event.preventDefault();
        this.pending.zoomFactor *= Math.exp(event.deltaY * character.camera.wheelZoomPerPixel);
      },
      { passive: false },
    );

    if (isTouchScreen) {
      this.touch = new TouchControls(touchControls, {
        jump: () => (this.jumpPressed = true),
        crouch: () => (this.crouchPressed = true),
        talk: () => (this.talkPressed = true),
        vehicle: () => (this.actionPressed = true),
        horn: () => (this.hornPressed = true),
        view: () => (this.viewPressed = true),
        look: (pixelsRight, pixelsDown) => this.look(pixelsRight, pixelsDown, DEGREES_PER_PIXEL.finger),
      });
    }
  }

  /** Called every frame: whether the player sees through their own eyes now and is not in a menu. */
  letMouseLook(mayLook: boolean): void {
    this.mouseMayLook = mayLook && this.touch === null;
    if (!this.mouseMayLook && document.pointerLockElement) document.exitPointerLock();
  }

  /** True while the mouse should be the game's. */
  get isMouseWanted(): boolean {
    return this.mouseMayLook;
  }

  private look(pixelsRight: number, pixelsDown: number, degreesPerPixel: { turn: number; tilt: number }): void {
    this.pending.turnDegrees += pixelsRight * degreesPerPixel.turn;
    this.pending.tiltDegrees += pixelsDown * degreesPerPixel.tilt;
  }

  /** True once per press of F (or the get-in/out button). */
  takeActionPress(): boolean {
    const pressed = this.actionPressed;
    this.actionPressed = false;
    return pressed && this.enabled;
  }

  /** True once per press of E (or the action button while it says "talk"). */
  takeTalkPress(): boolean {
    const pressed = this.talkPressed;
    this.talkPressed = false;
    return pressed && this.enabled;
  }

  /** True once per press of H (or the horn button). */
  takeHornPress(): boolean {
    const pressed = this.hornPressed;
    this.hornPressed = false;
    return pressed && this.enabled;
  }

  /** True once per press of Space (or the jump button). */
  takeJumpPress(): boolean {
    const pressed = this.jumpPressed;
    this.jumpPressed = false;
    return pressed && this.enabled;
  }

  /** True once per press of C (or the crouch button). */
  takeCrouchPress(): boolean {
    const pressed = this.crouchPressed;
    this.crouchPressed = false;
    return pressed && this.enabled;
  }

  /** True once per press of V (or the camera button). */
  takeViewPress(): boolean {
    const pressed = this.viewPressed;
    this.viewPressed = false;
    return pressed && this.enabled;
  }

  readMovement(): Movement {
    if (!this.enabled) return { forward: 0, right: 0, running: false };
    const pressed = (...codes: string[]) => codes.some((code) => this.keysDown.has(code));
    const keyboardForward = (pressed('KeyW', 'ArrowUp') ? 1 : 0) - (pressed('KeyS', 'ArrowDown') ? 1 : 0);
    const keyboardRight = (pressed('KeyD', 'ArrowRight') ? 1 : 0) - (pressed('KeyA', 'ArrowLeft') ? 1 : 0);
    const thumbs = this.touch?.read() ?? { forward: 0, right: 0, running: false };
    return {
      forward: Math.max(-1, Math.min(1, keyboardForward + thumbs.forward)),
      right: Math.max(-1, Math.min(1, keyboardRight + thumbs.right)),
      running: pressed('ShiftLeft', 'ShiftRight') || thumbs.running,
    };
  }

  /** Camera turns and zooms asked for since the last call. */
  takeCameraChanges(): CameraChanges {
    const changes = this.pending;
    this.pending = { turnDegrees: 0, tiltDegrees: 0, zoomFactor: 1 };
    return changes;
  }
}
