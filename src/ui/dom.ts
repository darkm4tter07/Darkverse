// Small helpers for building the screens out of plain page elements.

import { fillIn, screens } from '../config/worldConfig';
import { dayLengthLimits, dayLengthMinutes, setDayLengthMinutes } from '../game/dayLengthPreference';
import { controlLabelValues } from '../game/controlPreferences';
import { themeLabelValues } from '../game/themePreference';
import { settingsLabelValues } from '../game/graphicsPreferences';

/** A new element with a class and (plain) text. Buttons get type="button" so they never submit a form. */
export function make<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = '', text = ''): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  if (element instanceof HTMLButtonElement) element.type = 'button';
  return element;
}

/** Text from the data files, with every [Key] drawn as a keyboard key. */
export function withKeycaps(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  // Splitting on a (captured) pattern keeps the [Key] parts in the list, at the odd positions.
  text.split(/\[([^\]]+)\]/).forEach((part, index) => {
    if (index % 2 === 1) fragment.append(make('kbd', 'key', part));
    else if (part) fragment.append(part);
  });
  return fragment;
}

export interface RowList {
  element: HTMLDivElement;
  /** Up, down and Enter. Returns true when the key was used. */
  handleKey(event: KeyboardEvent): boolean;
}

let lastPickedRowId: string | null = null;

// The one row that is drawn as a slider (screens.json → the row with this id).
const DAY_LENGTH_ROW = 'dayLength';

/** A list of menu rows, one selected at a time: arrows or the mouse select, Enter or a click picks. */
export function buildRowList<RowId extends string>(rows: Array<{ id: RowId; label: string }>, onPick: (rowId: RowId) => void): RowList {
  const element = make('div', 'row-list');
  let selectedIndex = 0;
  const pick = (rowId: RowId) => {
    lastPickedRowId = rowId;
    onPick(rowId);
  };
  const labelOf = (row: { label: string }) => fillIn(row.label, { ...settingsLabelValues(), ...controlLabelValues(), ...themeLabelValues(), dayMinutes: dayLengthMinutes() });
  let dayLengthSlider: HTMLInputElement | null = null;
  const buttons = rows.map((row, rowIndex) => {
    // The day-length row is a slider, not a button: there is nothing to "pick", only a value to drag.
    if (row.id === DAY_LENGTH_ROW) {
      const sliderRow = make('label', 'row slider-row');
      const label = make('span', '', labelOf(row));
      const slider = make('input');
      slider.type = 'range';
      slider.min = String(dayLengthLimits.min);
      slider.max = String(dayLengthLimits.max);
      slider.step = String(dayLengthLimits.step);
      slider.value = String(dayLengthMinutes());
      slider.addEventListener('input', () => {
        setDayLengthMinutes(Number(slider.value));
        label.textContent = labelOf(row);
      });
      sliderRow.append(label, slider);
      sliderRow.addEventListener('pointerenter', () => select(rowIndex));
      dayLengthSlider = slider;
      return sliderRow;
    }
    const button = make('button', 'row');
    button.append(make('span', '', labelOf(row)), make('kbd', 'key', screens.menu.confirmKey));
    button.addEventListener('pointerenter', () => select(rowIndex));
    button.addEventListener('click', () => pick(row.id));
    return button;
  });
  /** Left and right move the slider while its row is the selected one. */
  const nudgeSlider = (steps: number): boolean => {
    if (!dayLengthSlider || rows[selectedIndex].id !== DAY_LENGTH_ROW) return false;
    dayLengthSlider.value = String(Number(dayLengthSlider.value) + steps * dayLengthLimits.step);
    dayLengthSlider.dispatchEvent(new Event('input'));
    return true;
  };
  const select = (rowIndex: number) => {
    selectedIndex = (rowIndex + rows.length) % rows.length;
    buttons.forEach((button, buttonIndex) => button.classList.toggle('on', buttonIndex === selectedIndex));
    // On a short screen the list scrolls; the selected row must stay in sight.
    buttons[selectedIndex].scrollIntoView({ block: 'nearest' });
  };
  // A row that redraws its own list (Shadows: On → Off) should still be the selected one afterwards.
  select(Math.max(0, rows.findIndex((row) => row.id === lastPickedRowId)));
  element.append(...buttons);

  return {
    element,
    handleKey(event) {
      const key = event.key.toLowerCase();
      if (key === 'arrowdown' || key === 's') select(selectedIndex + 1);
      else if (key === 'arrowup' || key === 'w') select(selectedIndex - 1);
      else if (key === 'arrowleft' || key === 'a') {
        if (!nudgeSlider(-1)) return false;
      } else if (key === 'arrowright' || key === 'd') {
        if (!nudgeSlider(1)) return false;
      }
      else if (key === 'enter') pick(rows[selectedIndex].id);
      else return false;
      // Otherwise Enter would also "click" whichever button has the focus, and an arrow would move a focused slider twice.
      event.preventDefault();
      return true;
    },
  };
}
