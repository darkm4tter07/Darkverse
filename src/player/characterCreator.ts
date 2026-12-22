// The "Create your character" panel: name plus looks, every option from
// data/config/character.json. Each change is shown live on the figure beside the panel.

import { character, colourHex } from '../config/worldConfig';
import { make } from '../ui/dom';
import { characterLooksSchema, type CharacterLooks } from './characterLooks';

const creatorScreen = document.querySelector<HTMLDivElement>('#character-creator')!;
const { options, text } = character;

interface CreatorCallbacks {
  /** Called on every change, so the figure can be redrawn. */
  onChange(looks: CharacterLooks): void;
  /** Called when the player is happy with a valid name and looks. */
  onDone(looks: CharacterLooks): void;
  /** Called when the player backs out; nothing they picked is kept. */
  onCancel(): void;
}

const pickAtRandom = (choices: string[]) => choices[Math.floor(Math.random() * choices.length)];

export function openCharacterCreator(startingLooks: CharacterLooks, isNewCharacter: boolean, callbacks: CreatorCallbacks): void {
  const looks = { ...startingLooks };
  const close = () => (creatorScreen.hidden = true);

  const backButton = make('button', 'btn btn-quiet creator-back', text.backButton);
  backButton.addEventListener('click', () => {
    close();
    callbacks.onCancel();
  });

  const nameInput = make('input', 'creator-name');
  nameInput.value = looks.name;
  nameInput.placeholder = text.namePlaceholder;
  nameInput.maxLength = character.nameLengthMax;
  nameInput.addEventListener('input', () => (looks.name = nameInput.value));
  const nameRow = make('label', 'creator-row');
  nameRow.append(make('span', 'creator-caption', text.nameLabel), nameInput);
  const nameProblem = make('div', 'creator-problem');

  // Each row redraws its own "chosen" mark; Randomise calls them all.
  const redrawRows: Array<() => void> = [];

  /** A row of buttons; `optionLook` draws each button as a word (chip) or a colour swatch. */
  const choiceRow = (caption: string, values: string[], current: () => string, optionLook: (value: string, button: HTMLButtonElement) => void, choose: (value: string) => void) => {
    const buttons = values.map((value) => {
      const button = make('button');
      optionLook(value, button);
      button.addEventListener('click', () => {
        choose(value);
        redraw();
        callbacks.onChange({ ...looks });
      });
      return button;
    });
    const redraw = () => buttons.forEach((button, buttonIndex) => button.classList.toggle('on', values[buttonIndex] === current()));
    redraw();
    redrawRows.push(redraw);

    const choices = make('div', 'creator-choices');
    choices.append(...buttons);
    const row = make('div', 'creator-row');
    row.append(make('span', 'creator-caption', caption), choices);
    return row;
  };
  const asWord = (labels: Array<{ id: string; label: string }>) => (value: string, button: HTMLButtonElement) => {
    button.className = 'chip';
    button.textContent = labels.find((option) => option.id === value)?.label ?? value;
  };
  const asSwatch = (colourName: string, button: HTMLButtonElement) => {
    button.className = 'sw';
    button.style.backgroundColor = colourHex(colourName);
    button.title = colourName;
  };
  const idsOf = (choices: Array<{ id: string }>) => choices.map((option) => option.id);

  const rows = [
    choiceRow(text.bodyTypeLabel, idsOf(options.bodyTypes), () => looks.bodyType, asWord(options.bodyTypes), (value) => (looks.bodyType = value)),
    choiceRow(text.skinColourLabel, options.skinColours, () => looks.skinColour, asSwatch, (value) => (looks.skinColour = value)),
    choiceRow(text.hairStyleLabel, idsOf(options.hairStyles), () => looks.hairStyle, asWord(options.hairStyles), (value) => (looks.hairStyle = value)),
    choiceRow(text.hairColourLabel, options.hairColours, () => looks.hairColour, asSwatch, (value) => (looks.hairColour = value)),
    choiceRow(text.shirtColourLabel, options.shirtColours, () => looks.shirtColour, asSwatch, (value) => (looks.shirtColour = value)),
    choiceRow(text.trouserColourLabel, options.trouserColours, () => looks.trouserColour, asSwatch, (value) => (looks.trouserColour = value)),
  ];
  // Only the 3D model can wear outfits; with the box figure the row would change nothing.
  if (character.model.useForPlayer) {
    rows.splice(1, 0, choiceRow(text.outfitLabel, idsOf(options.outfits), () => looks.outfit ?? character.defaults.outfit, asWord(options.outfits), (value) => (looks.outfit = value)));
  }

  const randomiseButton = make('button', 'btn btn-quiet', text.randomiseButton);
  randomiseButton.addEventListener('click', () => {
    // Everything but the name.
    looks.bodyType = pickAtRandom(idsOf(options.bodyTypes));
    looks.skinColour = pickAtRandom(options.skinColours);
    looks.hairStyle = pickAtRandom(idsOf(options.hairStyles));
    looks.hairColour = pickAtRandom(options.hairColours);
    looks.shirtColour = pickAtRandom(options.shirtColours);
    looks.trouserColour = pickAtRandom(options.trouserColours);
    looks.outfit = pickAtRandom(idsOf(options.outfits));
    for (const redraw of redrawRows) redraw();
    callbacks.onChange({ ...looks });
  });

  const doneButton = make('button', 'btn btn-main creator-done', isNewCharacter ? text.startButton : text.saveButton);
  doneButton.addEventListener('click', () => {
    const result = characterLooksSchema.safeParse({ ...looks, name: looks.name.trim() });
    if (!result.success) {
      nameProblem.textContent = text.nameMissing;
      nameInput.focus();
      return;
    }
    close();
    callbacks.onDone(result.data);
  });
  const buttons = make('div', 'creator-buttons');
  buttons.append(randomiseButton, doneButton);

  const panel = make('section', 'panel creator-panel');
  panel.append(make('h1', 'title', isNewCharacter ? text.creatorTitle : text.editTitle), nameRow, nameProblem, ...rows, buttons);
  creatorScreen.replaceChildren(backButton, panel);
  creatorScreen.hidden = false;
  callbacks.onChange({ ...looks });
  if (isNewCharacter) nameInput.focus();
}
