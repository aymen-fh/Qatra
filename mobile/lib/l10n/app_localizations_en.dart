// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appName => 'Qatra';

  @override
  String get tagline => 'Smart, secure irrigation';

  @override
  String get home => 'Home';

  @override
  String get farms => 'Farms';

  @override
  String get irrigation => 'Irrigation';

  @override
  String get alerts => 'Alerts';

  @override
  String get more => 'More';

  @override
  String get welcomeBack => 'Welcome back';

  @override
  String get loginSubtitle => 'Manage your farm intelligently and securely.';

  @override
  String get email => 'Email address';

  @override
  String get password => 'Password';

  @override
  String get signIn => 'Sign in';

  @override
  String get forgotPassword => 'Forgot password?';

  @override
  String get resetTitle => 'Reset your password';

  @override
  String get resetSubtitle => 'We will send a recovery link to your email.';

  @override
  String get sendLink => 'Send recovery link';

  @override
  String get linkSent => 'If the account exists, a recovery message was sent.';

  @override
  String get backToSignIn => 'Back to sign in';

  @override
  String get noSignup =>
      'Accounts are created by a system administrator. Contact them to get one.';

  @override
  String get invalidEmail => 'Enter a valid email address';

  @override
  String get passwordRequired => 'Password is required';

  @override
  String get mfaTitle => 'Verification code';

  @override
  String get mfaHint => 'Enter the 6-digit code from your authenticator app.';

  @override
  String get verify => 'Verify';

  @override
  String get secureNote => 'Data via secure Backend API';

  @override
  String get errInvalidCredentials => 'Incorrect phone number or password.';

  @override
  String get errLocked =>
      'Account temporarily locked after repeated attempts. Try again later.';

  @override
  String get errNetwork =>
      'Cannot reach the server. Check your connection and try again.';

  @override
  String get errGeneric => 'Something went wrong. Please try again.';

  @override
  String get errForbidden => 'You do not have permission for this action.';

  @override
  String get errNotFound => 'Item not found.';

  @override
  String get errConfirmation => 'Confirmation is required.';

  @override
  String get errMaxRuntime =>
      'Duration exceeds this irrigation line\'s maximum runtime.';

  @override
  String get errFlowUnknown =>
      'Flow rate is unknown for this irrigation line. Add emitter count and rate.';

  @override
  String get errAlreadyIrrigating =>
      'This irrigation line is already irrigating.';

  @override
  String get errTooSoon =>
      'You sent a command moments ago. Wait a little and retry.';

  @override
  String get errTooMany => 'Too many commands in the last hour.';

  @override
  String get errZoneOff =>
      'The irrigation line is switched off. Change its mode first.';

  @override
  String get errNotIrrigating => 'Nothing is irrigating to stop.';

  @override
  String get errInProgress => 'Irrigation is in progress. Stop it first.';

  @override
  String get errWeakPassword =>
      'Password does not meet the policy (at least 8 characters).';

  @override
  String get errSessionExpired => 'Session expired. Please sign in again.';

  @override
  String get retry => 'Retry';

  @override
  String get cancel => 'Cancel';

  @override
  String get confirm => 'Confirm';

  @override
  String get save => 'Save';

  @override
  String get delete => 'Delete';

  @override
  String get edit => 'Edit';

  @override
  String get add => 'Add';

  @override
  String get close => 'Close';

  @override
  String get done => 'Done';

  @override
  String get offlineBanner => 'You are offline. Showing the last saved data.';

  @override
  String get liveOn => 'Live';

  @override
  String get liveOff => 'Offline';

  @override
  String greeting(String name) {
    return 'Hello, $name';
  }

  @override
  String get farmOk => 'Your farm is operating normally.';

  @override
  String get currentFarm => 'Current farm';

  @override
  String get change => 'Change';

  @override
  String get soilMoisture => 'Soil moisture';

  @override
  String get temperature => 'Temperature';

  @override
  String get airHumidity => 'Air humidity';

  @override
  String updatedAgo(String when) {
    return 'Updated $when';
  }

  @override
  String get noDataYet => 'No readings yet';

  @override
  String get justNow => 'just now';

  @override
  String secondsAgo(int n) {
    return '${n}s ago';
  }

  @override
  String minutesAgo(int n) {
    return '$n min ago';
  }

  @override
  String hoursAgo(int n) {
    return '$n h ago';
  }

  @override
  String daysAgo(int n) {
    return '$n d ago';
  }

  @override
  String get aiRecommendation => 'AI irrigation recommendation';

  @override
  String get decisionNoNeed => 'No irrigation needed';

  @override
  String decisionWithin(String hours) {
    return 'Irrigation needed within $hours h';
  }

  @override
  String get decisionImmediate => 'Irrigate now';

  @override
  String get decisionUnknown => 'Waiting for analysis';

  @override
  String get recommendedAt => 'Suggested irrigation time';

  @override
  String get recommendedWater => 'Suggested water';

  @override
  String get recommendedDuration => 'Suggested duration';

  @override
  String get confidence => 'AI confidence';

  @override
  String get whyThis => 'Why this recommendation?';

  @override
  String get sourceModel => 'Recommendation from the AI model';

  @override
  String get sourceRules => 'Recommendation from agronomy rules (FAO-24)';

  @override
  String liters(String n) {
    return '$n L';
  }

  @override
  String minutesShort(String n) {
    return '$n min';
  }

  @override
  String percent(String n) {
    return '$n%';
  }

  @override
  String get startIrrigation => 'Start irrigation';

  @override
  String get stopIrrigation => 'Stop irrigation';

  @override
  String get irrigationInProgress => 'Irrigation in progress';

  @override
  String get irrigating => 'Irrigating';

  @override
  String get notIrrigating => 'Not irrigating';

  @override
  String get irrigationQueued => 'Waiting for the edge gateway…';

  @override
  String get confirmIrrigationTitle => 'Start irrigation?';

  @override
  String get confirmIrrigationText =>
      'An authorised command will be sent through the secure backend to the farm gateway.';

  @override
  String get duration => 'Duration';

  @override
  String get volume => 'Volume';

  @override
  String get byDuration => 'By duration';

  @override
  String get byVolume => 'By volume';

  @override
  String get minutesUnit => 'minutes';

  @override
  String get litersUnit => 'liters';

  @override
  String get commandSent => 'Irrigation command sent';

  @override
  String get stopSent => 'Stop command sent';

  @override
  String get irrigationDone => 'Irrigation completed';

  @override
  String get irrigationFailed => 'Irrigation failed';

  @override
  String get irrigationAborted => 'Irrigation stopped';

  @override
  String get manualControl => 'Manual control is enabled for your account';

  @override
  String get zones => 'Irrigation lines';

  @override
  String get zone => 'Irrigation line';

  @override
  String get zoneDetails => 'Line details';

  @override
  String get addZone => 'Add irrigation line';

  @override
  String get editZone => 'Edit irrigation line';

  @override
  String get noZones =>
      'No irrigation lines yet. Add the first irrigation line of your farm.';

  @override
  String get addFarm => 'Add farm';

  @override
  String get editFarm => 'Edit farm';

  @override
  String get farmDetails => 'Farm details';

  @override
  String get noFarms => 'No farms yet.';

  @override
  String get setCurrent => 'Set as current';

  @override
  String get currentBadge => 'Current';

  @override
  String get farmName => 'Farm name';

  @override
  String get location => 'Location';

  @override
  String get areaM2 => 'Area (m²)';

  @override
  String get defaultSoil => 'Default soil type';

  @override
  String get zoneName => 'Irrigation line name';

  @override
  String get crop => 'Crop';

  @override
  String get plantingDate => 'Planting date';

  @override
  String get soilType => 'Soil type';

  @override
  String get irrigationMethod => 'Irrigation method';

  @override
  String get methodDrip => 'Drip';

  @override
  String get methodSprinkler => 'Sprinkler';

  @override
  String get methodSurface => 'Surface';

  @override
  String get emittersCount => 'Number of emitters';

  @override
  String get emitterLph => 'Emitter rate (L/h)';

  @override
  String get soilFine => 'Heavy (clay) — holds water longest';

  @override
  String get soilMedium => 'Medium (loam) — most common';

  @override
  String get soilCoarse => 'Light (sandy) — dries fast';

  @override
  String get chooseCrop => 'Choose a crop';

  @override
  String get searchCrop => 'Search crops';

  @override
  String get required => 'This field is required';

  @override
  String get invalidNumber => 'Enter a valid number greater than zero';

  @override
  String get deleteFarmTitle => 'Delete this farm?';

  @override
  String get deleteFarmText =>
      'The farm and its irrigation lines will be removed from your account.';

  @override
  String get deleteZoneTitle => 'Delete this irrigation line?';

  @override
  String get deleteZoneText =>
      'The irrigation line will be removed from your farm.';

  @override
  String get modeAuto => 'Automatic';

  @override
  String get modeManual => 'Manual';

  @override
  String get modeOff => 'Off';

  @override
  String get irrigationMode => 'Irrigation mode';

  @override
  String get modeAutoHelp => 'AI decides when and how much to irrigate.';

  @override
  String get modeManualHelp => 'No automatic irrigation; you are in control.';

  @override
  String get modeOffHelp => 'The irrigation line is fully disabled.';

  @override
  String get liveReadings => 'Live readings';

  @override
  String get history => 'History';

  @override
  String get range24h => '24 h';

  @override
  String get range7d => '7 days';

  @override
  String get range30d => '30 days';

  @override
  String get forecast => 'Moisture forecast';

  @override
  String get now => 'Now';

  @override
  String inHours(int n) {
    return 'In $n h';
  }

  @override
  String criticalLevel(String n) {
    return 'Critical level $n';
  }

  @override
  String get irrigationHistory => 'Irrigation history';

  @override
  String get noHistory => 'No irrigation recorded yet.';

  @override
  String get triggerAi => 'AI recommendation';

  @override
  String get triggerSchedule => 'Scheduled';

  @override
  String get triggerThreshold => 'Moisture threshold';

  @override
  String get triggerManual => 'Manual';

  @override
  String get triggerEmergency => 'Emergency stop';

  @override
  String get statusQueued => 'Queued';

  @override
  String get statusRunning => 'Running';

  @override
  String get statusCompleted => 'Completed';

  @override
  String get statusAborted => 'Stopped';

  @override
  String get statusFailed => 'Failed';

  @override
  String moistureBeforeAfter(String before, String after) {
    return 'Moisture $before → $after';
  }

  @override
  String get waterUsage => 'Water usage';

  @override
  String get periodDay => 'Day';

  @override
  String get periodWeek => 'Week';

  @override
  String get periodMonth => 'Month';

  @override
  String get totalWater => 'Total water';

  @override
  String get savedWater => 'Saved';

  @override
  String get savedHint =>
      'Compared to a fixed daily schedule that replaces crop water use.';

  @override
  String get byZone => 'By irrigation line';

  @override
  String get irrigationEvents => 'Irrigation events';

  @override
  String get noUsage => 'No usage recorded in this period.';

  @override
  String get notifications => 'Notifications';

  @override
  String get alertCenter => 'Alert center';

  @override
  String get markAllRead => 'Mark all read';

  @override
  String get allRead => 'All read';

  @override
  String get filterAll => 'All';

  @override
  String get filterAgri => 'Agriculture';

  @override
  String get filterSystem => 'System';

  @override
  String get filterSecurity => 'Security';

  @override
  String get noAlerts => 'No alerts';

  @override
  String get noAlertsText => 'There are no alerts in this category right now.';

  @override
  String get accountAndSettings => 'Account & settings';

  @override
  String get profile => 'Profile';

  @override
  String get language => 'Language';

  @override
  String get darkMode => 'Dark mode';

  @override
  String get appearance => 'Appearance';

  @override
  String get security => 'Security';

  @override
  String get changePassword => 'Change password';

  @override
  String get currentPassword => 'Current password';

  @override
  String get newPassword => 'New password';

  @override
  String get passwordChanged =>
      'Password changed. Other devices will need to sign in again.';

  @override
  String get activeSessions => 'Active sessions';

  @override
  String get thisDevice => 'This device';

  @override
  String get revoke => 'Revoke';

  @override
  String get logout => 'Log out';

  @override
  String get logoutAll => 'Log out of all devices';

  @override
  String get logoutConfirm => 'Do you want to log out?';

  @override
  String get about => 'About';

  @override
  String version(String v) {
    return 'Version $v';
  }

  @override
  String get sessionsHint => 'End any session you do not recognise.';

  @override
  String get cropFieldNote =>
      'Crop data from FAO Irrigation & Drainage Paper 24.';

  @override
  String get valveOpen => 'Valve open';

  @override
  String get valveClosed => 'Valve closed';

  @override
  String get valveFault => 'Valve fault';

  @override
  String get sensorOffline => 'Sensor is not reporting';

  @override
  String get lastIrrigation => 'Last irrigation';

  @override
  String get nextIrrigation => 'Next irrigation';

  @override
  String get helpDidntUnderstand => 'Didn\'t understand? Explain';

  @override
  String get helpTitle => 'Notification explained';

  @override
  String get helpWhatHappened => 'What happened?';

  @override
  String get helpWhatToDo => 'What should I do?';

  @override
  String get helpUnderstood => 'Got it, thanks';

  @override
  String get helpStillNot => 'I still don\'t understand';

  @override
  String get helpAskTitle => 'Ask in your own words';

  @override
  String get helpAskHint => 'Type your question...';

  @override
  String get helpAskSend => 'Ask';

  @override
  String get helpQuick1 => 'Is it dangerous?';

  @override
  String get helpQuick2 => 'What should I do?';

  @override
  String get helpQuick3 => 'What does it mean?';

  @override
  String get helpAnswer => 'Answer';

  @override
  String get helpAiNote => 'Answer from the smart assistant';

  @override
  String get helpNoAnswer =>
      'I could not answer that with confidence. Please contact the admin.';

  @override
  String get helpContactAdmin => 'Contact the admin';

  @override
  String get helpAdminNotified =>
      'The admin has been notified and will contact you soon.';

  @override
  String get helpFailed => 'Could not load the explanation, please try again.';

  @override
  String get irrigationOnlyHere =>
      'All irrigation control is on this page only';

  @override
  String get modeHelpShort =>
      'How does irrigation work in this irrigation line?';

  @override
  String get helpContactHint =>
      'No problem. The admin is the best person to help you now: tap the button and they will contact you.';

  @override
  String get flowTitle => 'Flow diagram';

  @override
  String get flowHint =>
      'Tap valve numbers to control them; you can pick more than one';

  @override
  String get addPathCrop => 'Add irrigation path & crop';

  @override
  String valveNumber(int n) {
    return 'Valve $n';
  }

  @override
  String get flowNoCrop => 'No crop';

  @override
  String get flowDetails => 'Line details';

  @override
  String get flowRunning => 'Irrigating now';

  @override
  String get flowClosed => 'Valve closed';

  @override
  String get seasonChecking => 'Checking planting season…';

  @override
  String get seasonWarnTitle => 'Not a good time to plant';

  @override
  String get plantAnyway => 'Plant anyway';

  @override
  String get chooseOtherDate => 'Change date';

  @override
  String get plantingDateToday => 'Planting date (default today)';

  @override
  String get cropNotEnabled => 'Not enabled yet — the admin turns it on';

  @override
  String get waterTank => 'Water tank';

  @override
  String get tankOk => 'Level is good';

  @override
  String get tankLow => 'Level is low';

  @override
  String get tankEmpty => 'Tank almost empty';

  @override
  String get tankStale => 'No recent sensor reading';

  @override
  String get tankUnknown => 'No reading yet';

  @override
  String get tankSensorNote =>
      'From the water-level sensor, updates automatically';

  @override
  String valvesSelected(int n) {
    return '$n valves selected';
  }

  @override
  String get startSelected => 'Start irrigation for selected';

  @override
  String get stopRunning => 'Stop running';

  @override
  String get multiIrrigationTitle => 'Irrigate several valves together';

  @override
  String get sharedPumpNote =>
      'There is one pump, so its flow is shared between the open valves; each irrigation line may get less water than usual.';

  @override
  String multiSent(int n) {
    return 'Irrigation sent for $n valves';
  }

  @override
  String multiPartial(int n, String why) {
    return '$n valve(s) could not start: $why';
  }

  @override
  String get phoneNumber => 'Phone number';

  @override
  String get phoneHint => 'e.g. 0912345678';

  @override
  String get invalidPhone => 'Enter a valid phone number (e.g. 0912345678)';

  @override
  String get noAccount => 'No account?';

  @override
  String get createAccount => 'Create account';

  @override
  String get haveAccount => 'Already have an account?';

  @override
  String get signupTitle => 'Create a new account';

  @override
  String get signupSubtitle =>
      'Sign up with your phone number to start managing your farm.';

  @override
  String get fullName => 'Full name';

  @override
  String get nameRequired => 'Enter your name';

  @override
  String get confirmPassword => 'Confirm password';

  @override
  String get passwordsDontMatch => 'Passwords do not match';

  @override
  String get passwordRules =>
      'At least 10 characters, with an uppercase letter, a lowercase letter and a digit';

  @override
  String get weakPassword =>
      'Weak password: at least 10 characters, with upper and lower case letters and a digit';

  @override
  String get phoneExists =>
      'This number is already registered. Sign in instead.';

  @override
  String get tooManySignups => 'Too many sign-ups. Try again in an hour.';

  @override
  String get forgotByPhone =>
      'Password recovery by SMS is not available yet. Contact the system administrator to reset it for you.';

  @override
  String get skipLogin => 'Skip sign-in (testing only)';
}
