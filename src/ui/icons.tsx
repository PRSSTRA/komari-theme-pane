import type { JSX } from 'preact';

export interface IconDefinition {
  readonly body: string;
  readonly viewBox?: string;
  readonly strokeWidth?: number;
}

const ICON_PATHS = {
  'chevron-down': { body: '<path d="m6 9 6 6 6-6"/>' },
  moon: { body: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>' },
  sun: {
    body: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  },
  monitor: {
    body: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  },
  sliders: {
    body: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  },
  'log-in': {
    body: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
  },
  settings: {
    body: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1.51 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82c.12.37.2.76.2 1.18V10a2 2 0 1 1 0 4h-.09A1.65 1.65 0 0 0 19.4 15Z"/>',
  },
  megaphone: {
    body: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  },
  globe: {
    body: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    strokeWidth: 1.85,
  },
  search: { body: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>' },
  'check-small': {
    body: '<path d="m2 6 2.5 2.5L10 3"/>',
    viewBox: '0 0 12 12',
    strokeWidth: 1.6,
  },
  grid: {
    body: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  },
  list: { body: '<path d="M4 6h16M4 12h16M4 18h16"/>' },
  'list-check': {
    body: '<path d="m3 7 2 2 4-4"/><path d="m3 17 2 2 4-4"/><path d="M13 7h8"/><path d="M13 12h8"/><path d="M13 17h8"/>',
    strokeWidth: 1.85,
  },
  servers: {
    body: '<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><line x1="6" x2="6.01" y1="7" y2="7"/><line x1="6" x2="6.01" y1="17" y2="17"/>',
  },
  home: {
    body: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>',
  },
  dashboard: {
    body: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  },
  close: { body: '<path d="M18 6 6 18M6 6l12 12"/>' },
  type: {
    body: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" x2="15" y1="20" y2="20"/><line x1="12" x2="12" y1="4" y2="20"/>',
  },
  pin: {
    body: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  },
  reset: {
    body: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  },
  'sort-default': {
    body: '<path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M11 4h10"/><path d="M11 8h7"/><path d="M11 12h4"/>',
  },
  cpu: {
    body: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
  },
  memory: {
    body: '<rect x="3" y="6" width="18" height="10" rx="2"/><path d="M7 16v3m5-3v3m5-3v3M8 10v2m4-2v2m4-2v2"/>',
  },
  activity: { body: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>' },
  'arrow-up': { body: '<path d="M12 20V4m-7 7 7-7 7 7"/>', strokeWidth: 2.1 },
  'arrow-down': { body: '<path d="M12 4v16m-7-7 7 7 7-7"/>', strokeWidth: 2.1 },
  temperature: { body: '<path d="M14.5 13.6V5a3 3 0 0 0-6 0v8.6a5 5 0 1 0 6 0ZM11.5 10v7"/>' },
  process: {
    body: '<rect x="9" y="2.5" width="6" height="5.5" rx="1.25"/><path d="M12 8v4M5.5 16v-2.5A1.5 1.5 0 0 1 7 12h10a1.5 1.5 0 0 1 1.5 1.5V16"/><rect x="2.5" y="16" width="6" height="5.5" rx="1.25"/><rect x="15.5" y="16" width="6" height="5.5" rx="1.25"/>',
  },
  tcp: {
    body: '<circle cx="5" cy="7" r="2.25"/><circle cx="19" cy="17" r="2.25"/><path d="M7.25 7H21m-4-4 4 4-4 4M16.75 17H3m4-4-4 4 4 4"/>',
  },
  udp: {
    body: '<rect x="12" y="6.5" width="9.5" height="11" rx="2"/><path d="M4.5 7.5H8M2 12h6m-3.5 4.5H8"/>',
  },
  payment: { body: '<path d="M3 8h18M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm2 11h4"/>' },
  calendar: { body: '<path d="M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18m-12 5h2"/>' },
  traffic: {
    body: '<path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="m21 16-4 4-4-4"/><path d="M17 20V4"/>',
  },
  radio: {
    body: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>',
    strokeWidth: 1.85,
  },
  'alert-triangle': {
    body: '<path d="M10.27 4.99 2.84 18a2 2 0 0 0 1.74 3h14.84a2 2 0 0 0 1.74-3L13.73 4.99a2 2 0 0 0-3.46 0ZM12 9v4m0 4h.01"/>',
  },
  check: { body: '<path d="M20 6 9 17l-5-5"/>', strokeWidth: 2 },
  refresh: {
    body: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
    strokeWidth: 2,
  },
  toggle: {
    body: '<path d="M6 8h7v8H6a4 4 0 0 1 0-8Z" fill="currentColor" stroke="none"/><rect x="2" y="8" width="20" height="8" rx="4"/>',
  },
  tag: {
    body: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".75" fill="currentColor"/>',
  },
  thermometer: { body: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>' },
  'credit-card': {
    body: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  },
  'overview-desktop': {
    body: '<rect x="6.5" y="4" width="11" height="11" rx="2"/><path d="M1.3 4.2h.2a1.3 1.3 0 0 1 1.3 1.3v8a1.3 1.3 0 0 1-1.3 1.3h-.2"/><path d="M22.7 4.2h-.2a1.3 1.3 0 0 0-1.3 1.3v8a1.3 1.3 0 0 0 1.3 1.3h.2"/><path d="M6.5 19.5h.01"/><path d="M10.3 19.5h3.4"/><path d="M17.5 19.5h.01"/>',
  },
  'overview-mobile': {
    body: '<rect x="6.5" y="3" width="11" height="8" rx="1.8"/><path d="M1.3 3.2h.2a1.3 1.3 0 0 1 1.3 1.3v5a1.3 1.3 0 0 1-1.3 1.3h-.2"/><path d="M22.7 3.2h-.2a1.3 1.3 0 0 0-1.3 1.3v5a1.3 1.3 0 0 0 1.3 1.3h.2"/><rect x="3" y="15" width="18" height="6" rx="1.8"/>',
  },
  layers: {
    body: '<path d="M12 2 2 7l10 5 10-5-10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  },
  chart: {
    body: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    strokeWidth: 1.85,
  },
  wifi: {
    body: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
    strokeWidth: 1.85,
  },
  link: {
    body: '<path d="M10 13a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7l-2 2M14 11a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7l2-2"/>',
  },
  'circle-alert': {
    body: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
    strokeWidth: 2,
  },
} as const satisfies Record<string, IconDefinition>;

export type IconName = keyof typeof ICON_PATHS;
export const ICON_NAMES = Object.freeze(Object.keys(ICON_PATHS) as IconName[]);

export interface IconProps
  extends Omit<
    JSX.SVGAttributes<SVGSVGElement>,
    'children' | 'dangerouslySetInnerHTML' | 'name' | 'role' | 'aria-hidden' | 'aria-label'
  > {
  name: IconName;
  label?: string;
}

export function Icon({ name, label, ...props }: IconProps) {
  const icon: IconDefinition = ICON_PATHS[name];
  return (
    <svg
      {...props}
      viewBox={icon.viewBox ?? '0 0 24 24'}
      fill="none"
      stroke="currentColor"
      strokeWidth={icon.strokeWidth ?? 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
      dangerouslySetInnerHTML={{ __html: icon.body }}
    />
  );
}
