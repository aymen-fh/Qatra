// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Arabic (`ar`).
class AppLocalizationsAr extends AppLocalizations {
  AppLocalizationsAr([String locale = 'ar']) : super(locale);

  @override
  String get appName => 'قطرة';

  @override
  String get tagline => 'ري ذكي وآمن لمزرعتك';

  @override
  String get home => 'الرئيسية';

  @override
  String get farms => 'المزارع';

  @override
  String get irrigation => 'الري';

  @override
  String get alerts => 'التنبيهات';

  @override
  String get more => 'المزيد';

  @override
  String get welcomeBack => 'مرحباً بعودتك';

  @override
  String get loginSubtitle => 'أدر مزرعتك بذكاء وأمان.';

  @override
  String get email => 'البريد الإلكتروني';

  @override
  String get password => 'كلمة المرور';

  @override
  String get signIn => 'تسجيل الدخول';

  @override
  String get forgotPassword => 'نسيت كلمة المرور؟';

  @override
  String get resetTitle => 'استعادة كلمة المرور';

  @override
  String get resetSubtitle => 'سنرسل رابط الاستعادة إلى بريدك الإلكتروني.';

  @override
  String get sendLink => 'إرسال رابط الاستعادة';

  @override
  String get linkSent => 'إذا كان الحساب موجوداً فقد أُرسلت رسالة الاستعادة.';

  @override
  String get backToSignIn => 'العودة إلى تسجيل الدخول';

  @override
  String get noSignup =>
      'الحسابات تُنشأ من قِبل مشرف النظام. تواصل معه للحصول على حساب.';

  @override
  String get invalidEmail => 'أدخل بريداً إلكترونياً صحيحاً';

  @override
  String get passwordRequired => 'كلمة المرور مطلوبة';

  @override
  String get mfaTitle => 'رمز التحقق';

  @override
  String get mfaHint => 'أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادقة.';

  @override
  String get verify => 'تحقق';

  @override
  String get secureNote => 'البيانات عبر واجهة خلفية آمنة';

  @override
  String get errInvalidCredentials => 'رقم الهاتف أو كلمة المرور غير صحيحة.';

  @override
  String get errLocked =>
      'الحساب مقفل مؤقتاً بسبب محاولات متكررة. حاول لاحقاً.';

  @override
  String get errNetwork =>
      'تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.';

  @override
  String get errGeneric => 'حدث خطأ غير متوقع. أعد المحاولة.';

  @override
  String get errForbidden => 'ليس لديك صلاحية لهذا الإجراء.';

  @override
  String get errNotFound => 'العنصر غير موجود.';

  @override
  String get errConfirmation => 'يلزم تأكيد الأمر.';

  @override
  String get errMaxRuntime => 'المدة تتجاوز الحد الأقصى المسموح لهذه المنطقة.';

  @override
  String get errFlowUnknown =>
      'معدل التدفق غير محدد لهذه المنطقة. أضف عدد النقاطات وتصريفها.';

  @override
  String get errAlreadyIrrigating => 'الري جارٍ بالفعل في هذه المنطقة.';

  @override
  String get errTooSoon =>
      'أرسلت أمراً قبل لحظات. انتظر قليلاً ثم أعد المحاولة.';

  @override
  String get errTooMany => 'تجاوزت عدد الأوامر المسموح في الساعة.';

  @override
  String get errZoneOff => 'المنطقة متوقفة. غيّر الوضع أولاً.';

  @override
  String get errNotIrrigating => 'لا يوجد ري جارٍ لإيقافه.';

  @override
  String get errInProgress => 'يوجد ري جارٍ. أوقفه أولاً.';

  @override
  String get errWeakPassword =>
      'كلمة المرور لا تستوفي الشروط (8 أحرف على الأقل).';

  @override
  String get errSessionExpired => 'انتهت الجلسة. سجّل الدخول من جديد.';

  @override
  String get retry => 'إعادة المحاولة';

  @override
  String get cancel => 'إلغاء';

  @override
  String get confirm => 'تأكيد';

  @override
  String get save => 'حفظ';

  @override
  String get delete => 'حذف';

  @override
  String get edit => 'تعديل';

  @override
  String get add => 'إضافة';

  @override
  String get close => 'إغلاق';

  @override
  String get done => 'تم';

  @override
  String get offlineBanner => 'أنت غير متصل. تُعرض آخر بيانات محفوظة.';

  @override
  String get liveOn => 'مباشر';

  @override
  String get liveOff => 'غير متصل';

  @override
  String greeting(String name) {
    return 'مرحباً، $name';
  }

  @override
  String get farmOk => 'مزرعتك تعمل بصورة طبيعية.';

  @override
  String get currentFarm => 'المزرعة الحالية';

  @override
  String get change => 'تغيير';

  @override
  String get soilMoisture => 'رطوبة التربة';

  @override
  String get temperature => 'درجة الحرارة';

  @override
  String get airHumidity => 'الرطوبة الجوية';

  @override
  String updatedAgo(String when) {
    return 'تم التحديث $when';
  }

  @override
  String get noDataYet => 'لا توجد قراءات بعد';

  @override
  String get justNow => 'الآن';

  @override
  String secondsAgo(int n) {
    return 'منذ $n ثانية';
  }

  @override
  String minutesAgo(int n) {
    return 'منذ $n دقيقة';
  }

  @override
  String hoursAgo(int n) {
    return 'منذ $n ساعة';
  }

  @override
  String daysAgo(int n) {
    return 'منذ $n يوم';
  }

  @override
  String get aiRecommendation => 'التوصية الذكية للري';

  @override
  String get decisionNoNeed => 'لا تحتاج ري';

  @override
  String decisionWithin(String hours) {
    return 'تحتاج ري خلال $hours ساعات';
  }

  @override
  String get decisionImmediate => 'تحتاج ري فوري';

  @override
  String get decisionUnknown => 'بانتظار التحليل';

  @override
  String get recommendedAt => 'موعد الري المقترح';

  @override
  String get recommendedWater => 'المياه المقترحة';

  @override
  String get recommendedDuration => 'المدة المقترحة';

  @override
  String get confidence => 'ثقة الذكاء الاصطناعي';

  @override
  String get whyThis => 'لماذا هذه التوصية؟';

  @override
  String get sourceModel => 'توصية من نموذج الذكاء الاصطناعي';

  @override
  String get sourceRules => 'توصية من القواعد الزراعية (FAO-24)';

  @override
  String liters(String n) {
    return '$n لتر';
  }

  @override
  String minutesShort(String n) {
    return '$n د';
  }

  @override
  String percent(String n) {
    return '$n%';
  }

  @override
  String get startIrrigation => 'بدء الري';

  @override
  String get stopIrrigation => 'إيقاف الري';

  @override
  String get irrigationInProgress => 'الري قيد التنفيذ';

  @override
  String get irrigating => 'جاري الري';

  @override
  String get notIrrigating => 'لا يجري الري';

  @override
  String get irrigationQueued => 'بانتظار البوابة الطرفية…';

  @override
  String get confirmIrrigationTitle => 'بدء الري؟';

  @override
  String get confirmIrrigationText =>
      'سيتم إرسال أمر مصرّح به عبر واجهة الخادم الآمنة إلى بوابة المزرعة.';

  @override
  String get duration => 'المدة';

  @override
  String get volume => 'الكمية';

  @override
  String get byDuration => 'بالمدة';

  @override
  String get byVolume => 'بالكمية';

  @override
  String get minutesUnit => 'دقيقة';

  @override
  String get litersUnit => 'لتر';

  @override
  String get commandSent => 'تم إرسال أمر الري';

  @override
  String get stopSent => 'تم إرسال أمر الإيقاف';

  @override
  String get irrigationDone => 'اكتمل الري';

  @override
  String get irrigationFailed => 'فشل الري';

  @override
  String get irrigationAborted => 'تم إيقاف الري';

  @override
  String get manualControl => 'التحكم اليدوي مفعّل لحسابك';

  @override
  String get zones => 'المناطق';

  @override
  String get zone => 'منطقة';

  @override
  String get zoneDetails => 'تفاصيل المنطقة';

  @override
  String get addZone => 'إضافة منطقة';

  @override
  String get editZone => 'تعديل المنطقة';

  @override
  String get noZones => 'لا توجد مناطق بعد. أضف أول منطقة لمزرعتك.';

  @override
  String get addFarm => 'إضافة مزرعة';

  @override
  String get editFarm => 'تعديل المزرعة';

  @override
  String get farmDetails => 'تفاصيل المزرعة';

  @override
  String get noFarms => 'لا توجد مزارع بعد.';

  @override
  String get setCurrent => 'تعيين كحالية';

  @override
  String get currentBadge => 'الحالية';

  @override
  String get farmName => 'اسم المزرعة';

  @override
  String get location => 'الموقع';

  @override
  String get areaM2 => 'المساحة (م²)';

  @override
  String get defaultSoil => 'نوع التربة الافتراضي';

  @override
  String get zoneName => 'اسم المنطقة';

  @override
  String get crop => 'المحصول';

  @override
  String get plantingDate => 'تاريخ الزراعة';

  @override
  String get soilType => 'نوع التربة';

  @override
  String get irrigationMethod => 'طريقة الري';

  @override
  String get methodDrip => 'تنقيط';

  @override
  String get methodSprinkler => 'رشاشات';

  @override
  String get methodSurface => 'سطحي';

  @override
  String get emittersCount => 'عدد النقاطات';

  @override
  String get emitterLph => 'تصريف النقاطة (لتر/ساعة)';

  @override
  String get soilFine => 'ثقيلة (طينية) — تحتفظ بالماء طويلاً';

  @override
  String get soilMedium => 'متوسطة (طميية) — الأكثر شيوعاً';

  @override
  String get soilCoarse => 'خفيفة (رملية) — تجفّ بسرعة';

  @override
  String get chooseCrop => 'اختر المحصول';

  @override
  String get searchCrop => 'ابحث عن محصول';

  @override
  String get required => 'هذا الحقل مطلوب';

  @override
  String get invalidNumber => 'أدخل رقماً صحيحاً أكبر من صفر';

  @override
  String get deleteFarmTitle => 'حذف المزرعة؟';

  @override
  String get deleteFarmText => 'ستُحذف المزرعة ومناطقها من حسابك.';

  @override
  String get deleteZoneTitle => 'حذف المنطقة؟';

  @override
  String get deleteZoneText => 'ستُحذف المنطقة من مزرعتك.';

  @override
  String get modeAuto => 'تلقائي';

  @override
  String get modeManual => 'يدوي';

  @override
  String get modeOff => 'متوقف';

  @override
  String get irrigationMode => 'وضع الري';

  @override
  String get modeAutoHelp => 'الذكاء الاصطناعي يقرر وقت الري وكميته.';

  @override
  String get modeManualHelp => 'لن يروي النظام تلقائياً، أنت تتحكم.';

  @override
  String get modeOffHelp => 'المنطقة متوقفة بالكامل.';

  @override
  String get liveReadings => 'القراءات الحية';

  @override
  String get history => 'السجل';

  @override
  String get range24h => '24 ساعة';

  @override
  String get range7d => '7 أيام';

  @override
  String get range30d => '30 يوماً';

  @override
  String get forecast => 'توقع الرطوبة';

  @override
  String get now => 'الآن';

  @override
  String inHours(int n) {
    return 'بعد $n ساعة';
  }

  @override
  String criticalLevel(String n) {
    return 'الحد الحرج $n';
  }

  @override
  String get irrigationHistory => 'سجل الري';

  @override
  String get noHistory => 'لا يوجد ري مسجّل بعد.';

  @override
  String get triggerAi => 'توصية ذكية';

  @override
  String get triggerSchedule => 'مجدول';

  @override
  String get triggerThreshold => 'حد الرطوبة';

  @override
  String get triggerManual => 'يدوي';

  @override
  String get triggerEmergency => 'إيقاف طارئ';

  @override
  String get statusQueued => 'بالانتظار';

  @override
  String get statusRunning => 'جارٍ';

  @override
  String get statusCompleted => 'مكتمل';

  @override
  String get statusAborted => 'أُوقف';

  @override
  String get statusFailed => 'فشل';

  @override
  String moistureBeforeAfter(String before, String after) {
    return 'الرطوبة من $before إلى $after';
  }

  @override
  String get waterUsage => 'استهلاك المياه';

  @override
  String get periodDay => 'اليوم';

  @override
  String get periodWeek => 'الأسبوع';

  @override
  String get periodMonth => 'الشهر';

  @override
  String get totalWater => 'إجمالي المياه';

  @override
  String get savedWater => 'وفّرت';

  @override
  String get savedHint => 'مقارنة بجدول ري ثابت يومي يعوّض استهلاك المحصول.';

  @override
  String get byZone => 'حسب المنطقة';

  @override
  String get irrigationEvents => 'عمليات الري';

  @override
  String get noUsage => 'لا يوجد استهلاك مسجّل في هذه الفترة.';

  @override
  String get notifications => 'الإشعارات';

  @override
  String get alertCenter => 'مركز التنبيهات';

  @override
  String get markAllRead => 'تحديد الكل كمقروء';

  @override
  String get allRead => 'الكل مقروء';

  @override
  String get filterAll => 'الكل';

  @override
  String get filterAgri => 'الزراعة';

  @override
  String get filterSystem => 'النظام';

  @override
  String get filterSecurity => 'الأمان';

  @override
  String get noAlerts => 'لا توجد تنبيهات';

  @override
  String get noAlertsText => 'لا توجد تنبيهات في هذا التصنيف حالياً.';

  @override
  String get accountAndSettings => 'حسابي والإعدادات';

  @override
  String get profile => 'الملف الشخصي';

  @override
  String get language => 'اللغة';

  @override
  String get darkMode => 'الوضع الداكن';

  @override
  String get appearance => 'المظهر';

  @override
  String get security => 'الأمان';

  @override
  String get changePassword => 'تغيير كلمة المرور';

  @override
  String get currentPassword => 'كلمة المرور الحالية';

  @override
  String get newPassword => 'كلمة المرور الجديدة';

  @override
  String get passwordChanged =>
      'تم تغيير كلمة المرور. ستحتاج لتسجيل الدخول من جديد على الأجهزة الأخرى.';

  @override
  String get activeSessions => 'الجلسات النشطة';

  @override
  String get thisDevice => 'هذا الجهاز';

  @override
  String get revoke => 'إنهاء';

  @override
  String get logout => 'تسجيل الخروج';

  @override
  String get logoutAll => 'تسجيل الخروج من كل الأجهزة';

  @override
  String get logoutConfirm => 'هل تريد تسجيل الخروج؟';

  @override
  String get about => 'حول التطبيق';

  @override
  String version(String v) {
    return 'الإصدار $v';
  }

  @override
  String get sessionsHint => 'أنهِ أي جلسة لا تعرفها.';

  @override
  String get cropFieldNote => 'بيانات المحاصيل من منظمة الفاو (النشرة 24).';

  @override
  String get valveOpen => 'الصمام مفتوح';

  @override
  String get valveClosed => 'الصمام مغلق';

  @override
  String get valveFault => 'عطل في الصمام';

  @override
  String get sensorOffline => 'المستشعر لا يرسل بيانات';

  @override
  String get lastIrrigation => 'آخر ري';

  @override
  String get nextIrrigation => 'الري التالي';

  @override
  String get helpDidntUnderstand => 'ما فهمت؟ اشرح لي';

  @override
  String get helpTitle => 'شرح الإشعار';

  @override
  String get helpWhatHappened => 'ماذا حدث؟';

  @override
  String get helpWhatToDo => 'ماذا أفعل؟';

  @override
  String get helpUnderstood => 'فهمت، شكراً';

  @override
  String get helpStillNot => 'لسا ما فهمت';

  @override
  String get helpAskTitle => 'اسأل بكلمتك';

  @override
  String get helpAskHint => 'اكتب سؤالك هنا...';

  @override
  String get helpAskSend => 'اسأل';

  @override
  String get helpQuick1 => 'هل في خطر؟';

  @override
  String get helpQuick2 => 'ماذا أفعل؟';

  @override
  String get helpQuick3 => 'ماذا يعني هذا؟';

  @override
  String get helpAnswer => 'الجواب';

  @override
  String get helpAiNote => 'جواب المساعد الذكي';

  @override
  String get helpNoAnswer =>
      'ما قدرت أجاوب بثقة على سؤالك. الأفضل تتواصل مع المدير.';

  @override
  String get helpContactAdmin => 'تواصل مع المدير';

  @override
  String get helpAdminNotified => 'تم إبلاغ المدير، وسيتواصل معك قريباً.';

  @override
  String get helpFailed => 'تعذّر تحميل الشرح، حاول مرة ثانية.';

  @override
  String get irrigationOnlyHere => 'كل التحكم بالري في هذه الصفحة فقط';

  @override
  String get modeHelpShort => 'كيف يعمل الري في هذه المنطقة؟';

  @override
  String get helpContactHint =>
      'لا بأس. أفضل من يساعدك الآن هو المدير، اضغط الزر وسيتواصل معك.';

  @override
  String get flowTitle => 'مخطط التدفق';

  @override
  String get flowHint =>
      'اضغط أرقام الصمامات للتحكم بها، ويمكنك اختيار أكثر من صمام';

  @override
  String get addPathCrop => 'إضافة مسار ري ومحصول';

  @override
  String valveNumber(int n) {
    return 'صمام $n';
  }

  @override
  String get flowNoCrop => 'بدون محصول';

  @override
  String get flowDetails => 'تفاصيل المنطقة';

  @override
  String get flowRunning => 'جاري الري الآن';

  @override
  String get flowClosed => 'الصمام مغلق';

  @override
  String get seasonChecking => 'جارٍ فحص موسم الزراعة…';

  @override
  String get seasonWarnTitle => 'وقت الزراعة غير مناسب';

  @override
  String get plantAnyway => 'أزرع رغم ذلك';

  @override
  String get chooseOtherDate => 'تغيير التاريخ';

  @override
  String get plantingDateToday => 'تاريخ الزراعة (الافتراضي اليوم)';

  @override
  String get cropNotEnabled => 'غير مفعّل بعد — يفعّله المشرف';

  @override
  String get waterTank => 'خزان المياه';

  @override
  String get tankOk => 'المستوى جيد';

  @override
  String get tankLow => 'المستوى منخفض';

  @override
  String get tankEmpty => 'الخزان فارغ تقريباً';

  @override
  String get tankStale => 'لا قراءة حديثة من الحساس';

  @override
  String get tankUnknown => 'لا توجد قراءة بعد';

  @override
  String get tankSensorNote => 'من حساس مستوى الماء، يتحدّث تلقائياً';

  @override
  String valvesSelected(int n) {
    return '$n صمامات محددة';
  }

  @override
  String get startSelected => 'بدء الري للمحدد';

  @override
  String get stopRunning => 'إيقاف الجاري';

  @override
  String get multiIrrigationTitle => 'ري عدة صمامات معاً';

  @override
  String get sharedPumpNote =>
      'المضخة واحدة، فيتوزع تدفقها بين الصمامات المفتوحة، وقد تأخذ كل منطقة ماء أقل من المعتاد.';

  @override
  String multiSent(int n) {
    return 'تم إرسال أمر الري لـ $n صمامات';
  }

  @override
  String multiPartial(int n, String why) {
    return 'تعذّر بدء $n من الصمامات: $why';
  }

  @override
  String get phoneNumber => 'رقم الهاتف';

  @override
  String get phoneHint => 'مثال: 0912345678';

  @override
  String get invalidPhone => 'أدخل رقم هاتف صحيح (مثال: 0912345678)';

  @override
  String get noAccount => 'ليس لديك حساب؟';

  @override
  String get createAccount => 'إنشاء حساب';

  @override
  String get haveAccount => 'لديك حساب؟';

  @override
  String get signupTitle => 'إنشاء حساب جديد';

  @override
  String get signupSubtitle => 'سجّل برقم هاتفك لتبدأ بإدارة مزرعتك.';

  @override
  String get fullName => 'الاسم الكامل';

  @override
  String get nameRequired => 'أدخل اسمك';

  @override
  String get confirmPassword => 'تأكيد كلمة المرور';

  @override
  String get passwordsDontMatch => 'كلمتا المرور غير متطابقتين';

  @override
  String get passwordRules =>
      '10 أحرف على الأقل، وفيها حرف كبير وحرف صغير ورقم';

  @override
  String get weakPassword =>
      'كلمة المرور ضعيفة: 10 أحرف على الأقل، وفيها حرف كبير وصغير ورقم';

  @override
  String get phoneExists => 'هذا الرقم مسجّل من قبل. سجّل الدخول بدلاً من ذلك.';

  @override
  String get tooManySignups => 'محاولات كثيرة لإنشاء حسابات. حاول بعد ساعة.';

  @override
  String get forgotByPhone =>
      'استعادة كلمة المرور برسالة نصية غير متاحة بعد. تواصل مع مشرف النظام ليعيد تعيينها لك.';

  @override
  String get skipLogin => 'تخطي تسجيل الدخول (للتجربة فقط)';
}
