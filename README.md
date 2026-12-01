<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
  <img src="assets/logo-light.svg" alt="PrivacyNotes" width="380">
</picture>
<br><br>

**Notes, tasks, and journal, encrypted on your device.**<br>
Your 12-word phrase is your identity and your key. With a phrase sign-up there is no email, no password and no account to leak.

[**Local Web App**](http://localhost:5173/en) &nbsp;·&nbsp; [**Try it, no account**](http://localhost:5173/?demo=1) &nbsp;·&nbsp; [**Verify it yourself**](VERIFY.md) &nbsp;·&nbsp; [**Security**](SECURITY.md) &nbsp;·&nbsp; [**Threat model**](THREAT_MODEL.md)

Signed & self-hosted builds for [**macOS**](https://github.com/uri-travoski/my-notes/releases), [**Windows**](https://github.com/uri-travoski/my-notes/releases), [**Linux**](https://github.com/uri-travoski/my-notes/releases), [**Android**](https://github.com/uri-travoski/my-notes/releases) and [**iOS**](https://github.com/uri-travoski/my-notes/releases), or run locally in the browser (`http://localhost:5173`).

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL--3.0-1E40AF.svg)](LICENSE)
[![Encryption](https://img.shields.io/badge/Encryption-XChaCha20--Poly1305-10B981.svg)](crypto/crypto.ts)
[![Release](https://img.shields.io/github/v/release/uri-travoski/my-notes)](https://github.com/uri-travoski/my-notes/releases)
[![Stars](https://img.shields.io/github/stars/uri-travoski/my-notes)](https://github.com/uri-travoski/my-notes/stargazers)

<br>

<a href="http://localhost:5173/?demo=1">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/app-dark.webp">
  <img src="assets/app.webp" alt="The My Notes app" width="820">
</picture>
</a>

<em>This screenshot is a link. It opens the <a href="http://localhost:5173/?demo=1">local demo</a> in your browser:<br>
no account and nothing synced: the real app, whose notes stay in this browser,<br>unencrypted, until the demo opens here again.</em>

<br>

### What your data looks like on our server

<img src="assets/database.webp" alt="Real rows from the notes table, containing only ciphertext" width="760">

<em>Real rows from the <code>notes</code> table in production. A public key, a ciphertext, a nonce.<br>
No title, no body, no tags. Just bytes that only your phrase opens.</em>

<br>

**Do not take our word for it.** [**Check it yourself in about a minute**](VERIFY.md), with nothing but your browser's network tab.

<br>

<a href="https://github.com/uri-travoski/my-notes/releases">
  <strong>Download Releases &amp; Installers on GitHub</strong>
</a>

</div>

---

## What PrivacyNotes is

A notes, tasks and journal app for macOS, Windows, Linux, Android, iOS and the browser, encrypted on your device. You get a 12-word phrase instead of an account, and everything you write is encrypted on your device under a key derived from it, on disk and on the way to us. The few exceptions, such as the domain of a link the app fetches an icon for, are listed in [VERIFY.md](VERIFY.md) and [THREAT_MODEL.md](THREAT_MODEL.md). Under self-custody, that key is yours alone. Notes, journal entries, tasks, a password vault, and file attachments all live under that one key.

---

## Why this repo exists

Privacy claims need proof. The parts you actually have to trust are here: the client applications, the cryptographic core, and the threat model - the real files that ship, not summaries. Reading `crypto.ts` proves the encryption is sound; having the client around it proves the encryption is used on every path.

Three claims we make, and where to check each one without taking our word for it:

| The claim | Check it here |
| :--- | :--- |
| Under self-custody, your phrase never leaves your device, unless you add a sign-in passkey: then our server keeps a copy that only that passkey opens (with its passkey password, when your passkey app needs one) | [`crypto/crypto.ts`](crypto/crypto.ts), and the derivation strings in the live bundle |
| Your notes are encrypted on your device, at rest and on the way to us | [`crypto/crypto.ts`](crypto/crypto.ts), the XChaCha20-Poly1305 path |
| The server stores only ciphertext | [VERIFY.md](VERIFY.md) tier 1: watch your own notes leave in your browser's network tab |

If any of those stops holding, the claim is broken and you can prove it. That is the entire point of this repo.

The first claim holds under self-custody, which every phrase sign-up uses. Its exception is [custodial mode](#custodial-mode-the-exception-to-the-first-claim), which a sign-up with Google, Apple or GitHub preselects, and a sign-in passkey you add keeps an encrypted copy of the phrase that only that passkey opens (with its passkey password, when your passkey app needs one).

---

## What is in here

| Path | What it is |
| :--- | :--- |
| [`application/`](application/) | The client applications, as we build them: the web app, the desktop and mobile shells, and the shared crypto package. `cd application && pnpm install && pnpm build`. |
| [`crypto/crypto.ts`](crypto/crypto.ts) | Key derivation and note encryption, about 890 lines, commented step by step. Not a reference implementation. The production code, copied here so the link is short; the canonical file is `application/packages/shared/src/crypto.ts`. Attachments and images use the same cipher through [`crypto/blob.ts`](crypto/blob.ts), which is another 50 lines. |
| [`SECURITY.md`](SECURITY.md) | What we protect against, what we do not, and what the server can see. Written for users. |
| [`THREAT_MODEL.md`](THREAT_MODEL.md) | Trust boundaries, cryptographic detail, and known limitations, including the unflattering ones. Written for auditors. **Start here if you are reviewing the project.** |

### The design in brief

**Identity and key derivation.** A 12-word BIP-39 mnemonic (128 bits of entropy) is generated on your device and turned into a 64-byte seed via the standard BIP-39 PBKDF2 path. The keys below come out of that seed via HKDF-SHA256, each under its own domain-separated info string so that no two uses share key material:

| Info string | Produces | Used for |
| :--- | :--- | :--- |
| `privacynotes-signing-v1` | Ed25519 private key | Its public key is your user ID |
| `privacynotes-encryption-v1` | 32-byte symmetric key | Note, attachment and image encryption |
| `privacynotes-local-at-rest-v1` | 32-byte symmetric key | Seals note content at rest in the device's own storage; never stored, never transmitted |
| `privacynotes-auth-password-v1` | 32-byte secret | The password for the anonymous account that carries your session |
| `privacynotes-fp-pepper-v1` | 32-byte pepper | Hashes the device-grouping signals described in SECURITY.md, so the server never sees the raw GPU, core count or language values |
| `privacynotes-clip-inbox-v1` | X25519 key pair | Opens what the browser extension and the command line seal for your apps |

**Note encryption.** Each note is encrypted with XChaCha20-Poly1305 under a random 24-byte nonce. The plaintext payload includes title, body, tags, and metadata such as trashed and starred state. The server sees none of it. The 24-byte nonce is what makes random generation safe without collision risk, unlike AES-GCM's 12 bytes.

**Challenge signing.** Pubkey-to-account binding uses Ed25519 signatures over structured challenges (`link:<authUid>`). Device registration, device removal and account deletion use the same shape. Every signature names the operation and the account's auth UID, so it cannot be moved to another operation or another account. Custody changes, device removal and account deletion also sign a one-use nonce bound to the session. Linking and device registration do not, and while older app versions are supported the server also accepts the older signatures of the others, so a captured one can be used again in a later session of the same account ([THREAT_MODEL.md](THREAT_MODEL.md#challenge-response-authentication)).

**Dependencies**, all from the [@noble](https://github.com/paulmillr/noble-hashes) and [@scure](https://github.com/paulmillr/scure-bip39) families: `@scure/bip39`, `@noble/hashes`, `@noble/ed25519`, `@noble/curves`, `@noble/ciphers`. No dependencies beyond each other, written to be auditable, deployed in production by major wallets.

---

## Verify it yourself

**Read it.** [`crypto/crypto.ts`](crypto/crypto.ts) is one file and you can finish it in a sitting.

**Run the derivation.** The same path the app uses, from the same audited packages, in a scratch directory you can delete afterwards. Copy the whole block:

```bash
mkdir -p /tmp/pn-verify && cd /tmp/pn-verify
npm install --silent @scure/bip39@^2 @noble/hashes@^2

node --input-type=module -e "
import { generateMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

const utf8 = new TextEncoder();
const hex  = b => Buffer.from(b).toString('hex');

const phrase = generateMnemonic(wordlist, 128);
const seed   = mnemonicToSeedSync(phrase);
const encKey = hkdf(sha256, seed, undefined, utf8.encode('privacynotes-encryption-v1'), 32);
const sigKey = hkdf(sha256, seed, undefined, utf8.encode('privacynotes-signing-v1'), 32);

console.log('Phrase           :', phrase);
console.log('Encryption key   :', hex(encKey));
console.log('Signing key      :', hex(sigKey));
console.log('Deterministic    :', hex(hkdf(sha256, mnemonicToSeedSync(phrase), undefined, utf8.encode('privacynotes-encryption-v1'), 32)) === hex(encKey));
console.log('Domain-separated :', hex(encKey) !== hex(sigKey));
"
```

Two lines of that output are the ones that matter. `Deterministic: true` says the phrase alone reproduces the key, on any machine, forever, with nothing fetched from us. `Domain-separated: true` says the signing key and the encryption key cannot be derived from each other, so publishing your user ID does not leak the key your notes are under.

**Diff it against production.** The bundle is minified, so a textual diff is not practical, but the derivation is falsifiable anyway. Open the JavaScript served at PrivacyNotes.app and search it for `privacynotes-signing-v1` and `privacynotes-encryption-v1`, the HKDF-SHA256 construction, and XChaCha20-Poly1305 with 24-byte nonces. They are in there right now. If they ever are not, we are lying and you can show it.

**Watch the wire.** The strongest check needs no source at all. Open your browser's network tab, type a word into a note, and read what the app sends: a ciphertext, a nonce, the note's id, a public key and timestamps. No title, no body, nothing you typed. [VERIFY.md](VERIFY.md) walks it in about a minute. It beats reading our table definitions, because it measures what actually leaves your machine rather than what we say we store.

---

## The parts that are not absolute

[SECURITY.md](SECURITY.md) states each one in full, and [THREAT_MODEL.md](THREAT_MODEL.md) says how it works.

### Custodial mode, the exception to the first claim

A sign-up with Google, Apple or GitHub preselects custodial mode: your phrase is kept on our server under a key we hold, so we could decrypt your notes. A phrase sign-up never uses it, and Settings > Account > Key custody switches either way. [SECURITY.md](SECURITY.md#oauth-and-custodial-mode) has the full trade.

### The rest, one line each

- **Metadata.** The server sees your public key, ciphertext sizes, timestamps, note counts, request IPs and sync patterns.
- **OAuth.** A Google, Apple or GitHub sign-in links that provider's email to your key, custodial or not.
- **Web code.** A browser fetches the app's code again on every visit, so if your threat model includes us being coerced, prefer the signed native apps.
- **Your device.** Malware on your device reads what you read, and a lost phrase under self-custody means lost notes.

---

## Security contact

Found a flaw in the crypto, the derivation, or the client? [**Report it privately on GitHub**](https://github.com/uri-travoski/my-notes/security/advisories/new) rather than opening a public issue, so it can be fixed before it is public. A private report there reaches us fastest and keeps the whole exchange in one place.

Details are also published in our local [security.txt](http://localhost:5173/.well-known/security.txt) (`/.well-known/security.txt`). If a fix needs coordination we will work with you on timing before disclosure.

**No third-party audit has been performed yet.** The first serious spend out of revenue is one, with Cure53 as the target firm.

---

<!-- credits:start -->
## Credits

PrivacyNotes is shaped by the people who report bugs and ask for features in our issues. 125 people have opened an issue, and 584 reports are now fixed or built.

<p align="center">
<a href="https://github.com/tech2-user" title="tech2-user, 93 shipped"><img src="https://github.com/tech2-user.png?size=112" width="56" height="56" alt="tech2-user"></a>
<a href="https://github.com/harishbewe" title="harishbewe, 40 shipped"><img src="https://github.com/harishbewe.png?size=112" width="56" height="56" alt="harishbewe"></a>
<a href="https://github.com/scamidge" title="scamidge, 34 shipped"><img src="https://github.com/scamidge.png?size=112" width="56" height="56" alt="scamidge"></a>
<a href="https://github.com/Real-Fruit-Snacks" title="Real-Fruit-Snacks, 29 shipped"><img src="https://github.com/Real-Fruit-Snacks.png?size=112" width="56" height="56" alt="Real-Fruit-Snacks"></a>
<a href="https://github.com/AndreFeliciano" title="AndreFeliciano, 28 shipped"><img src="https://github.com/AndreFeliciano.png?size=112" width="56" height="56" alt="AndreFeliciano"></a>
<a href="https://github.com/snogglefromp" title="snogglefromp, 22 shipped"><img src="https://github.com/snogglefromp.png?size=112" width="56" height="56" alt="snogglefromp"></a>
<a href="https://github.com/MrJarvisHere" title="MrJarvisHere, 20 shipped"><img src="https://github.com/MrJarvisHere.png?size=112" width="56" height="56" alt="MrJarvisHere"></a>
<a href="https://github.com/shriganesh" title="shriganesh, 16 shipped"><img src="https://github.com/shriganesh.png?size=112" width="56" height="56" alt="shriganesh"></a>
<a href="https://github.com/mburr" title="mburr, 14 shipped"><img src="https://github.com/mburr.png?size=112" width="56" height="56" alt="mburr"></a>
<a href="https://github.com/laulaugaby" title="laulaugaby, 13 shipped"><img src="https://github.com/laulaugaby.png?size=112" width="56" height="56" alt="laulaugaby"></a>
<a href="https://github.com/KamikazeWolf" title="KamikazeWolf, 11 shipped"><img src="https://github.com/KamikazeWolf.png?size=112" width="56" height="56" alt="KamikazeWolf"></a>
<a href="https://github.com/les-incompetent" title="les-incompetent, 11 shipped"><img src="https://github.com/les-incompetent.png?size=112" width="56" height="56" alt="les-incompetent"></a>
<a href="https://github.com/thediamondgeezer" title="thediamondgeezer, 11 shipped"><img src="https://github.com/thediamondgeezer.png?size=112" width="56" height="56" alt="thediamondgeezer"></a>
<a href="https://github.com/Tobias1000" title="Tobias1000, 11 shipped"><img src="https://github.com/Tobias1000.png?size=112" width="56" height="56" alt="Tobias1000"></a>
<a href="https://github.com/amirhafez69" title="amirhafez69, 10 shipped"><img src="https://github.com/amirhafez69.png?size=112" width="56" height="56" alt="amirhafez69"></a>
<a href="https://github.com/block6791" title="block6791, 10 shipped"><img src="https://github.com/block6791.png?size=112" width="56" height="56" alt="block6791"></a>
<a href="https://github.com/deftly1970" title="deftly1970, 10 shipped"><img src="https://github.com/deftly1970.png?size=112" width="56" height="56" alt="deftly1970"></a>
<a href="https://github.com/javaskript" title="javaskript, 10 shipped"><img src="https://github.com/javaskript.png?size=112" width="56" height="56" alt="javaskript"></a>
<a href="https://github.com/grub-basket" title="grub-basket, 9 shipped"><img src="https://github.com/grub-basket.png?size=112" width="56" height="56" alt="grub-basket"></a>
<a href="https://github.com/pdmcgeejr" title="pdmcgeejr, 8 shipped"><img src="https://github.com/pdmcgeejr.png?size=112" width="56" height="56" alt="pdmcgeejr"></a>
<a href="https://github.com/AstroByteOne" title="AstroByteOne, 8 shipped"><img src="https://github.com/AstroByteOne.png?size=112" width="56" height="56" alt="AstroByteOne"></a>
<a href="https://github.com/TheArtForm" title="TheArtForm, 8 shipped"><img src="https://github.com/TheArtForm.png?size=112" width="56" height="56" alt="TheArtForm"></a>
<a href="https://github.com/RuinTD" title="RuinTD, 7 shipped"><img src="https://github.com/RuinTD.png?size=112" width="56" height="56" alt="RuinTD"></a>
<a href="https://github.com/thecoffeebin" title="thecoffeebin, 7 shipped"><img src="https://github.com/thecoffeebin.png?size=112" width="56" height="56" alt="thecoffeebin"></a>
<a href="https://github.com/hall9989" title="hall9989, 5 shipped"><img src="https://github.com/hall9989.png?size=112" width="56" height="56" alt="hall9989"></a>
<a href="https://github.com/gijs-epping" title="gijs-epping, 5 shipped"><img src="https://github.com/gijs-epping.png?size=112" width="56" height="56" alt="gijs-epping"></a>
<a href="https://github.com/825i" title="825i, 5 shipped"><img src="https://github.com/825i.png?size=112" width="56" height="56" alt="825i"></a>
<a href="https://github.com/BackupSFG" title="BackupSFG, 4 shipped"><img src="https://github.com/BackupSFG.png?size=112" width="56" height="56" alt="BackupSFG"></a>
<a href="https://github.com/michaeldurland" title="michaeldurland, 4 shipped"><img src="https://github.com/michaeldurland.png?size=112" width="56" height="56" alt="michaeldurland"></a>
<a href="https://github.com/ajgraves" title="ajgraves, 4 shipped"><img src="https://github.com/ajgraves.png?size=112" width="56" height="56" alt="ajgraves"></a>
<a href="https://github.com/FrostyLime" title="FrostyLime, 4 shipped"><img src="https://github.com/FrostyLime.png?size=112" width="56" height="56" alt="FrostyLime"></a>
<a href="https://github.com/gitglub" title="gitglub, 4 shipped"><img src="https://github.com/gitglub.png?size=112" width="56" height="56" alt="gitglub"></a>
<a href="https://github.com/GregHabiskis" title="GregHabiskis, 4 shipped"><img src="https://github.com/GregHabiskis.png?size=112" width="56" height="56" alt="GregHabiskis"></a>
<a href="https://github.com/ylnztrkk" title="ylnztrkk, 4 shipped"><img src="https://github.com/ylnztrkk.png?size=112" width="56" height="56" alt="ylnztrkk"></a>
<a href="https://github.com/Xarcell" title="Xarcell, 3 shipped"><img src="https://github.com/Xarcell.png?size=112" width="56" height="56" alt="Xarcell"></a>
<a href="https://github.com/tactfuljeer" title="tactfuljeer, 3 shipped"><img src="https://github.com/tactfuljeer.png?size=112" width="56" height="56" alt="tactfuljeer"></a>
<a href="https://github.com/adrcotfas" title="adrcotfas, 3 shipped"><img src="https://github.com/adrcotfas.png?size=112" width="56" height="56" alt="adrcotfas"></a>
<a href="https://github.com/Alexander182182" title="Alexander182182, 3 shipped"><img src="https://github.com/Alexander182182.png?size=112" width="56" height="56" alt="Alexander182182"></a>
<a href="https://github.com/ameetjeeva" title="ameetjeeva, 3 shipped"><img src="https://github.com/ameetjeeva.png?size=112" width="56" height="56" alt="ameetjeeva"></a>
<a href="https://github.com/Duckto" title="Duckto, 3 shipped"><img src="https://github.com/Duckto.png?size=112" width="56" height="56" alt="Duckto"></a>
<a href="https://github.com/iplayball" title="iplayball, 3 shipped"><img src="https://github.com/iplayball.png?size=112" width="56" height="56" alt="iplayball"></a>
<a href="https://github.com/simonthexylem" title="simonthexylem, 3 shipped"><img src="https://github.com/simonthexylem.png?size=112" width="56" height="56" alt="simonthexylem"></a>
</p>

Everyone, with their counts, is in [CREDITS.md](CREDITS.md).
<!-- credits:end -->

---

## License

This repository is **AGPL-3.0**. Read it, audit it, build it, fork it. If you run a modified version as a network service, publish your changes.

The name PrivacyNotes, the wordmark and the icon are not part of that grant. A fork needs its own name.

<img src="assets/icon.svg" alt="The PrivacyNotes app icon" width="64" height="64">

Writing about My Notes? The square app icon is [`assets/icon.svg`](assets/icon.svg), and the brand assets page is served locally at [localhost:5173/brand](http://localhost:5173/brand). [NOTICE.md](NOTICE.md) says what the license grant does not cover.

A note on the earlier MIT releases of the encryption files is in [`crypto/README.md`](crypto/README.md).

The app is built on other open source software. Every package, font and crate it includes, each with its license, is listed locally at [localhost:5173/licenses](http://localhost:5173/licenses).
