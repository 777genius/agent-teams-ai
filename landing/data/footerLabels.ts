import type { GuideLocale } from './guidePages';

type FooterLabels = {
  collaboration: string;
  partnerships: string;
};

export const footerLabels = {
  en: { collaboration: 'Work with us', partnerships: 'Partnerships and sponsorship' },
  ru: { collaboration: 'Сотрудничество', partnerships: 'Партнёрство и спонсорство' },
  de: { collaboration: 'Zusammenarbeit', partnerships: 'Partnerschaften und Sponsoring' },
  es: { collaboration: 'Colabora con nosotros', partnerships: 'Colaboración y patrocinio' },
  fr: { collaboration: 'Travailler ensemble', partnerships: 'Partenariats et sponsoring' },
  ja: { collaboration: '協業のご案内', partnerships: '提携とスポンサーシップ' },
  zh: { collaboration: '与我们合作', partnerships: '合作与赞助' },
} satisfies Record<GuideLocale, FooterLabels>;
