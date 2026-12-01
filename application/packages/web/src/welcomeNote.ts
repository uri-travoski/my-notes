/**
 * Starter notes seeded once per user on first sign-in.
 *
 * THE NOTES ARE NOT LISTED HERE, on purpose. Every starter note is one
 * `.md` file under `seeds/en/`, and its frontmatter carries the id, title,
 * note type, tags, folder and demo-only flag. Adding a starter note means
 * adding a file; removing one means deleting a file. `seeds/index.ts`
 * discovers them and explains the frontmatter keys.
 *
 * What stays here is everything that is NOT a markdown note:
 *   - the seeding mechanics (deterministic ids, idempotent writes)
 *   - the Vault items: Google, GitHub with a TOTP key so the rotating 2FA
 *     code has something to show, and a demo credit card. These are JSON
 *     bodies rather than markdown, so a `.md` file is the wrong shape.
 *   - the hand-maintained bookmark rows
 *   - the starter folder tree a seed file files itself into by name, and
 *     the extra tracker pills the demo switches on to show that data off
 *
 * Tracker VALUES moved into the markdown frontmatter on 2026-08-26, so a
 * journal seed is editable in one place. Only `journalDate` is still
 * computed, from the file's `journalDay: friday|saturday|sunday`: a fixed
 * date would age, and a seeded weekend has to be a recent one.
 *
 * Run `node tools/check-seeds.mjs` after touching the seed files: two files
 * sharing an `id` derive the SAME note UUID and one silently overwrites the
 * other.
 *
 * Each seed has a deterministic UUID derived from the user's pubkey, so
 * StrictMode double-mounts and re-seeds are idempotent - Dexie .put just
 * overwrites the identical row.
 */

import type { NoteType } from '@notes/shared';
import { db, type LocalNote } from './db';
import type {
  BuiltinTrackerId,
  CustomTrackerTemplate,
  JournalTrackerData,
  FactorDef,
  MedicationTemplate,
} from './trackerTypes';
import { BUILTIN_TRACKER_COLORS } from './trackerTypes';
import { isDemoMode } from './demo';
import i18n from './i18n';
import { TASK_LIST_EMPTY_BODY, toLocalIso } from './notesViewUtils';
import { loadLocalSettings, saveLocalSettings } from './userSettings';
import type { SignInStamp } from './liveSignIn';
import { SEED_FOLDER_IDS, type FolderDef } from './folders';
import { folderLookKey, seedIcons, tagLookKey } from './itemStyles';
import { buildLinkBody } from './linkBody';
import { buildContactBody, emptyContact } from './contactBody';
import { setRootSpace } from './spaces';
import { loadSeeds, seedDayIso, type SeedDoc } from './seeds';

/* ── Vault seed items ─────────────────────────────────────────── */

const LOGIN_NOTE_TITLE = 'Google';

const LOGIN_NOTE_BODY = JSON.stringify({
  url: 'https://accounts.google.com',
  username: 'test@gmail.com',
  password: 'xK9#mQ2$vL7nR4pW',
  notes: 'Example login. Edit or delete anytime.',
});

const TOTP_LOGIN_NOTE_TITLE = 'GitHub';

const TOTP_LOGIN_NOTE_BODY = JSON.stringify({
  url: 'https://github.com',
  username: 'test@example.com',
  password: 'rT4$wN8&kP2mX6qZ',
  totp: 'JBSWY3DPEHPK3PXP',
  notes: 'Example login with a 2FA code. Edit or delete anytime.',
});

// Matches what deriveCardTitle() in CardForm.tsx produces for the number
// below, down to the wording. A hand-written title drifts from the card it
// describes and the seed then contradicts itself on screen: this one claimed
// a card ending 4242 while the vault entry beside it read 0366.
const CARD_NOTE_TITLE = 'Visa ending in 0366';

const CARD_NOTE_BODY = JSON.stringify({
  cardholderName: 'John Doe',
  cardNumber: '4532015112830366',
  expMonth: '09',
  expYear: '2028',
  cvv: '847',
  billingZip: '10001',
  notes: 'Example credit card. Edit or delete anytime.',
});

/** Deterministic medication ID for the seed Multivitamin. */
const SEED_MED_ID = '00000000-0000-4000-b000-000000000001';
/** Deterministic medication ID for the demo evening Magnesium. */
const DEMO_MED_EVENING_ID = '00000000-0000-4000-b000-000000000002';
/** Deterministic custom Counter tracker ID for the demo Water counter. */
export const DEMO_WATER_COUNTER_ID = '00000000-0000-4000-b200-000000000001';

/** Pre-configured medication template seeded alongside the wellness note. */
const SEED_MEDICATION: MedicationTemplate = {
  id: SEED_MED_ID,
  name: 'Multivitamin',
  dosage: '1 tablet',
  timing: 'morning',
  startedAt: toLocalIso(new Date()),
  dosageHistory: [],
};

/** Demo medications: morning Multivitamin (with low refill supply for the Pro
 *  alert) plus evening Magnesium so the Medication widget shows live progress. */
export function demoMedications(now = new Date()): MedicationTemplate[] {
  const start = toLocalIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 45, 12));
  const refillAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 8).toISOString();
  return [
    {
      ...SEED_MEDICATION,
      startedAt: start,
      form: 'tablet',
      doses: [{ id: 'main', time: '08:00', amount: 1 }],
      refills: [{ id: 'demo-refill-1', at: refillAt, count: 5 }],
    },
    {
      id: DEMO_MED_EVENING_ID,
      name: 'Magnesium',
      dosage: '400 mg',
      timing: 'evening',
      startedAt: start,
      dosageHistory: [],
      form: 'capsule',
      doses: [{ id: 'main', time: '20:00', amount: 1 }],
    },
  ];
}

/** Demo Counter custom tracker (Pro): Water, 8 glasses limit. */
export function demoWaterCounter(now = new Date()): CustomTrackerTemplate {
  return {
    id: DEMO_WATER_COUNTER_ID,
    name: 'Water',
    type: 'counter',
    color: '#1971c2',
    limit: 8,
    icon: 'drop',
    createdAt: toLocalIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30, 12)),
  };
}

/** The starter factors a fresh vault holds as its own list. The other
 *  starter names stay suggestions in the Factors tab of the tracker setup. */
const SEED_FACTOR_KEYS = ['work', 'family', 'travel', 'holiday', 'deadline', 'sick', 'period', 'badWeather'] as const;

/**
 * The list with the seed factors in it, named in the active language. Only an
 * untouched list takes them: a removed seed leaves a tombstone, so it never
 * comes back. Fixed ids, so two devices that both seed merge into one list.
 */
export function withSeedFactors(list: readonly FactorDef[] | undefined): FactorDef[] {
  if (list && list.length > 0) return [...list];
  const now = new Date().toISOString();
  return SEED_FACTOR_KEYS.map((key, i) => ({
    id: `00000000-0000-4000-b100-${String(i + 1).padStart(12, '0')}`,
    name: i18n.t(`trackers:factors.starter.${key}`),
    createdAt: now,
  }));
}

/**
 * Build a deterministic UUID from the pubkey and a 4-char hex sentinel.
 * Same pattern as the original welcome-note ID generator: the sentinel
 * sits in the node-id position so we can tell the three seeds apart
 * later (and so two seeds for the same user never collide).
 */
function seedId(pubkey: string, sentinel: string): string {
  const p = pubkey.toLowerCase().replace(/[^0-9a-f]/g, '').padEnd(32, '0');
  return `${p.slice(0, 8)}-${p.slice(8, 12)}-4${p.slice(12, 15)}-${sentinel}-${p.slice(15, 27)}`;
}

async function seedNote(
  id: string,
  title: string,
  body: string,
  tags: string[],
  starred: boolean,
  timestamp?: string,
  trackers?: JournalTrackerData,
  type: NoteType = 'note',
  folderId: string | null = null,
): Promise<LocalNote> {
  const existing = await db.notes.get(id);
  if (existing && existing.deleted === 0) return existing;

  const now = timestamp ?? new Date().toISOString();
  const note: LocalNote = {
    id,
    title,
    body,
    tags,
    createdAt: now,
    updatedAt: now,
    editedAt: now,
    dirty: 1,
    deleted: 0,
    trashed: 0,
    starred: starred ? 1 : 0,
    locked: 0,
    pinProtected: 0,
    type,
    folderId,
    ...(trackers ? { trackers: trackers as Record<string, unknown> } : {}),
  };
  await db.notes.put(note);
  return note;
}

/**
 * The tracker values a seed is born with: the ones in its frontmatter, plus
 * its `journalDate` when it names a day. The VALUES live in the markdown
 * beside everything else about the note; only the date is computed, because
 * a fixed one would age. Without an explicit date the three journal entries
 * land on the day they were seeded, and the stats collapse them into one
 * tracked day.
 */
function seedTrackers(doc: SeedDoc): JournalTrackerData | undefined {
  const date = seedDayIso(doc.journalDay);
  const end = seedDayIso(doc.journalDayEnd);
  if (!doc.trackers && !date) return undefined;
  const trackers = (doc.trackers ?? {}) as JournalTrackerData;
  if (!date) return trackers;
  return { ...trackers, journalDate: date, ...(end && end > date && doc.type !== 'journal' ? { dateEnd: end } : {}) } as JournalTrackerData;
}

/**
 * Seed one markdown-defined note. Everything except the tracker values and
 * the folder lookup comes straight off the file's frontmatter, which is what
 * makes adding a starter note a matter of adding a file.
 */
async function seedDoc(pubkey: string, doc: SeedDoc, timestamp: string): Promise<void> {
  // A journal seed is stamped 21:00 on the evening it describes, not on the
  // moment the vault was seeded, so the list does not show one identical
  // "Modified" date on every entry, which reads as three copies of one note
  // rather than as a weekend. A dated note or task list keeps the seeding
  // time: its day is a plan, and 21:00 today would lie in the future.
  const day = doc.type === 'journal' ? seedDayIso(doc.journalDay) : null;
  await seedNote(
    seedId(pubkey, doc.id),
    doc.title,
    doc.body,
    doc.tags,
    doc.starred,
    day ? new Date(`${day}T21:00:00`).toISOString() : timestamp,
    seedTrackers(doc),
    doc.type,
    // A `folder:` in frontmatter files the note in the demo's tree. The
    // joined note of a real account carries none.
    doc.folder ? (SEED_FOLDERS[doc.folder]?.id ?? null) : null,
  );
}

/* ── Bookmark seeds - the rows from the mockup, so the pillar is never
 * empty on first sight. Hand-maintained: edit the list below to change
 * what a new vault links to. Same idempotent seedNote path; bodies use
 * the canonical link-body JSON. Spec: docs/internal/specs/bookmarks-pillar.md */
const BOOKMARK_SEEDS: { sentinel: string; title: string; url: string; tags: string[] }[] = [
  { sentinel: '10b1', title: 'My Notes on GitHub', url: 'https://github.com/uri-travoski/my-notes', tags: ['github'] },
  { sentinel: '10b2', title: 'My Notes Releases', url: 'https://github.com/uri-travoski/my-notes/releases', tags: ['releases'] },
  { sentinel: '10b3', title: 'My Notes Local Web App', url: 'http://localhost:5173', tags: ['local'] },
  { sentinel: '10b4', title: 'Report an Issue', url: 'https://github.com/uri-travoski/my-notes/issues', tags: ['issues'] },
  { sentinel: '10b5', title: 'Local Backend Health Check', url: 'http://localhost:8080/healthz', tags: ['backend'] },
];

async function seedBookmarkNotes(pubkey: string, baseTs: number): Promise<void> {
  // All five sit in PrivacyNotes, next to Moving in.
  const folderId = SEED_FOLDERS.PrivacyNotes?.id ?? null;
  await Promise.all(
    BOOKMARK_SEEDS.map((b, i) =>
      seedNote(
        seedId(pubkey, b.sentinel),
        b.title,
        buildLinkBody(b.url),
        b.tags,
        false,
        new Date(baseTs - i * 100).toISOString(),
        undefined,
        'link',
        folderId,
      ),
    ),
  );
}

/* ── The contact seeds. The first has every field a card can render
 * filled in, because the pillar's job on first sight is to show what a
 * contact holds. She is a joke with a point: the company's head of
 * security has never shown her face. Her birthday falls six days after the
 * seeding, so the first weeks of the calendar show a birthday, and it has
 * the year of birth, so the calendar shows her age that day (#750).
 *
 * Every value is a placeholder or one of our own public links. The photo
 * is a static asset rather than a stored blob, the way every other seeded
 * picture is, so it costs no quota and draws on a device that never ran
 * the seeding. Spec: docs/internal/specs/contacts-pillar.md */
// Built at seed time, so the translated sentences read in the active language.
function contactSeeds(): { sentinel: string; title: string; tags: string[]; body: string }[] {
  return [
  {
    sentinel: '10c1',
    title: 'Kon Kitsune',
    tags: ['work'],
    body: buildContactBody({
      ...emptyContact(),
      prefix: 'Agent',
      first: 'Kon',
      middle: 'Nine',
      last: 'Kitsune',
      suffix: 'IX',
      nickname: 'Nine-Tails',
      phonetic: { first: 'kon', middle: '', last: 'kit-su-ne' },
      photo: '/onboarding/kitsune.webp',
      photoBytes: 18898,
      org: 'PrivacyNotes',
      department: i18n.t('shell:contacts.seedDepartment'),
      jobTitle: i18n.t('shell:contacts.seedJobTitle'),
      phones: [
        { label: 'work', value: '+81 3 9999 0009' },
        { label: 'mobile', value: '+81 90 9999 0009' },
      ],
      emails: [{ label: 'work', value: 'kitsune@example.com' }],
      addresses: [
        { label: 'work', street: '9 Fox Alley', city: 'Shibuya', region: 'Tokyo', postal: '150-0001', country: 'Japan' },
        { label: 'home', street: 'Ninth Torii, Inari Shrine', city: 'Shibuya', region: 'Tokyo', postal: '', country: 'Japan' },
      ],
      urls: [
        { label: 'homepage', value: 'http://localhost:5173/' },
        { label: 'Issues', value: 'https://github.com/uri-travoski/my-notes/issues/' },
      ],
      // A profile row only offers an Open button when its value parses as
      // a link, so these hold the whole URL rather than a bare handle.
      profiles: [
        { label: 'GitHub', value: 'https://github.com/uri-travoski/my-notes' },
        { label: 'Releases', value: 'https://github.com/uri-travoski/my-notes/releases' },
        { label: 'Discussions', value: 'https://github.com/uri-travoski/my-notes/discussions' },
      ],
      dates: [
        { label: 'birthday', value: birthdaySoon() },
        { label: 'anniversary', value: '2019-09-09' },
      ],
      related: [
        { label: 'Familiar', value: 'Tofu the Fox' },
        { label: 'Colleague', value: 'The Night Shift' },
      ],
      notes: i18n.t('shell:contacts.seedNote'),
    }),
  },
  ];
}

/** A birthday six days after today, on which she turns 30, as a contact date (`YYYY-MM-DD`). */
function birthdaySoon(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6, 12);
  return `${d.getFullYear() - 30}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function seedContactNotes(pubkey: string, baseTs: number): Promise<void> {
  await Promise.all(
    contactSeeds().map((c, i) =>
      seedNote(
        seedId(pubkey, c.sentinel),
        c.title,
        c.body,
        c.tags,
        false,
        new Date(baseTs - i * 100).toISOString(),
        undefined,
        'contact',
        null,
      ),
    ),
  );
}

/* ── The demo's Work space: one root folder in Work and a repeating event
 * in it, so the calendar shows a Work item with its briefcase every week
 * and the space switch has something to switch. Demo only: a real vault
 * starts with one space. Spec: docs/internal/specs/calendar-pillar-spec.md (step 2) */
const DEMO_WORK_FOLDER = { id: 'f01de001-0000-4000-8000-000000000007', name: 'Team', nameKey: 'shell:folders.seedTeam', icon: 'briefcase' };

async function seedWorkEvent(pubkey: string, baseTs: number): Promise<void> {
  const friday = seedDayIso('friday');
  if (!friday) return;
  await seedNote(
    seedId(pubkey, '10e1'),
    i18n.t('shell:calendar.seedWeeklyReview'),
    i18n.t('shell:calendar.seedWeeklyReviewBody'),
    [],
    false,
    new Date(baseTs).toISOString(),
    { journalDate: friday, time: '16:00', timeEnd: '17:00', repeat: { every: 'week', interval: 1 } } as unknown as JournalTrackerData,
    'event',
    DEMO_WORK_FOLDER.id,
  );
}

/* ── The demo's calendar: a few weeks of everyday items around today, so
 * each calendar feature has an example to look at: timed and all-day items,
 * an alert, two items at the same time, a multi-day trip, a night past
 * midnight, repeats on chosen weekdays, every other week, on a day of the
 * month and on the Nth weekday, and a dated task list and note. Demo only,
 * like the Work event. Spec: docs/internal/specs/calendar-pillar-spec.md (step 2) */
async function seedCalendarDemo(pubkey: string, baseTs: number, now = new Date()): Promise<void> {
  const at = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12);
  const day = (n: number) => toLocalIso(at(n));
  /** The first day from today that is weekday `wd` (0 = Sunday). */
  const next = (wd: number) => day((wd - now.getDay() + 7) % 7);
  /** The first day from today that is the `nth` weekday `wd` of its month. */
  const nthWeekday = (nth: number, wd: number) => {
    for (let n = 0; n < 70; n++) if (at(n).getDay() === wd && Math.ceil(at(n).getDate() / 7) === nth) return day(n);
    return day(0);
  };
  const firstOfMonth = toLocalIso(new Date(now.getFullYear(), now.getMonth() + (now.getDate() === 1 ? 0 : 1), 1, 12));
  const items: [sentinel: string, key: string, type: NoteType, folder: string | null, trackers: Record<string, unknown>][] = [
    ['10e2', 'lunch', 'event', null, { journalDate: day(0), time: '12:30', timeEnd: '13:30' }],
    ['10e3', 'dentist', 'event', null, { journalDate: day(1), time: '10:30', timeEnd: '11:15', alerts: [{ before: 60 }] }],
    ['10e4', 'callAna', 'event', null, { journalDate: day(1), time: '11:00', timeEnd: '11:30' }],
    ['10e5', 'groceries', 'task', null, { journalDate: day(1), time: '18:00' }],
    ['10e6', 'concert', 'event', null, { journalDate: day(2), time: '20:00', timeEnd: '23:30' }],
    ['10e7', 'giftIdeas', 'note', null, { journalDate: day(5) }],
    ['10e8', 'flight', 'event', null, { journalDate: day(7), time: '18:10', timeEnd: '20:35', alerts: [{ before: 120 }] }],
    ['10e9', 'conference', 'event', null, { journalDate: day(8), dateEnd: day(10) }],
    ['10ea', 'nightTrain', 'event', null, { journalDate: day(12), time: '22:30', timeEnd: '06:15' }],
    ['10eb', 'yoga', 'event', null, { journalDate: [next(1), next(3)].sort()[0], time: '07:00', timeEnd: '08:00', repeat: { every: 'week', interval: 1, weekdays: [1, 3] } }],
    ['10ec', 'sprint', 'event', DEMO_WORK_FOLDER.id, { journalDate: next(1), time: '10:00', timeEnd: '11:00', repeat: { every: 'week', interval: 2 } }],
    ['10ed', 'bookClub', 'event', null, { journalDate: nthWeekday(2, 4), time: '19:00', timeEnd: '21:00', repeat: { every: 'month', interval: 1, monthly: 'weekday', nth: 2 } }],
    ['10ee', 'rent', 'event', null, { journalDate: firstOfMonth, repeat: { every: 'month', interval: 1, monthly: 'day' }, alerts: [{ days: 1, at: '09:00' }] }],
  ];
  await Promise.all(
    items.map(([sentinel, key, type, folder, trackers], i) =>
      seedNote(
        seedId(pubkey, sentinel),
        i18n.t(`shell:calendar.seedDemo.${key}`),
        type === 'task' ? TASK_LIST_EMPTY_BODY : '',
        [],
        false,
        new Date(baseTs - i * 100).toISOString(),
        trackers as unknown as JournalTrackerData,
        type,
        folder,
      ),
    ),
  );
}

/**
 * Demo-only Home richness: lightweight journal history for Year in pixels and
 * Patterns, today's partial medication + Water counter log, a task list with
 * overdue and due-today reminders, and two extra placed travel notes for
 * Places map and Graph. Never runs on real accounts.
 */
async function seedHomeDemo(pubkey: string, baseTs: number, now = new Date()): Promise<void> {
  const day = (offset: number) => toLocalIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12));
  const today = day(0);
  const yesterday = day(-1);
  const tomorrow = day(1);

  // 26 past journal days: 7-day recent streak (-1..-6 + today), a gap at -7,
  // a 13-day consecutive run (-8..-20) giving >=7 good & >=7 low consecutive
  // pairs so BOTH Same day and Next day tabs in Patterns show real positive and
  // negative mood correlations, plus earlier months for Year in pixels.
  const history: Array<[offset: number, mood: number, sleepHours: number, sleepQuality: 'poor' | 'okay' | 'good' | 'great', activity: 'sedentary' | 'light' | 'moderate' | 'active', medTaken: boolean]> = [
    [-1, 8, 8.0, 'good', 'active', true],
    [-2, 9, 8.5, 'great', 'active', true],
    [-3, 8, 8.0, 'good', 'active', true],
    [-4, 5, 5.5, 'poor', 'sedentary', false],
    [-5, 4, 5.0, 'poor', 'sedentary', false],
    [-6, 8, 8.0, 'good', 'active', true],
    [-8, 9, 8.5, 'great', 'active', true],
    [-9, 8, 8.0, 'good', 'active', true],
    [-10, 9, 8.5, 'great', 'active', true],
    [-11, 8, 8.0, 'good', 'active', true],
    [-12, 4, 5.0, 'poor', 'sedentary', false],
    [-13, 5, 5.5, 'poor', 'sedentary', false],
    [-14, 4, 5.0, 'poor', 'sedentary', false],
    [-15, 5, 5.5, 'poor', 'sedentary', false],
    [-16, 9, 8.5, 'great', 'active', true],
    [-17, 8, 8.0, 'good', 'active', true],
    [-18, 5, 5.5, 'poor', 'sedentary', false],
    [-19, 4, 5.0, 'poor', 'sedentary', false],
    [-20, 5, 5.5, 'poor', 'sedentary', false],
    [-28, 7, 7.5, 'good', 'moderate', true],
    [-36, 9, 8.5, 'great', 'active', true],
    [-45, 5, 5.5, 'poor', 'light', false],
    [-56, 8, 8.0, 'good', 'active', true],
    [-68, 7, 7.5, 'good', 'moderate', true],
    [-81, 9, 8.5, 'great', 'active', true],
    [-96, 8, 8.0, 'good', 'active', true],
  ];

  const journalWrites = history.map(([offset, mood, hours, quality, activity, medTaken], idx) => {
    const d = day(offset);
    const sentinel = `20${idx.toString(16).padStart(2, '0')}`;
    const lowDay = mood <= 5;
    const trackers: JournalTrackerData = {
      journalDate: d,
      mood,
      energy: Math.min(10, Math.max(1, mood)),
      sleep: { hours, quality },
      activity,
      steps: activity === 'active' ? 10500 : activity === 'moderate' ? 7400 : 3200,
      screenTime: lowDay ? 7.0 : 2.0,
      caffeine: lowDay ? 4 : 1,
      medications: [
        { medicationId: SEED_MED_ID, status: medTaken ? 'taken' : 'skipped' },
        { medicationId: DEMO_MED_EVENING_ID, status: medTaken ? 'taken' : 'skipped' },
      ],
    };
    return seedNote(
      seedId(pubkey, sentinel),
      d,
      '',
      ['journal'],
      false,
      new Date(`${d}T20:30:00`).toISOString(),
      trackers,
      'journal',
      null,
    );
  });

  // Today's partial entry: mood + sleep + activity logged for Check-in, morning
  // Multivitamin taken (evening Magnesium still due), and 5/8 on Water.
  const todayEntry = seedNote(
    seedId(pubkey, '20ff'),
    today,
    'Morning walk before coffee. Kept the afternoon clear for deep work.',
    ['journal'],
    false,
    new Date(baseTs - 200).toISOString(),
    {
      journalDate: today,
      mood: 8,
      sleep: { hours: 8, quality: 'good' },
      activity: 'moderate',
      screenTime: 2.0,
      medications: [{ medicationId: SEED_MED_ID, status: 'taken', ts: new Date(baseTs - 3600_000).toISOString() }],
      customTrackers: [{ trackerId: DEMO_WATER_COUNTER_ID, value: 5, ts: new Date(baseTs - 600_000).toISOString() }],
    },
    'journal',
    null,
  );

  // Due-first task list with overdue, today, and upcoming checkbox reminders.
  const taskChecklist = seedNote(
    seedId(pubkey, '2101'),
    'Weekly checklist',
    [
      `- [ ] Renew passport :remind[${yesterday} 09:00]`,
      `- [ ] Send project recap :remind[${today} 23:30]`,
      `- [ ] Pick up coffee beans :remind[${tomorrow} 10:00]`,
      '- [ ] Review backup phrase location',
    ].join('\n'),
    ['work'],
    true,
    new Date(baseTs - 400).toISOString(),
    undefined,
    'task',
    null,
  );

  // Extra placed travel notes for Places map and Graph links.
  const lisbonPlace = seedNote(
    seedId(pubkey, '2102'),
    'Lisbon food spots',
    'Saved from the Alfama walk. Pairs well with [[Bifana]] and [[Friday: landed]].',
    ['recipes'],
    false,
    new Date(baseTs - 600).toISOString(),
    { location: { lat: 38.7139, lng: -9.1394, label: 'Lisbon' } } as unknown as JournalTrackerData,
    'note',
    SEED_FOLDERS.Travel?.id ?? null,
  );
  const zurichPlace = seedNote(
    seedId(pubkey, '2103'),
    'Zurich weekend notes',
    'Lake walk and espresso stops. Linked to [[Welcome to PrivacyNotes]].',
    ['tokyo'],
    false,
    new Date(baseTs - 800).toISOString(),
    { location: { lat: 47.3769, lng: 8.5417, label: 'Zurich' } } as unknown as JournalTrackerData,
    'note',
    SEED_FOLDERS.Travel?.id ?? null,
  );

  await Promise.all([...journalWrites, todayEntry, taskChecklist, lisbonPlace, zurichPlace]);
}

/** Insert the demo login vault item. Idempotent. */
async function seedLoginNote(
  pubkey: string,
  timestamp?: string,
): Promise<LocalNote> {
  return seedNote(
    seedId(pubkey, '109a'),
    LOGIN_NOTE_TITLE,
    LOGIN_NOTE_BODY,
    [],
    false,
    timestamp,
    undefined,
    'login',
  );
}

/** Insert the second demo login (with a TOTP authenticator key). Idempotent. */
async function seedTotpLoginNote(
  pubkey: string,
  timestamp?: string,
): Promise<LocalNote> {
  return seedNote(
    seedId(pubkey, '2fa0'),
    TOTP_LOGIN_NOTE_TITLE,
    TOTP_LOGIN_NOTE_BODY,
    [],
    false,
    timestamp,
    undefined,
    'login',
  );
}

/** Insert the demo credit card vault item. Idempotent. */
async function seedCardNote(
  pubkey: string,
  timestamp?: string,
): Promise<LocalNote> {
  return seedNote(
    seedId(pubkey, 'ca4d'),
    CARD_NOTE_TITLE,
    CARD_NOTE_BODY,
    [],
    false,
    timestamp,
    undefined,
    'card',
  );
}

/**
 * Seed a new vault. A real account gets one note, the welcome note joined
 * with three other seeds (`seeds/accountWelcome.ts`). The demo gets every
 * seed file, the starter folder tree, the Vault items, the bookmarks, the
 * contacts and its calendar, in parallel. Each is individually idempotent,
 * so re-running this function is safe.
 *
 * Timestamps are staggered one second apart down the `order` list, so the
 * starred Welcome note keeps the largest timestamp and stays pinned to the
 * top under `updatedAt desc`. The Vault and bookmark rows come after every
 * markdown note.
 *
 * The seed list is resolved first, because the files decide the note titles
 * and folders as well as the bodies.
 */
export async function seedOnboardingNotes(
  pubkey: string,
  /** The stamp of a sign-in that is not live yet, for its settings write. */
  since?: SignInStamp,
): Promise<void> {
  const seeds = await loadSeeds();
  const base = Date.now();

  // A real account starts with one note and nothing else (GitHub #661,
  // #708): no folder tree, no Vault items, bookmarks or contacts. The demo
  // below keeps the full set.
  if (!isDemoMode()) {
    const { composeAccountWelcome } = await import('./seeds/accountWelcome');
    const welcome = composeAccountWelcome(seeds);
    if (welcome) await seedDoc(pubkey, welcome, new Date(base).toISOString());
    return;
  }

  const docs = seeds;

  // The folder tree has to exist before its notes are filed into it.
  await seedFolderTree(since);

  const vaultBase = base - (docs.length + 1) * 1000;
  await Promise.all([
    // Markdown notes, newest first: one second per step down the `order`
    // list, so the starred Welcome note keeps the largest timestamp and
    // stays pinned above everything else under `updatedAt desc`.
    ...docs.map((doc, i) => seedDoc(pubkey, doc, new Date(base - i * 1000).toISOString())),
    seedLoginNote(pubkey, new Date(vaultBase).toISOString()),
    seedTotpLoginNote(pubkey, new Date(vaultBase - 500).toISOString()),
    seedCardNote(pubkey, new Date(vaultBase - 1000).toISOString()),
    seedBookmarkNotes(pubkey, vaultBase - 1500),
    seedContactNotes(pubkey, vaultBase - 2500),
    ...(isDemoMode() ? [
      seedWorkEvent(pubkey, vaultBase - 3000),
      seedCalendarDemo(pubkey, vaultBase - 3500),
      seedHomeDemo(pubkey, vaultBase - 4000),
    ] : []),
  ]);
}

/* ── Starter folder tree ────────────────────────────────────────────
 * The public demo opens on this tree. A real account seeded before the
 * one-note start (GitHub #708) got it too and may still have it; a new
 * real account does not.
 * The ids are in `folders.ts`, because the sidebar recognises a starter
 * folder by id to decide whether a free account may delete it; the names
 * and the nesting are here, where the seeding happens.
 *
 * The tree files notes the vault already has rather than inventing notes
 * to fill it:
 *
 *   PrivacyNotes        Welcome, Moving in, Bifana, and the five bookmarks
 *     Markdown          Everything markdown can do here
 *     Security          How your notes are protected
 *   Travel              the three Tokyo journal entries
 *
 * Two things it has to show. Every folder has a count, so nothing looks
 * abandoned; and nesting has a reason, PrivacyNotes being the area and
 * Markdown and Security the two subjects inside it.
 *
 * A seed file joins the tree by naming one of these in its `folder:`
 * frontmatter, and `tools/check-seeds.mjs` fails on a name that is not a
 * key below. Adding a folder means adding a row here and an id there.
 *
 * `PrivacyNotes` and `Markdown` are proper nouns and read the same in
 * every language. The other two are ordinary words, so they carry a
 * catalog key and seed in the user's own language. The literal `name`
 * beside it is the English, and the fallback if the key ever goes.
 * Spec: docs/internal/specs/folders.md (starter tree)
 */
interface SeedFolder {
  id: string;
  name: string;
  /** Catalog key, when the name is a word rather than a proper noun. */
  nameKey?: string;
  parentId: string | null;
  order: number;
  /** Its look icon (looks/lookIcons.ts), a starting point the user can change. */
  icon: string;
}

const SEED_FOLDERS: Record<string, SeedFolder> = {
  PrivacyNotes: {
    id: SEED_FOLDER_IDS.PrivacyNotes,
    name: 'PrivacyNotes',
    parentId: null,
    order: 0,
    icon: 'lock',
  },
  Markdown: {
    id: SEED_FOLDER_IDS.Markdown,
    name: 'Markdown',
    parentId: SEED_FOLDER_IDS.PrivacyNotes,
    order: 0,
    icon: 'pencil',
  },
  Security: {
    id: SEED_FOLDER_IDS.Security,
    name: 'Security',
    nameKey: 'shell:folders.seedSecurity',
    parentId: SEED_FOLDER_IDS.PrivacyNotes,
    order: 1,
    icon: 'shield',
  },
  Travel: {
    id: SEED_FOLDER_IDS.Travel,
    name: 'Travel',
    nameKey: 'shell:folders.seedTravel',
    parentId: null,
    order: 1,
    icon: 'airplane',
  },
};

/**
 * The look icon of each tag the seeds use. Seed tags are the same English
 * words in every language, so the keys are fixed.
 * Spec: docs/internal/specs/folder-tag-icons.md (section 6.2)
 */
export const SEED_TAG_ICONS: Record<string, string> = {
  encryption: 'key',
  privacy: 'fingerprint',
  recipes: 'cooking-pot',
  tokyo: 'compass',
  rating: 'star',
  work: 'briefcase',
};

/** The tree as the settings blob stores it, named in the user's language. */
function seedFolderDefs(): FolderDef[] {
  return Object.values(SEED_FOLDERS).map((f) => ({
    id: f.id,
    name: f.nameKey ? i18n.t(f.nameKey) : f.name,
    parentId: f.parentId,
    order: f.order,
  }));
}

/**
 * Every built-in tracker pill, switched on for the demo only.
 *
 * `defaultTrackerSettings()` ships a short set, because a wall of pills is
 * a bad first run for someone logging their own day (GitHub #708). The demo
 * has the opposite job: its entries carry values for every built-in, and a
 * pill that is off renders nothing, so the data would be invisible. Real
 * vaults keep the quieter default.
 */
const DEMO_TRACKERS = Object.keys(BUILTIN_TRACKER_COLORS) as BuiltinTrackerId[];

/**
 * Prepare the vault's settings: the starter folder tree and the icons of
 * the starter folders and tags for everyone, and the wider pill set in the
 * demo.
 *
 * Additive by id, so a name, an order or a nesting the user changed is
 * never reset. It does NOT remember a deletion, which is safe only
 * because seeding runs once per account (the `welcomeNoteSeeded` flag)
 * and once per fresh demo tab session. Call it a second time inside one
 * session and a folder the user deleted comes back.
 */
async function seedFolderTree(since?: SignInStamp): Promise<void> {
  const settings = loadLocalSettings();
  const have = new Set(settings.folders.map((f) => f.id));
  // A starter folder the user deleted stays deleted. Seeding runs once per
  // account, so this only matters on a re-seed, and coming back from the
  // dead is the one thing a deleted folder must never do.
  const removed = new Set(settings.foldersDeleted.map((d) => d.id));
  const demoWork: FolderDef[] = isDemoMode()
    ? [{ id: DEMO_WORK_FOLDER.id, name: i18n.t(DEMO_WORK_FOLDER.nameKey), parentId: null, order: 2 }]
    : [];
  const missingFolders = [...seedFolderDefs(), ...demoWork].filter(
    (f) => !have.has(f.id) && !removed.has(f.id),
  );

  const active = settings.trackerSettings.activeBuiltins;
  const missingPills = isDemoMode()
    ? DEMO_TRACKERS.filter((id) => !active.includes(id))
    : [];

  // Icons for the starter folders still in the tree and for the seed tags.
  const icons: Record<string, string> = {};
  for (const f of Object.values(SEED_FOLDERS)) {
    if (!removed.has(f.id)) icons[folderLookKey(f.id)] = f.icon;
  }
  for (const [tag, icon] of Object.entries(SEED_TAG_ICONS)) icons[tagLookKey(tag)] = icon;
  if (demoWork.length && !removed.has(DEMO_WORK_FOLDER.id)) icons[folderLookKey(DEMO_WORK_FOLDER.id)] = DEMO_WORK_FOLDER.icon;
  let itemStyles = seedIcons(settings.itemStyles, icons);
  if (demoWork.length && !removed.has(DEMO_WORK_FOLDER.id)) itemStyles = setRootSpace(itemStyles, DEMO_WORK_FOLDER.id, 'work');

  if (missingFolders.length === 0 && missingPills.length === 0 && itemStyles === settings.itemStyles) return;
  saveLocalSettings({
    ...settings,
    itemStyles,
    folders: [...settings.folders, ...missingFolders],
    trackerSettings: {
      ...settings.trackerSettings,
      activeBuiltins: [...active, ...missingPills],
    },
  }, since);
}
