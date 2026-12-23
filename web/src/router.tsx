import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  window.addEventListener('popstate', l);
  return () => {
    listeners.delete(l);
    window.removeEventListener('popstate', l);
  };
};
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);
export const useSearch = () => useSyncExternalStore(subscribe, () => location.search);

export function navigate(to: string, replace = false, scroll = true) {
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  if (scroll) window.scrollTo(0, 0);
  for (const l of listeners) l();
}

export function Link({ href, onClick: click, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const onClick = (e: MouseEvent) => {
    click?.(e as MouseEvent<HTMLAnchorElement>);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (props.target && props.target !== '_self') || props.download || !href.startsWith('/') || href.startsWith('//')) return;
    e.preventDefault();
    navigate(href);
  };
  return <a {...props} href={href} onClick={onClick} />;
}
