const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface OverlayOptions {
  onclose: () => void;
  modal?: boolean;
  ignore?: HTMLElement | readonly HTMLElement[] | null;
}

export function overlay(node: HTMLElement, options: OverlayOptions) {
  let current = options;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  node.setAttribute('data-overlay', '');
  if (node.tabIndex < 0) node.tabIndex = -1;

  function focusables(): HTMLElement[] {
    return [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute('disabled'));
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      current.onclose();
      return;
    }
    if (!current.modal || event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      node.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !node.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function isIgnored(target: Node): boolean {
    const ignore = current.ignore;
    if (!ignore) return false;
    const nodes = Array.isArray(ignore) ? ignore : [ignore];
    return nodes.some((el) => el.contains(target));
  }

  function onPointer(event: Event): void {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (node.contains(target)) return;
    if (isIgnored(target)) return;
    current.onclose();
  }

  queueMicrotask(() => {
    const first = focusables()[0];
    (first ?? node).focus();
  });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPointer, true);

  return {
    update(next: OverlayOptions) {
      current = next;
    },
    destroy() {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer, true);
      node.removeAttribute('data-overlay');
      if (previous && document.contains(previous)) previous.focus();
    },
  };
}
