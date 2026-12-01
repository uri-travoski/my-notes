import { useTranslation } from 'react-i18next';
import type { ModalLink } from './LinksList';
import { APP_STORE_URL, PLAY_STORE_URL } from './hosts';
import { AppleLogo, GithubLogo, GooglePlayLogo, Heart } from './icons';

/**
 * The review platforms where a public rating helps discovery.
 *
 * Two surfaces render this list: the Rate modal off the sidebar footer, and
 * the About modal's Rating tab. It lives here so adding a platform is one
 * edit rather than two that drift.
 */
export function useRateLinks(): ModalLink[] {
  const { t } = useTranslation('landing');

  return [
    {
      href: 'https://github.com/uri-travoski/my-notes',
      label: 'GitHub.com',
      desc: t('rate.descGithub'),
      rel: 'noopener noreferrer',
      icon: <GithubLogo weight="fill" className="shrink-0" />,
    },
    {
      href: 'https://github.com/uri-travoski/my-notes/releases',
      label: 'Releases',
      desc: t('rate.descPlay'),
      rel: 'noopener noreferrer',
      icon: <GooglePlayLogo weight="fill" className="shrink-0" />,
    },
    {
      href: 'http://localhost:5173',
      label: 'Web App (Local)',
      desc: t('rate.descAppStore'),
      rel: 'noopener noreferrer',
      icon: <AppleLogo weight="fill" className="shrink-0" />,
    },
  ];
}

/**
 * The closing line under the platform list. The heart is a filled Phosphor
 * mark rather than an emoji, so it matches the star in the title and renders
 * the same on every platform. The project ships no emojis; the heart is a
 * deliberate exception for this one line, and it ships as a mark rather than
 * a character.
 * It follows the last word inline, so it never orphans onto its own line.
 */
export function RateOutro() {
  const { t } = useTranslation('landing');
  return (
    <>
      {t('rate.outro')}
      <Heart
        weight="fill"
        className="ms-1.5 inline-block align-[-0.1em] text-red-500"
        aria-hidden="true"
      />
    </>
  );
}
