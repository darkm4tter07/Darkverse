// Reads what the player is asking for: keyboard (WASD/arrows, Shift to run), mouse or
// finger drag to turn the camera, scroll to zoom, and an on-screen joystick on phones.

import { character } from '../config/worldConfig';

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
const JOYSTICK_RADIUS_PIXELS = character.movement.joystickReachPixels;

export class PlayerInput {
  enabled = true;
  private readonly keysDown = new Set<string>();
  private joystick = { forward: 0, right: 0 };
  private runButtonHeld = false;
  private pending: CameraChanges = { turnDegrees: 0, tiltDegrees: 0, zoomFactor: 1 };
  // One-press actions (F to get in or out, E to talk, H for the horn, Space to jump, C to crouch), kept until the game asks for them.
  private actionPressed = false;
  private talkPressed = false;
  private hornPressed = false;
  private jumpPressed = false;
  private crouchPressed = false;
  // On phones one button does both: it talks when the prompt is about talking, otherwise gets in or out.
  private actionButtonTalks = false;
  private actionButton: HTMLButtonElement | null = null;
  private hornButton: HTMLButtonElement | null = null;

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
    });
    window.addEventListener('keyup', (event) => this.keysDown.delete(event.code));
    // Letting go of the window (alt-tab) shouldn't leave a key stuck "down".
    window.addEventListener('blur', () => this.keysDown.clear());

    let dragging: { pointerId: number; x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (event) => {
      if (!this.enabled) return;
      dragging = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!dragging || event.pointerId !== dragging.pointerId) return;
      this.pending.turnDegrees += (event.clientX - dragging.x) * DEGREES_PER_PIXEL.turn;
      this.pending.tiltDegrees += (event.clientY - dragging.y) * DEGREES_PER_PIXEL.tilt;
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

    if (window.matchMedia('(pointer: coarse)').matches) this.buildTouchControls(touchControls);
  }

  /** On phones: a joystick bottom-left, and the run, jump and crouch buttons bottom-right. */
  private buildTouchControls(container: HTMLElement): void {
    container.hidden = false;
    const base = document.createElement('div');
    base.className = 'joystick';
    const knob = document.createElement('div');
    knob.className = 'joystick-knob';
    base.append(knob);

    const runButton = document.createElement('button');
    runButton.className = 'run-button';
    runButton.textContent = character.text.runButton;
    const onFootButton = (className: string, label: string, onPress: () => void) => {
      const button = document.createElement('button');
      button.className = className;
      button.textContent = label;
      button.addEventListener('pointerdown', onPress);
      return button;
    };
    const jumpButton = onFootButton('jump-button', character.text.jumpButton, () => (this.jumpPressed = true));
    const crouchButton = onFootButton('crouch-button', character.text.crouchButton, () => (this.crouchPressed = true));
    container.append(base, runButton, jumpButton, crouchButton);

    const moveKnob = (event: PointerEvent) => {
      const bounds = base.getBoundingClientRect();
      let offsetX = event.clientX - (bounds.left + bounds.width / 2);
      let offsetY = event.clientY - (bounds.top + bounds.height / 2);
      const distance = Math.hypot(offsetX, offsetY);
      if (distance > JOYSTICK_RADIUS_PIXELS) {
        offsetX *= JOYSTICK_RADIUS_PIXELS / distance;
        offsetY *= JOYSTICK_RADIUS_PIXELS / distance;
      }
      knob.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
      this.joystick = { forward: -offsetY / JOYSTICK_RADIUS_PIXELS, right: offsetX / JOYSTICK_RADIUS_PIXELS };
    };
    const releaseKnob = () => {
      knob.style.transform = '';
      this.joystick = { forward: 0, right: 0 };
    };
    base.addEventListener('pointerdown', (event) => {
      base.setPointerCapture(event.pointerId);
      moveKnob(event);
    });
    base.addEventListener('pointermove', (event) => {
      if (base.hasPointerCapture(event.pointerId)) moveKnob(event);
    });
    base.addEventListener('pointerup', releaseKnob);
    base.addEventListener('pointercancel', releaseKnob);

    runButton.addEventListener('pointerdown', () => (this.runButtonHeld = true));
    for (const eventName of ['pointerup', 'pointercancel', 'pointerleave']) runButton.addEventListener(eventName, () => (this.runButtonHeld = false));

    // Get in / get out, and the horn: shown only when they apply (see showActionButton / showHornButton).
    this.actionButton = document.createElement('button');
    this.actionButton.className = 'action-button';
    this.actionButton.hidden = true;
    this.actionButton.addEventListener('pointerdown', () => {
      if (this.actionButtonTalks) this.talkPressed = true;
      else this.actionPressed = true;
    });
    this.hornButton = document.createElement('button');
    this.hornButton.className = 'horn-button';
    this.hornButton.hidden = true;
    this.hornButton.addEventListener('pointerdown', () => (this.hornPressed = true));
    container.append(this.actionButton, this.hornButton);
  }

  /** On phones: the action button with this label, or hidden when `label` is null. `talks` makes it act like E instead of F. */
  showActionButton(label: string | null, talks = false): void {
    this.actionButtonTalks = talks;
    if (!this.actionButton) return;
    this.actionButton.hidden = label === null;
    // Called every frame, so only touch the page when the label changes.
    if (label !== null && this.actionButton.textContent !== label) this.actionButton.textContent = label;
  }

  /** On phones: the horn button with this label, or hidden when `label` is null. */
  showHornButton(label: string | null): void {
    if (!this.hornButton) return;
    this.hornButton.hidden = label === null;
    if (label !== null && this.hornButton.textContent !== label) this.hornButton.textContent = label;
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

  readMovement(): Movement {
    if (!this.enabled) return { forward: 0, right: 0, running: false };
    const pressed = (...codes: string[]) => codes.some((code) => this.keysDown.has(code));
    const keyboardForward = (pressed('KeyW', 'ArrowUp') ? 1 : 0) - (pressed('KeyS', 'ArrowDown') ? 1 : 0);
    const keyboardRight = (pressed('KeyD', 'ArrowRight') ? 1 : 0) - (pressed('KeyA', 'ArrowLeft') ? 1 : 0);
    return {
      forward: Math.max(-1, Math.min(1, keyboardForward + this.joystick.forward)),
      right: Math.max(-1, Math.min(1, keyboardRight + this.joystick.right)),
      running: pressed('ShiftLeft', 'ShiftRight') || this.runButtonHeld,
    };
  }

  /** Camera turns and zooms asked for since the last call. */
  takeCameraChanges(): CameraChanges {
    const changes = this.pending;
    this.pending = { turnDegrees: 0, tiltDegrees: 0, zoomFactor: 1 };
    return changes;
  }
}
