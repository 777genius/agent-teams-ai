import type { LandingContent } from '~/types/content';
import type { LocaleCode } from '~/data/i18n';

const contentModules = import.meta.glob<{ default: LandingContent }>('../content/*.json');

export async function loadLandingContent(locale: LocaleCode): Promise<LandingContent> {
  const load = contentModules[`../content/${locale}.json`] ?? contentModules['../content/en.json'];
  return (await load()).default;
}
