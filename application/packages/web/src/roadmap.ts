/**
 * Public-facing product roadmap.
 *
 * Single source of truth: feeds the in-app Roadmap tab (AboutModal) AND
 * the static /roadmap page (roadmap-page.ts Vite plugin). Both renderers
 * read PUBLIC_ROADMAP and map `status` to its label (ROADMAP_STATUS_LABEL)
 * plus their own badge colors.
 *
 * Ordering: items render top to bottom in array order, oldest/most-done
 * first and furthest-out last. Reorder freely whenever the real timeline
 * says so.
 */

export type RoadmapStatus = 'shipped' | 'in-progress' | 'in-review' | 'up-next' | 'final';

/** Display label per status. Single source for the badge wording. */
export const ROADMAP_STATUS_LABEL: Record<RoadmapStatus, string> = {
  shipped: 'Shipped',
  'in-progress': 'In progress',
  'in-review': 'In Apple review',
  'up-next': 'Up next',
  final: 'After 1.0',
};

/**
 * Which glyph the /roadmap card shows. Keys only - each renderer maps them to
 * its own icon implementation, exactly like FooterIcon in footerData.ts, so
 * this file stays free of markup and the in-app tab can ignore them entirely.
 */
export type RoadmapIcon =
  | 'shield'
  | 'globe'
  | 'download'
  | 'flame'
  | 'unlock'
  | 'bug'
  | 'rocket'
  | 'play'
  | 'desktop'
  | 'windows'
  | 'linux'
  | 'android'
  | 'apple'
  | 'store'
  | 'github'
  | 'certificate'
  | 'folder'
  | 'languages'
  | 'help'
  | 'key'
  | 'pencil'
  | 'grid'
  | 'sync'
  | 'sparkles'
  | 'lock'
  | 'chart'
  | 'check'
  | 'fingerprint'
  | 'qr'
  | 'devices'
  | 'database'
  | 'graph'
  | 'timer'
  | 'bookmark'
  | 'contacts'
  | 'sidebar'
  | 'robot'
  | 'coin'
  | 'map'
  | 'tabs'
  | 'palette'
  | 'layers'
  | 'calendar'
  | 'heart'
  | 'kanban'
  | 'command'
  | 'home'
  | 'browser'
  | 'terminal'
  | 'puzzle'
  | 'columns'
  | 'wifi-off';

export type RoadmapItem = {
  /** Stable slug, used as the anchor id on the /roadmap page. */
  id: string;
  title: string;
  status: RoadmapStatus;
  /** One short paragraph. */
  description: string;
  /** Card glyph on /roadmap. */
  icon: RoadmapIcon;
  /** Turns the first `text` in the description into a link to `href` on /roadmap. */
  link?: { text: string; href: string };
};

export const PUBLIC_ROADMAP: RoadmapItem[] = [
  {
    id: 'internal-audit',
    title: 'Internal security audit',
    status: 'shipped',
    description: 'A thorough in-house review of the crypto and sync paths.',
    icon: 'shield',
  },
  {
    id: 'web-app',
    title: 'Encrypted web app',
    status: 'shipped',
    description: 'Where it started: notes, tasks, and journal in the browser, encrypted on your device.',
    icon: 'globe',
  },
  {
    id: 'tasks',
    title: 'Tasks, not just checkboxes',
    status: 'shipped',
    description:
      'Tasks became their own item type, with their own icon, sorting and views, instead of notes with boxes ticked inside them. Completed ones sink to the bottom so what is left stays together.',
    icon: 'check',
  },
  {
    id: 'journal',
    title: 'Journal and trackers',
    status: 'shipped',
    description:
      'A dated journal with backfill for the days you missed, and built-in trackers for sleep, weight, steps, water, caffeine, screen time and more, charted over any range from a week to a year.',
    icon: 'chart',
  },
  {
    id: 'vault',
    title: 'The vault',
    status: 'shipped',
    description:
      'Logins, cards and files behind the same encryption as your notes, with a password generator, site favicons that work offline, per-item PIN locks, and an export any password manager can read.',
    icon: 'lock',
  },
  {
    id: 'import',
    title: 'Import from other apps',
    status: 'shipped',
    description:
      'One-click migration from Apple Notes, Standard Notes, Google Keep, Obsidian, Bitwarden, and more.',
    icon: 'download',
  },
  {
    id: 'burn-notes',
    title: 'Burn notes',
    status: 'shipped',
    description: 'Share a note as a self-destructing link, encrypted on your device, whose key never reaches the server.',
    icon: 'flame',
  },
  {
    id: 'zero-knowledge-signin',
    title: 'Sign in with Google, Apple or GitHub',
    status: 'shipped',
    description:
      'Google, Apple and GitHub sign-in, with your key generated on your own device either way. Keep it simple and we hold an encrypted copy of your phrase, or take full custody and the server holds nothing that opens your notes.',
    icon: 'fingerprint',
  },
  {
    id: 'qr-signin',
    title: 'Move to a new device by QR',
    status: 'shipped',
    description:
      'Point a new device at the code on an old one, or upload a photo of it when the camera will not cooperate, and your phrase moves across without ever being typed out.',
    icon: 'qr',
  },
  {
    id: 'devices',
    title: 'Device management',
    status: 'shipped',
    description:
      'See every device on your account and when it last synced, and cut any of them off from a single screen.',
    icon: 'devices',
  },
  {
    id: 'storage',
    title: 'Storage you can buy',
    status: 'shipped',
    description:
      'Any file type in the vault, at 50 MB per file on Pro and 100 MB once you add storage. The extra space comes in 1, 2 or 5 GB add-ons, for when you need more than your plan includes.',
    icon: 'database',
  },
  {
    id: 'encryption-published',
    title: 'Encryption published',
    status: 'shipped',
    description:
      'The encryption layer and the threat model went public first, so the claims could be checked before the apps that use them followed.',
    icon: 'unlock',
  },
  {
    id: 'bug-hunt',
    title: 'Bug hunt',
    status: 'shipped',
    description: 'We invited beta testers to break it, and fixed what they found.',
    icon: 'bug',
  },
  {
    id: 'pro',
    title: 'Pro launch',
    status: 'shipped',
    description: 'A one-time purchase unlocks Pro. No subscriptions, just software.',
    icon: 'rocket',
  },
  {
    id: 'demo',
    title: 'Public demo',
    status: 'shipped',
    description: 'http://localhost:5173/?demo=1: the full app, no signup, no account.',
    icon: 'play',
  },
  {
    id: 'macos',
    title: 'macOS app',
    status: 'shipped',
    description: 'A native, notarized Mac app with offline-first sync.',
    icon: 'desktop',
  },
  {
    id: 'windows',
    title: 'Windows app',
    status: 'shipped',
    description: 'A native desktop app for Windows, built from the same core as macOS.',
    icon: 'windows',
  },
  {
    id: 'linux',
    title: 'Linux app',
    status: 'shipped',
    description: 'A native desktop app for Linux, built from the same core as macOS.',
    icon: 'linux',
  },
  {
    id: 'android',
    title: 'Android app',
    status: 'shipped',
    description:
      'A native Android app with the same on-device encryption, first available as a direct download (APK).',
    icon: 'android',
  },
  {
    id: 'grid-view',
    title: 'Grid view',
    status: 'shipped',
    description:
      'Lay any section out as full-width tiles instead of a narrow list, with image previews decrypted as you scroll. Auto picks grid on wide screens and list on narrow ones.',
    icon: 'grid',
  },
  {
    id: 'editor-upgrades',
    title: 'A real writing editor',
    status: 'shipped',
    description:
      'Callouts, tables, math, syntax highlighting in about forty languages, highlights, text color, and a markdown mode for writing in plain source.',
    icon: 'pencil',
  },
  {
    id: 'folders',
    title: 'Folders',
    status: 'shipped',
    description:
      'Organize notes, tasks, journals, and vault items into a nested tree. Folders sync encrypted, combine with any view, and deleting one never deletes what is inside it.',
    icon: 'folder',
  },
  {
    id: 'help-center',
    title: 'Help center',
    status: 'shipped',
    description:
      'A searchable help center where every answer has its own page you can link to, and a step-by-step import guide for every app you can move from, in every language we speak.',
    icon: 'help',
  },
  {
    id: 'languages',
    title: 'Your own language',
    status: 'shipped',
    description:
      'The app, the website, and every help center answer, hand-translated into every language we ship. Pick one in settings or let it follow your system.',
    icon: 'languages',
  },
  {
    id: 'key-custody',
    title: 'Switchable key custody',
    status: 'shipped',
    description:
      'Change who keeps your recovery phrase whenever you like. Moving to self-custody deletes our copy for good, so we ask you to retype three of the twelve words first.',
    icon: 'key',
  },
  {
    id: 'more-imports',
    title: 'Apps you can leave behind',
    status: 'shipped',
    description:
      'Evernote, UpNote, Notesnook, Simplenote, Samsung Notes, and any app that keeps its notes as Markdown files on your disk. Your saved passwords come straight out of the browser too, and your own encrypted backup restores everything at once. Every source has its own guide in the help center.',
    icon: 'download',
  },
  {
    id: 'sync-hardening',
    title: 'Sync you can verify',
    status: 'shipped',
    description:
      'Sync now takes its timing from the server rather than each device clock, and Verify sync compares this device against the server so the green tick is something you can confirm instead of trust.',
    icon: 'sync',
  },
  {
    id: 'editor-upgrade',
    title: 'A serious writing surface',
    status: 'shipped',
    description:
      'Alignment, font family and size, block and inline math you can click to edit, and a pilcrow that shows every space and line break while you proofread. Text, images and attachments can all be dragged into place, and every shortcut is listed in the hotkeys panel.',
    icon: 'pencil',
  },
  {
    id: 'more-languages',
    title: 'Arabic, and every screen mirrored',
    status: 'shipped',
    description:
      'Arabic brought the interface across in full: every layout, icon and menu mirrored for right-to-left reading, not just the words swapped out. Turkish and Swedish landed alongside it, and search learned to handle scripts that do not put spaces between words.',
    icon: 'languages',
  },
  {
    id: 'markdown-folder',
    title: 'Your own folder of Markdown files',
    status: 'shipped',
    description:
      'Point the app at a folder of .md files on your disk and edit them in place. Nothing is uploaded, converted or encrypted, so the same files stay readable in Obsidian, in a git repo, or by an AI agent. Free, on the desktop app and in Chromium browsers.',
    icon: 'folder',
  },
  {
    id: 'upnote-import',
    title: 'UpNote importer',
    status: 'shipped',
    description:
      'Move a whole UpNote account over from its free local backup: notebooks become folders, and tags, pins, note links, formatting, images, and attachments come along. Per-note exports from the phone apps import too.',
    icon: 'download',
  },
  {
    id: 'authenticator-codes',
    title: 'Authenticator codes in the vault',
    status: 'shipped',
    description:
      'Keep the two-factor keys for your other accounts beside the passwords they belong to. Paste a setup link or a bare secret, and the rotating code appears with its countdown, so signing in somewhere no longer means reaching for a second app. The keys sync on every plan; Pro turns them into live codes.',
    icon: 'timer',
  },
  {
    id: 'sync-control',
    title: 'Sync on your terms',
    status: 'shipped',
    description:
      'Pause sync on one device whenever you want, and it stays paused until you say otherwise, because a switch that keeps your notes on this device must not undo itself. The sync panel says what each pass carried and how long it took, and on Android your files can wait for wifi while your words go now.',
    icon: 'sync',
  },
  {
    id: 'bookmarks',
    title: 'Bookmarks',
    status: 'shipped',
    description:
      'Save links in the same encrypted store as your notes, with the site icon, and with the folders, tags, search and favorites you already use. Your browser writes all of its bookmarks to one file, and the importer rebuilds the whole tree from it. They go back out the same way, so nothing is locked in here.',
    icon: 'bookmark',
  },
  {
    id: 'sidebar-choice',
    title: 'A sidebar you choose',
    status: 'shipped',
    description:
      'Switch off the rows you do not use, and decide which kinds of item the All list collects. Both choices follow your account to every device, and hiding a row only tidies the sidebar: everything it held is still there, and the New menu still makes more of it.',
    icon: 'sidebar',
  },
  {
    id: 'ai-readable-docs',
    title: 'Docs your AI agent can read',
    status: 'shipped',
    description:
      'The help center and the full changelog are published as plain text beside the web pages, so an assistant you ask about the app reads what the app actually does instead of guessing. Every answer carries the address of the page it came from, which is how you check it.',
    icon: 'robot',
  },
  {
    // Sits directly above `open-codebase` because that is the order it happened
    // in: the tree was cleaned, then it was published. A reader who opens the
    // repository is looking at the result of this card.
    id: 'readable-code',
    title: 'Code you can read',
    status: 'shipped',
    description:
      'We cleaned house before the source went public: clearer structure, comments that explain the why, no dead code. Partly pride, mostly because readable code is auditable code.',
    icon: 'pencil',
  },
  {
    id: 'open-codebase',
    title: 'The apps are open source',
    status: 'shipped',
    description:
      'The web, desktop, and mobile clients are published, next to the encryption they use and the threat model behind it.',
    icon: 'github',
  },
  {
    id: 'ios',
    title: 'iOS app',
    status: 'shipped',
    description:
      'A native iPhone and iPad app with the same on-device encryption, on the App Store.',
    icon: 'apple',
  },
  {
    id: 'contacts',
    title: 'Contacts',
    status: 'shipped',
    description:
      "An address book of its own, for the people who should not be in your phone's. Import everything from one file, keep the numbers you rarely call but never want to lose, and tap one to hand it to your dialer.",
    icon: 'contacts',
  },
  {
    id: 'google-play',
    title: 'Google Play Store',
    status: 'shipped',
    description:
      'The same Android app on Google Play, for one-tap install and automatic updates. The direct download stays for anyone who would rather skip the store.',
    icon: 'store',
  },
  {
    id: 'tabs-and-history',
    title: 'Tabs and note history',
    status: 'shipped',
    description:
      'Keep several notes open in browser-style tabs above the editor, with pinned tabs synced across your devices. Note history keeps past snapshots so you can compare versions and restore earlier text whenever you need it.',
    icon: 'tabs',
  },
  {
    id: 'custom-themes',
    title: 'Custom and community themes',
    status: 'shipped',
    description:
      'Build your own light and dark color themes or pick from community themes, with separate palettes for Personal and Work. Customize folders, tags and notes with icons, brand logos, emojis and your own uploaded icons.',
    icon: 'palette',
  },
  {
    id: 'spaces',
    title: 'Spaces: Personal and Work',
    status: 'shipped',
    description:
      'Keep Personal and Work apart with one keyboard shortcut. Each space can have its own Home layout, filtered Calendar, subscribed calendars and color theme, while All brings everything back together when you want it.',
    icon: 'layers',
  },
  {
    id: 'calendar',
    title: 'Calendar and reminders',
    status: 'shipped',
    description:
      'Events, repeating tasks, per-checkbox reminders and Quick add that turns a plain line into a scheduled event. Subscribe to your Google, iCloud or Nextcloud calendars, see your journal trackers on every day, and count days between dates.',
    icon: 'calendar',
  },
  {
    id: 'medication-and-health',
    title: 'Medication schedules and health stats',
    status: 'shipped',
    description:
      'A time-grouped medication checklist with dose reminders and one-tap logging, alongside a daily check-in, blood pressure and custom trackers, and rebuilt statistics that chart what lifts your mood.',
    icon: 'heart',
  },
  {
    id: 'kanban-and-formulas',
    title: 'Kanban boards and table formulas',
    status: 'shipped',
    description:
      'Drop a drag-and-drop Kanban board into any note, with icons and colors on boards and columns. Tables do spreadsheet arithmetic, sort by column and color cells, all stored as plain Markdown.',
    icon: 'kanban',
  },
  {
    id: 'ninja',
    title: 'Ninja: command palette everywhere',
    status: 'shipped',
    description:
      'Press Cmd+K (or Ctrl+K) to jump to any note, folder, tag, file or setting, create items, or run commands without touching the mouse. On desktop, Ninja opens above any app like Spotlight or Alfred.',
    icon: 'command',
  },
  {
    id: 'home-dashboard',
    title: 'Home: a dashboard of widgets',
    status: 'shipped',
    description:
      'Arrange your own start page from widgets for pinned notes, tasks, calendar, trackers, folders, tags and custom item lists, with separate Home layouts for Personal and Work.',
    icon: 'home',
  },
  {
    id: 'drawing',
    title: 'Drawings',
    status: 'shipped',
    description:
      'Sketch, diagram and lay out ideas on a canvas that is its own item type, beside your notes and with the same on-device encryption. Open it full screen when you need the room. Drawings are free on every plan.',
    icon: 'pencil',
  },
  {
    id: 'browser-extension',
    title: 'Browser extension and web clipper',
    status: 'shipped',
    description:
      'Save any web page cleanly as a note, pick its folder and tags, and fill your Vault logins, 2FA codes and website passkeys with one click across desktop browsers.',
    icon: 'browser',
  },
  {
    id: 'agent-cli',
    title: 'Command line for scripts and AI agents',
    status: 'shipped',
    description:
      'The privacynotes CLI lets shell scripts, local automations and AI coding agents over MCP add and work with your notes while keeping everything encrypted on your device.',
    icon: 'terminal',
  },
  {
    id: 'places-and-maps',
    title: 'Places and maps',
    status: 'shipped',
    description:
      'Give a note a place: type a town, paste coordinates or a map link, or use where your phone is. Open it on a map, or put a map right in the text and drag its corner to size it. The maps come from our own server, so no map company sees where you look.',
    icon: 'map',
  },
  {
    id: 'automatic-backups',
    title: 'Automatic backups',
    status: 'shipped',
    description:
      'Pick a folder and a rhythm, and a fresh encrypted copy of everything is written there without you thinking about it. Free on every plan. Sync is not a backup, it mirrors deletions as faithfully as edits, so a copy on your own disk is the one thing no server event can undo.',
    icon: 'database',
  },
  {
    id: 'switch-from-anything',
    title: 'Switch from Notion, OneNote and password managers',
    status: 'shipped',
    description:
      'Bring over your notes, journals, tasks and logins from Notion, OneNote, Capacities, Anytype, SiYuan, Day One, Daylio, Diarium, Diaro, Todoist, Microsoft To Do, Raindrop.io, 1Password, LastPass, Dashlane, Proton Pass, NordPass, KeePass and more, each with a step-by-step guide.',
    icon: 'download',
  },
  {
    id: 'crypto-payments',
    title: 'Paying in crypto',
    status: 'shipped',
    description:
      'Pro can be paid with Bitcoin, Ethereum, Lightning, USDC, USDT, Litecoin, Bitcoin Cash, Dogecoin or TON, at the card price, on the web and in the desktop app. The payment page asks for no name and no email. Crypto payments are final, so try the free plan first. A way to pay, not a blockchain in the app.',
    icon: 'coin',
  },
  {
    id: 'on-device-plugins',
    title: 'On-device AI and offline plugins',
    status: 'shipped',
    description:
      'Add optional tools one at a time in Settings > Plugins: each downloads once and runs locally with no internet connection. Scan pages, read text from pictures and PDFs, translate notes, transcribe voice recordings, remove background noise, and find Smart connections by meaning.',
    icon: 'puzzle',
  },
  {
    id: 'passkeys-and-vault-security',
    title: "Passkeys, section locks and dead man's switch",
    status: 'shipped',
    description:
      "Sign in with a passkey and keep website passkeys in the Vault, add optional 2FA, turn on new-device sign-in approval, lock any sidebar section behind your PIN, and set an inactivity dead man's switch for the server copy of your notes.",
    icon: 'shield',
  },
  {
    id: 'side-by-side-and-writing',
    title: 'Side-by-side, split Markdown and slash commands',
    status: 'shipped',
    description:
      'Open two notes side by side or edit Markdown next to its formatted view, with line numbers, foldable headings and lists, multi-column layouts, slash commands (/), inline doodles and a free Full screen mode.',
    icon: 'columns',
  },
  {
    id: 'local-only-mode',
    title: 'Local-only mode, no account needed',
    status: 'shipped',
    description:
      'Start a vault in the desktop and mobile apps completely offline with sync off and no server registration. Keep it local forever, or turn on sync whenever you want with one click.',
    icon: 'wifi-off',
  },
  {
    // The id stays: links to #graph-view still land here.
    id: 'graph-view',
    title: 'Maps & graph view',
    status: 'shipped',
    description:
      'Two ways to see your notes as a whole. The graph draws every note-link as a web you can pan and follow, so the shape of what you have written becomes something you can navigate. The map puts every note with a place on one map, so a trip or a year of journal entries shows where it happened. Tap a pin or a dot to open the note.',
    icon: 'graph',
  },
  {
    // At the end of the `shipped` run: renderItems() puts the "You are
    // here" marker at the FIRST non-shipped item, so a shipped card placed
    // after a non-shipped one would render green, on the done-colored rail,
    // underneath a marker saying the shipped work is above it. Keep every
    // shipped card above `improvements`. The id keeps its old slug so links
    // still land.
    id: 'adding-features',
    title: 'Adding main features',
    status: 'shipped',
    description:
      'The big pieces the app was planned around are in place. New ones will be rare from here on, so the work turns to the features that are already here.',
    icon: 'sparkles',
  },
  {
    id: 'improvements',
    title: 'Improvements and small features',
    status: 'in-progress',
    description:
      'A release every week or two, made of improvements to what is already here and the smaller features people ask for. Most of it started as somebody asking. The changelog is the full record.',
    icon: 'sparkles',
    link: { text: 'changelog', href: '/changelog' },
  },
  {
    id: 'fixing-bugs',
    title: 'Fixing bugs',
    status: 'in-progress',
    description:
      'Reports get triaged quickly and fixes ship in the next release rather than waiting for a milestone. Found something? The bug tracker is open.',
    icon: 'bug',
  },
  {
    id: 'app-polish',
    title: 'App polish',
    status: 'up-next',
    description:
      'A stretch aimed at the apps we have already shipped rather than new pillars: platform quirks, rough edges, and everything the bug tracker has collected, until each app feels native to the device it runs on. This is the work the early adopter price waits on.',
    icon: 'sparkles',
  },
  {
    id: 'early-pricing-ends',
    title: 'The early adopter deal retires',
    status: 'up-next',
    description:
      "We keep the launch discount until the native apps are stable everywhere. Then Pro moves to its full price, and the people who trusted us early keep the best deal we'll ever offer.",
    icon: 'chart',
  },
  {
    id: 'fair-pricing',
    title: 'Fair global pricing',
    status: 'up-next',
    description:
      'Arrives together with full pricing: a price that is fair in one country can be a week of pay in another, so Pro will be priced to local purchasing power and shown in your currency, on the website, at checkout, and in the app stores. Buying today still beats waiting - the early adopter price is the lowest Pro will ever cost, in any country.',
    icon: 'globe',
  },
  {
    id: 'faster-everywhere',
    title: 'Faster everywhere',
    status: 'final',
    description:
      'A dedicated pass on speed and size: quicker startup, snappier search, smaller downloads. Tune the machine before the inspection.',
    icon: 'rocket',
  },
  {
    id: 'security-audit',
    title: 'Independent security audit',
    status: 'final',
    description:
      "An independent, end-to-end audit of the entire stack, published in full. We're bootstrapped and a proper audit is a major expense, so we won't put a date on it we can't honor. But the day we can afford to do it right, we do it.",
    icon: 'certificate',
  },
];
