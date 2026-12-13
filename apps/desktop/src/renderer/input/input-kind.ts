/**
 * What the view is being used with right now: fingers (or a pen), or a mouse. Kept on the page's
 * root element as `data-input`, so styles can follow it too. A page that has not been touched or
 * clicked yet has none, which counts as a mouse and keyboard; a touch-only host sets it to start with.
 *
 * Taken from the last press rather than from what the device has: an iPad with a trackpad and a
 * laptop with a touch screen are each used both ways, and this is right for both.
 */
export type InputKind = 'touch' | 'mouse';

export function kindOfPress(pointerType: string): InputKind {
  return pointerType === 'touch' || pointerType === 'pen' ? 'touch' : 'mouse';
}

/** Follows every press on the page, before whatever is pressed reacts to it. */
export function watchInputKind(page: Document): void {
  page.addEventListener(
    'pointerdown',
    (event) => {
      const kind = kindOfPress(event.pointerType);
      const root = page.documentElement;
      if (root.dataset['input'] !== kind) root.dataset['input'] = kind;
    },
    true,
  );
}

export function usingTouch(root: { readonly dataset: Readonly<Record<string, string | undefined>> } = document.documentElement): boolean {
  return root.dataset['input'] === 'touch';
}

/**
 * Puts the cursor in a text field that has just appeared, so typing can start at once. Not for
 * fingers: there it would raise the on-screen keyboard over half the screen before anyone asked to
 * type. Tapping the field does that.
 */
export function focusForTyping(field: HTMLElement): void {
  if (!usingTouch(field.ownerDocument.documentElement)) field.focus();
}
