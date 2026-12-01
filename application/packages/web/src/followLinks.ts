import { FacebookLogo, MastodonLogo, RedditLogo, XLogo, YoutubeLogo } from './icons';

/** Where to follow along: news and updates only. Bug reports and feature
 *  requests go to GitHub and nowhere else, so every surface that lists these
 *  shows the GitHub links apart from them. */
export const FOLLOW_LINKS = [
  { href: 'https://github.com/uri-travoski/my-notes', label: 'GitHub', rel: 'noopener noreferrer', Icon: XLogo },
  { href: 'https://github.com/uri-travoski/my-notes/discussions', label: 'Discussions', rel: 'noopener noreferrer', Icon: RedditLogo },
  { href: 'https://github.com/uri-travoski/my-notes/releases', label: 'Releases', rel: 'noopener noreferrer', Icon: MastodonLogo },
  { href: 'http://localhost:5173', label: 'Web App', rel: 'noopener noreferrer', Icon: YoutubeLogo },
  { href: 'https://github.com/uri-travoski/my-notes/issues', label: 'Issues', rel: 'noopener noreferrer', Icon: FacebookLogo },
] as const;

/** The GitHub template picker: every issue template plus the security contact. */
export const GITHUB_NEW_ISSUE = 'https://github.com/uri-travoski/my-notes/issues/new/choose';
