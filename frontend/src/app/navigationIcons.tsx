

export function ImageIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="9" cy="9" r="1.6" fill="currentColor" />
      <path d="m4 17 4.5-4.5 3.5 3.5 3-3.5 5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CompanionIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3z" stroke="currentColor" strokeWidth="2" />
      <path d="M6 11a6 6 0 0 0 12 0M12 17v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function SidebarIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="currentColor" strokeWidth="1.7" />
      <path d="M9.5 4.5v15" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

const LINE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export function PlusIcon() { return <svg width="19" height="19" viewBox="0 0 24 24" {...LINE} aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>; }
export function CloseIcon() { return <svg width="20" height="20" viewBox="0 0 24 24" {...LINE} aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>; }
export function ChevronIcon() { return <svg className="chevron" width="11" height="11" viewBox="0 0 12 12" {...LINE} strokeWidth={1.4} aria-hidden="true"><path d="m4 2 4 4-4 4"/></svg>; }
export function FilterIcon() { return <svg width="17" height="17" viewBox="0 0 24 24" {...LINE} aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4"/></svg>; }
export function CheckIcon() { return <svg width="15" height="15" viewBox="0 0 24 24" {...LINE} strokeWidth={2.2} aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>; }

export function PinIcon() { return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path className="pin-head" d="m14 3 7 7-4 1-4 5-5-5 5-4z"/><path d="m10.5 13.5-7 7"/></svg>; }
export function LibraryIcon() { return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="4.8" height="16" rx="1.2"/><rect x="7.8" y="4" width="4.8" height="16" rx="1.2"/><path d="m14.4 5.4 3.1-.8a1.1 1.1 0 0 1 1.3.8l3 11.9a1.1 1.1 0 0 1-.8 1.3l-2.6.7a1.1 1.1 0 0 1-1.3-.8L13.8 6.6a1 1 0 0 1 .6-1.2Z"/></svg>; }
export function SearchIcon() { return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>; }

