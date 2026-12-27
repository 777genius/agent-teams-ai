import type { LocaleCode } from './i18n';

type DialogLabels = { open: string; close: string; scroll: string };

const labels = {
  en: { open: 'View comparison', close: 'Close comparison', scroll: 'Scroll to see more features and tools.' },
  ru: { open: 'Смотреть сравнение', close: 'Закрыть сравнение', scroll: 'Прокрутите таблицу, чтобы увидеть другие возможности и инструменты.' },
  zh: { open: '查看对比', close: '关闭对比', scroll: '滚动查看其他功能和工具。' },
  es: { open: 'Ver comparación', close: 'Cerrar comparación', scroll: 'Desplázate para ver más funciones y herramientas.' },
  hi: { open: 'तुलना देखें', close: 'तुलना बंद करें', scroll: 'और सुविधाएँ और टूल देखने के लिए स्क्रॉल करें।' },
  ar: { open: 'عرض المقارنة', close: 'إغلاق المقارنة', scroll: 'مرّر لرؤية المزيد من الميزات والأدوات.' },
  pt: { open: 'Ver comparação', close: 'Fechar comparação', scroll: 'Role para ver mais recursos e ferramentas.' },
  fr: { open: 'Voir la comparaison', close: 'Fermer la comparaison', scroll: 'Faites défiler pour voir plus de fonctionnalités et d’outils.' },
  ja: { open: '比較を見る', close: '比較を閉じる', scroll: 'スクロールすると、ほかの機能やツールを確認できます。' },
  ko: { open: '비교 보기', close: '비교 닫기', scroll: '스크롤하여 더 많은 기능과 도구를 확인하세요.' },
  de: { open: 'Vergleich ansehen', close: 'Vergleich schließen', scroll: 'Scrolle, um weitere Funktionen und Tools zu sehen.' },
  bn: { open: 'তুলনা দেখুন', close: 'তুলনা বন্ধ করুন', scroll: 'আরও বৈশিষ্ট্য ও টুল দেখতে স্ক্রল করুন।' },
  ur: { open: 'موازنہ دیکھیں', close: 'موازنہ بند کریں', scroll: 'مزید خصوصیات اور ٹولز دیکھنے کے لیے اسکرول کریں۔' },
  id: { open: 'Lihat perbandingan', close: 'Tutup perbandingan', scroll: 'Gulir untuk melihat lebih banyak fitur dan alat.' },
  it: { open: 'Vedi il confronto', close: 'Chiudi il confronto', scroll: 'Scorri per vedere altre funzionalità e altri strumenti.' },
  tr: { open: 'Karşılaştırmayı görüntüle', close: 'Karşılaştırmayı kapat', scroll: 'Daha fazla özellik ve araç görmek için kaydırın.' },
  vi: { open: 'Xem bảng so sánh', close: 'Đóng bảng so sánh', scroll: 'Cuộn để xem thêm tính năng và công cụ.' },
  pl: { open: 'Zobacz porównanie', close: 'Zamknij porównanie', scroll: 'Przewiń, aby zobaczyć więcej funkcji i narzędzi.' },
  fa: { open: 'مشاهدهٔ مقایسه', close: 'بستن مقایسه', scroll: 'برای دیدن امکانات و ابزارهای بیشتر پیمایش کنید.' },
  th: { open: 'ดูการเปรียบเทียบ', close: 'ปิดการเปรียบเทียบ', scroll: 'เลื่อนเพื่อดูฟีเจอร์และเครื่องมือเพิ่มเติม' },
  uk: { open: 'Переглянути порівняння', close: 'Закрити порівняння', scroll: 'Прокрутіть таблицю, щоб побачити більше можливостей та інструментів.' },
  nl: { open: 'Vergelijking bekijken', close: 'Vergelijking sluiten', scroll: 'Scrol om meer functies en tools te zien.' },
  ta: { open: 'ஒப்பீட்டைப் பார்க்கவும்', close: 'ஒப்பீட்டை மூடவும்', scroll: 'மேலும் அம்சங்களையும் கருவிகளையும் பார்க்க உருட்டவும்.' },
  te: { open: 'పోలికను చూడండి', close: 'పోలికను మూసివేయండి', scroll: 'మరిన్ని ఫీచర్లు, సాధనాలు చూడటానికి స్క్రోల్ చేయండి.' },
  mr: { open: 'तुलना पाहा', close: 'तुलना बंद करा', scroll: 'अधिक सुविधा व साधने पाहण्यासाठी स्क्रोल करा.' },
  fil: { open: 'Tingnan ang paghahambing', close: 'Isara ang paghahambing', scroll: 'Mag-scroll para makita ang iba pang tampok at tool.' },
  ms: { open: 'Lihat perbandingan', close: 'Tutup perbandingan', scroll: 'Tatal untuk melihat lebih banyak ciri dan alat.' },
  sw: { open: 'Angalia ulinganisho', close: 'Funga ulinganisho', scroll: 'Sogeza ili kuona vipengele na zana zaidi.' },
  ro: { open: 'Vezi comparația', close: 'Închide comparația', scroll: 'Derulează pentru a vedea mai multe funcții și instrumente.' },
} satisfies Record<LocaleCode, DialogLabels>;

export const comparisonDialogLabels = (locale: string): DialogLabels =>
  Object.hasOwn(labels, locale) ? labels[locale as LocaleCode] : labels.en;
