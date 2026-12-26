/** Lumi Appointment Availability — spreadsheet-bound Apps Script.
 * Existing Form response rows are never rewritten or deleted. New website
 * bookings are appended to the existing response tab using its header row.
 */
const CFG = {
  spreadsheetId: PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID'),
  responseSheetName: 'Form responses 1',
  controlsSheetName: 'Lumi Booking Controls',
  usersSheetName: 'Lumi Admin Users',
  activitySheetName: 'Lumi Admin Activity',
  settingsSheetName: 'Lumi Admin Settings',
  appointmentsSheetName: 'Lumi Appointment Overrides',
  timezone: 'Asia/Kolkata',
  openMinute: 11 * 60 + 30,
  lastStartMinute: 19 * 60 + 15,
  interval: 15,
  closedWeekday: 0 // Sunday
};

// Only this Google account can use the admin interface.
const AUTHORIZED_EMAIL = 'lumiskinandhairclinic@gmail.com';

// Map these canonical keys to actual row-1 response headers during setup.
const HEADER_ALIASES = {
  Timestamp: ['Timestamp'], FullName: ['Full Name'], Mobile: ['Mobile number', 'Mobile Number'],
  Age: ['Age'], Email: ['Email Address', 'Email'], Sex: ['Sex'], Treatment: ['Treatment'],
  AppointmentDate: ['Date of appointment', 'Appointment Date'], AppointmentTime: ['Time of appointment', 'Appointment Time'],
  Message: ['Message']
};

function doGet(e) {
  const action = (e.parameter && e.parameter.action) || '';
  // The page may be public, but admin data and actions require a valid
  // server-side username/password session on every call.
  if (action === 'admin') return HtmlService.createHtmlOutputFromFile('Admin').setTitle('Lumi booking admin').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  if (action === 'appointment') return HtmlService.createHtmlOutputFromFile('Appointment').setTitle('Book an Appointment | Dr. Shifa’s Lumi Skin & Hair Clinic').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  if (action === 'availabilityProbe') {
    const probeDate = String((e && e.parameter && e.parameter.date) || '');
    let probe;
    try {
      const slots = getAvailability_(probeDate, true);
      probe = { ok: true, date: probeDate, count: slots.length, slots: slots };
    } catch (err) {
      probe = { ok: false, date: probeDate, error: String(err && err.message || err) };
    }
    const safe = JSON.stringify(probe).replace(/</g, '\\u003c');
    const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lumi Availability Probe</title>' +
      '<body style="font:16px Arial,sans-serif;padding:20px;line-height:1.5"><h2>Lumi availability server test</h2><pre style="white-space:pre-wrap;overflow-wrap:anywhere">' + safe + '</pre></body>';
    return HtmlService.createHtmlOutput(html).setTitle('Lumi availability server test');
  }
  const callback = String((e && e.parameter && e.parameter.callback) || '');
  let payload;
  try {
    if (action === 'availabilityDebug') {
      payload = availabilityDiagnostics_((e && e.parameter && e.parameter.date) || '');
    } else {
      payload = action === 'availability'
        ? { ok: true, slots: getAvailability_((e && e.parameter && e.parameter.date) || '', true) }
        : { ok: true, service: 'Lumi Appointment Availability' };
    }
  } catch (err) {
    // Always return a valid JSON/JSONP response so the booking page can show
    // a real service error instead of mistaking it for an empty schedule.
    console.error('Availability request failed: ' + String(err && err.stack || err));
    payload = { ok: false, error: 'Availability service is temporarily unavailable. Please call 9606694478.' };
  }
  const json = JSON.stringify(payload);
  if (String((e && e.parameter && e.parameter.transport) || '') === 'iframe') {
    const message = JSON.stringify({ lumiAvailability: payload }).replace(/</g, '\\u003c');
    return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><script>window.top.postMessage(' + message + ', "*");</script>')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
  if (callback && /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const data = (e && e.parameter) || {};
  const requestId = String(data.requestId || '');
  let result;
  let channel = 'lumiBooking';
  try {
    if (data.action === 'availability') {
      channel = 'lumiAvailability';
      const date = String(data.date || '');
      result = { ok: true, slots: getAvailability_(date, true) };
    } else if (data.action === 'book') {
      result = book_(data);
    } else if (data.action === 'adminRpc') {
      channel = 'lumiAdmin';
      const payload = JSON.parse(String(data.payload || '{}'));
      if (payload.operation === 'login') result = authorizeUi();
      else if (payload.operation === 'logout') result = logoutUi(payload.token);
      else result = adminUi(payload.token, payload.action, payload.args || {});
    } else {
      result = { ok: false, error: 'Unknown request.' };
    }
  } catch (err) {
    result = { ok: false, error: String(err.message || 'Request failed.') };
  }
  if (/^[a-f0-9]{32}$/i.test(requestId)) result.requestId = requestId;
  const message = JSON.stringify({ [channel]: result }).replace(/</g, '\\u003c');
  return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><script>window.top.postMessage(' + message + ', "*");</script>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}


/**
 * Safe, read-only diagnostics for availability configuration.
 * Does not expose patient names, phone numbers, emails, or appointment rows.
 */
function availabilityDiagnostics_(date) {
  const result = { ok: true, date: date, validDate: validDate_(date) };
  try {
    if (!result.validDate) return result;
    const settings = getSettings_();
    const weekday = weekday_(date);
    const schedule = getDaySchedule_(date, settings);
    const controls = controls_();
    const sheet = responseSheet_();
    const map = headerMap_(sheet, false);
    const rows = sheet.getLastRow() > 1
      ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
      : [];
    let bookedCount = 0;
    rows.forEach(row => {
      if (cellDate_(row[map.AppointmentDate]) === date && cellTime_(row[map.AppointmentTime])) bookedCount++;
    });
    const generated = [];
    if (!schedule.closed) {
      for (let minute = schedule.openMinute; minute <= schedule.lastStartMinute; minute += CFG.interval) generated.push(formatTime_(minute));
    }
    const blockedSlotCount = controls.blockedSlots.filter(x => x.date === date).length;
    const unblockedSlotCount = controls.availableSlots.filter(x => x.date === date).length;
    const finalSlots = getAvailability_(date, true);
    result.weekday = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][weekday];
    result.schedule = { closed: !!schedule.closed, openMinute: schedule.openMinute, lastStartMinute: schedule.lastStartMinute };
    result.dateBlocked = controls.blockedDates.has(date);
    result.generatedWeeklySlots = generated.length;
    result.bookedEntriesForDate = bookedCount;
    result.blockedSlotsForDate = blockedSlotCount;
    result.explicitlyUnblockedSlotsForDate = unblockedSlotCount;
    result.finalAvailableSlots = finalSlots.length;
  } catch (err) {
    result.ok = false;
    result.error = String(err && err.message || err);
  }
  return result;
}

function getAvailability_(date, forceFresh) {
  if (!validDate_(date)) return [];
  const cache = CacheService.getScriptCache();
  const availabilityKey = 'lumi-availability-' + date;
  if (!forceFresh) {
    const cached = cache.get(availabilityKey);
    if (cached) {
      try { return JSON.parse(cached); } catch (e) { cache.remove(availabilityKey); }
    }
  }

  const schedule = getSettings_();
  const today = Utilities.formatDate(new Date(), CFG.timezone, 'yyyy-MM-dd');
  if (date < today) return [];

  const controls = controls_();
  // Full-date block wins over every other setting. Explicit full-date unblock
  // restores the standard clinic hours, even on a weekday normally closed or
  // configured with different weekly hours.
  if (controls.blockedDates.has(date)) return [];
  const daySchedule = controls.availableDates.has(date)
    ? { closed: false, openMinute: CFG.openMinute, lastStartMinute: CFG.lastStartMinute }
    : getDaySchedule_(date, schedule);

  const sheet = responseSheet_();
  const map = headerMap_(sheet, false);
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues() : [];
  const booked = new Set();
  const cancelled = cancelledAppointments_();

  for (let r = 0; r < rows.length; r++) {
    const d = cellDate_(rows[r][map.AppointmentDate]);
    if (d !== date) continue;
    const t = cellTime_(rows[r][map.AppointmentTime]);
    const mobile = String(rows[r][map.Mobile] || '').trim();
    if (t && !cancelled.has(appointmentKey_(d, t, mobile))) booked.add(t);
  }

  controls.blockedSlots.forEach(x => {
    if (x.date === date) booked.add(x.time);
  });

  const now = new Date();
  const currentMinute = Number(Utilities.formatDate(now, CFG.timezone, 'H')) * 60 +
    Number(Utilities.formatDate(now, CFG.timezone, 'm'));
  const available = new Set();
  if (!daySchedule.closed) {
    for (let m = daySchedule.openMinute; m <= daySchedule.lastStartMinute; m += CFG.interval) {
      if (!(date === today && m <= currentMinute)) available.add(formatTime_(m));
    }
  }
  // An explicit slot-unblock is an override: it can reopen a slot even when
  // the weekly schedule would normally exclude that time or weekday.
  (controls.availableSlots || []).forEach(x => {
    if (x.date === date) {
      const minute = scheduleMinute_(x.time);
      if (minute != null && !(date === today && minute <= currentMinute)) available.add(x.time);
    }
  });

  const slots = Array.from(available).filter(time => !booked.has(time));
  slots.sort((a, b) => scheduleMinute_(a) - scheduleMinute_(b));
  if (!forceFresh) cache.put(availabilityKey, JSON.stringify(slots), 10);
  return slots;
}

function getDaySchedule_(date, schedule) {
  const day = weekday_(date);
  const weekly = schedule.weeklySchedule;
  if (weekly && weekly[day]) return weekly[day];
  return { closed: day === schedule.closedWeekday, openMinute: schedule.openMinute, lastStartMinute: schedule.lastStartMinute };
}


function book_(d) {
  const date = String(d.appointmentDate || '');
  const time = normalizeTime_(d.appointmentTime);
  const contactMessage =
    'Appointments are unavailable. Please contact LUMI Skin & Hair Clinic at 9606694478 to check availability and confirm your appointment.';

  if (
    !clean_(d.fullName, 120) ||
    !clean_(d.mobile, 30) ||
    !/^\d{1,3}$/.test(clean_(d.age, 3)) ||
    !clean_(d.sex, 40)
  ) {
    throw new Error('Please complete the required name, mobile, age and sex fields.');
  }

  if (!validDate_(date) || !time || !getAvailability_(date, true).includes(time)) {
    throw new Error(contactMessage);
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let booking;
  try {
    // Recheck availability to prevent double bookings.
    if (!getAvailability_(date, true).includes(time)) throw new Error(contactMessage);

    const sheet = responseSheet_();
    const map = headerMap_(sheet, true);
    const row = new Array(sheet.getLastColumn()).fill('');
    booking = {
      fullName: clean_(d.fullName, 120).toUpperCase(),
      mobile: clean_(d.mobile, 30),
      age: clean_(d.age, 3),
      email: clean_(d.email, 200),
      sex: clean_(d.sex, 40),
      treatment: clean_(d.treatment, 100),
      date: date,
      time: time,
      message: clean_(d.message, 2000)
    };
    const values = {
      Timestamp: new Date(),
      FullName: booking.fullName,
      Mobile: booking.mobile,
      Age: booking.age,
      Email: booking.email,
      Sex: booking.sex,
      Treatment: booking.treatment,
      AppointmentDate: date,
      AppointmentTime: formatTimeForSheet_(time),
      Message: booking.message
    };

    Object.keys(values).forEach(k => {
      if (map[k] != null) row[map[k]] = values[k];
    });
    sheet.appendRow(row);
    // Force the newly written appointment time cell to remain 12-hour AM/PM text.
    const savedTimeCell = sheet.getRange(sheet.getLastRow(), map.AppointmentTime + 1);
    savedTimeCell.setNumberFormat('@');
    savedTimeCell.setValue(formatTimeForSheet_(time));
    invalidateAvailabilityCache_(date);
  } finally {
    lock.releaseLock();
  }

  // Notifications are deliberately sent after the booking is saved and the
  // lock is released. Email errors must never turn a successful booking into
  // a failed booking or invite the patient to submit it again.
  sendBookingNotifications_(booking);
  return { ok: true };
}

function sendBookingNotifications_(booking) {
  const clinicEmail = 'lumiskinandhairclinic@gmail.com';
  const watcherEmail = 'shifa.maithutty@gmail.com';
  const patientEmail = String(booking.email || '').trim();
  const subject = 'New Lumi appointment booking — ' + booking.fullName;
  const details =
    'Patient: ' + booking.fullName + '\n' +
    'Mobile: ' + booking.mobile + '\n' +
    'Appointment date: ' + booking.date + '\n' +
    'Appointment time: ' + booking.time + '\n' +
    'Treatment: ' + (booking.treatment || 'Not specified') + '\n' +
    'Age: ' + booking.age + '\n' +
    'Sex: ' + booking.sex + '\n' +
    'Patient message: ' + (booking.message || 'None') + '\n\n' +
    'Lumi Skin & Hair Clinic\nContact: 9606694478';

  try {
    MailApp.sendEmail({
      to: clinicEmail,
      subject: subject,
      body: 'A new appointment has been booked through the Lumi website.\n\n' + details
    });
  } catch (err) {
    console.error('Clinic booking notification failed: ' + String(err));
  }

  // Send a separate watcher notification for every successful appointment.
  // This is independent of the optional patient confirmation email.
  if (watcherEmail && watcherEmail.toLowerCase() !== clinicEmail.toLowerCase()) {
    try {
      MailApp.sendEmail({
        to: watcherEmail,
        subject: subject,
        body: 'Appointment booking notification for Lumi.\n\n' + details
      });
    } catch (err) {
      console.error('Watcher booking notification failed: ' + String(err));
    }
  }

  // Email is optional on the booking form. Send patient confirmation only
  // when a syntactically valid address has been provided.
  if (patientEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patientEmail)) {
    try {
      MailApp.sendEmail({
        to: patientEmail,
        subject: 'Appointment request received — Dr. Shifa’s Lumi Skin & Hair Clinic',
        body:
          'Dear ' + booking.fullName + ',\n\n' +
          'Your appointment request has been received through the Lumi website. ' +
          'Our team at Dr. Shifa’s Lumi Skin & Hair Clinic will contact you to confirm the appointment.\n\n' +
          'Appointment date: ' + booking.date + '\n' +
          'Appointment time: ' + booking.time + '\n' +
          'Treatment: ' + (booking.treatment || 'Not specified') + '\n\n' +
          'For assistance, please call 9606694478.\n\n' +
          'Thank you,\nDr. Shifa’s Lumi Skin & Hair Clinic'
      });
    } catch (err) {
      console.error('Patient booking confirmation failed: ' + String(err));
    }
  }
}

// Credentials are salted and iteratively hashed. Session tokens live server-side
// and expire 15 minutes after the most recent authenticated request.
const SESSION_TTL_SECONDS = 900;
const PASSWORD_HASH_ROUNDS = 12000;
const ROLE_PERMISSIONS = {
  Owner: ['appointments', 'manageAppointments', 'availability', 'settings', 'activity'],
  Clinic: ['appointments', 'manageAppointments', 'availability', 'activity'],
  Staff: ['appointments', 'availability']
};

// Set INITIAL_OWNER_USERNAME and INITIAL_OWNER_PASSWORD in Script Properties,
// then run this once from the Apps Script editor. Credentials are removed on success.
function initializeOwnerAccount_() {
  const props = PropertiesService.getScriptProperties();
  const username = props.getProperty('INITIAL_OWNER_USERNAME');
  const password = props.getProperty('INITIAL_OWNER_PASSWORD');
  if (!username || !password) throw new Error('Set INITIAL_OWNER_USERNAME and INITIAL_OWNER_PASSWORD in Script Properties first.');
  const users = usersSheet_();
  if (users.getLastRow() > 1) throw new Error('Admin accounts already exist.');
  createUser_(username, password, 'Owner', 'system');
  props.deleteProperty('INITIAL_OWNER_USERNAME');
  props.deleteProperty('INITIAL_OWNER_PASSWORD');
  return 'Owner account created. Sign in using the new credentials.';
}

// Recovery path for a locked-out Owner. Set OWNER_RESET_USERNAME and
// OWNER_RESET_PASSWORD in Script Properties, run manually, then credentials clear.
function resetOwnerPassword() {
  const props = PropertiesService.getScriptProperties();
  const username = normalizeUsername_(props.getProperty('OWNER_RESET_USERNAME'));
  const password = props.getProperty('OWNER_RESET_PASSWORD');
  if (!username || !password || password.length < 12 || password.length > 128) {
    throw new Error('Set OWNER_RESET_USERNAME and a 12–128 character OWNER_RESET_PASSWORD in Script Properties.');
  }
  const user = findUser_(username);
  if (!user || user.role !== 'Owner') throw new Error('That Owner account was not found.');
  const salt = newSalt_();
  usersSheet_().getRange(user.row, 5, 1, 2).setValues([[salt, passwordHash_(password, salt)]]);
  usersSheet_().getRange(user.row, 8).setValue(new Date());
  audit_(username, 'OWNER_PASSWORD_RESET', 'Owner password reset from Apps Script editor');
  props.deleteProperty('OWNER_RESET_USERNAME');
  props.deleteProperty('OWNER_RESET_PASSWORD');
  return 'Owner password reset. Sign in using the new password.';
}

function currentGoogleEmail_() {
  return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
}

function assertAuthorizedGoogleUser_() {
  const email = currentGoogleEmail_();
  if (!email) {
    throw new Error('Google account email is unavailable. Deploy the web app to execute as the user accessing it, then authorize it with the approved Google account.');
  }
  if (email !== AUTHORIZED_EMAIL) {
    throw new Error('Access denied. Sign in with ' + AUTHORIZED_EMAIL + '.');
  }
  return email;
}

function authorizeUi() {
  const email = assertAuthorizedGoogleUser_();
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty(
    sessionKey_(token),
    JSON.stringify({ username: email, role: 'Owner', lastActivity: Date.now() })
  );
  audit_(email, 'GOOGLE_LOGIN', 'Authorized Google account signed in');
  return { token, username: email, role: 'Owner', permissions: ROLE_PERMISSIONS.Owner };
}

function logoutUi(token) {
  const user = sessionUser_(token, false);
  if (user) audit_(user.username, 'LOGOUT', 'Signed out');
  PropertiesService.getScriptProperties().deleteProperty(sessionKey_(token));
  return { ok: true };
}

function adminUi(token, action, args) {
  const user = sessionUser_(token, true);
  args = args || {};
  if (action === 'list' || action === 'touch') return action === 'list' ? listAdminData_(user) : { ok: true };
  if (action === 'appointments') { requirePermission_(user, 'appointments'); return listAppointments_(); }
  if (action === 'updateAppointmentFollowUp') { requirePermission_(user, 'manageAppointments'); updateAppointmentFollowUp_(args, user.username); return { ok: true }; }
  if (action === 'cancelAppointment') { requirePermission_(user, 'manageAppointments'); cancelAppointment_(args, user.username); return { ok: true }; }
  if (action === 'activity') { requirePermission_(user, 'activity'); return listActivity_(); }
  if (action === 'compactControls') {
    requirePermission_(user, 'availability');
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const result = compactControlHistory_(controlsSheet_());
      invalidateAvailabilityCache_();
      const removed = result.before - result.after;
      audit_(user.username, 'COMPACT_CONTROL_HISTORY', result.before + ' rows reduced to ' + result.after + ' (' + removed + ' removed)');
      return { ok: true, before: result.before, after: result.after, removed: removed };
    } finally { lock.releaseLock(); }
  }
  if (action === 'clearControls') {
    requirePermission_(user, 'availability');
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sheet = controlsSheet_();
      const before = Math.max(0, sheet.getLastRow() - 1);
      if (before > 0) sheet.getRange(2, 1, before, Math.max(1, sheet.getLastColumn())).clearContent();
      invalidateAvailabilityCache_();
      audit_(user.username, 'CLEAR_ALL_BOOKING_CONTROLS', before + ' control rows cleared; header retained');
      return { ok: true, cleared: before };
    } finally { lock.releaseLock(); }
  }
  if (action === 'blockRange' || action === 'unblockRange') {
    requirePermission_(user, 'availability');
    const date = String(args.date || '');
    const start = scheduleMinute_(args.startTime), end = scheduleMinute_(args.endTime);
    const schedule = getSettings_();
    if (!validDate_(date)) throw new Error('Enter a valid date.');
    // Range actions operate across the full clinic day, independent of the
    // weekly opening hours and independent of each slot's previous state.
    if (start == null || start < schedule.openMinute || start > schedule.lastStartMinute || (start - schedule.openMinute) % CFG.interval) throw new Error('Choose a start time between the clinic-wide range of 11:30 AM and 7:15 PM in 15-minute steps.');
    if (end == null || end < start || end > schedule.lastStartMinute || (end - schedule.openMinute) % CFG.interval) throw new Error('Choose an end time at or after the start, no later than 7:15 PM, in 15-minute steps.');
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const blocking = action === 'blockRange';
      let changedCount = 0;
      // End time is inclusive: 11:30 AM–7:15 PM affects the 7:15 PM slot too.
      for (let minute = start; minute <= end; minute += CFG.interval) {
        if (editControl_(controlsSheet_(), blocking ? 'blockSlot' : 'unblockSlot', date, formatTime_(minute), user.username)) changedCount++;
      }
      if (changedCount) {
        compactControlHistory_(controlsSheet_());
        invalidateAvailabilityCache_(date);
        audit_(user.username, action.toUpperCase(), date + ' ' + formatTime_(start) + '–' + formatTime_(end) + ' (' + changedCount + ' slots)');
      }
      return { ok: true, changed: changedCount > 0, changedCount: changedCount };
    } finally { lock.releaseLock(); }
  }
  if (action === 'blockDate' || action === 'unblockDate' || action === 'blockSlot' || action === 'unblockSlot') {
    requirePermission_(user, 'availability');
    const date = String(args.date || '');
    if (!validDate_(date)) throw new Error('Enter a valid date.');
    const time = (action === 'blockSlot' || action === 'unblockSlot') ? normalizeTime_(args.time || '') : '';
    if ((action === 'blockSlot' || action === 'unblockSlot') && !time) throw new Error('Choose a valid 15-minute time between 11:30 AM and 7:15 PM.');
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = controlsSheet_();
      const changed = editControl_(sheet, action, date, time, user.username);
      if (changed) {
        compactControlHistory_(sheet);
        invalidateAvailabilityCache_(date);
        audit_(user.username, action.toUpperCase(), (action.toLowerCase().includes('date') ? 'Date ' + date : 'Slot ' + date + ' ' + time));
      }
      return { ok: true, changed: changed };
    } finally {
      lock.releaseLock();
    }
  }
  if (action === 'createUser' || action === 'updateUser' || action === 'deleteUser') {
    requirePermission_(user, 'users');
    manageUser_(user, action, args);
    return { ok: true, users: listUsers_() };
  }
  if (action === 'saveSettings') {
    requirePermission_(user, 'settings');
    saveSettings_(args, user.username);
    return { ok: true, settings: getSettings_() };
  }
  if (action === 'saveWeeklySchedule') {
    requirePermission_(user, 'settings');
    saveWeeklySchedule_(args.weeklySchedule, user.username);
    return { ok: true, settings: getSettings_() };
  }
  throw new Error('Unknown admin action.');
}

function sessionUser_(token, required) {
  token = String(token || '');
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    if (required) throw new Error('Please sign in again.');
    return null;
  }

  let email;
  try { email = assertAuthorizedGoogleUser_(); }
  catch (e) { if (required) throw e; return null; }

  const props = PropertiesService.getScriptProperties();
  const key = sessionKey_(token);
  const raw = props.getProperty(key);
  if (!raw) {
    if (required) throw new Error('Session expired. Please sign in again.');
    return null;
  }

  let session;
  try { session = JSON.parse(raw); }
  catch (e) {
    props.deleteProperty(key);
    if (required) throw new Error('Invalid session. Please sign in again.');
    return null;
  }

  if (session.username !== email || session.role !== 'Owner' ||
      !session.lastActivity || Date.now() - Number(session.lastActivity) > SESSION_TTL_SECONDS * 1000) {
    props.deleteProperty(key);
    if (required) throw new Error('Session expired. Please sign in again.');
    return null;
  }

  session.lastActivity = Date.now();
  props.setProperty(key, JSON.stringify(session));
  return { username: email, role: 'Owner' };
}
function requirePermission_(user, permission) { if (!ROLE_PERMISSIONS[user.role] || !ROLE_PERMISSIONS[user.role].includes(permission)) throw new Error('Your account does not have permission for this action.'); }
function listAdminData_(user) {
  const data = { ok: true, dates: Array.from(controls_().blockedDates), slots: controls_().blockedSlots, role: user.role, username: user.username, permissions: ROLE_PERMISSIONS[user.role], schedule: getSettings_() };
  if (ROLE_PERMISSIONS[user.role].includes('users')) data.users = listUsers_();
  if (ROLE_PERMISSIONS[user.role].includes('settings')) data.settings = getSettings_();
  return data;
}
function listAppointments_() {
  const sheet = responseSheet_(), map = headerMap_(sheet, true), rows = sheet.getDataRange().getValues(), cancelled = cancelledAppointments_(), followUps = appointmentFollowUps_(), out = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row.some(Boolean)) continue;
    const date = cellDate_(row[map.AppointmentDate]), time = cellTime_(row[map.AppointmentTime]), mobile = String(row[map.Mobile] || '');
    const key = appointmentKey_(date, time, mobile), follow = followUps[key] || {};
    out.push({ date: date, time: time, name: String(row[map.FullName] || ''), mobile: mobile, treatment: String(row[map.Treatment] || ''), email: String(row[map.Email] || ''), cancelled: cancelled.has(key), status: follow.status || 'Booked', reviewDate: follow.reviewDate || addDaysToDate_(date, 14), key: key });
  }
  return { appointments: out.slice(-500).reverse() };
}
function appointmentFollowUps_() {
  const rows = appointmentsSheet_().getDataRange().getValues(), result = {};
  for (let i = 1; i < rows.length; i++) {
    const date = cellDate_(rows[i][0]), time = cellTime_(rows[i][1]), mobile = String(rows[i][2] || '');
    if (!date || !time || !mobile) continue;
    const key = appointmentKey_(date, time, mobile);
    result[key] = { status: String(rows[i][3] || 'Booked'), reviewDate: cellDate_(rows[i][6]) || '' };
  }
  return result;
}
function updateAppointmentFollowUp_(args, username) {
  // Existing appointments may be outside today's configured weekly schedule.
  // Validate the stored time format only; do not apply booking-slot restrictions
  // when staff are updating an already-created appointment.
  const date = String(args.date || ''), time = parseTime_(args.time || ''), mobile = String(args.mobile || '').trim();
  const status = String(args.status || 'Booked');
  const reviewDate = String(args.reviewDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !time || !mobile) throw new Error('Choose a valid appointment.');
  if (['Booked', 'Checked in', 'Treatment completed', 'Checked out', 'No show'].indexOf(status) < 0) throw new Error('Choose a valid appointment status.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewDate) || !validDateForReview_(reviewDate)) throw new Error('Enter a valid review date.');
  const sheet = appointmentsSheet_(), rows = sheet.getDataRange().getValues(), key = appointmentKey_(date, time, mobile);
  let rowIndex = -1;
  for (let i = 1; i < rows.length; i++) {
    if (appointmentKey_(cellDate_(rows[i][0]), cellTime_(rows[i][1]), String(rows[i][2] || '')) === key) { rowIndex = i + 1; break; }
  }
  const values = [date, time, mobile, status, username, new Date(), reviewDate];
  if (rowIndex < 0) sheet.appendRow(values);
  else sheet.getRange(rowIndex, 1, 1, values.length).setValues([values]);
  audit_(username, 'UPDATE_APPOINTMENT_FOLLOW_UP', date + ' ' + time + ' · ' + status + ' · review ' + reviewDate);
}
function addDaysToDate_(date, days) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return Utilities.formatDate(d, CFG.timezone, 'yyyy-MM-dd');
}
function validDateForReview_(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Utilities.formatDate(new Date(date + 'T12:00:00'), CFG.timezone, 'yyyy-MM-dd') === date;
}
function sendDailyReviewReminders_() {
  const today = Utilities.formatDate(new Date(), CFG.timezone, 'yyyy-MM-dd');
  const appointments = listAppointments_().appointments;
  const due = appointments.filter(a => !a.cancelled && a.reviewDate === today);
  if (!due.length) return 'No review visits due today.';
  const body = 'Lumi review visits due today (' + today + ')\n\n' + due.map((a, i) =>
    (i + 1) + '. ' + a.name + ' · ' + a.mobile + ' · Original appointment: ' + a.date + ' ' + a.time + ' · Treatment: ' + (a.treatment || 'Not specified') + ' · Status: ' + a.status
  ).join('\n') + '\n\nDr. Shifa’s Lumi Skin & Hair Clinic';
  MailApp.sendEmail({ to: 'lumiskinandhairclinic@gmail.com,shifa.maithutty@gmail.com', subject: 'Lumi review visits due today — ' + today, body: body });
  return 'Sent ' + due.length + ' review visit reminders.';
}
function installDailyReviewReminderTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendDailyReviewReminders_').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sendDailyReviewReminders_').timeBased().everyDays(1).atHour(8).inTimezone(CFG.timezone).create();
  return 'Daily review reminder installed for approximately 8:00 AM Asia/Kolkata.';
}
function cancelAppointment_(args, username) {
  const date = String(args.date || ''), time = normalizeTime_(args.time || ''), mobile = String(args.mobile || '').trim();
  if (!validDate_(date) || !time || !mobile) throw new Error('Choose a valid appointment to cancel.');
  const key = appointmentKey_(date, time, mobile), sheet = appointmentsSheet_(), cancelled = cancelledAppointments_();
  if (cancelled.has(key)) return;
  sheet.appendRow([date, time, mobile, 'CANCELLED', username, new Date()]);
  invalidateAvailabilityCache_(date);
  audit_(username, 'CANCEL_APPOINTMENT', date + ' ' + time + ' · ' + mobile);
}
function appointmentKey_(date, time, mobile) { return [date, cellTime_(time), String(mobile || '').trim()].join('|'); }
function cancelledAppointments_() {
  const cache = CacheService.getScriptCache(), key = 'lumi-cancelled-v2', cached = cache.get(key);
  if (cached) { try { return new Set(JSON.parse(cached)); } catch (e) { cache.remove(key); } }
  const values = appointmentsSheet_().getDataRange().getValues().slice(1)
    .filter(r => r[3] === 'CANCELLED')
    .map(r => appointmentKey_(String(r[0]), String(r[1]), String(r[2])));
  cache.put(key, JSON.stringify(values), 20);
  return new Set(values);
}

function normalizeTimeForSchedule_(value, schedule) {
  const parsed = parseTime_(value);
  if (!parsed) return '';
  const match = parsed.match(/^(\d{1,2}):(\d{2})(am|pm)$/);
  if (!match) return '';
  const hour = Number(match[1]) % 12 + (match[3] === 'pm' ? 12 : 0);
  const minute = hour * 60 + Number(match[2]);
  if (minute < schedule.openMinute || minute > schedule.lastStartMinute || (minute - schedule.openMinute) % CFG.interval) return '';
  return parsed;
}
function listActivity_() {
  const s = activitySheet_(), rows = s.getDataRange().getDisplayValues();
  return { activity: rows.slice(1).reverse().slice(0, 500).map(r => ({ at: r[0], username: r[1], action: r[2], details: r[3] })) };
}
function manageUser_(actor, action, args) {
  const name = normalizeUsername_(args.username), sheet = usersSheet_(), found = findUser_(name);
  if (action === 'createUser') {
    if (found) throw new Error('That username already exists.');
    const role = String(args.role || '');
    if (!['Clinic', 'Staff'].includes(role)) throw new Error('Only Clinic or Staff accounts can be added.');
    createUser_(name, args.password, role, actor.username);
    audit_(actor.username, 'CREATE_USER', name + ' (' + role + ')'); return;
  }
  if (!found) throw new Error('Account not found.');
  if (found.role === 'Owner') {
    if (name !== actor.username || action !== 'updateUser' || args.role || args.active != null || !args.password) throw new Error('The Owner account cannot be disabled, removed, or changed to another role. The signed-in Owner may reset their own password.');
    const salt = newSalt_(); sheet.getRange(found.row, 5, 1, 2).setValues([[salt, passwordHash_(String(args.password), salt)]]);
    sheet.getRange(found.row, 8).setValue(new Date()); audit_(actor.username, 'RESET_PASSWORD', name); return;
  }
  if (action === 'deleteUser') { sheet.deleteRow(found.row); audit_(actor.username, 'DELETE_USER', name); return; }
  if (args.role && !['Clinic', 'Staff'].includes(args.role)) throw new Error('Only Clinic or Staff roles are allowed.');
  if (args.role) sheet.getRange(found.row, 3).setValue(args.role);
  if (args.active != null) sheet.getRange(found.row, 4).setValue(Boolean(args.active));
  if (args.password) { const salt = newSalt_(); sheet.getRange(found.row, 5, 1, 2).setValues([[salt, passwordHash_(String(args.password), salt)]]); }
  sheet.getRange(found.row, 8).setValue(new Date()); audit_(actor.username, 'UPDATE_USER', name);
}
function createUser_(username, password, role, actor) {
  const name = normalizeUsername_(username), pass = String(password || '');
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(name)) throw new Error('Username must be 3–40 letters or numbers; . _ and - are also allowed.');
  if (pass.length < 12 || pass.length > 128) throw new Error('Password must be 12–128 characters.');
  if (!['Owner', 'Clinic', 'Staff'].includes(role)) throw new Error('Invalid role.');
  if (findUser_(name)) throw new Error('That username already exists.');
  const salt = newSalt_(); usersSheet_().appendRow([name, role, true, salt, passwordHash_(pass, salt), actor, new Date(), new Date()]);
  audit_(actor, 'CREATE_USER', name + ' (' + role + ')');
}
function normalizeUsername_(value) { return String(value || '').trim().toLowerCase(); }
function passwordHash_(password, salt) {
  let value = salt + ':' + password;
  for (let i = 0; i < PASSWORD_HASH_ROUNDS; i++) value = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8));
  return value;
}
function constantTimeEqual_(a, b) { a = String(a); b = String(b); let diff = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return diff === 0; }
function newSalt_() { return Utilities.getUuid() + Utilities.getUuid(); }
function sessionKey_(token) { return 'lumi-session-' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)); }
function findUser_(username) {
  const rows = usersSheet_().getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (normalizeUsername_(rows[i][0]) === normalizeUsername_(username)) return { row: i + 1, username: normalizeUsername_(rows[i][0]), role: String(rows[i][1]), active: rows[i][2] === true || String(rows[i][2]).toLowerCase() === 'true', salt: String(rows[i][3]), hash: String(rows[i][4]) };
  return null;
}
function listUsers_() { return usersSheet_().getDataRange().getValues().slice(1).filter(r => r[0]).map(r => ({ username: String(r[0]), role: String(r[1]), active: r[2] === true || String(r[2]).toLowerCase() === 'true' })); }
function ensureAdminSheets_() { usersSheet_(); activitySheet_(); settingsSheet_(); }
function usersSheet_() { return ensureSheet_(CFG.usersSheetName, ['Username', 'Role', 'Active', 'Salt', 'Password hash', 'Created by', 'Created at', 'Updated at']); }
function activitySheet_() { return ensureSheet_(CFG.activitySheetName, ['Timestamp', 'Username', 'Action', 'Details']); }
function settingsSheet_() { return ensureSheet_(CFG.settingsSheetName, ['Key', 'Value']); }
function appointmentsSheet_() {
  const sheet = ensureSheet_(CFG.appointmentsSheetName, ['Date', 'Time', 'Mobile', 'Status', 'Changed by', 'Changed at', 'Review Date']);
  if (sheet.getLastColumn() < 7) sheet.getRange(1, 7).setValue('Review Date');
  return sheet;
}
function ensureSheet_(name, headers) { const ss = SpreadsheetApp.openById(CFG.spreadsheetId); let s = ss.getSheetByName(name); if (!s) { s = ss.insertSheet(name); s.appendRow(headers); } return s; }
function audit_(username, action, details) { activitySheet_().appendRow([new Date(), username, action, String(details || '').slice(0, 500)]); }
// Run this once from the Apps Script editor to set the requested default schedule.
// It updates only schedule settings; it does not touch appointment records.
function setLumiDefaultSchedule() {
  const s = settingsSheet_();
  const defaults = [['openMinute', 11 * 60 + 30], ['lastStartMinute', 19 * 60 + 15], ['closedWeekday', 0]];
  defaults.forEach(pair => {
    const rows = s.getDataRange().getValues();
    const i = rows.findIndex((r, n) => n > 0 && String(r[0]) === pair[0]);
    if (i < 0) s.appendRow(pair);
    else s.getRange(i + 1, 2).setValue(pair[1]);
  });
  return 'Default schedule set: 11:30 AM–7:15 PM last start; Sunday closed.';
}

function defaultWeeklySchedule_() {
  return {
    0: { closed: true, openMinute: 690, lastStartMinute: 1155 },
    1: { closed: false, openMinute: 990, lastStartMinute: 1155 },
    2: { closed: false, openMinute: 990, lastStartMinute: 1155 },
    3: { closed: false, openMinute: 990, lastStartMinute: 1155 },
    4: { closed: false, openMinute: 690, lastStartMinute: 1155 },
    5: { closed: false, openMinute: 990, lastStartMinute: 1155 },
    6: { closed: false, openMinute: 690, lastStartMinute: 1155 }
  };
}

function getSettings_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('lumi-settings-v2');
  if (cached) { try { return JSON.parse(cached); } catch (e) { cache.remove('lumi-settings-v2'); } }
  const rows = settingsSheet_().getDataRange().getValues();
  const result = { openMinute: CFG.openMinute, lastStartMinute: CFG.lastStartMinute, closedWeekday: CFG.closedWeekday, weeklySchedule: defaultWeeklySchedule_() };
  rows.slice(1).forEach(r => {
    const key = String(r[0] || '');
    if (key === 'weeklySchedule') {
      try { const parsed = JSON.parse(String(r[1] || '')); if (parsed && typeof parsed === 'object') result.weeklySchedule = parsed; } catch (e) {}
    } else if (key in result && key !== 'weeklySchedule' && !isNaN(Number(r[1]))) result[key] = Number(r[1]);
  });
  cache.put('lumi-settings-v2', JSON.stringify(result), 60);
  return result;
}

function saveWeeklySchedule_(weekly, username) {
  if (!weekly || typeof weekly !== 'object') throw new Error('Weekly schedule is missing.');
  const normalized = {};
  for (let day = 0; day <= 6; day++) {
    const item = weekly[day];
    if (!item) throw new Error('Please provide a schedule for every day.');
    const closed = item.closed === true;
    const open = Number(item.openMinute), last = Number(item.lastStartMinute);
    if (!closed && (!Number.isInteger(open) || !Number.isInteger(last) || open < 0 || open > 1380 || last < open || last > 1425 || (last - open) % CFG.interval)) {
      throw new Error('Use valid opening and last appointment times in 15-minute steps for every open day.');
    }
    normalized[day] = { closed: closed, openMinute: closed ? 0 : open, lastStartMinute: closed ? 0 : last };
  }
  const sheet = settingsSheet_();
  const rows = sheet.getDataRange().getValues();
  const index = rows.findIndex((r, i) => i > 0 && String(r[0]) === 'weeklySchedule');
  if (index < 0) sheet.appendRow(['weeklySchedule', JSON.stringify(normalized)]);
  else sheet.getRange(index + 1, 2).setValue(JSON.stringify(normalized));
  CacheService.getScriptCache().remove('lumi-settings-v2');
  invalidateAvailabilityCache_();
  audit_(username, 'UPDATE_WEEKLY_SCHEDULE', JSON.stringify(normalized));
}

function invalidateAvailabilityCache_(date) {
  const cache = CacheService.getScriptCache();
  if (date) cache.remove('lumi-availability-' + date);
  else {
    // Availability entries expire automatically after 10 seconds; remove shared inputs immediately.
    cache.remove('lumi-settings-v2');
  }
  cache.remove('lumi-controls-v2');
  cache.remove('lumi-cancelled-v2');
}
function saveSettings_(args, username) {
  const open = Number(args.openMinute), last = Number(args.lastStartMinute), closed = Number(args.closedWeekday);
  if (!Number.isInteger(open) || !Number.isInteger(last) || !Number.isInteger(closed) || open < 0 || open > 1380 || last < open || last > 1425 || (last - open) % CFG.interval || closed < 0 || closed > 6) throw new Error('Use valid opening/last-slot times in 15-minute steps and a weekday from 0 to 6.');
  const s = settingsSheet_(), vals = [['openMinute', open], ['lastStartMinute', last], ['closedWeekday', closed]];
  vals.forEach(pair => { const rows = s.getDataRange().getValues(), i = rows.findIndex((r, n) => n > 0 && r[0] === pair[0]); if (i < 0) s.appendRow(pair); else s.getRange(i + 1, 2).setValue(pair[1]); });
  CacheService.getScriptCache().remove('lumi-settings-v2');
  invalidateAvailabilityCache_();
  audit_(username, 'UPDATE_SETTINGS', JSON.stringify(getSettings_()));
}


function controls_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('lumi-controls-v2');
  if (cached) { try { const value = JSON.parse(cached); return { blockedDates: new Set(value.blockedDates), availableDates: new Set(value.availableDates || []), blockedSlots: value.blockedSlots || [], availableSlots: value.availableSlots || [] }; } catch (e) { cache.remove('lumi-controls-v2'); } }
  const s = controlsSheet_();
  const rows = s.getDataRange().getValues();

  const states = new Map();
  const settings = getSettings_();

  for (let i = 1; i < rows.length; i++) {
    const rawType = String(rows[i][0] || '').trim();
    const date = cellDate_(rows[i][1]);

    if (!date) continue;

    const isUnblocked = rawType.startsWith('UNBLOCKED_');
    const type = isUnblocked
      ? rawType.substring('UNBLOCKED_'.length)
      : rawType;

    if (type !== 'DATE' && type !== 'SLOT') continue;

    const time = type === 'SLOT'
      ? normalizeTimeForSchedule_(rows[i][2], settings)
      : '';

    if (type === 'SLOT' && !time) continue;

    const key = type === 'DATE'
      ? 'DATE|' + date
      : 'SLOT|' + date + '|' + time;

    // Preserve the latest state, including an explicit slot-unblock. An
    // explicit unblock is needed to reopen a slot outside weekly hours.
    states.set(key, {
      type: type,
      date: date,
      time: time,
      blocked: !isUnblocked
    });
  }

  const blockedDates = new Set();
  const availableDates = new Set();
  const blockedSlots = [];
  const availableSlots = [];

  states.forEach(item => {
    if (item.type === 'DATE') {
      if (item.blocked) blockedDates.add(item.date);
      else availableDates.add(item.date);
    } else if (item.blocked) {
      blockedSlots.push({ date: item.date, time: item.time });
    } else {
      availableSlots.push({ date: item.date, time: item.time });
    }
  });

  const result = { blockedDates: blockedDates, availableDates: availableDates, blockedSlots: blockedSlots, availableSlots: availableSlots };
  cache.put('lumi-controls-v2', JSON.stringify({ blockedDates: Array.from(blockedDates), availableDates: Array.from(availableDates), blockedSlots: blockedSlots, availableSlots: availableSlots }), 20);
  return result;
}


function editControl_(s, action, date, time, username) {
  const type = action.toLowerCase().includes('date')
    ? 'DATE'
    : 'SLOT';

  const rows = s.getDataRange().getValues();

  const normalizedDate = cellDate_(date);
  const normalizedTime = type === 'SLOT'
    ? normalizeTime_(time)
    : '';

  if (!normalizedDate || (type === 'SLOT' && !normalizedTime)) {
    throw new Error('Invalid date or appointment time.');
  }

  const key = type === 'DATE'
    ? 'DATE|' + normalizedDate
    : 'SLOT|' + normalizedDate + '|' + normalizedTime;

  let currentState = null; // null = no override, true = blocked, false = explicitly unblocked

  // Determine the latest state for this item.
  for (let i = 1; i < rows.length; i++) {
    const rawType = String(rows[i][0] || '').trim();
    const isUnblocked = rawType.startsWith('UNBLOCKED_');
    const rowType = isUnblocked
      ? rawType.substring('UNBLOCKED_'.length)
      : rawType;

    if (rowType !== type) continue;

    const rowDate = cellDate_(rows[i][1]);
    const rowTime = type === 'SLOT'
      ? normalizeTime_(rows[i][2])
      : '';

    const rowKey = type === 'DATE'
      ? 'DATE|' + rowDate
      : 'SLOT|' + rowDate + '|' + rowTime;

    if (rowKey === key) {
      currentState = !isUnblocked;
    }
  }

  const wantsBlock = action.startsWith('block');

  // Do not suppress an unblock when there is no prior override: that explicit
  // action may be required to reopen a slot outside the recurring schedule.
  if (currentState !== null && wantsBlock === currentState) return false;

  s.appendRow([
    wantsBlock ? type : 'UNBLOCKED_' + type,
    normalizedDate,
    normalizedTime,
    username,
    new Date()
  ]);

  return true;
}


/**
 * Keeps only the newest Block/Unblock state for each date or date+slot key.
 * Rows are processed top-to-bottom, so the last matching row is authoritative.
 * Unknown or malformed rows are retained unchanged for safety.
 * Appointment response rows and the separate activity log are never touched.
 */
function compactControlHistory_(sheet) {
  const lastRow = sheet.getLastRow();
  const lastColumn = Math.max(sheet.getLastColumn(), 5);
  if (lastRow <= 2) return { before: Math.max(0, lastRow - 1), after: Math.max(0, lastRow - 1) };

  const rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
  const latestByKey = new Map();
  const preserve = [];

  rows.forEach((row, index) => {
    const rawType = String(row[0] || '').trim();
    const unblocked = rawType.startsWith('UNBLOCKED_');
    const type = unblocked ? rawType.substring('UNBLOCKED_'.length) : rawType;
    const date = cellDate_(row[1]);

    if ((type !== 'DATE' && type !== 'SLOT') || !date) {
      preserve.push({ index: index, row: row });
      return;
    }

    const time = type === 'SLOT' ? parseTime_(row[2]) : '';
    if (type === 'SLOT' && !time) {
      preserve.push({ index: index, row: row });
      return;
    }

    const key = type === 'DATE' ? 'DATE|' + date : 'SLOT|' + date + '|' + time;
    latestByKey.set(key, { index: index, row: row });
  });

  const kept = preserve.concat(Array.from(latestByKey.values()))
    .sort((a, b) => a.index - b.index)
    .map(item => item.row);

  sheet.getRange(2, 1, lastRow - 1, lastColumn).clearContent();
  if (kept.length) sheet.getRange(2, 1, kept.length, lastColumn).setValues(kept);
  return { before: rows.length, after: kept.length };
}

/**
 * Optional manual maintenance entry point. Safe to run from the Apps Script
 * editor; it compacts only Lumi Booking Controls and clears its cache.
 */
function compactLumiBookingControls() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const result = compactControlHistory_(controlsSheet_());
    invalidateAvailabilityCache_();
    return 'Booking control history compacted: ' + result.before + ' rows reduced to ' + result.after +
      '. Latest date/slot states were preserved; appointment records were not changed.';
  } finally {
    lock.releaseLock();
  }
}

function controlsSheet_() {
  const ss = SpreadsheetApp.openById(CFG.spreadsheetId);
  let s = ss.getSheetByName(CFG.controlsSheetName);
  if (!s) { s = ss.insertSheet(CFG.controlsSheetName); s.appendRow(['Type', 'Date', 'Time', 'Changed by', 'Changed at']); }
  return s;
}
function responseSheet_() {
  if (CFG.responseSheetName.startsWith('REPLACE_')) throw new Error('Setup required: set the exact existing Form response tab name in CFG.responseSheetName.');
  const s = SpreadsheetApp.openById(CFG.spreadsheetId).getSheetByName(CFG.responseSheetName);
  if (!s) throw new Error('The configured Form response tab was not found.');
  return s;
}
function headerMap_(sheet, requireAll) {
  const headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0].map(x => x.trim());
  const map = {};
  Object.keys(HEADER_ALIASES).forEach(k => {
    const idx = headers.findIndex(h => HEADER_ALIASES[k].some(a => h.toLowerCase().trim() === a.toLowerCase() || h.toLowerCase().trim().startsWith(a.toLowerCase())));
    if (idx >= 0) map[k] = idx;
  });
  const required = Object.keys(HEADER_ALIASES);
  const missing = required.filter(k => map[k] == null);
  if (missing.length) throw new Error('Response sheet headers must be verified before bookings are enabled. Missing/mismatched fields: ' + missing.join(', '));
  if (requireAll) {
    const end = sheet.getLastColumn();
    if (map.FullName == null || map.AppointmentTime == null || end < 1) throw new Error('Response tab is not compatible.');
  }
  return map;
}
function validDate_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && Utilities.formatDate(new Date(s + 'T12:00:00'), CFG.timezone, 'yyyy-MM-dd') === s && s >= Utilities.formatDate(new Date(), CFG.timezone, 'yyyy-MM-dd'); }
function weekday_(s) { return new Date(s + 'T12:00:00Z').getUTCDay(); }
function clean_(v, n) { return String(v || '').trim().slice(0, n); }
function parseTime_(v) { if (v instanceof Date) return formatTime_(v.getHours() * 60 + v.getMinutes()); const m = String(v || '').trim().match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i); if (!m) return ''; let h = +m[1], min = +m[2], ap = (m[3] || '').toLowerCase(); if (ap) { if (h < 1 || h > 12 || min > 59) return ''; h = h % 12 + (ap === 'pm' ? 12 : 0); } if (h > 23 || min > 59) return ''; return formatTime_(h * 60 + min); }
function normalizeTime_(v) { const parsed = parseTime_(v); if (!parsed) return ''; const m = parsed.match(/^(\d{1,2}):(\d{2})(am|pm)$/), h12 = +m[1], min = +m[2], ap = m[3]; const h = h12 % 12 + (ap === 'pm' ? 12 : 0), total = h * 60 + min, schedule = getSettings_(); if (total < schedule.openMinute || total > schedule.lastStartMinute || (total - schedule.openMinute) % CFG.interval) return ''; return parsed; }
function formatTime_(m) { let h = Math.floor(m / 60), min = m % 60, ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + ':' + String(min).padStart(2, '0') + ap; }
function formatTimeForSheet_(value) {
  const parsed = parseTime_(value);
  if (!parsed) return '';
  const m = parsed.match(/^(\d{1,2}):(\d{2})(am|pm)$/);
  return m ? m[1] + ':' + m[2] + ' ' + m[3].toUpperCase() : '';
}

/**
 * Run once from the Apps Script editor to convert existing appointment-time
 * cells from 24-hour text to 12-hour text. Booking logic still parses both.
 */
function convertExistingAppointmentTimesTo12Hour() {
  const sheet = responseSheet_();
  const map = headerMap_(sheet, true);
  const col = map.AppointmentTime + 1;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 'No appointment rows to convert.';
  const range = sheet.getRange(2, col, lastRow - 1, 1);
  const values = range.getValues();
  const converted = values.map(([value]) => {
    const parsed = parseTime_(value);
    if (!parsed) return [value];
    return [formatTimeForSheet_(parsed)];
  });
  range.setNumberFormat('@');
  range.setValues(converted);
  return 'Converted appointment times to 12-hour AM/PM text.';
}
function scheduleMinute_(value) { const parsed = parseTime_(value); if (!parsed) return null; const m = parsed.match(/^(\d{1,2}):(\d{2})(am|pm)$/); if (!m) return null; let hour = Number(m[1]) % 12; if (m[3] === 'pm') hour += 12; return hour * 60 + Number(m[2]); }
function cellDate_(v) { if (v instanceof Date) return Utilities.formatDate(v, CFG.timezone, 'yyyy-MM-dd'); const s = String(v || '').trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (dm) return dm[3] + '-' + String(dm[2]).padStart(2, '0') + '-' + String(dm[1]).padStart(2, '0'); const d = new Date(s); return isNaN(d) ? '' : Utilities.formatDate(d, CFG.timezone, 'yyyy-MM-dd'); }
function cellTime_(v) { return parseTime_(v); }


/**
 * Public appointment-form bridge. These functions execute inside Apps Script
 * HTML Service, avoiding browser cross-origin JSONP and postMessage transport.
 */
function getAppointmentAvailability(date) {
  const requestedDate = String(date || '');
  return { ok: true, date: requestedDate, slots: getAvailability_(requestedDate, true) };
}

function getAppointmentFormToday() {
  return Utilities.formatDate(new Date(), CFG.timezone, 'yyyy-MM-dd');
}

function submitAppointmentRequest(data) {
  if (!data || typeof data !== 'object') throw new Error('Please complete the appointment form.');
  return book_(data);
}
