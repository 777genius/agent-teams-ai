import type { LocaleCode } from "./i18n";

type CardCopy = readonly [title: string, text: string];
type FeatureRailCopy = {
  autonomous: CardCopy;
  kanban: CardCopy;
  developers: CardCopy;
  secure: CardCopy;
  local: CardCopy;
  reviewing: string;
  reviewPassed: string;
};

const featureCopy = {
  en: {
    autonomous: ["Give the Team a Goal", "Agents break it into tasks and start working on their own."],
    kanban: ["A Kanban Board That Updates Itself", "Cards move as agents develop, test, review code, and help teammates get unstuck."],
    developers: ["Bring Your AI Tools", "Build a team with {providers}."],
    secure: ["Stay in the Loop", "Step in with comments, approvals, direct messages, or quick actions."],
    local: ["Your Machine, Your Code", "Run commands in the built-in terminal and follow logs, file changes, and each agent’s work."],
    reviewing: "Checking quality.",
    reviewPassed: "Review passed.",
  },
  ru: {
    autonomous: ["Дайте команде цель", "Агенты сами разобьют цель на задачи и начнут работу."],
    kanban: ["Канбан обновляется сам", "Карточки перемещаются, пока агенты пишут и проверяют код, тестируют и помогают друг другу с блокерами."],
    developers: ["Подключите свои ИИ-инструменты", "Соберите команду из агентов {providers}."],
    secure: ["Будьте в курсе", "Подключайтесь через комментарии, подтверждения, личные сообщения и быстрые действия."],
    local: ["Ваш компьютер, ваш код", "Запускайте команды во встроенном терминале и следите за журналами, изменениями файлов и работой каждого агента."],
    reviewing: "Проверяю качество.",
    reviewPassed: "Проверка пройдена.",
  },
  zh: {
    autonomous: ["给团队设定目标", "智能体会将目标拆解为任务，自主开始工作。"],
    kanban: ["自动更新的看板", "智能体编写代码、测试、审查并协助解决阻塞时，任务卡片会随进度移动。"],
    developers: ["接入你的 AI 工具", "用 {providers} 组建团队。"],
    secure: ["随时掌握进展", "通过评论、审批、私信或快捷操作随时介入。"],
    local: ["在自己的电脑上处理代码", "在内置终端中运行命令，查看日志、文件变更和每个智能体的工作进展。"],
    reviewing: "正在检查质量。",
    reviewPassed: "审查通过。",
  },
  es: {
    autonomous: ["Dale un objetivo al equipo", "Los agentes lo dividen en tareas y se ponen a trabajar de forma autónoma."],
    kanban: ["Un tablero Kanban que se actualiza solo", "Las tarjetas avanzan cuando los agentes desarrollan, prueban, revisan y ayudan a resolver bloqueos."],
    developers: ["Conecta tus herramientas de IA", "Forma un equipo con {providers}."],
    secure: ["Mantente al tanto", "Intervén con comentarios, aprobaciones, mensajes directos o acciones rápidas."],
    local: ["Tu equipo, tu código", "Ejecuta comandos en la terminal integrada y sigue los registros, los cambios en archivos y el trabajo de cada agente."],
    reviewing: "Comprobando la calidad.",
    reviewPassed: "Revisión aprobada.",
  },
  hi: {
    autonomous: ["टीम को एक लक्ष्य दें", "एजेंट लक्ष्य को छोटे कामों में बाँटकर खुद काम शुरू करते हैं।"],
    kanban: ["अपने आप अपडेट होने वाला कानबान बोर्ड", "एजेंट कोड लिखते, परीक्षण करते, समीक्षा करते और रुकावटें दूर करते हैं, तो कार्ड आगे बढ़ते हैं।"],
    developers: ["अपने एआई टूल जोड़ें", "{providers} को साथ लेकर टीम बनाएँ।"],
    secure: ["प्रगति पर नज़र रखें", "टिप्पणियों, अनुमोदन, सीधे संदेशों या त्वरित कार्रवाइयों से बीच में जुड़ें।"],
    local: ["आपका कंप्यूटर, आपका कोड", "बिल्ट-इन टर्मिनल में कमांड चलाएँ और लॉग, फ़ाइलों में बदलाव और हर एजेंट का काम देखें।"],
    reviewing: "गुणवत्ता की जाँच हो रही है।",
    reviewPassed: "समीक्षा सफल रही।",
  },
  bn: {
    autonomous: ["দলকে একটি লক্ষ্য দিন", "এজেন্টরা লক্ষ্যটিকে কয়েকটি কাজে ভাগ করে নিজেরাই কাজ শুরু করে।"],
    kanban: ["নিজে থেকে আপডেট হওয়া কানবান বোর্ড", "এজেন্টরা কোড লেখা, পরীক্ষা, পর্যালোচনা ও বাধা দূর করার সঙ্গে সঙ্গে কার্ডগুলো এগিয়ে যায়।"],
    developers: ["আপনার এআই টুলগুলো যুক্ত করুন", "{providers} দিয়ে একটি দল গড়ুন।"],
    secure: ["কাজের অগ্রগতি জানুন", "মন্তব্য, অনুমোদন, সরাসরি বার্তা বা দ্রুত পদক্ষেপের মাধ্যমে কাজে যুক্ত হন।"],
    local: ["আপনার কম্পিউটার, আপনার কোড", "অন্তর্নির্মিত টার্মিনালে কমান্ড চালান এবং লগ, ফাইলের পরিবর্তন ও প্রতিটি এজেন্টের কাজ দেখুন।"],
    reviewing: "মান যাচাই করা হচ্ছে।",
    reviewPassed: "পর্যালোচনায় উত্তীর্ণ।",
  },
  ar: {
    autonomous: ["حدّد هدفًا للفريق", "يقسّم الوكلاء الهدف إلى مهام ويبدؤون العمل باستقلالية."],
    kanban: ["لوحة كانبان تتحدّث تلقائيًا", "تنتقل البطاقات مع تقدّم الوكلاء في البرمجة والاختبار والمراجعة وحلّ العوائق."],
    developers: ["اربط أدوات الذكاء الاصطناعي التي تستخدمها", "كوّن فريقًا باستخدام {providers}."],
    secure: ["تابع سير العمل", "تدخّل بالتعليقات أو الموافقات أو الرسائل المباشرة أو الإجراءات السريعة."],
    local: ["جهازك وشيفرتك", "نفّذ الأوامر في الطرفية المدمجة وتابع السجلات وتغييرات الملفات وعمل كل وكيل."],
    reviewing: "أتحقّق من الجودة.",
    reviewPassed: "اجتاز العمل المراجعة.",
  },
  pt: {
    autonomous: ["Dê um objetivo à equipe", "Os agentes dividem o objetivo em tarefas e começam a trabalhar por conta própria."],
    kanban: ["Um quadro Kanban que se atualiza sozinho", "Os cartões avançam conforme os agentes desenvolvem, testam, revisam e resolvem bloqueios."],
    developers: ["Conecte suas ferramentas de IA", "Monte uma equipe com {providers}."],
    secure: ["Acompanhe o andamento", "Intervenha com comentários, aprovações, mensagens diretas ou ações rápidas."],
    local: ["Seu computador, seu código", "Execute comandos no terminal integrado e acompanhe os logs, as mudanças nos arquivos e o trabalho de cada agente."],
    reviewing: "Verificando a qualidade.",
    reviewPassed: "Revisão aprovada.",
  },
  fr: {
    autonomous: ["Fixez un objectif à l’équipe", "Les agents le décomposent en tâches et se mettent au travail en autonomie."],
    kanban: ["Un tableau kanban qui se met à jour tout seul", "Les cartes avancent à mesure que les agents développent, testent, relisent et lèvent les blocages."],
    developers: ["Connectez vos outils d’IA", "Constituez une équipe avec {providers}."],
    secure: ["Gardez le fil", "Intervenez par des commentaires, des validations, des messages directs ou des actions rapides."],
    local: ["Votre machine, votre code", "Exécutez des commandes dans le terminal intégré et suivez les journaux, les fichiers modifiés et le travail de chaque agent."],
    reviewing: "Vérification de la qualité.",
    reviewPassed: "Revue validée.",
  },
  ja: {
    autonomous: ["チームに目標を伝える", "エージェントが目標をタスクに分け、自律的に作業を始めます。"],
    kanban: ["自動で更新されるカンバン", "エージェントが実装、テスト、レビュー、作業の障害解消を進めると、カードも進捗に合わせて移動します。"],
    developers: ["普段使う AI ツールをつなぐ", "{providers} を組み合わせてチームを編成できます。"],
    secure: ["進捗を把握する", "コメント、承認、ダイレクトメッセージ、クイック操作で必要なときに参加できます。"],
    local: ["自分のマシンでコードを扱う", "内蔵ターミナルでコマンドを実行し、ログ、ファイルの変更、各エージェントの作業を確認できます。"],
    reviewing: "品質を確認しています。",
    reviewPassed: "レビューを通過しました。",
  },
  ko: {
    autonomous: ["팀에 목표를 주세요", "에이전트가 목표를 작업으로 나누고 스스로 일을 시작합니다."],
    kanban: ["자동으로 갱신되는 칸반 보드", "에이전트가 개발하고 테스트하고 검토하며 장애물을 해결하면 카드도 진행 상황에 맞춰 이동합니다."],
    developers: ["사용 중인 AI 도구를 연결하세요", "{providers}로 팀을 구성하세요."],
    secure: ["진행 상황을 파악하세요", "댓글, 승인, 다이렉트 메시지 또는 빠른 작업으로 필요할 때 참여하세요."],
    local: ["내 컴퓨터에서 내 코드를 관리하세요", "내장 터미널에서 명령을 실행하고 로그, 파일 변경, 각 에이전트의 작업을 확인하세요."],
    reviewing: "품질을 확인하고 있습니다.",
    reviewPassed: "검토를 통과했습니다.",
  },
  ur: {
    autonomous: ["ٹیم کو ایک ہدف دیں", "ایجنٹ ہدف کو کاموں میں تقسیم کر کے خود کام شروع کرتے ہیں۔"],
    kanban: ["خود اپ ڈیٹ ہونے والا کانبان بورڈ", "جیسے جیسے ایجنٹ کوڈ لکھتے، جانچتے، جائزہ لیتے اور رکاوٹیں دور کرتے ہیں، کارڈ آگے بڑھتے ہیں۔"],
    developers: ["اپنے اے آئی ٹولز جوڑیں", "{providers} کے ساتھ ٹیم بنائیں۔"],
    secure: ["پیش رفت سے آگاہ رہیں", "تبصروں، منظوریوں، براہِ راست پیغامات یا فوری اقدامات کے ذریعے شامل ہوں۔"],
    local: ["آپ کا کمپیوٹر، آپ کا کوڈ", "بلٹ اِن ٹرمینل میں کمانڈ چلائیں اور لاگز، فائلوں میں تبدیلیاں اور ہر ایجنٹ کا کام دیکھیں۔"],
    reviewing: "معیار کی جانچ جاری ہے۔",
    reviewPassed: "جائزہ کامیاب رہا۔",
  },
  id: {
    autonomous: ["Beri tim satu tujuan", "Agen membagi tujuan menjadi beberapa tugas dan mulai bekerja secara mandiri."],
    kanban: ["Papan Kanban yang diperbarui otomatis", "Kartu berpindah saat agen mengembangkan, menguji, meninjau, dan membantu mengatasi hambatan."],
    developers: ["Hubungkan perangkat AI Anda", "Bentuk tim dengan {providers}."],
    secure: ["Ikuti perkembangan pekerjaan", "Turun tangan lewat komentar, persetujuan, pesan langsung, atau tindakan cepat."],
    local: ["Komputer Anda, kode Anda", "Jalankan perintah di terminal bawaan dan pantau log, perubahan berkas, serta pekerjaan tiap agen."],
    reviewing: "Sedang memeriksa kualitas.",
    reviewPassed: "Tinjauan lulus.",
  },
  de: {
    autonomous: ["Gib dem Team ein Ziel", "Die Agenten teilen das Ziel in Aufgaben auf und legen selbstständig los."],
    kanban: ["Ein Kanban-Board, das sich selbst aktualisiert", "Die Karten wandern weiter, während Agenten entwickeln, testen, Code prüfen und Hindernisse beseitigen."],
    developers: ["Verbinde deine KI-Werkzeuge", "Stelle mit {providers} ein Team zusammen."],
    secure: ["Behalte den Überblick", "Greife mit Kommentaren, Freigaben, Direktnachrichten oder Schnellaktionen ein."],
    local: ["Dein Rechner, dein Code", "Führe Befehle im integrierten Terminal aus und verfolge Protokolle, Dateiänderungen und die Arbeit jedes Agenten."],
    reviewing: "Qualität wird geprüft.",
    reviewPassed: "Prüfung bestanden.",
  },
  it: {
    autonomous: ["Assegna un obiettivo al team", "Gli agenti lo dividono in attività e si mettono al lavoro in autonomia."],
    kanban: ["Una bacheca Kanban che si aggiorna da sola", "Le schede avanzano mentre gli agenti sviluppano, eseguono test, revisionano il codice e rimuovono gli ostacoli."],
    developers: ["Collega i tuoi strumenti di IA", "Crea un team con {providers}."],
    secure: ["Segui i progressi", "Intervieni con commenti, approvazioni, messaggi diretti o azioni rapide."],
    local: ["Il tuo computer, il tuo codice", "Esegui comandi nel terminale integrato e segui i registri, le modifiche ai file e il lavoro di ogni agente."],
    reviewing: "Controllo della qualità in corso.",
    reviewPassed: "Revisione superata.",
  },
  tr: {
    autonomous: ["Ekibe bir hedef verin", "Ajanlar hedefi görevlere böler ve kendi başlarına çalışmaya başlar."],
    kanban: ["Kendini güncelleyen Kanban panosu", "Ajanlar kod yazdıkça, test ettikçe, inceleme yaptıkça ve engelleri giderdikçe kartlar ilerler."],
    developers: ["YZ araçlarınızı bağlayın", "{providers} ile bir ekip kurun."],
    secure: ["İlerlemeyi takip edin", "Yorumlar, onaylar, doğrudan mesajlar veya hızlı işlemlerle gerektiğinde devreye girin."],
    local: ["Kendi bilgisayarınız, kendi kodunuz", "Yerleşik terminalde komut çalıştırın. Günlükleri, dosya değişikliklerini ve her ajanın işini izleyin."],
    reviewing: "Kaliteyi kontrol ediyorum.",
    reviewPassed: "İnceleme tamamlandı ve onaylandı.",
  },
  vi: {
    autonomous: ["Giao mục tiêu cho nhóm", "Các tác nhân chia mục tiêu thành từng nhiệm vụ và tự bắt tay vào làm."],
    kanban: ["Bảng Kanban tự cập nhật", "Các thẻ tiến lên khi tác nhân viết mã, kiểm thử, rà soát và tháo gỡ vướng mắc cho nhau."],
    developers: ["Kết nối công cụ AI của bạn", "Tạo nhóm với {providers}."],
    secure: ["Theo dõi tiến độ", "Tham gia khi cần bằng bình luận, phê duyệt, tin nhắn trực tiếp hoặc thao tác nhanh."],
    local: ["Máy của bạn, mã của bạn", "Chạy lệnh trong thiết bị đầu cuối tích hợp và theo dõi nhật ký, thay đổi tệp và công việc của từng tác nhân."],
    reviewing: "Đang kiểm tra chất lượng.",
    reviewPassed: "Đã qua bước rà soát.",
  },
  pl: {
    autonomous: ["Wyznacz zespołowi cel", "Agenci rozbiją cel na zadania i samodzielnie rozpoczną pracę."],
    kanban: ["Tablica Kanban, która sama się aktualizuje", "Karty przesuwają się, gdy agenci tworzą kod, testują go, sprawdzają i usuwają blokady."],
    developers: ["Podłącz swoje narzędzia AI", "Zbuduj zespół z narzędziami {providers}."],
    secure: ["Bądź na bieżąco", "Włącz się do pracy przez komentarze, zatwierdzenia, wiadomości prywatne lub szybkie działania."],
    local: ["Twój komputer, twój kod", "Uruchamiaj polecenia we wbudowanym terminalu i śledź dzienniki, zmiany w plikach i pracę każdego agenta."],
    reviewing: "Sprawdzam jakość.",
    reviewPassed: "Przegląd zakończony pomyślnie.",
  },
  fa: {
    autonomous: ["هدفی برای تیم تعیین کنید", "عامل‌ها هدف را به چند کار تقسیم می‌کنند و مستقل دست به کار می‌شوند."],
    kanban: ["تختهٔ کانبان با به‌روزرسانی خودکار", "با پیشرفت عامل‌ها در کدنویسی، آزمایش، بازبینی و رفع موانع، کارت‌ها جابه‌جا می‌شوند."],
    developers: ["ابزارهای هوش مصنوعی خود را وصل کنید", "با {providers} تیم بسازید."],
    secure: ["در جریان پیشرفت بمانید", "با نظرها، تأییدها، پیام‌های مستقیم یا اقدام‌های سریع در کار مشارکت کنید."],
    local: ["رایانهٔ شما، کد شما", "در پایانهٔ داخلی فرمان اجرا کنید و گزارش‌ها، تغییرات فایل و کار هر عامل را دنبال کنید."],
    reviewing: "در حال بررسی کیفیت.",
    reviewPassed: "بازبینی با موفقیت انجام شد.",
  },
  th: {
    autonomous: ["กำหนดเป้าหมายให้ทีม", "เอเจนต์จะแบ่งเป้าหมายออกเป็นงานย่อยแล้วเริ่มลงมือเอง"],
    kanban: ["บอร์ดคัมบังที่อัปเดตอัตโนมัติ", "การ์ดจะเลื่อนไปตามความคืบหน้าเมื่อเอเจนต์เขียนโค้ด ทดสอบ ตรวจทาน และช่วยกันแก้ปัญหาที่ติดขัด"],
    developers: ["เชื่อมต่อเครื่องมือ AI ของคุณ", "จัดทีมด้วย {providers}"],
    secure: ["ติดตามความคืบหน้า", "เข้ามามีส่วนร่วมด้วยความคิดเห็น การอนุมัติ ข้อความโดยตรง หรือคำสั่งด่วน"],
    local: ["เครื่องของคุณ โค้ดของคุณ", "เรียกใช้คำสั่งในเทอร์มินัลในตัวและติดตามบันทึก การเปลี่ยนแปลงไฟล์ และงานของเอเจนต์แต่ละตัว"],
    reviewing: "กำลังตรวจสอบคุณภาพ",
    reviewPassed: "ผ่านการตรวจทานแล้ว",
  },
  uk: {
    autonomous: ["Поставте команді мету", "Агенти самі розкладуть мету на завдання й розпочнуть роботу."],
    kanban: ["Канбан-дошка оновлюється автоматично", "Картки рухаються дошкою, поки агенти пишуть, тестують і перевіряють код та усувають перешкоди."],
    developers: ["Під’єднайте свої інструменти ШІ", "Зберіть команду з {providers}."],
    secure: ["Стежте за перебігом роботи", "Долучайтеся через коментарі, затвердження, прямі повідомлення або швидкі дії."],
    local: ["Ваш комп’ютер, ваш код", "Виконуйте команди у вбудованому терміналі й відстежуйте журнали, зміни файлів і роботу кожного агента."],
    reviewing: "Перевіряю якість.",
    reviewPassed: "Перевірку пройдено.",
  },
  nl: {
    autonomous: ["Geef het team een doel", "De agents splitsen het doel op in taken en gaan zelfstandig aan de slag."],
    kanban: ["Een kanbanbord dat zichzelf bijwerkt", "Kaarten schuiven door terwijl agents ontwikkelen, testen, code beoordelen en blokkades oplossen."],
    developers: ["Koppel je AI-tools", "Stel een team samen met {providers}."],
    secure: ["Blijf op de hoogte", "Grijp in met opmerkingen, goedkeuringen, directe berichten of snelle acties."],
    local: ["Jouw computer, jouw code", "Voer opdrachten uit in de ingebouwde terminal en volg logboeken, bestandswijzigingen en het werk van elke agent."],
    reviewing: "De kwaliteit wordt gecontroleerd.",
    reviewPassed: "Beoordeling geslaagd.",
  },
  ta: {
    autonomous: ["குழுவுக்கு ஓர் இலக்கைக் கொடுங்கள்", "முகவர்கள் இலக்கைப் பணிகளாகப் பிரித்துத் தாங்களாகவே வேலை செய்யத் தொடங்குவார்கள்."],
    kanban: ["தானாகப் புதுப்பிக்கும் கான்பன் பலகை", "முகவர்கள் நிரல் எழுதவும், சோதிக்கவும், மதிப்பாய்வு செய்யவும், தடைகளை நீக்கவும் செய்யும்போது அட்டைகள் நகரும்."],
    developers: ["உங்கள் செயற்கை நுண்ணறிவுக் கருவிகளை இணைக்கவும்", "{providers} கொண்டு குழுவை அமைக்கவும்."],
    secure: ["பணியின் முன்னேற்றத்தை அறியுங்கள்", "கருத்துகள், ஒப்புதல்கள், நேரடிச் செய்திகள் அல்லது விரைவுச் செயல்கள் மூலம் தேவையானபோது பங்கேற்கவும்."],
    local: ["உங்கள் கணினி, உங்கள் நிரல்", "உள்ளமைந்த முனையத்தில் கட்டளைகளை இயக்கிப் பதிவுகள், கோப்பு மாற்றங்கள், ஒவ்வொரு முகவரின் பணி ஆகியவற்றைக் கண்காணிக்கவும்."],
    reviewing: "தரம் சரிபார்க்கப்படுகிறது.",
    reviewPassed: "மதிப்பாய்வில் தேர்ச்சி பெற்றது.",
  },
  te: {
    autonomous: ["బృందానికి ఒక లక్ష్యాన్ని ఇవ్వండి", "ఏజెంట్లు లక్ష్యాన్ని చిన్న పనులుగా విభజించి స్వయంగా పనిని ప్రారంభిస్తారు."],
    kanban: ["దానంతట అదే నవీకరించే కాన్‌బన్ బోర్డు", "ఏజెంట్లు కోడ్ రాయడం, పరీక్షించడం, సమీక్షించడం, అడ్డంకులను తొలగించడం చేస్తుంటే కార్డులు ముందుకు కదులుతాయి."],
    developers: ["మీ ఏఐ సాధనాలను కనెక్ట్ చేయండి", "{providers}తో ఒక బృందాన్ని ఏర్పాటు చేయండి."],
    secure: ["పని పురోగతిని తెలుసుకోండి", "వ్యాఖ్యలు, ఆమోదాలు, నేరుగా పంపే సందేశాలు లేదా శీఘ్ర చర్యల ద్వారా అవసరమైనప్పుడు పాల్గొనండి."],
    local: ["మీ కంప్యూటర్, మీ కోడ్", "అంతర్నిర్మిత టెర్మినల్‌లో ఆదేశాలు అమలు చేసి లాగ్‌లు, ఫైల్ మార్పులు, ప్రతి ఏజెంట్ పనిని గమనించండి."],
    reviewing: "నాణ్యతను పరిశీలిస్తున్నాను.",
    reviewPassed: "సమీక్ష విజయవంతమైంది.",
  },
  mr: {
    autonomous: ["टीमला एक उद्दिष्ट द्या", "एजंट उद्दिष्टाचे छोट्या कामांत विभाजन करून स्वतः काम सुरू करतात."],
    kanban: ["आपोआप बदलणारा कानबान बोर्ड", "एजंट कोड लिहितात, चाचणी आणि पुनरावलोकन करतात, अडथळे दूर करतात, तशी कार्डे पुढे सरकतात."],
    developers: ["तुमची एआय साधने जोडा", "{providers} वापरून टीम तयार करा."],
    secure: ["कामाची प्रगती पाहत राहा", "टिप्पण्या, मंजुरी, थेट संदेश किंवा जलद कृती वापरून गरज पडेल तेव्हा सहभागी व्हा."],
    local: ["तुमचा संगणक, तुमचा कोड", "अंगभूत टर्मिनलमध्ये आदेश चालवा आणि नोंदी, फाइलमधील बदल व प्रत्येक एजंटचे काम पहा."],
    reviewing: "गुणवत्ता तपासत आहे.",
    reviewPassed: "पुनरावलोकन यशस्वी झाले.",
  },
  fil: {
    autonomous: ["Bigyan ng layunin ang pangkat", "Hinahati ng mga ahente ang layunin sa mga gawain at kumikilos nang kusa."],
    kanban: ["Kanban board na kusang nagbabago", "Umuusad ang mga kard habang nagsusulat, sumusubok, nagsusuri, at nag-aalis ng hadlang ang mga ahente."],
    developers: ["Ikonekta ang mga gamit mo sa AI", "Bumuo ng pangkat gamit ang {providers}."],
    secure: ["Subaybayan ang pag-usad", "Makilahok sa pamamagitan ng mga komento, pag-apruba, direktang mensahe, o mabilisang aksiyon."],
    local: ["Ang computer mo, ang code mo", "Magpatakbo ng mga utos sa nakapaloob na terminal at subaybayan ang mga tala, pagbabago sa mga file, at gawain ng bawat ahente."],
    reviewing: "Sinusuri ang kalidad.",
    reviewPassed: "Pumasa sa pagsusuri.",
  },
  ms: {
    autonomous: ["Tetapkan satu matlamat untuk pasukan", "Ejen membahagikan matlamat kepada beberapa tugasan dan mula bekerja sendiri."],
    kanban: ["Papan Kanban yang dikemas kini secara automatik", "Kad beralih apabila ejen menulis kod, menguji, menyemak dan membantu menyelesaikan halangan."],
    developers: ["Sambungkan alatan AI anda", "Bina pasukan dengan {providers}."],
    secure: ["Ikuti perkembangan kerja", "Campur tangan melalui komen, kelulusan, mesej langsung atau tindakan pantas."],
    local: ["Komputer anda, kod anda", "Jalankan arahan dalam terminal terbina dalam dan pantau log, perubahan fail serta kerja setiap ejen."],
    reviewing: "Sedang menyemak kualiti.",
    reviewPassed: "Lulus semakan.",
  },
  sw: {
    autonomous: ["Ipe timu lengo", "Ajenti huligawanya lengo katika kazi ndogo na kuanza kufanya kazi wenyewe."],
    kanban: ["Ubao wa Kanban unaojisasisha", "Kadi husogea ajenti wanapoandika msimbo, kufanya majaribio, kukagua kazi na kuondoa vikwazo."],
    developers: ["Unganisha zana zako za AI", "Unda timu kwa kutumia {providers}."],
    secure: ["Fuatilia maendeleo", "Shiriki inapohitajika kupitia maoni, idhini, ujumbe wa moja kwa moja au vitendo vya haraka."],
    local: ["Kompyuta yako, msimbo wako", "Tekeleza amri katika terminali iliyojumuishwa na ufuatilie kumbukumbu, mabadiliko ya faili na kazi ya kila ajenti."],
    reviewing: "Ninakagua ubora.",
    reviewPassed: "Ukaguzi umefaulu.",
  },
  ro: {
    autonomous: ["Dă echipei un obiectiv", "Agenții îl împart în sarcini și încep să lucreze autonom."],
    kanban: ["Un panou Kanban care se actualizează automat", "Cardurile avansează pe măsură ce agenții scriu, testează și verifică codul și elimină blocajele."],
    developers: ["Conectează-ți instrumentele AI", "Alcătuiește o echipă cu {providers}."],
    secure: ["Urmărește progresul", "Intervino prin comentarii, aprobări, mesaje directe sau acțiuni rapide."],
    local: ["Calculatorul tău, codul tău", "Rulează comenzi în terminalul integrat și urmărește jurnalele, modificările fișierelor și munca fiecărui agent."],
    reviewing: "Verific calitatea.",
    reviewPassed: "Verificarea a fost trecută.",
  },
} satisfies Record<LocaleCode, FeatureRailCopy>;

export const heroFeatureIds = ["autonomous", "kanban", "developers", "secure", "local"] as const;

const providers = ["Claude Code", "Codex", "OpenCode", "Cursor", "SuperGrok", "Copilot", "Z.AI", "MiniMax", "Kiro"];

export function getHeroFeatureCopy(locale: string) {
  const language = locale.toLowerCase().split("-")[0];
  const code = Object.hasOwn(featureCopy, language) ? language as LocaleCode : "en";
  const copy = featureCopy[code];
  const providerList = new Intl.ListFormat(code).format(providers);

  return {
    cards: heroFeatureIds.map((id) => {
      const [title, text] = copy[id];
      return { id, title, text: id === "developers" ? text.replace("{providers}", providerList) : text };
    }),
    reviewing: copy.reviewing,
    reviewPassed: copy.reviewPassed,
  };
}
