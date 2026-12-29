export const partnershipPath = '/partnerships';
export const partnershipLocales = ['en', 'ru'] as const;
export type PartnershipLocale = (typeof partnershipLocales)[number];

export function isPartnershipLocale(locale: string): locale is PartnershipLocale {
  return partnershipLocales.some(language => language === locale);
}

export const partnershipMetadata = {
  en: {
    title: 'Partnerships and sponsorship | Agent Teams AI',
    heading: 'Partnerships and sponsorship',
    description: 'Partner with Agent Teams AI on model and API integrations, sponsorship, advertising, and our planned subscription for access to AI models.',
    contact: 'Discuss a partnership',
  },
  ru: {
    title: 'Партнёрство и спонсорство | Agent Teams AI',
    heading: 'Партнёрство и спонсорство',
    description: 'Сотрудничество с Agent Teams AI для провайдеров моделей и API, спонсоров и рекламодателей. Обсудим интеграцию и доступ к моделям по подписке.',
    contact: 'Обсудить сотрудничество',
  },
} as const;
