/** The keyboard slides for about this long, and the page's size can change more than once on the way. */
const SETTLED_MS = 300;

/**
 * The app gives the page the room above the on-screen keyboard (App.swift), which may leave the
 * field being typed in scrolled out of its panel. Once the room has settled, the field comes back.
 */
export function keepTypingInView(page: Window): void {
  let settled: ReturnType<typeof setTimeout> | undefined;
  const changed = (): void => {
    clearTimeout(settled);
    settled = setTimeout(() => {
      const field = page.document.activeElement;
      if (field?.matches('input, textarea')) field.scrollIntoView({ block: 'center' });
    }, SETTLED_MS);
  };
  page.addEventListener('resize', changed);
  page.visualViewport?.addEventListener('resize', changed);
}
