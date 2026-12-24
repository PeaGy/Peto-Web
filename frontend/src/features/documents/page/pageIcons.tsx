const PATHS = {
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zm0 7h7a3.5 3.5 0 0 1 0 7H7z', italic: 'M10 5h7M7 19h7M14 5l-4 14', strike: 'M5 12h14M16 7.5C15 6 13.700 5.500 12 5.500c-2.300 0-4 1.200-4 3 0 1.500 1 2.300 2.500 2.800M8 16c.8 1.700 2.300 2.500 4.200 2.500 2.300 0 4-1.200 4-3',
  code: 'm8 7-5 5 5 5M16 7l5 5-5 5', link: 'M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1',
  table: 'M4 5h16v14H4zM4 10h16M4 14.500h16M12 5v14', image: 'M4 5h16v14H4zM4 16l5-5 4 4 2.500-2.500L20 17M15.500 9h.01', bullets: 'M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01', numbers: 'M10 6h10M10 12h10M10 18h10M4 5l1.500-1v5M4 15.500c0-1 2.500-1 2.500.3 0 1-2.500 1.700-2.500 3.200h2.700',
  math: 'M17 5H7l6 7-6 7h10', plus: 'M12 5v14M5 12h14', chevron: 'm7 10 5 5 5-5', dots: 'M6 12h.01M12 12h.01M18 12h.01', heading: 'M6 5v14M18 5v14M6 12h12', quote: 'M6 6v12M10 8h9M10 12h9M10 16h6', rule: 'M4 12h16',
  toc: 'M4 6h10M4 12h10M4 18h10M18 6h2M18 12h2M18 18h2', cover: 'M6 3h12v18H6zM9 8h6M9 11.500h6M10.500 17h3', text: 'M5 6h14M12 6v13M9.500 19h5', undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  check: 'm5 12.500 4.500 4.500L19 7.500', pen: 'm4 20 1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L8 19zM14 7l3 3', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Zm9.500 2.800a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600Z',
  page: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h6', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', history: 'M4 12a8 8 0 1 0 2.500-5.800L4 8.500M4 4v4.500h4.500M12 8v4.500l3 1.700', left: 'M4 6h16M4 12h10M4 18h13', center: 'M4 6h16M7 12h10M5.500 18h13', right: 'M4 6h16M10 12h10M7 18h13',
  ask: 'M5 5h14v11h-7.500L7 20v-4H5zM12 7.800l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z',
} as const;
export type PageIconName = keyof typeof PATHS;
export function PageIcon({ name, size = 18 }: { name: PageIconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'dots' ? 2.6 : name === 'bold' ? 2.1 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}
