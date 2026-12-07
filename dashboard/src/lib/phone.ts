// Phone-sized screens. Keep in step with the `max-width: 760px` media
// queries in the components.
export const PHONE_QUERY = '(max-width: 760px)';

export function isPhone(): boolean {
  return typeof matchMedia === 'function' && matchMedia(PHONE_QUERY).matches;
}

/**
 * On a phone, the detail panel of a list sits under the list, out of
 * sight. Scroll it into view when it opens and when its item changes.
 * Use as `use:reveal={key}`; a key of `false` leaves the page where it is.
 */
export function reveal(node: HTMLElement, key?: unknown) {
  // Clear of the sticky top bar.
  node.style.scrollMarginTop = '64px';
  const show = (k: unknown) =>
    requestAnimationFrame(() => {
      if (k !== false && isPhone()) node.scrollIntoView({ block: 'start' });
    });
  show(key);
  let last = key;
  return {
    update(next?: unknown) {
      if (next !== last) show(next);
      last = next;
    },
  };
}
