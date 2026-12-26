// The controls on phones and tablets (the elements are in index.html, their look in style.css).
// Left thumb: walking or steering, in whichever way the player picked (controlPreferences.ts).
// Right thumb: sprint, jump and crouch on foot, gas and brake in a vehicle. The rest of the screen looks around.

import { driving, streetStyles, touchControls } from '../config/worldConfig';
import { controlChoice, onControlsChanged, sprintControl } from '../game/controlPreferences';

const { stick, arrows, wheel, text } = touchControls;

export interface TouchActions {
  jump(): void;
  crouch(): void;
  talk(): void;
  vehicle(): void;
  horn(): void;
  view(): void;
  /** The thumb moved this many pixels to look around. */
  look(pixelsRight: number, pixelsDown: number): void;
}

type OfferedButton = 'talk' | 'vehicle' | 'horn';

const LETTING_GO = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;
const clampToOne = (value: number) => Math.max(-1, Math.min(1, value));

export class TouchControls {
  /** With "push the stick" chosen: not while crouching, because running stands the player up. */
  pushingRuns = true;
  private isInVehicle = false;
  private isOnTwoWheeler = false;
  private push = { forward: 0, right: 0 };
  private readonly pedals = { gas: false, brake: false };
  private isSprinting = false;
  private letGoOfEverything: () => void = () => {};
  private readonly offeredButtons: Record<OfferedButton, HTMLButtonElement>;

  constructor(private readonly container: HTMLElement, actions: TouchActions) {
    container.hidden = false;
    const letGoLeft = this.listenToLeftThumb();
    const letGoSprint = this.listenToSprint(actions);
    const letGoPedals = this.listenToPedals();
    this.letGoOfEverything = () => {
      letGoLeft();
      letGoSprint();
      letGoPedals();
    };
    // Leaving the page (a call, another app) lets go of everything, like the keys on a computer.
    window.addEventListener('blur', () => this.letGoOfEverything());

    const pressing = (id: string, label: string, onPress: () => void) => {
      const button = this.button(id, label);
      button.addEventListener('pointerdown', onPress);
      return button;
    };
    pressing('#jump-button', text.jumpButton, actions.jump);
    pressing('#view-button', driving.text.viewButton, actions.view);
    pressing('#crouch-button', text.crouchButton, () => {
      // A sprint that was tapped on would stand the player straight up again.
      this.setSprinting(false);
      actions.crouch();
    });
    this.offeredButtons = {
      talk: pressing('#talk-button', '', actions.talk),
      vehicle: pressing('#vehicle-button', '', actions.vehicle),
      horn: pressing('#horn-button', driving.text.hornButton, actions.horn),
    };

    this.showChoices();
    onControlsChanged(() => {
      this.letGoOfEverything();
      this.showChoices();
    });
  }

  /** What the player sits in, or null on foot. */
  setVehicle(vehicleType: string | null): void {
    this.isInVehicle = vehicleType !== null;
    this.isOnTwoWheeler = vehicleType !== null && driving.bodyLean.twoWheelers.includes(streetStyles.vehicles[vehicleType].kind);
    // A thumb still held from walking must not steer, and one held in a menu is long gone.
    this.letGoOfEverything();
    this.showChoices();
  }

  /** Two-wheelers have a handlebar, no wheel to turn: always the two arrows. */
  private steerWith() {
    return this.isOnTwoWheeler ? 'arrows' : controlChoice('steerWith').id;
  }

  /** What the thumbs ask for right now, like playerInput's Movement. */
  read(): { forward: number; right: number; running: boolean } {
    if (this.isInVehicle) return { forward: this.pedals.brake ? -1 : Number(this.pedals.gas), right: this.push.right, running: false };
    const pushedAllTheWay = Math.hypot(this.push.forward, this.push.right) >= stick.runFromShare;
    return { ...this.push, running: sprintControl().id === 'push' ? this.pushingRuns && pushedAllTheWay : this.isSprinting };
  }

  /** Which of these can be used right now, by its name; the others are hidden. */
  offerButtons(labels: Partial<Record<OfferedButton, string>>): void {
    for (const which of ['talk', 'vehicle', 'horn'] as const) {
      const offered = this.offeredButtons[which];
      const label = labels[which];
      // Called every frame, so only touch the page when something changes.
      if (offered.hidden !== (label === undefined)) offered.hidden = label === undefined;
      if (label !== undefined && offered.getAttribute('aria-label') !== label) offered.setAttribute('aria-label', label);
    }
  }

  /** style.css shows the parts that belong to what was chosen. */
  private showChoices(): void {
    Object.assign(this.container.dataset, { walkWith: controlChoice('walkWith').id, steerWith: this.steerWith(), sprintWith: sprintControl().id });
    this.container.style.setProperty('--size', String(controlChoice('buttonSize').scale));
  }

  private button(id: string, label: string): HTMLButtonElement {
    const button = this.container.querySelector<HTMLButtonElement>(id)!;
    button.setAttribute('aria-label', label);
    return button;
  }

  private listenToLeftThumb(): () => void {
    const zone = this.container.querySelector<HTMLElement>('#move-zone')!;
    const part = (selector: string) => zone.querySelector<HTMLElement>(selector)!;
    // The stick and the slider come to the thumb; the arrows and the wheel stay where they are.
    const followers = { stick: part('#walk-stick'), slider: part('#steer-slider') };
    const walkArrows = part('#walk-arrows');
    const steerArrows = part('#steer-arrows');
    const steeringWheel = part('#steer-wheel');
    const lightUp = (arrowsShown: HTMLElement, held: string[]) => {
      for (const arrow of arrowsShown.querySelectorAll<SVGElement>('[data-way]')) arrow.classList.toggle('is-held', held.includes(arrow.dataset.way!));
    };

    let thumb: { pointerId: number; landedX: number; landedY: number; wheelAngle: number } | null = null;
    let wheelTurnedDegrees = 0;
    const middleOf = (element: HTMLElement) => {
      const bounds = element.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    };
    const wheelAngleAt = (event: PointerEvent) => {
      const middle = middleOf(steeringWheel);
      return (Math.atan2(event.clientY - middle.y, event.clientX - middle.x) * 180) / Math.PI;
    };

    const moveFollower = (follower: HTMLElement, event: PointerEvent, isSlider: boolean) => {
      let offsetX = event.clientX - thumb!.landedX;
      // Steering is left and right only: a thumb that drifts up or down must not weaken it.
      let offsetY = isSlider ? 0 : event.clientY - thumb!.landedY;
      const reach = stick.reachPixels * controlChoice('buttonSize').scale;
      const shortenBy = Math.min(1, reach / Math.max(1, Math.hypot(offsetX, offsetY)));
      offsetX *= shortenBy;
      offsetY *= shortenBy;
      follower.querySelector<HTMLElement>('.knob')!.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
      const [right, forward] = [offsetX / reach, -offsetY / reach];
      if (Math.hypot(right, forward) <= stick.ignoreBelowShare) this.push = { forward: 0, right: 0 };
      else this.push = { forward, right: isSlider ? Math.sign(right) * Math.abs(right) ** stick.fineSteeringPower : right };
    };

    const pressWalkArrows = (event: PointerEvent) => {
      const middle = middleOf(walkArrows);
      const [across, down] = [event.clientX - middle.x, event.clientY - middle.y];
      const isOnArrow = Math.hypot(across, down) > arrows.ignoreBelowPixels;
      // Between two arrows presses both, so all eight directions can be walked.
      const eighthOfTurn = Math.round(Math.atan2(across, -down) / (Math.PI / 4)) * (Math.PI / 4);
      const [right, forward] = isOnArrow ? [Math.sin(eighthOfTurn), Math.cos(eighthOfTurn)] : [0, 0];
      this.push = { forward, right };
      lightUp(walkArrows, [forward > 0.1 ? 'up' : '', forward < -0.1 ? 'down' : '', right > 0.1 ? 'right' : '', right < -0.1 ? 'left' : '']);
    };

    const turnWheel = (event: PointerEvent) => {
      const angle = wheelAngleAt(event);
      // The short way round, also across the point where the angle jumps from 180 to -180.
      wheelTurnedDegrees += ((angle - thumb!.wheelAngle + 540) % 360) - 180;
      thumb!.wheelAngle = angle;
      wheelTurnedDegrees = clampToOne(wheelTurnedDegrees / wheel.fullTurnDegrees) * wheel.fullTurnDegrees;
      steeringWheel.style.transform = `rotate(${wheelTurnedDegrees}deg)`;
      this.push = { forward: 0, right: wheelTurnedDegrees / wheel.fullTurnDegrees };
    };

    const follow = (event: PointerEvent) => {
      if (!this.isInVehicle) {
        if (controlChoice('walkWith').id === 'arrows') pressWalkArrows(event);
        else moveFollower(followers.stick, event, false);
        return;
      }
      const steerWith = this.steerWith();
      if (steerWith === 'slider') moveFollower(followers.slider, event, true);
      else if (steerWith === 'wheel') turnWheel(event);
      else {
        const goesRight = event.clientX > middleOf(steerArrows).x;
        this.push = { forward: 0, right: goesRight ? 1 : -1 };
        lightUp(steerArrows, [goesRight ? 'right' : 'left']);
      }
    };

    const letGo = () => {
      thumb = null;
      wheelTurnedDegrees = 0;
      this.push = { forward: 0, right: 0 };
      // "Tap on" lasts until the player stops walking.
      if (sprintControl().id === 'tap') this.setSprinting(false);
      steeringWheel.style.transform = '';
      steeringWheel.classList.remove('is-held');
      lightUp(walkArrows, []);
      lightUp(steerArrows, []);
      for (const follower of Object.values(followers)) {
        follower.classList.remove('is-held');
        follower.style.transform = '';
        follower.querySelector<HTMLElement>('.knob')!.style.transform = '';
      }
    };

    zone.addEventListener('pointerdown', (event) => {
      if (thumb) return;
      zone.setPointerCapture(event.pointerId);
      thumb = { pointerId: event.pointerId, landedX: event.clientX, landedY: event.clientY, wheelAngle: wheelAngleAt(event) };
      steeringWheel.classList.add('is-held');
      for (const follower of Object.values(followers)) {
        const resting = middleOf(follower);
        follower.style.transform = `translate(${event.clientX - resting.x}px, ${event.clientY - resting.y}px)`;
        follower.classList.add('is-held');
      }
      follow(event);
    });
    zone.addEventListener('pointermove', (event) => {
      if (event.pointerId === thumb?.pointerId) follow(event);
    });
    for (const eventName of LETTING_GO) {
      zone.addEventListener(eventName, (event) => {
        if (event.pointerId === thumb?.pointerId) letGo();
      });
    }
    return letGo;
  }

  private setSprinting(isSprinting: boolean): void {
    this.isSprinting = isSprinting;
    this.container.querySelector('#sprint-button')!.classList.toggle('is-held', isSprinting);
  }

  private listenToSprint(actions: TouchActions): () => void {
    const button = this.button('#sprint-button', text.sprintButton);
    let thumb: { pointerId: number; x: number; y: number } | null = null;
    const letGo = () => {
      thumb = null;
      this.setSprinting(false);
    };
    button.addEventListener('pointerdown', (event) => {
      button.setPointerCapture(event.pointerId);
      thumb = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      this.setSprinting(sprintControl().id === 'tap' ? !this.isSprinting : true);
    });
    // The thumb that holds sprint is the one that looks around, so it can do both at once.
    button.addEventListener('pointermove', (event) => {
      if (event.pointerId !== thumb?.pointerId) return;
      actions.look(event.clientX - thumb.x, event.clientY - thumb.y);
      thumb = { ...thumb, x: event.clientX, y: event.clientY };
    });
    for (const eventName of LETTING_GO) {
      button.addEventListener(eventName, (event) => {
        if (event.pointerId !== thumb?.pointerId) return;
        thumb = null;
        if (sprintControl().id !== 'tap') this.setSprinting(false);
      });
    }
    return letGo;
  }

  /** Both pedals listen as one, so a thumb can slide from gas to brake without lifting. */
  private listenToPedals(): () => void {
    const pedalButtons = { gas: this.button('#gas-button', driving.text.gasButton), brake: this.button('#brake-button', driving.text.brakeButton) };
    pedalButtons.gas.textContent = driving.text.gasButton;
    pedalButtons.brake.textContent = driving.text.brakeButton;
    const pedalArea = this.container.querySelector<HTMLElement>('.pedals')!;
    const pedalOfFinger = new Map<number, 'gas' | 'brake'>();
    const showPedals = () => {
      for (const which of ['gas', 'brake'] as const) {
        this.pedals[which] = [...pedalOfFinger.values()].includes(which);
        pedalButtons[which].classList.toggle('is-held', this.pedals[which]);
      }
    };
    const press = (event: PointerEvent) => {
      pedalOfFinger.set(event.pointerId, event.clientX < pedalButtons.gas.getBoundingClientRect().left ? 'brake' : 'gas');
      showPedals();
    };
    pedalArea.addEventListener('pointerdown', (event) => {
      pedalArea.setPointerCapture(event.pointerId);
      press(event);
    });
    pedalArea.addEventListener('pointermove', (event) => {
      if (pedalOfFinger.has(event.pointerId)) press(event);
    });
    for (const eventName of LETTING_GO) {
      pedalArea.addEventListener(eventName, (event) => {
        pedalOfFinger.delete(event.pointerId);
        showPedals();
      });
    }
    return () => {
      pedalOfFinger.clear();
      showPedals();
    };
  }
}
