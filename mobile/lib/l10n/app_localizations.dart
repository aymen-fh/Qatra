import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_ar.dart';
import 'app_localizations_en.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('ar'),
    Locale('en'),
  ];

  /// No description provided for @appName.
  ///
  /// In ar, this message translates to:
  /// **'قطرة'**
  String get appName;

  /// No description provided for @tagline.
  ///
  /// In ar, this message translates to:
  /// **'ري ذكي وآمن لمزرعتك'**
  String get tagline;

  /// No description provided for @home.
  ///
  /// In ar, this message translates to:
  /// **'الرئيسية'**
  String get home;

  /// No description provided for @farms.
  ///
  /// In ar, this message translates to:
  /// **'المزارع'**
  String get farms;

  /// No description provided for @irrigation.
  ///
  /// In ar, this message translates to:
  /// **'الري'**
  String get irrigation;

  /// No description provided for @alerts.
  ///
  /// In ar, this message translates to:
  /// **'التنبيهات'**
  String get alerts;

  /// No description provided for @more.
  ///
  /// In ar, this message translates to:
  /// **'المزيد'**
  String get more;

  /// No description provided for @welcomeBack.
  ///
  /// In ar, this message translates to:
  /// **'مرحباً بعودتك'**
  String get welcomeBack;

  /// No description provided for @loginSubtitle.
  ///
  /// In ar, this message translates to:
  /// **'أدر مزرعتك بذكاء وأمان.'**
  String get loginSubtitle;

  /// No description provided for @email.
  ///
  /// In ar, this message translates to:
  /// **'البريد الإلكتروني'**
  String get email;

  /// No description provided for @password.
  ///
  /// In ar, this message translates to:
  /// **'كلمة المرور'**
  String get password;

  /// No description provided for @signIn.
  ///
  /// In ar, this message translates to:
  /// **'تسجيل الدخول'**
  String get signIn;

  /// No description provided for @forgotPassword.
  ///
  /// In ar, this message translates to:
  /// **'نسيت كلمة المرور؟'**
  String get forgotPassword;

  /// No description provided for @resetTitle.
  ///
  /// In ar, this message translates to:
  /// **'استعادة كلمة المرور'**
  String get resetTitle;

  /// No description provided for @resetSubtitle.
  ///
  /// In ar, this message translates to:
  /// **'سنرسل رابط الاستعادة إلى بريدك الإلكتروني.'**
  String get resetSubtitle;

  /// No description provided for @sendLink.
  ///
  /// In ar, this message translates to:
  /// **'إرسال رابط الاستعادة'**
  String get sendLink;

  /// No description provided for @linkSent.
  ///
  /// In ar, this message translates to:
  /// **'إذا كان الحساب موجوداً فقد أُرسلت رسالة الاستعادة.'**
  String get linkSent;

  /// No description provided for @backToSignIn.
  ///
  /// In ar, this message translates to:
  /// **'العودة إلى تسجيل الدخول'**
  String get backToSignIn;

  /// No description provided for @noSignup.
  ///
  /// In ar, this message translates to:
  /// **'الحسابات تُنشأ من قِبل مشرف النظام. تواصل معه للحصول على حساب.'**
  String get noSignup;

  /// No description provided for @invalidEmail.
  ///
  /// In ar, this message translates to:
  /// **'أدخل بريداً إلكترونياً صحيحاً'**
  String get invalidEmail;

  /// No description provided for @passwordRequired.
  ///
  /// In ar, this message translates to:
  /// **'كلمة المرور مطلوبة'**
  String get passwordRequired;

  /// No description provided for @mfaTitle.
  ///
  /// In ar, this message translates to:
  /// **'رمز التحقق'**
  String get mfaTitle;

  /// No description provided for @mfaHint.
  ///
  /// In ar, this message translates to:
  /// **'أدخل الرمز المكوّن من 6 أرقام من تطبيق المصادقة.'**
  String get mfaHint;

  /// No description provided for @verify.
  ///
  /// In ar, this message translates to:
  /// **'تحقق'**
  String get verify;

  /// No description provided for @secureNote.
  ///
  /// In ar, this message translates to:
  /// **'البيانات عبر واجهة خلفية آمنة'**
  String get secureNote;

  /// No description provided for @errInvalidCredentials.
  ///
  /// In ar, this message translates to:
  /// **'رقم الهاتف أو كلمة المرور غير صحيحة.'**
  String get errInvalidCredentials;

  /// No description provided for @errLocked.
  ///
  /// In ar, this message translates to:
  /// **'الحساب مقفل مؤقتاً بسبب محاولات متكررة. حاول لاحقاً.'**
  String get errLocked;

  /// No description provided for @errNetwork.
  ///
  /// In ar, this message translates to:
  /// **'تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.'**
  String get errNetwork;

  /// No description provided for @errGeneric.
  ///
  /// In ar, this message translates to:
  /// **'حدث خطأ غير متوقع. أعد المحاولة.'**
  String get errGeneric;

  /// No description provided for @errForbidden.
  ///
  /// In ar, this message translates to:
  /// **'ليس لديك صلاحية لهذا الإجراء.'**
  String get errForbidden;

  /// No description provided for @errNotFound.
  ///
  /// In ar, this message translates to:
  /// **'العنصر غير موجود.'**
  String get errNotFound;

  /// No description provided for @errConfirmation.
  ///
  /// In ar, this message translates to:
  /// **'يلزم تأكيد الأمر.'**
  String get errConfirmation;

  /// No description provided for @errMaxRuntime.
  ///
  /// In ar, this message translates to:
  /// **'المدة تتجاوز الحد الأقصى المسموح لهذه المنطقة.'**
  String get errMaxRuntime;

  /// No description provided for @errFlowUnknown.
  ///
  /// In ar, this message translates to:
  /// **'معدل التدفق غير محدد لهذه المنطقة. أضف عدد النقاطات وتصريفها.'**
  String get errFlowUnknown;

  /// No description provided for @errAlreadyIrrigating.
  ///
  /// In ar, this message translates to:
  /// **'الري جارٍ بالفعل في هذه المنطقة.'**
  String get errAlreadyIrrigating;

  /// No description provided for @errTooSoon.
  ///
  /// In ar, this message translates to:
  /// **'أرسلت أمراً قبل لحظات. انتظر قليلاً ثم أعد المحاولة.'**
  String get errTooSoon;

  /// No description provided for @errTooMany.
  ///
  /// In ar, this message translates to:
  /// **'تجاوزت عدد الأوامر المسموح في الساعة.'**
  String get errTooMany;

  /// No description provided for @errZoneOff.
  ///
  /// In ar, this message translates to:
  /// **'المنطقة متوقفة. غيّر الوضع أولاً.'**
  String get errZoneOff;

  /// No description provided for @errNotIrrigating.
  ///
  /// In ar, this message translates to:
  /// **'لا يوجد ري جارٍ لإيقافه.'**
  String get errNotIrrigating;

  /// No description provided for @errInProgress.
  ///
  /// In ar, this message translates to:
  /// **'يوجد ري جارٍ. أوقفه أولاً.'**
  String get errInProgress;

  /// No description provided for @errWeakPassword.
  ///
  /// In ar, this message translates to:
  /// **'كلمة المرور لا تستوفي الشروط (8 أحرف على الأقل).'**
  String get errWeakPassword;

  /// No description provided for @errSessionExpired.
  ///
  /// In ar, this message translates to:
  /// **'انتهت الجلسة. سجّل الدخول من جديد.'**
  String get errSessionExpired;

  /// No description provided for @retry.
  ///
  /// In ar, this message translates to:
  /// **'إعادة المحاولة'**
  String get retry;

  /// No description provided for @cancel.
  ///
  /// In ar, this message translates to:
  /// **'إلغاء'**
  String get cancel;

  /// No description provided for @confirm.
  ///
  /// In ar, this message translates to:
  /// **'تأكيد'**
  String get confirm;

  /// No description provided for @save.
  ///
  /// In ar, this message translates to:
  /// **'حفظ'**
  String get save;

  /// No description provided for @delete.
  ///
  /// In ar, this message translates to:
  /// **'حذف'**
  String get delete;

  /// No description provided for @edit.
  ///
  /// In ar, this message translates to:
  /// **'تعديل'**
  String get edit;

  /// No description provided for @add.
  ///
  /// In ar, this message translates to:
  /// **'إضافة'**
  String get add;

  /// No description provided for @close.
  ///
  /// In ar, this message translates to:
  /// **'إغلاق'**
  String get close;

  /// No description provided for @done.
  ///
  /// In ar, this message translates to:
  /// **'تم'**
  String get done;

  /// No description provided for @offlineBanner.
  ///
  /// In ar, this message translates to:
  /// **'أنت غير متصل. تُعرض آخر بيانات محفوظة.'**
  String get offlineBanner;

  /// No description provided for @liveOn.
  ///
  /// In ar, this message translates to:
  /// **'مباشر'**
  String get liveOn;

  /// No description provided for @liveOff.
  ///
  /// In ar, this message translates to:
  /// **'غير متصل'**
  String get liveOff;

  /// No description provided for @greeting.
  ///
  /// In ar, this message translates to:
  /// **'مرحباً، {name}'**
  String greeting(String name);

  /// No description provided for @farmOk.
  ///
  /// In ar, this message translates to:
  /// **'مزرعتك تعمل بصورة طبيعية.'**
  String get farmOk;

  /// No description provided for @currentFarm.
  ///
  /// In ar, this message translates to:
  /// **'المزرعة الحالية'**
  String get currentFarm;

  /// No description provided for @change.
  ///
  /// In ar, this message translates to:
  /// **'تغيير'**
  String get change;

  /// No description provided for @soilMoisture.
  ///
  /// In ar, this message translates to:
  /// **'رطوبة التربة'**
  String get soilMoisture;

  /// No description provided for @temperature.
  ///
  /// In ar, this message translates to:
  /// **'درجة الحرارة'**
  String get temperature;

  /// No description provided for @airHumidity.
  ///
  /// In ar, this message translates to:
  /// **'الرطوبة الجوية'**
  String get airHumidity;

  /// No description provided for @updatedAgo.
  ///
  /// In ar, this message translates to:
  /// **'تم التحديث {when}'**
  String updatedAgo(String when);

  /// No description provided for @noDataYet.
  ///
  /// In ar, this message translates to:
  /// **'لا توجد قراءات بعد'**
  String get noDataYet;

  /// No description provided for @justNow.
  ///
  /// In ar, this message translates to:
  /// **'الآن'**
  String get justNow;

  /// No description provided for @secondsAgo.
  ///
  /// In ar, this message translates to:
  /// **'منذ {n} ثانية'**
  String secondsAgo(int n);

  /// No description provided for @minutesAgo.
  ///
  /// In ar, this message translates to:
  /// **'منذ {n} دقيقة'**
  String minutesAgo(int n);

  /// No description provided for @hoursAgo.
  ///
  /// In ar, this message translates to:
  /// **'منذ {n} ساعة'**
  String hoursAgo(int n);

  /// No description provided for @daysAgo.
  ///
  /// In ar, this message translates to:
  /// **'منذ {n} يوم'**
  String daysAgo(int n);

  /// No description provided for @aiRecommendation.
  ///
  /// In ar, this message translates to:
  /// **'التوصية الذكية للري'**
  String get aiRecommendation;

  /// No description provided for @decisionNoNeed.
  ///
  /// In ar, this message translates to:
  /// **'لا تحتاج ري'**
  String get decisionNoNeed;

  /// No description provided for @decisionWithin.
  ///
  /// In ar, this message translates to:
  /// **'تحتاج ري خلال {hours} ساعات'**
  String decisionWithin(String hours);

  /// No description provided for @decisionImmediate.
  ///
  /// In ar, this message translates to:
  /// **'تحتاج ري فوري'**
  String get decisionImmediate;

  /// No description provided for @decisionUnknown.
  ///
  /// In ar, this message translates to:
  /// **'بانتظار التحليل'**
  String get decisionUnknown;

  /// No description provided for @recommendedAt.
  ///
  /// In ar, this message translates to:
  /// **'موعد الري المقترح'**
  String get recommendedAt;

  /// No description provided for @recommendedWater.
  ///
  /// In ar, this message translates to:
  /// **'المياه المقترحة'**
  String get recommendedWater;

  /// No description provided for @recommendedDuration.
  ///
  /// In ar, this message translates to:
  /// **'المدة المقترحة'**
  String get recommendedDuration;

  /// No description provided for @confidence.
  ///
  /// In ar, this message translates to:
  /// **'ثقة الذكاء الاصطناعي'**
  String get confidence;

  /// No description provided for @whyThis.
  ///
  /// In ar, this message translates to:
  /// **'لماذا هذه التوصية؟'**
  String get whyThis;

  /// No description provided for @sourceModel.
  ///
  /// In ar, this message translates to:
  /// **'توصية من نموذج الذكاء الاصطناعي'**
  String get sourceModel;

  /// No description provided for @sourceRules.
  ///
  /// In ar, this message translates to:
  /// **'توصية من القواعد الزراعية (FAO-24)'**
  String get sourceRules;

  /// No description provided for @liters.
  ///
  /// In ar, this message translates to:
  /// **'{n} لتر'**
  String liters(String n);

  /// No description provided for @minutesShort.
  ///
  /// In ar, this message translates to:
  /// **'{n} د'**
  String minutesShort(String n);

  /// No description provided for @percent.
  ///
  /// In ar, this message translates to:
  /// **'{n}%'**
  String percent(String n);

  /// No description provided for @startIrrigation.
  ///
  /// In ar, this message translates to:
  /// **'بدء الري'**
  String get startIrrigation;

  /// No description provided for @stopIrrigation.
  ///
  /// In ar, this message translates to:
  /// **'إيقاف الري'**
  String get stopIrrigation;

  /// No description provided for @irrigationInProgress.
  ///
  /// In ar, this message translates to:
  /// **'الري قيد التنفيذ'**
  String get irrigationInProgress;

  /// No description provided for @irrigating.
  ///
  /// In ar, this message translates to:
  /// **'جاري الري'**
  String get irrigating;

  /// No description provided for @notIrrigating.
  ///
  /// In ar, this message translates to:
  /// **'لا يجري الري'**
  String get notIrrigating;

  /// No description provided for @irrigationQueued.
  ///
  /// In ar, this message translates to:
  /// **'بانتظار البوابة الطرفية…'**
  String get irrigationQueued;

  /// No description provided for @confirmIrrigationTitle.
  ///
  /// In ar, this message translates to:
  /// **'بدء الري؟'**
  String get confirmIrrigationTitle;

  /// No description provided for @confirmIrrigationText.
  ///
  /// In ar, this message translates to:
  /// **'سيتم إرسال أمر مصرّح به عبر واجهة الخادم الآمنة إلى بوابة المزرعة.'**
  String get confirmIrrigationText;

  /// No description provided for @duration.
  ///
  /// In ar, this message translates to:
  /// **'المدة'**
  String get duration;

  /// No description provided for @volume.
  ///
  /// In ar, this message translates to:
  /// **'الكمية'**
  String get volume;

  /// No description provided for @byDuration.
  ///
  /// In ar, this message translates to:
  /// **'بالمدة'**
  String get byDuration;

  /// No description provided for @byVolume.
  ///
  /// In ar, this message translates to:
  /// **'بالكمية'**
  String get byVolume;

  /// No description provided for @minutesUnit.
  ///
  /// In ar, this message translates to:
  /// **'دقيقة'**
  String get minutesUnit;

  /// No description provided for @litersUnit.
  ///
  /// In ar, this message translates to:
  /// **'لتر'**
  String get litersUnit;

  /// No description provided for @commandSent.
  ///
  /// In ar, this message translates to:
  /// **'تم إرسال أمر الري'**
  String get commandSent;

  /// No description provided for @stopSent.
  ///
  /// In ar, this message translates to:
  /// **'تم إرسال أمر الإيقاف'**
  String get stopSent;

  /// No description provided for @irrigationDone.
  ///
  /// In ar, this message translates to:
  /// **'اكتمل الري'**
  String get irrigationDone;

  /// No description provided for @irrigationFailed.
  ///
  /// In ar, this message translates to:
  /// **'فشل الري'**
  String get irrigationFailed;

  /// No description provided for @irrigationAborted.
  ///
  /// In ar, this message translates to:
  /// **'تم إيقاف الري'**
  String get irrigationAborted;

  /// No description provided for @manualControl.
  ///
  /// In ar, this message translates to:
  /// **'التحكم اليدوي مفعّل لحسابك'**
  String get manualControl;

  /// No description provided for @zones.
  ///
  /// In ar, this message translates to:
  /// **'المناطق'**
  String get zones;

  /// No description provided for @zone.
  ///
  /// In ar, this message translates to:
  /// **'منطقة'**
  String get zone;

  /// No description provided for @zoneDetails.
  ///
  /// In ar, this message translates to:
  /// **'تفاصيل المنطقة'**
  String get zoneDetails;

  /// No description provided for @addZone.
  ///
  /// In ar, this message translates to:
  /// **'إضافة منطقة'**
  String get addZone;

  /// No description provided for @editZone.
  ///
  /// In ar, this message translates to:
  /// **'تعديل المنطقة'**
  String get editZone;

  /// No description provided for @noZones.
  ///
  /// In ar, this message translates to:
  /// **'لا توجد مناطق بعد. أضف أول منطقة لمزرعتك.'**
  String get noZones;

  /// No description provided for @addFarm.
  ///
  /// In ar, this message translates to:
  /// **'إضافة مزرعة'**
  String get addFarm;

  /// No description provided for @editFarm.
  ///
  /// In ar, this message translates to:
  /// **'تعديل المزرعة'**
  String get editFarm;

  /// No description provided for @farmDetails.
  ///
  /// In ar, this message translates to:
  /// **'تفاصيل المزرعة'**
  String get farmDetails;

  /// No description provided for @noFarms.
  ///
  /// In ar, this message translates to:
  /// **'لا توجد مزارع بعد.'**
  String get noFarms;

  /// No description provided for @setCurrent.
  ///
  /// In ar, this message translates to:
  /// **'تعيين كحالية'**
  String get setCurrent;

  /// No description provided for @currentBadge.
  ///
  /// In ar, this message translates to:
  /// **'الحالية'**
  String get currentBadge;

  /// No description provided for @farmName.
  ///
  /// In ar, this message translates to:
  /// **'اسم المزرعة'**
  String get farmName;

  /// No description provided for @location.
  ///
  /// In ar, this message translates to:
  /// **'الموقع'**
  String get location;

  /// No description provided for @areaM2.
  ///
  /// In ar, this message translates to:
  /// **'المساحة (م²)'**
  String get areaM2;

  /// No description provided for @defaultSoil.
  ///
  /// In ar, this message translates to:
  /// **'نوع التربة الافتراضي'**
  String get defaultSoil;

  /// No description provided for @zoneName.
  ///
  /// In ar, this message translates to:
  /// **'اسم المنطقة'**
  String get zoneName;

  /// No description provided for @crop.
  ///
  /// In ar, this message translates to:
  /// **'المحصول'**
  String get crop;

  /// No description provided for @plantingDate.
  ///
  /// In ar, this message translates to:
  /// **'تاريخ الزراعة'**
  String get plantingDate;

  /// No description provided for @soilType.
  ///
  /// In ar, this message translates to:
  /// **'نوع التربة'**
  String get soilType;

  /// No description provided for @irrigationMethod.
  ///
  /// In ar, this message translates to:
  /// **'طريقة الري'**
  String get irrigationMethod;

  /// No description provided for @methodDrip.
  ///
  /// In ar, this message translates to:
  /// **'تنقيط'**
  String get methodDrip;

  /// No description provided for @methodSprinkler.
  ///
  /// In ar, this message translates to:
  /// **'رشاشات'**
  String get methodSprinkler;

  /// No description provided for @methodSurface.
  ///
  /// In ar, this message translates to:
  /// **'سطحي'**
  String get methodSurface;

  /// No description provided for @emittersCount.
  ///
  /// In ar, this message translates to:
  /// **'عدد النقاطات'**
  String get emittersCount;

  /// No description provided for @emitterLph.
  ///
  /// In ar, this message translates to:
  /// **'تصريف النقاطة (لتر/ساعة)'**
  String get emitterLph;

  /// No description provided for @soilFine.
  ///
  /// In ar, this message translates to:
  /// **'ثقيلة (طينية) — تحتفظ بالماء طويلاً'**
  String get soilFine;

  /// No description provided for @soilMedium.
  ///
  /// In ar, this message translates to:
  /// **'متوسطة (طميية) — الأكثر شيوعاً'**
  String get soilMedium;

  /// No description provided for @soilCoarse.
  ///
  /// In ar, this message translates to:
  /// **'خفيفة (رملية) — تجفّ بسرعة'**
  String get soilCoarse;

  /// No description provided for @chooseCrop.
  ///
  /// In ar, this message translates to:
  /// **'اختر المحصول'**
  String get chooseCrop;

  /// No description provided for @searchCrop.
  ///
  /// In ar, this message translates to:
  /// **'ابحث عن محصول'**
  String get searchCrop;

  /// No description provided for @required.
  ///
  /// In ar, this message translates to:
  /// **'هذا الحقل مطلوب'**
  String get required;

  /// No description provided for @invalidNumber.
  ///
  /// In ar, this message translates to:
  /// **'أدخل رقماً صحيحاً أكبر من صفر'**
  String get invalidNumber;

  /// No description provided for @deleteFarmTitle.
  ///
  /// In ar, this message translates to:
  /// **'حذف المزرعة؟'**
  String get deleteFarmTitle;

  /// No description provided for @deleteFarmText.
  ///
  /// In ar, this message translates to:
  /// **'ستُحذف المزرعة ومناطقها من حسابك.'**
  String get deleteFarmText;

  /// No description provided for @deleteZoneTitle.
  ///
  /// In ar, this message translates to:
  /// **'حذف المنطقة؟'**
  String get deleteZoneTitle;

  /// No description provided for @deleteZoneText.
  ///
  /// In ar, this message translates to:
  /// **'ستُحذف المنطقة من مزرعتك.'**
  String get deleteZoneText;

  /// No description provided for @modeAuto.
  ///
  /// In ar, this message translates to:
  /// **'تلقائي'**
  String get modeAuto;

  /// No description provided for @modeManual.
  ///
  /// In ar, this message translates to:
  /// **'يدوي'**
  String get modeManual;

  /// No description provided for @modeOff.
  ///
  /// In ar, this message translates to:
  /// **'متوقف'**
  String get modeOff;

  /// No description provided for @irrigationMode.
  ///
  /// In ar, this message translates to:
  /// **'وضع الري'**
  String get irrigationMode;

  /// No description provided for @modeAutoHelp.
  ///
  /// In ar, this message translates to:
  /// **'الذكاء الاصطناعي يقرر وقت الري وكميته.'**
  String get modeAutoHelp;

  /// No description provided for @modeManualHelp.
  ///
  /// In ar, this message translates to:
  /// **'لن يروي النظام تلقائياً، أنت تتحكم.'**
  String get modeManualHelp;

  /// No description provided for @modeOffHelp.
  ///
  /// In ar, this message translates to:
  /// **'المنطقة متوقفة بالكامل.'**
  String get modeOffHelp;

  /// No description provided for @liveReadings.
  ///
  /// In ar, this message translates to:
  /// **'القراءات الحية'**
  String get liveReadings;

  /// No description provided for @history.
  ///
  /// In ar, this message translates to:
  /// **'السجل'**
  String get history;

  /// No description provided for @range24h.
  ///
  /// In ar, this message translates to:
  /// **'24 ساعة'**
  String get range24h;

  /// No description provided for @range7d.
  ///
  /// In ar, this message translates to:
  /// **'7 أيام'**
  String get range7d;

  /// No description provided for @range30d.
  ///
  /// In ar, this message translates to:
  /// **'30 يوماً'**
  String get range30d;

  /// No description provided for @forecast.
  ///
  /// In ar, this message translates to:
  /// **'توقع الرطوبة'**
  String get forecast;

  /// No description provided for @now.
  ///
  /// In ar, this message translates to:
  /// **'الآن'**
  String get now;

  /// No description provided for @inHours.
  ///
  /// In ar, this message translates to:
  /// **'بعد {n} ساعة'**
  String inHours(int n);

  /// No description provided for @criticalLevel.
  ///
  /// In ar, this message translates to:
  /// **'الحد الحرج {n}'**
  String criticalLevel(String n);

  /// No description provided for @irrigationHistory.
  ///
  /// In ar, this message translates to:
  /// **'سجل الري'**
  String get irrigationHistory;

  /// No description provided for @noHistory.
  ///
  /// In ar, this message translates to:
  /// **'لا يوجد ري مسجّل بعد.'**
  String get noHistory;

  /// No description provided for @triggerAi.
  ///
  /// In ar, this message translates to:
  /// **'توصية ذكية'**
  String get triggerAi;

  /// No description provided for @triggerSchedule.
  ///
  /// In ar, this message translates to:
  /// **'مجدول'**
  String get triggerSchedule;

  /// No description provided for @triggerThreshold.
  ///
  /// In ar, this message translates to:
  /// **'حد الرطوبة'**
  String get triggerThreshold;

  /// No description provided for @triggerManual.
  ///
  /// In ar, this message translates to:
  /// **'يدوي'**
  String get triggerManual;

  /// No description provided for @triggerEmergency.
  ///
  /// In ar, this message translates to:
  /// **'إيقاف طارئ'**
  String get triggerEmergency;

  /// No description provided for @statusQueued.
  ///
  /// In ar, this message translates to:
  /// **'بالانتظار'**
  String get statusQueued;

  /// No description provided for @statusRunning.
  ///
  /// In ar, this message translates to:
  /// **'جارٍ'**
  String get statusRunning;

  /// No description provided for @statusCompleted.
  ///
  /// In ar, this message translates to:
  /// **'مكتمل'**
  String get statusCompleted;

  /// No description provided for @statusAborted.
  ///
  /// In ar, this message translates to:
  /// **'أُوقف'**
  String get statusAborted;

  /// No description provided for @statusFailed.
  ///
  /// In ar, this message translates to:
  /// **'فشل'**
  String get statusFailed;

  /// No description provided for @moistureBeforeAfter.
  ///
  /// In ar, this message translates to:
  /// **'الرطوبة من {before} إلى {after}'**
  String moistureBeforeAfter(String before, String after);

  /// No description provided for @waterUsage.
  ///
  /// In ar, this message translates to:
  /// **'استهلاك المياه'**
  String get waterUsage;

  /// No description provided for @periodDay.
  ///
  /// In ar, this message translates to:
  /// **'اليوم'**
  String get periodDay;

  /// No description provided for @periodWeek.
  ///
  /// In ar, this message translates to:
  /// **'الأسبوع'**
  String get periodWeek;

  /// No description provided for @periodMonth.
  ///
  /// In ar, this message translates to:
  /// **'الشهر'**
  String get periodMonth;

  /// No description provided for @totalWater.
  ///
  /// In ar, this message translates to:
  /// **'إجمالي المياه'**
  String get totalWater;

  /// No description provided for @savedWater.
  ///
  /// In ar, this message translates to:
  /// **'وفّرت'**
  String get savedWater;

  /// No description provided for @savedHint.
  ///
  /// In ar, this message translates to:
  /// **'مقارنة بجدول ري ثابت يومي يعوّض استهلاك المحصول.'**
  String get savedHint;

  /// No description provided for @byZone.
  ///
  /// In ar, this message translates to:
  /// **'حسب المنطقة'**
  String get byZone;

  /// No description provided for @irrigationEvents.
  ///
  /// In ar, this message translates to:
  /// **'عمليات الري'**
  String get irrigationEvents;

  /// No description provided for @noUsage.
  ///
  /// In ar, this message translates to:
  /// **'لا يوجد استهلاك مسجّل في هذه الفترة.'**
  String get noUsage;

  /// No description provided for @notifications.
  ///
  /// In ar, this message translates to:
  /// **'الإشعارات'**
  String get notifications;

  /// No description provided for @alertCenter.
  ///
  /// In ar, this message translates to:
  /// **'مركز التنبيهات'**
  String get alertCenter;

  /// No description provided for @markAllRead.
  ///
  /// In ar, this message translates to:
  /// **'تحديد الكل كمقروء'**
  String get markAllRead;

  /// No description provided for @allRead.
  ///
  /// In ar, this message translates to:
  /// **'الكل مقروء'**
  String get allRead;

  /// No description provided for @filterAll.
  ///
  /// In ar, this message translates to:
  /// **'الكل'**
  String get filterAll;

  /// No description provided for @filterAgri.
  ///
  /// In ar, this message translates to:
  /// **'الزراعة'**
  String get filterAgri;

  /// No description provided for @filterSystem.
  ///
  /// In ar, this message translates to:
  /// **'النظام'**
  String get filterSystem;

  /// No description provided for @filterSecurity.
  ///
  /// In ar, this message translates to:
  /// **'الأمان'**
  String get filterSecurity;

  /// No description provided for @noAlerts.
  ///
  /// In ar, this message translates to:
  /// **'لا توجد تنبيهات'**
  String get noAlerts;

  /// No description provided for @noAlertsText.
  ///
  /// In ar, this message translates to:
  /// **'لا توجد تنبيهات في هذا التصنيف حالياً.'**
  String get noAlertsText;

  /// No description provided for @accountAndSettings.
  ///
  /// In ar, this message translates to:
  /// **'حسابي والإعدادات'**
  String get accountAndSettings;

  /// No description provided for @profile.
  ///
  /// In ar, this message translates to:
  /// **'الملف الشخصي'**
  String get profile;

  /// No description provided for @language.
  ///
  /// In ar, this message translates to:
  /// **'اللغة'**
  String get language;

  /// No description provided for @darkMode.
  ///
  /// In ar, this message translates to:
  /// **'الوضع الداكن'**
  String get darkMode;

  /// No description provided for @appearance.
  ///
  /// In ar, this message translates to:
  /// **'المظهر'**
  String get appearance;

  /// No description provided for @security.
  ///
  /// In ar, this message translates to:
  /// **'الأمان'**
  String get security;

  /// No description provided for @changePassword.
  ///
  /// In ar, this message translates to:
  /// **'تغيير كلمة المرور'**
  String get changePassword;

  /// No description provided for @currentPassword.
  ///
  /// In ar, this message translates to:
  /// **'كلمة المرور الحالية'**
  String get currentPassword;

  /// No description provided for @newPassword.
  ///
  /// In ar, this message translates to:
  /// **'كلمة المرور الجديدة'**
  String get newPassword;

  /// No description provided for @passwordChanged.
  ///
  /// In ar, this message translates to:
  /// **'تم تغيير كلمة المرور. ستحتاج لتسجيل الدخول من جديد على الأجهزة الأخرى.'**
  String get passwordChanged;

  /// No description provided for @activeSessions.
  ///
  /// In ar, this message translates to:
  /// **'الجلسات النشطة'**
  String get activeSessions;

  /// No description provided for @thisDevice.
  ///
  /// In ar, this message translates to:
  /// **'هذا الجهاز'**
  String get thisDevice;

  /// No description provided for @revoke.
  ///
  /// In ar, this message translates to:
  /// **'إنهاء'**
  String get revoke;

  /// No description provided for @logout.
  ///
  /// In ar, this message translates to:
  /// **'تسجيل الخروج'**
  String get logout;

  /// No description provided for @logoutAll.
  ///
  /// In ar, this message translates to:
  /// **'تسجيل الخروج من كل الأجهزة'**
  String get logoutAll;

  /// No description provided for @logoutConfirm.
  ///
  /// In ar, this message translates to:
  /// **'هل تريد تسجيل الخروج؟'**
  String get logoutConfirm;

  /// No description provided for @about.
  ///
  /// In ar, this message translates to:
  /// **'حول التطبيق'**
  String get about;

  /// No description provided for @version.
  ///
  /// In ar, this message translates to:
  /// **'الإصدار {v}'**
  String version(String v);

  /// No description provided for @sessionsHint.
  ///
  /// In ar, this message translates to:
  /// **'أنهِ أي جلسة لا تعرفها.'**
  String get sessionsHint;

  /// No description provided for @cropFieldNote.
  ///
  /// In ar, this message translates to:
  /// **'بيانات المحاصيل من منظمة الفاو (النشرة 24).'**
  String get cropFieldNote;

  /// No description provided for @valveOpen.
  ///
  /// In ar, this message translates to:
  /// **'الصمام مفتوح'**
  String get valveOpen;

  /// No description provided for @valveClosed.
  ///
  /// In ar, this message translates to:
  /// **'الصمام مغلق'**
  String get valveClosed;

  /// No description provided for @valveFault.
  ///
  /// In ar, this message translates to:
  /// **'عطل في الصمام'**
  String get valveFault;

  /// No description provided for @sensorOffline.
  ///
  /// In ar, this message translates to:
  /// **'المستشعر لا يرسل بيانات'**
  String get sensorOffline;

  /// No description provided for @lastIrrigation.
  ///
  /// In ar, this message translates to:
  /// **'آخر ري'**
  String get lastIrrigation;

  /// No description provided for @nextIrrigation.
  ///
  /// In ar, this message translates to:
  /// **'الري التالي'**
  String get nextIrrigation;

  /// No description provided for @helpDidntUnderstand.
  ///
  /// In ar, this message translates to:
  /// **'ما فهمت؟ اشرح لي'**
  String get helpDidntUnderstand;

  /// No description provided for @helpTitle.
  ///
  /// In ar, this message translates to:
  /// **'شرح الإشعار'**
  String get helpTitle;

  /// No description provided for @helpWhatHappened.
  ///
  /// In ar, this message translates to:
  /// **'ماذا حدث؟'**
  String get helpWhatHappened;

  /// No description provided for @helpWhatToDo.
  ///
  /// In ar, this message translates to:
  /// **'ماذا أفعل؟'**
  String get helpWhatToDo;

  /// No description provided for @helpUnderstood.
  ///
  /// In ar, this message translates to:
  /// **'فهمت، شكراً'**
  String get helpUnderstood;

  /// No description provided for @helpStillNot.
  ///
  /// In ar, this message translates to:
  /// **'لسا ما فهمت'**
  String get helpStillNot;

  /// No description provided for @helpAskTitle.
  ///
  /// In ar, this message translates to:
  /// **'اسأل بكلمتك'**
  String get helpAskTitle;

  /// No description provided for @helpAskHint.
  ///
  /// In ar, this message translates to:
  /// **'اكتب سؤالك هنا...'**
  String get helpAskHint;

  /// No description provided for @helpAskSend.
  ///
  /// In ar, this message translates to:
  /// **'اسأل'**
  String get helpAskSend;

  /// No description provided for @helpQuick1.
  ///
  /// In ar, this message translates to:
  /// **'هل في خطر؟'**
  String get helpQuick1;

  /// No description provided for @helpQuick2.
  ///
  /// In ar, this message translates to:
  /// **'ماذا أفعل؟'**
  String get helpQuick2;

  /// No description provided for @helpQuick3.
  ///
  /// In ar, this message translates to:
  /// **'ماذا يعني هذا؟'**
  String get helpQuick3;

  /// No description provided for @helpAnswer.
  ///
  /// In ar, this message translates to:
  /// **'الجواب'**
  String get helpAnswer;

  /// No description provided for @helpAiNote.
  ///
  /// In ar, this message translates to:
  /// **'جواب المساعد الذكي'**
  String get helpAiNote;

  /// No description provided for @helpNoAnswer.
  ///
  /// In ar, this message translates to:
  /// **'ما قدرت أجاوب بثقة على سؤالك. الأفضل تتواصل مع المدير.'**
  String get helpNoAnswer;

  /// No description provided for @helpContactAdmin.
  ///
  /// In ar, this message translates to:
  /// **'تواصل مع المدير'**
  String get helpContactAdmin;

  /// No description provided for @helpAdminNotified.
  ///
  /// In ar, this message translates to:
  /// **'تم إبلاغ المدير، وسيتواصل معك قريباً.'**
  String get helpAdminNotified;

  /// No description provided for @helpFailed.
  ///
  /// In ar, this message translates to:
  /// **'تعذّر تحميل الشرح، حاول مرة ثانية.'**
  String get helpFailed;

  /// No description provided for @irrigationOnlyHere.
  ///
  /// In ar, this message translates to:
  /// **'كل التحكم بالري في هذه الصفحة فقط'**
  String get irrigationOnlyHere;

  /// No description provided for @modeHelpShort.
  ///
  /// In ar, this message translates to:
  /// **'كيف يعمل الري في هذه المنطقة؟'**
  String get modeHelpShort;

  /// No description provided for @helpContactHint.
  ///
  /// In ar, this message translates to:
  /// **'لا بأس. أفضل من يساعدك الآن هو المدير، اضغط الزر وسيتواصل معك.'**
  String get helpContactHint;

  /// No description provided for @flowTitle.
  ///
  /// In ar, this message translates to:
  /// **'مخطط التدفق'**
  String get flowTitle;

  /// No description provided for @flowHint.
  ///
  /// In ar, this message translates to:
  /// **'اضغط أرقام الصمامات للتحكم بها، ويمكنك اختيار أكثر من صمام'**
  String get flowHint;

  /// No description provided for @addPathCrop.
  ///
  /// In ar, this message translates to:
  /// **'إضافة مسار ري ومحصول'**
  String get addPathCrop;

  /// No description provided for @valveNumber.
  ///
  /// In ar, this message translates to:
  /// **'صمام {n}'**
  String valveNumber(int n);

  /// No description provided for @flowNoCrop.
  ///
  /// In ar, this message translates to:
  /// **'بدون محصول'**
  String get flowNoCrop;

  /// No description provided for @flowDetails.
  ///
  /// In ar, this message translates to:
  /// **'تفاصيل المنطقة'**
  String get flowDetails;

  /// No description provided for @flowRunning.
  ///
  /// In ar, this message translates to:
  /// **'جاري الري الآن'**
  String get flowRunning;

  /// No description provided for @flowClosed.
  ///
  /// In ar, this message translates to:
  /// **'الصمام مغلق'**
  String get flowClosed;

  /// No description provided for @seasonChecking.
  ///
  /// In ar, this message translates to:
  /// **'جارٍ فحص موسم الزراعة…'**
  String get seasonChecking;

  /// No description provided for @seasonWarnTitle.
  ///
  /// In ar, this message translates to:
  /// **'وقت الزراعة غير مناسب'**
  String get seasonWarnTitle;

  /// No description provided for @plantAnyway.
  ///
  /// In ar, this message translates to:
  /// **'أزرع رغم ذلك'**
  String get plantAnyway;

  /// No description provided for @chooseOtherDate.
  ///
  /// In ar, this message translates to:
  /// **'تغيير التاريخ'**
  String get chooseOtherDate;

  /// No description provided for @plantingDateToday.
  ///
  /// In ar, this message translates to:
  /// **'تاريخ الزراعة (الافتراضي اليوم)'**
  String get plantingDateToday;

  /// No description provided for @cropNotEnabled.
  ///
  /// In ar, this message translates to:
  /// **'غير مفعّل بعد — يفعّله المشرف'**
  String get cropNotEnabled;

  /// No description provided for @waterTank.
  ///
  /// In ar, this message translates to:
  /// **'خزان المياه'**
  String get waterTank;

  /// No description provided for @tankOk.
  ///
  /// In ar, this message translates to:
  /// **'المستوى جيد'**
  String get tankOk;

  /// No description provided for @tankLow.
  ///
  /// In ar, this message translates to:
  /// **'المستوى منخفض'**
  String get tankLow;

  /// No description provided for @tankEmpty.
  ///
  /// In ar, this message translates to:
  /// **'الخزان فارغ تقريباً'**
  String get tankEmpty;

  /// No description provided for @tankStale.
  ///
  /// In ar, this message translates to:
  /// **'لا قراءة حديثة من الحساس'**
  String get tankStale;

  /// No description provided for @tankUnknown.
  ///
  /// In ar, this message translates to:
  /// **'لا توجد قراءة بعد'**
  String get tankUnknown;

  /// No description provided for @tankSensorNote.
  ///
  /// In ar, this message translates to:
  /// **'من حساس مستوى الماء، يتحدّث تلقائياً'**
  String get tankSensorNote;

  /// No description provided for @valvesSelected.
  ///
  /// In ar, this message translates to:
  /// **'{n} صمامات محددة'**
  String valvesSelected(int n);

  /// No description provided for @startSelected.
  ///
  /// In ar, this message translates to:
  /// **'بدء الري للمحدد'**
  String get startSelected;

  /// No description provided for @stopRunning.
  ///
  /// In ar, this message translates to:
  /// **'إيقاف الجاري'**
  String get stopRunning;

  /// No description provided for @multiIrrigationTitle.
  ///
  /// In ar, this message translates to:
  /// **'ري عدة صمامات معاً'**
  String get multiIrrigationTitle;

  /// No description provided for @sharedPumpNote.
  ///
  /// In ar, this message translates to:
  /// **'المضخة واحدة، فيتوزع تدفقها بين الصمامات المفتوحة، وقد تأخذ كل منطقة ماء أقل من المعتاد.'**
  String get sharedPumpNote;

  /// No description provided for @multiSent.
  ///
  /// In ar, this message translates to:
  /// **'تم إرسال أمر الري لـ {n} صمامات'**
  String multiSent(int n);

  /// No description provided for @multiPartial.
  ///
  /// In ar, this message translates to:
  /// **'تعذّر بدء {n} من الصمامات: {why}'**
  String multiPartial(int n, String why);

  /// No description provided for @phoneNumber.
  ///
  /// In ar, this message translates to:
  /// **'رقم الهاتف'**
  String get phoneNumber;

  /// No description provided for @phoneHint.
  ///
  /// In ar, this message translates to:
  /// **'مثال: 0912345678'**
  String get phoneHint;

  /// No description provided for @invalidPhone.
  ///
  /// In ar, this message translates to:
  /// **'أدخل رقم هاتف صحيح (مثال: 0912345678)'**
  String get invalidPhone;

  /// No description provided for @noAccount.
  ///
  /// In ar, this message translates to:
  /// **'ليس لديك حساب؟'**
  String get noAccount;

  /// No description provided for @createAccount.
  ///
  /// In ar, this message translates to:
  /// **'إنشاء حساب'**
  String get createAccount;

  /// No description provided for @haveAccount.
  ///
  /// In ar, this message translates to:
  /// **'لديك حساب؟'**
  String get haveAccount;

  /// No description provided for @signupTitle.
  ///
  /// In ar, this message translates to:
  /// **'إنشاء حساب جديد'**
  String get signupTitle;

  /// No description provided for @signupSubtitle.
  ///
  /// In ar, this message translates to:
  /// **'سجّل برقم هاتفك لتبدأ بإدارة مزرعتك.'**
  String get signupSubtitle;

  /// No description provided for @fullName.
  ///
  /// In ar, this message translates to:
  /// **'الاسم الكامل'**
  String get fullName;

  /// No description provided for @nameRequired.
  ///
  /// In ar, this message translates to:
  /// **'أدخل اسمك'**
  String get nameRequired;

  /// No description provided for @confirmPassword.
  ///
  /// In ar, this message translates to:
  /// **'تأكيد كلمة المرور'**
  String get confirmPassword;

  /// No description provided for @passwordsDontMatch.
  ///
  /// In ar, this message translates to:
  /// **'كلمتا المرور غير متطابقتين'**
  String get passwordsDontMatch;

  /// No description provided for @passwordRules.
  ///
  /// In ar, this message translates to:
  /// **'10 أحرف على الأقل، وفيها حرف كبير وحرف صغير ورقم'**
  String get passwordRules;

  /// No description provided for @weakPassword.
  ///
  /// In ar, this message translates to:
  /// **'كلمة المرور ضعيفة: 10 أحرف على الأقل، وفيها حرف كبير وصغير ورقم'**
  String get weakPassword;

  /// No description provided for @phoneExists.
  ///
  /// In ar, this message translates to:
  /// **'هذا الرقم مسجّل من قبل. سجّل الدخول بدلاً من ذلك.'**
  String get phoneExists;

  /// No description provided for @tooManySignups.
  ///
  /// In ar, this message translates to:
  /// **'محاولات كثيرة لإنشاء حسابات. حاول بعد ساعة.'**
  String get tooManySignups;

  /// No description provided for @forgotByPhone.
  ///
  /// In ar, this message translates to:
  /// **'استعادة كلمة المرور برسالة نصية غير متاحة بعد. تواصل مع مشرف النظام ليعيد تعيينها لك.'**
  String get forgotByPhone;

  /// No description provided for @skipLogin.
  ///
  /// In ar, this message translates to:
  /// **'تخطي تسجيل الدخول (للتجربة فقط)'**
  String get skipLogin;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['ar', 'en'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'ar':
      return AppLocalizationsAr();
    case 'en':
      return AppLocalizationsEn();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
