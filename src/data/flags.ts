import { h } from 'preact';

const W = '#f7f8fa';
const h3 = (a: string, b: string, c: string) =>
  `<path fill="${a}" d="M0 0h24v6H0z"/><path fill="${b}" d="M0 6h24v6H0z"/><path fill="${c}" d="M0 12h24v6H0z"/>`;
const v3 = (a: string, b: string, c: string) =>
  `<path fill="${a}" d="M0 0h8v18H0z"/><path fill="${b}" d="M8 0h8v18H8z"/><path fill="${c}" d="M16 0h8v18h-8z"/>`;
const h2 = (a: string, b: string) => `<path fill="${a}" d="M0 0h24v9H0z"/><path fill="${b}" d="M0 9h24v9H0z"/>`;
const HK_PETAL = 'M0,-0.6 C-1.4,-1.8 -1.8,-4.2 0,-5.3 C1.2,-4.4 1.3,-2.5 0.5,-0.9 Z';
const US_STARS = [[2.2, 2.1], [4.6, 2.1], [7, 2.1], [9.2, 2.1], [3.4, 3.9], [5.8, 3.9], [8.1, 3.9],
  [2.2, 5.7], [4.6, 5.7], [7, 5.7], [9.2, 5.7], [3.4, 7.5], [5.8, 7.5], [8.1, 7.5]]
  .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="0.55"/>`).join('');

const FLAG_BODIES = {
  JP: `<rect width="24" height="18" fill="${W}"/><circle cx="12" cy="9" r="4.6" fill="#c82333"/>`,
  HK: `<rect width="24" height="18" fill="#de2930"/><g transform="translate(12,9)" fill="${W}">${[0, 72, 144, 216, 288].map((a) => `<path d="${HK_PETAL}" transform="rotate(${a})"/>`).join('')}</g>`,
  SG: `${h2('#e03038', W)}<circle cx="6.2" cy="4.5" r="2.8" fill="${W}"/><circle cx="7.4" cy="4.5" r="2.35" fill="#e03038"/><g fill="${W}">${[[8.4, 3.1], [9.8, 4.1], [9.3, 5.7], [7.6, 5.7], [7.1, 4.1]].map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="0.6"/>`).join('')}</g>`,
  KR: `<rect width="24" height="18" fill="${W}"/><circle cx="12" cy="9" r="4.1" fill="#cd2e3a"/><path d="M7.9,9 A4.1,4.1 0 0,0 16.1,9 A2.05,2.05 0 0,0 12,9 A2.05,2.05 0 0,1 7.9,9 Z" fill="#0047a0"/><g stroke="#1b1f27" stroke-width="0.95" stroke-linecap="square"><path d="M4.2,5.8 L6.6,3.4 M5.1,6.7 L7.5,4.3 M6,7.6 L8.4,5.2"/><path d="M17.4,3.4 L19.8,5.8 M16.5,4.3 L18.9,6.7 M15.6,5.2 L18,7.6"/><path d="M4.2,12.2 L6.6,14.6 M5.1,11.3 L7.5,13.7 M6,10.4 L8.4,12.8"/><path d="M17.4,14.6 L19.8,12.2 M16.5,13.7 L18.9,11.3 M15.6,12.8 L18,10.4"/></g>`,
  AU: `<rect width="24" height="18" fill="#0b2a6b"/><g><rect width="12" height="9" fill="#0a286e"/><path d="M0,0 L12,9 M12,0 L0,9" stroke="${W}" stroke-width="1.6"/><path d="M0,0 L12,9 M12,0 L0,9" stroke="#c82333" stroke-width="0.7"/><path d="M6,0 V9 M0,4.5 H12" stroke="${W}" stroke-width="2.5"/><path d="M6,0 V9 M0,4.5 H12" stroke="#c82333" stroke-width="1.3"/></g><g fill="${W}"><circle cx="6" cy="13.5" r="1.45"/><circle cx="18" cy="4.2" r="0.9"/><circle cx="15.5" cy="7.6" r="0.85"/><circle cx="20.2" cy="7.2" r="0.85"/><circle cx="18" cy="13.5" r="1.05"/><circle cx="19.3" cy="9.9" r="0.55"/></g>`,
  DE: h3('#17191e', '#d62828', '#f2b705'),
  NL: h3('#c82834', W, '#21468b'),
  GB: `<rect width="24" height="18" fill="#0a286e"/><path d="M0,0 L24,18 M24,0 L0,18" stroke="${W}" stroke-width="3.2"/><path d="M0,0 L24,18 M24,0 L0,18" stroke="#c82333" stroke-width="1.4"/><path d="M12,0 V18 M0,9 H24" stroke="${W}" stroke-width="5"/><path d="M12,0 V18 M0,9 H24" stroke="#c82333" stroke-width="2.8"/>`,
  US: `<rect width="24" height="18" fill="${W}"/><path fill="#c82b37" d="M0 0h24v1.5H0zm0 2.8h24v1.5H0zm0 2.8h24v1.5H0zm0 2.8h24v1.5H0zm0 2.8h24v1.5H0zm0 2.8h24v1.5H0zm0 2.6h24V18H0z"/><rect width="10.8" height="9.9" fill="#1e3a6e"/><g fill="${W}">${US_STARS}</g>`,
  CN: `<rect width="24" height="18" fill="#de2910"/><g fill="#ffde00"><polygon points="4.8,2.6 5.5,4.7 7.7,4.7 5.9,6 6.6,8.1 4.8,6.8 3,8.1 3.7,6 1.9,4.7 4.1,4.7"/><circle cx="9.2" cy="2.7" r="0.7"/><circle cx="10.4" cy="4.4" r="0.7"/><circle cx="10.4" cy="6.6" r="0.7"/><circle cx="9.2" cy="8.3" r="0.7"/></g>`,
  TW: `<rect width="24" height="18" fill="#fe2b1e"/><rect width="12" height="9" fill="#002299"/><circle cx="6" cy="4.5" r="2.2" fill="${W}"/>`,
  FR: v3('#1d3c8e', W, '#d92b36'),
  CA: `<rect width="6" height="18" fill="#d8262e"/><rect x="6" width="12" height="18" fill="${W}"/><rect x="18" width="6" height="18" fill="#d8262e"/><path d="M12,4.2 L13.1,7 L15.4,6.4 L14.4,8.7 L16,9.7 L13.5,10.5 L13.8,12 L12.4,11.6 L12.4,14 L11.6,14 L11.6,11.6 L10.2,12 L10.5,10.5 L8,9.7 L9.6,8.7 L8.6,6.4 L10.9,7 Z" fill="#d8262e"/>`,
  RU: h3(W, '#2455a6', '#ce2939'),
  FI: `<path fill="${W}" d="M0 0h24v18H0z"/><path fill="#174480" d="M7 0h4v18H7zM0 7h24v4H0z"/>`,
  CH: `<path fill="#d62828" d="M0 0h24v18H0z"/><path fill="${W}" d="M10.4 3.8h3.2v3.6h3.6v3.2h-3.6v3.6h-3.2v-3.6H6.8V7.4h3.6z"/>`,
  PL: h2(W, '#dc2440'),
  SE: `<path fill="#17689b" d="M0 0h24v18H0z"/><path fill="#f5ca31" d="M7 0h3.5v18H7zM0 7.25h24v3.5H0z"/>`,
  NO: `<path fill="#bd2938" d="M0 0h24v18H0z"/><path fill="${W}" d="M6 0h6v18H6zM0 6h24v6H0z"/><path fill="#17365f" d="M7.5 0h3v18h-3zM0 7.5h24v3H0z"/>`,
  IT: v3('#168852', W, '#ce2b37'),
  ES: `<path fill="#bf2335" d="M0 0h24v18H0z"/><path fill="#f5bd2e" d="M0 4.5h24v9H0z"/><path fill="#a62539" d="M5.1 7.3h4.6v3.3c0 1.1-1.1 1.7-2.3 2-1.2-.3-2.3-.9-2.3-2zM5.8 6.8l.2-1 .8.5.6-.7.6.7.8-.5.2 1z"/><path fill="${W}" d="M7.4 7.7h1.8v1.6H7.4zm-1.8 1.6h1.8v1.8H5.6z"/><path stroke="#a62539" stroke-width=".65" d="M4.3 8v3.2m6.2-3.2v3.2"/>`,
  IE: v3('#17966b', W, '#ef8949'),
  LU: h3('#e63848', W, '#36a9dc'),
  AT: `<path fill="#df263c" d="M0 0h24v18H0z"/><path fill="${W}" d="M0 6h24v6H0z"/>`,
  IN: `${h3('#ef963c', W, '#178443')}<g fill="none" stroke="#202f78"><circle cx="12" cy="9" r="2.1" stroke-width=".45"/><path d="M10 9h4m-2-2v4m-1.4-3.4 2.8 2.8m0-2.8-2.8 2.8" stroke-width=".3"/></g>`,
  VN: `<path fill="#da2635" d="M0 0h24v18H0z"/><path fill="#ffda42" d="m12 3.5 1.25 3.85h4.05l-3.28 2.38 1.25 3.85L12 11.2l-3.27 2.38 1.25-3.85L6.7 7.35h4.05z"/>`,
  MY: `<path fill="${W}" d="M0 0h24v18H0z"/><path stroke="#cc2938" stroke-width="1.286" d="M0 .643h24M0 3.214h24M0 5.786h24M0 8.357h24M0 10.929h24M0 13.5h24M0 16.071h24"/><path fill="#172b68" d="M0 0h13v10.286H0z"/><path fill="#ffcf36" d="M7.5 2.3a3.3 3.3 0 1 0 0 5.7 3 3 0 0 1 0-5.7zM9 2.55l.4 1.55 1.34-1-.52 1.58 1.62-.19-1.25 1.04 1.54.62-1.61.34.91 1.37L10 7.18l.12 1.58L9 7.56l-1.12 1.2L8 7.18l-1.43.68.91-1.37-1.61-.34 1.54-.62-1.25-1.04 1.62.19-.52-1.58 1.34 1z" transform="translate(.15 -.35)"/>`,
  TH: `<path fill="#bd2b3c" d="M0 0h24v18H0z"/><path fill="${W}" d="M0 3h24v12H0z"/><path fill="#29264e" d="M0 6h24v6H0z"/>`,
  ID: h2('#dc2935', W),
  BR: `<path fill="#19874e" d="M0 0h24v18H0z"/><path fill="#f8ce37" d="M12 2.6 22 9l-10 6.4L2 9z"/><circle cx="12" cy="9" r="4" fill="#223a82"/><path fill="${W}" d="M8.2 7.9c2.7-.4 5.5.6 7.6 2.3l-.42 1c-2.03-1.72-4.6-2.6-7.34-2.24zM10 10h.6v.6H10zm2.1.9h.55v.55h-.55z"/>`,
  TR: `<path fill="#df2735" d="M0 0h24v18H0z"/><circle cx="9.3" cy="9" r="4.65" fill="${W}"/><circle cx="10.6" cy="9" r="3.72" fill="#df2735"/><path fill="${W}" d="m17.35 6.55-.16 1.8 1.66.71-1.77.4-.17 1.8-.93-1.55-1.76.4 1.2-1.36-.93-1.56 1.67.71z"/>`,
  AE: `${h3('#16804d', W, '#17191e')}<path fill="#d72d39" d="M0 0h6.5v18H0z"/>`,
  MO: `<path fill="#137c69" d="M0 0h24v18H0z"/><path fill="#f4d343" d="m12 2.5.3 1h1.05l-.85.6.32 1-.82-.62-.82.62.32-1-.85-.6h1.05z"/><g fill="#f4d343"><circle cx="7.3" cy="6.4" r=".62"/><circle cx="9.3" cy="4.8" r=".62"/><circle cx="14.7" cy="4.8" r=".62"/><circle cx="16.7" cy="6.4" r=".62"/></g><path fill="${W}" d="M12 6c1.25 1.3 1.55 2.7.7 4.15 1-1.5 2.4-2.25 4.2-2.25-.4 2.35-2.4 3.8-4.9 4.1-2.5-.3-4.5-1.75-4.9-4.1 1.8 0 3.2.75 4.2 2.25C10.45 8.7 10.75 7.3 12 6zM7.2 12.5h9.6l-.7.7H7.9zm1.4 1.3h6.8l-1.2.7H9.8zM10.6 15h2.8l-1.4.55z"/>`,
} as const;

export type FlagCode = keyof typeof FLAG_BODIES;
export type FlagSize = 'sm' | 'md' | 'lg';

export const FLAG_CODES = Object.freeze(Object.keys(FLAG_BODIES) as FlagCode[]);

export interface FlagBadgeProps {
  region?: string | null;
  size?: FlagSize;
  class?: string;
  unsetLabel?: string;
}

export function FlagBadge({
  region,
  size = 'md',
  class: className = '',
  unsetLabel = 'Region unset',
}: FlagBadgeProps) {
  const code = region?.trim().toUpperCase() ?? '';
  const body = FLAG_BODIES[code as FlagCode];
  const label = body ? code : code || unsetLabel;
  const classes = `sg-flag sg-flag-${size}${className ? ` ${className}` : ''}`;

  if (body) {
    return h('span', {
      class: classes,
      'aria-label': label,
      'data-tooltip': label,
      dangerouslySetInnerHTML: { __html: `<svg viewBox="0 0 24 18">${body}</svg>` },
    });
  }

  return h(
    'span',
    {
      class: classes,
      style: { background: 'var(--muted)', color: 'var(--muted-foreground)' },
      'aria-label': label,
      'data-tooltip': label,
    },
    h(
      'svg',
      { viewBox: '0 0 24 18', class: 'h-full w-full', 'aria-hidden': 'true' },
      h(
        'g',
        {
          transform: 'translate(3,0) scale(0.75)',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.9,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('circle', { cx: 12, cy: 12, r: 7.5 }),
        h('path', { d: 'M4.5 12h15' }),
        h('path', { d: 'M12 4.5a11.5 11.5 0 0 1 3 7.5 11.5 11.5 0 0 1-3 7.5 11.5 11.5 0 0 1-3-7.5 11.5 11.5 0 0 1 3-7.5z' }),
      ),
    ),
  );
}
