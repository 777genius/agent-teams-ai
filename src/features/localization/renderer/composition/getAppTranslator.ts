import { appI18n } from './createI18nextInstance';

import type { TranslationNamespace } from '../../contracts';
import type { TFunction } from 'i18next';

/**
 * Translator for imperative surfaces outside React (thrown messages, confirm dialogs).
 * It reads the current app language on every call.
 */
export function getAppTranslator<N extends TranslationNamespace>(
  namespace: N
): TFunction<N, undefined> {
  return appI18n.getFixedT(null, namespace);
}
