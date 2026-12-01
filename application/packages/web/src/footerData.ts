// Single source of truth for the site footer's link columns. Consumed by
// BOTH the homepage footer (SiteFooter.tsx, React + Tailwind) and the
// static pre-rendered pages (../static-page-chrome.ts, raw HTML+CSS).
//
// Plain data only - no JSX, no Tailwind, no React/DOM imports - so the
// static-page build plugin (which runs in Node) can import it too. Each
// renderer maps the `icon` key to its own icon implementation (a Phosphor
// React component vs an inline SVG path), because the two style systems
// cannot be merged: the static pages ship no Tailwind and no JS under the
// CSP, so the JSX footer can't render there.
//
// Brand wordmark, version pill, and the bottom legal bar are stable
// presentational chrome and stay in each renderer; the link lists below
// are the part that actually changes, so they live here.

export type FooterIcon =
  | 'github'
  | 'shield'
  | 'download'
  | 'price'
  | 'faq'
  | 'changelog'
  | 'roadmap'
  | 'brand'
  | 'themes'
  | 'x'
  | 'reddit'
  | 'mastodon'
  | 'youtube'
  | 'facebook'
  | 'lock'
  | 'file'
  | 'refund'
  | 'scales'
  | 'print';

type FooterLink = {
  label: string;
  href: string;
  icon: FooterIcon;
  /**
   * Shorter label for the static-page header nav, which has far less room
   * than a footer column ("Help & FAQ" is a fine footer row and a bad nav
   * pill). Only the Help column carries these, because only that column
   * feeds the nav - see siteNav() in ../static-page-chrome.ts. A Help-column
   * link WITHOUT one is footer-only: the nav renders the column's sections,
   * not its utility links (the hotkey cheat sheet is the precedent).
   */
  short?: string;
  /** Opens in a new tab with noopener noreferrer. Omit for same-origin links. */
  external?: boolean;
  /** Adds rel="me" alongside noopener noreferrer, for Mastodon profile verification. */
  relMe?: boolean;
};

export type FooterColumn = {
  /** Rendered as a "// HEADING" kicker. */
  heading: string;
  links: FooterLink[];
};

// The first column also carries the brand wordmark + version pill, added by
// each renderer above the heading.
export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    // One group, not two: a lone "Download" heading above a lone "Open source"
    // heading left column 1 twice as tall as the other three. Every row is a
    // way to get the software - the binary, the source, and the proof.
    heading: 'Download',
    links: [
      // Order is what the reader wants in order of how many want it: the
      // binary, then the source it was built from, then the proof. The href
      // is a placeholder: both renderers re-point 'download' at the active
      // locale's homepage (/de#downloads), like they do for 'faq'.
      { label: 'All platforms', href: '/en#downloads', icon: 'download' },
      { label: 'Open source', href: 'https://github.com/uri-travoski/my-notes', icon: 'github', external: true },
      { label: 'Verify it yourself', href: 'https://github.com/uri-travoski/my-notes/blob/main/VERIFY.md', icon: 'shield', external: true },
    ],
  },
  {
    heading: 'Help',
    links: [
      { label: 'Help & FAQ', short: 'Help', href: '/help', icon: 'faq' },
      { label: 'Changelog', short: 'Changelog', href: '/changelog', icon: 'changelog' },
      { label: 'Themes', short: 'Themes', href: '/themes', icon: 'themes' },
      { label: 'Roadmap', short: 'Roadmap', href: '/roadmap', icon: 'roadmap' },
      { label: 'Hotkeys', href: '/help/keyboard-shortcuts/cheat-sheet', icon: 'print' },
      { label: 'Report an issue', href: 'https://github.com/uri-travoski/my-notes/issues/new/choose', icon: 'github', external: true },
    ],
  },
  {
    heading: 'Follow along',
    links: [
      { label: 'GitHub Repo', href: 'https://github.com/uri-travoski/my-notes', icon: 'github', external: true },
      { label: 'Releases', href: 'https://github.com/uri-travoski/my-notes/releases', icon: 'download', external: true },
      { label: 'Discussions', href: 'https://github.com/uri-travoski/my-notes/discussions', icon: 'roadmap', external: true },
      { label: 'Issues', href: 'https://github.com/uri-travoski/my-notes/issues', icon: 'faq', external: true },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Brand kit', href: '/brand', icon: 'brand' },
      { label: 'Security Policy', href: 'https://github.com/uri-travoski/my-notes/blob/main/SECURITY.md', icon: 'lock', external: true },
      { label: 'Threat Model', href: 'https://github.com/uri-travoski/my-notes/blob/main/THREAT_MODEL.md', icon: 'file', external: true },
      { label: 'License (AGPL-3.0)', href: 'https://github.com/uri-travoski/my-notes/blob/main/LICENSE', icon: 'scales', external: true },
      { label: 'Licenses', href: '/licenses', icon: 'scales' },
    ],
  },
];

/**
 * The marketing site's sections: the Help-column links that carry a `short`
 * nav label. The homepage header (LandingNav.tsx) and siteNav() in
 * ../static-page-chrome.ts both read this list, so both headers and the
 * footer list the same sections.
 */
export const NAV_SECTIONS = (FOOTER_COLUMNS.find((c) => c.heading === 'Help')?.links ?? []).filter(
  (l) => l.short != null,
);

/** The "Try the demo" pill of both header rails. */
export const DEMO_HREF = 'http://localhost:5173/?demo=1';
