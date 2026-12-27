// ═══════════════════════════════════════════════════════════════════
// GOOGLE APPS SCRIPT — HR System Backend
// Paste toàn bộ file này vào Google Apps Script, sau đó Deploy
// ═══════════════════════════════════════════════════════════════════
// HƯỚNG DẪN:
// 1. Mở Google Sheets mới → Extensions → Apps Script
// 2. Xoá code mặc định, paste toàn bộ code này vào
// 3. Deploy → New Deployment → Web App
//    - Execute as: Me
//    - Who has access: Anyone
// 4. Copy URL → dán vào app Boss (tab Cài Đặt)
// ═══════════════════════════════════════════════════════════════════

const SHEET_ID = SpreadsheetApp.getActiveSpreadsheet().getId();
const SS = SpreadsheetApp.getActiveSpreadsheet();

// Telegram config
const TG_TOKEN = '8847651571:AAHPzHQ1eAY6nzztrBoHiSBUnjoTqfDDnYU';
const TG_CHAT_ID = '7094454303';
const TG_GROUP_HTKHACH = '-1003960458303'; // ID nhóm Hỗ trợ khách hàng

// ─── DAILY ATTENDANCE CHECK — chạy tự động 23h30 mỗi ngày ──────────
// ─── NHẮC ĐĂNG KÝ LỊCH — chạy 15h, 19h, 22h Chủ Nhật ──
function remindScheduleRegistration() {
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  if (now.getDay() !== 0) return; // chỉ chạy Chủ Nhật
  const weekStart = getNextWeekStart(); // Thứ 2 tới
  const employees = sheetData(SHEETS.EMPLOYEES).filter(e => e.role !== 'boss' && e.id);
  const registered = sheetData(SHEETS.SCHEDULE).filter(r => r.weekStart === weekStart).map(r => String(r.empId));
  const unregistered = employees.filter(e => !registered.includes(String(e.id)));
  if (unregistered.length === 0) return;
  const names = unregistered.map(e => e.name).join(', ');
  const hour = now.getHours();
  const urgency = hour >= 22 ? '🔴 Còn ít thời gian!' : hour >= 19 ? '🟡 Nhắc lần 2' : '🟢 Nhắc lần 1';
  // Ghi thông báo vào EmpNotifications cho từng bạn chưa đăng ký
  const date = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  unregistered.forEach(emp => {
    pushEmpNotification(emp.id, date, 'schedule_remind',
      `⏰ ${urgency} — Bạn chưa đăng ký lịch làm tuần tới. Cổng đóng lúc 23h30 tối nay!`);
  });
}

function getNextWeekStart() {
  const now = new Date();
  const day = now.getDay(); // 0=Sun
  const diff = day === 0 ? 1 : (8 - day);
  const next = new Date(now);
  next.setDate(now.getDate() + diff);
  return Utilities.formatDate(next, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// ─── TELEGRAM BÁO CA LÀM — 7h, 12h30, 19h mỗi ngày ────
function notifyBossShiftSummary() {
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const date = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const hour = now.getHours();
  // Dedup: mỗi nhân viên chỉ lấy lần đăng ký cuối cùng trong ngày
  const allSched = sheetData(SHEETS.SCHEDULE).filter(r => r.date === date);
  const latestMap = {};
  allSched.forEach(r => { latestMap[String(r.empId)] = r; }); // ghi đè → giữ dòng cuối
  // Nghỉ cả ngày (off) VẪN có thể đăng ký tăng ca tối → chỉ loại 'off' khi họ không đăng ký ca tối
  const hasEvening = r => !!(r.eveningStart && String(r.eveningStart).trim() !== '') || r.shift === 'evening';
  const schedules = Object.values(latestMap).filter(r => r.shift !== 'off' || hasEvening(r));
  const employees = sheetData(SHEETS.EMPLOYEES).filter(e => e.role !== 'boss');

  let shiftFilter, label, isEveningMsg = false;
  if (hour < 10) {
    shiftFilter = r => r.shift === 'morning' || r.shift === 'fullday' || r.shift === 'full';
    label = '☀️ Ca Sáng hôm nay';
  } else if (hour < 15) {
    shiftFilter = r => r.shift === 'afternoon' || r.shift === 'fullday' || r.shift === 'full';
    label = '🌆 Ca Chiều hôm nay';
  } else {
    shiftFilter = hasEvening;
    label = '🌙 Tăng Ca Tối hôm nay';
    isEveningMsg = true;
  }

  const working = schedules.filter(shiftFilter).map(r => {
    const emp = employees.find(e => String(e.id) === String(r.empId));
    const name = emp ? emp.name : r.empId;
    // Giờ tăng ca CHỈ hiện trong tin ca tối — tin sáng/chiều không dán giờ tối vào
    // (SCHEDULE sheet không có cột hasOT → đọc trực tiếp eveningStart)
    const ot = (isEveningMsg && r.eveningStart) ? ` · 🌙 ${r.eveningStart}–${r.eveningEnd}` : '';
    return `👤 ${name}${ot}`;
  });

  if (working.length === 0) {
    sendTelegram(`📋 <b>${label}</b> — ${date}\n\nKhông có nhân viên nào làm ca này.`);
  } else {
    sendTelegram(`📋 <b>${label}</b> — ${date}\n\n${working.join('\n')}\n\nTổng: <b>${working.length} người</b>`);
  }
}

function checkDailyAttendance() {
  const tz = Session.getScriptTimeZone();
  const date = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const month = date.slice(0, 7);

  const employees = sheetData(SHEETS.EMPLOYEES).filter(e => e.role !== 'boss' && e.id);
  // Dedup lịch: mỗi nhân viên chỉ lấy lần đăng ký cuối cùng
  const _schedAll = sheetData(SHEETS.SCHEDULE).filter(r => r.date === date);
  const _schedMap = {};
  _schedAll.forEach(function(r) { _schedMap[String(r.empId)] = r; });
  const schedules = Object.values(_schedMap);
  const checkins  = sheetData(SHEETS.CHECKIN).filter(r => r.date === date);
  const approvedLeaves = sheetData(SHEETS.LEAVE_REQUESTS).filter(r =>
    r.date === date && r.status === 'approved'
  );

  const violations = [];

  employees.forEach(emp => {
    const sched = schedules.find(r => String(r.empId) === String(emp.id));
    const shift = sched ? (sched.shift || 'fullday') : 'fullday';

    // Ngày nghỉ đã đăng ký → bỏ qua
    if (shift === 'off') return;

    const needMorning   = shift === 'morning'   || shift === 'fullday' || shift === 'full';
    const needAfternoon = shift === 'afternoon'  || shift === 'fullday' || shift === 'full';

    const morningRow   = checkins.find(r => String(r.empId) === String(emp.id) && (r.shift || 'morning') === 'morning');
    const afternoonRow = checkins.find(r => String(r.empId) === String(emp.id) && r.shift === 'afternoon');

    // Leave request đã được chị duyệt → miễn trừ ca đó
    const empLeaves = approvedLeaves.filter(r => String(r.empId) === String(emp.id));
    const leaveMorning   = empLeaves.some(r => r.shift === 'morning'   || r.shift === 'fullday');
    const leaveAfternoon = empLeaves.some(r => r.shift === 'afternoon' || r.shift === 'fullday');

    // CHỈ CẢNH BÁO để Boss theo dõi — KHÔNG tự trừ tiền (chuyên cần tính riêng ở computeSalary)
    if (needMorning && !leaveMorning) {
      if (!morningRow) violations.push(`❌ ${emp.name} — Không check-in ca sáng`);
      else if (!morningRow.checkoutTime) violations.push(`⚠️ ${emp.name} — Không check-out ca sáng`);
    }
    if (needAfternoon && !leaveAfternoon) {
      if (!afternoonRow) violations.push(`❌ ${emp.name} — Không check-in ca chiều`);
      else if (!afternoonRow.checkoutTime) violations.push(`⚠️ ${emp.name} — Không check-out ca chiều`);
    }

    // Checklist — chỉ nhắc để Boss theo dõi, KHÔNG trừ tiền
    const submissions = sheetData(SHEETS.SUBMISSIONS).filter(r =>
      r.date === date && String(r.empId) === String(emp.id)
    );
    const morningSubmit   = submissions.find(r => r.shift === 'morning');
    const afternoonSubmit = submissions.find(r => r.shift === 'afternoon');
    if (needMorning && !leaveMorning && !morningSubmit)   violations.push(`📋 ${emp.name} — Chưa gửi checklist sáng`);
    if (needAfternoon && !leaveAfternoon && !afternoonSubmit) violations.push(`📋 ${emp.name} — Chưa gửi checklist chiều`);
  });

  // Ghi tổng kết vào sheet BossNotifications để hiển thị trong app
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let nSheet = ss.getSheetByName('BossNotifications');
  if (!nSheet) {
    nSheet = ss.insertSheet('BossNotifications');
    nSheet.appendRow(['date','type','message','read']);
  }
  const msg = violations.length > 0
    ? `Tổng kết chấm công ${date}:\n${violations.join('\n')}\n⚠️ Đây chỉ là CẢNH BÁO để Boss theo dõi — hệ thống KHÔNG tự trừ tiền.`
    : `✅ Chấm công ${date} — Toàn bộ nhân viên hoàn thành đúng giờ!`;
  nSheet.appendRow([date, 'attendance', msg, 'false']);

  // Gửi thông báo lương dự kiến cho từng nhân viên
  notifyDailySalaryUpdate(employees, date, month);
}

function notifyDailySalaryUpdate(employees, date, month) {
  employees.forEach(emp => {
    const s = computeSalary(emp, month);
    const line = s.type === 'parttime'
      ? `💵 Lương dự kiến tháng này (${date}): ${s.total.toLocaleString('vi-VN')}đ — Giờ công: ${s.workHours}h × 26k · Chuyên cần: ${s.attendanceBonus.toLocaleString('vi-VN')}đ`
      : `💵 Lương dự kiến tháng này (${date}): ${s.total.toLocaleString('vi-VN')}đ — Cơ bản ${s.baseSalary.toLocaleString('vi-VN')}đ · Chuyên cần ${s.attendanceBonus.toLocaleString('vi-VN')}đ · Tăng ca ${s.otHours}h`;
    pushEmpNotification(emp.id, date, 'salary_update', line);
  });
}

function sendTelegramPhoto(driveUrl, caption) {
  if (!driveUrl) return;
  try {
    const match = driveUrl.match(/[?&]id=([^&]+)/);
    if (!match) return;
    const fileId = match[1];
    const blob = DriveApp.getFileById(fileId).getBlob().setName('photo.jpg').setContentType('image/jpeg');
    UrlFetchApp.fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, {
      method: 'post',
      payload: { chat_id: TG_CHAT_ID, caption: caption, photo: blob }
    });
  } catch(e) { Logger.log('sendTelegramPhoto error: ' + e.message); }
}

function sendTelegram(msg) {
  try {
    UrlFetchApp.fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ chat_id: TG_CHAT_ID, text: msg, parse_mode: 'HTML' })
    });
  } catch(e) {}
}

// Tên các sheet (tab)
const SHEETS = {
  EMPLOYEES:   'Employees',
  CHECKIN:     'Checkin',
  CHECKLIST:   'Checklist',
  SUPPLY:      'Supply',
  OVERTIME:    'Overtime',
  RETURNS:     'Returns',
  DEDUCTIONS:  'Deductions',
  SALARY:      'Salary',
  PINGS:       'Pings',
  LOGS:        'Logs',
  SCHEDULE:    'Schedule',
  PHOTOS:      'Photos',
  SUBMISSIONS:       'Submissions',
  RETURN_SUBS:       'ReturnSubmissions',
  ASSIGNED_TASKS:    'AssignedTasks',
  LEAVE_REQUESTS:    'LeaveRequests',
  CONFIG:            'Config',
};

// ─── ENTRY POINT (GET — tránh CORS) ──────────────────────────────
function doGet(e) {
  try {
    // Ping test không có payload
    if (!e.parameter.payload) {
      return output({ ok: true, msg: 'HR System API running' });
    }

    const data = JSON.parse(e.parameter.payload);
    const action = data.action;
    let result;

    switch (action) {
      case 'login':               result = handleLogin(data); break;
      case 'getEmployees':        result = getEmployees(); break;
      case 'addEmployee':         result = addEmployee(data); break;
      case 'updateEmployee':      result = updateEmployee(data); break;
      case 'computeSalesPool':    result = computeSalesPool(data.totalRevenue, data.month); break;
      case 'deleteEmployee':      result = deleteEmployee(data); break;
      case 'checkin':             result = handleCheckin(data); break;
      case 'checkout':            result = handleCheckout(data); break;
      case 'updateChecklist':     result = updateChecklist(data); break;
      case 'getTodayData':        result = getTodayData(data); break;
      case 'getTodayReports':     result = getTodayReports(data); break;
      case 'submitSupply':        result = submitSupply(data); break;
      case 'submitReturn':        result = submitReturn(data); break;
      case 'uploadPhoto':         result = uploadPhoto(data); break;
      case 'uploadChunk':         result = uploadChunk(data); break;
      case 'finalizeUpload':      result = finalizeUpload(data); break;
      case 'getPhotos':           result = getPhotos(data); break;
      case 'cleanOldPhotos':      result = cleanOldPhotos(); break;
      case 'startShift':          result = startShift(data); break;
      case 'endShift':            result = endShift(data); break;
      case 'registerOvertime':    result = registerOvertime(data); break;
      case 'approveOT':           result = approveOT(data); break;
      case 'rejectOT':            result = rejectOT(data); break;
      case 'getOvertimeList':     result = getOvertimeList(data); break;
      case 'getOvertimeRequests': result = getOvertimeRequests(data); break;
      case 'submitShiftResult':   result = submitShiftResult(data); break;
      case 'pingOk':              result = handlePing(data, true); break;
      case 'pingMiss':            result = handlePing(data, false); break;
      case 'addDeduction':        result = addDeduction(data); break;
      case 'getSalaryData':       result = getSalaryData(data); break;
      case 'getEmpSalaryDetail':  result = getEmpSalaryDetail(data); break;
      case 'saveSalesBonus':      result = saveSalesBonus(data); break;
      case 'confirmSalary':       result = confirmSalary(data); break;
      case 'getOTSummary':        result = getOTSummary(data); break;
      case 'getSalesBonus':       result = getSalesBonus(data); break;
      case 'approveDay':          result = approveDay(data); break;
      case 'registerSchedule':    result = registerSchedule(data); break;
      case 'getSchedule':         result = getSchedule(data); break;
      case 'getAllSchedule':      result = getAllSchedule(data); break;
      case 'reviewEarlyCheckout': result = reviewEarlyCheckout(data); break;
      case 'getWeeklySchedule':   result = getWeeklySchedule(data); break;
      case 'approveShiftHours':   result = approveShiftHours(data); break;
      case 'startOTShift':        result = startOTShift(data); break;
      case 'endOTShift':          result = endOTShift(data); break;
      case 'editSchedule':        result = editSchedule(data); break;
      case 'savePenalties':       result = savePenalties(data); break;
      case 'getPenalties':        result = getPenalties(data); break;
      case 'changePassword':        result = changePassword(data); break;
      case 'createSubmission':      result = createSubmission(data); break;
      case 'getPendingSubmissions': result = getPendingSubmissions(data); break;
      case 'reviewSubmission':      result = reviewSubmission(data); break;
      case 'getMySubmissions':      result = getMySubmissions(data); break;
      case 'getMyCheckin':          result = getMyCheckin(data); break;
      case 'getMySupply':           result = getMySupply(data); break;
      case 'getAllCheckin':          result = { ok: true, data: sheetData(SHEETS.CHECKIN) }; break;
      case 'getAllSubmissions':      result = { ok: true, data: sheetData(SHEETS.SUBMISSIONS) }; break;
      case 'getAllSupply':           result = { ok: true, data: sheetData(SHEETS.SUPPLY) }; break;
      case 'getAllReturns':          result = { ok: true, data: sheetData(SHEETS.RETURN_SUBS) }; break;
      case 'getBossNotifications':  result = getBossNotifications(); break;
      case 'markBossNotifRead':     result = markBossNotifRead(data); break;
      case 'assignTask':            result = assignTask(data); break;
      case 'completeAssignedTask':  result = completeAssignedTask(data); break;
      case 'getAssignedTasks':      result = getAssignedTasks(data); break;
      case 'getEmpNotifications':   result = getEmpNotifications(data); break;
      case 'markEmpNotifRead':      result = markEmpNotifRead(data); break;
      case 'getPendingReturns':     result = getPendingReturns(data); break;
      case 'confirmReturn':         result = confirmReturn(data); break;
      case 'getMyReturns':          result = getMyReturns(data); break;
      case 'submitLeaveRequest':    result = submitLeaveRequest(data); break;
      case 'getLeaveRequests':      result = getLeaveRequests(data); break;
      case 'reviewLeaveRequest':    result = reviewLeaveRequest(data); break;
      case 'getMyLeaveRequests':    result = getMyLeaveRequests(data); break;
      case 'saveOfficeLocation':    result = saveOfficeLocation(data); break;
      case 'getOfficeLocation':     result = getOfficeLocation(); break;
      default: result = { ok: false, error: 'Unknown action: ' + action };
    }

    return output(result);

  } catch(err) {
    log('ERROR', err.toString());
    return output({ ok: false, error: err.toString() });
  }
}

function output(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// Giữ doPost để tương thích
function doPost(e) { return doGet(e); }

// ─── SHEET HELPERS ────────────────────────────────────────────────
function getSheet(name) {
  let sheet = SS.getSheetByName(name);
  if (!sheet) {
    sheet = SS.insertSheet(name);
    initSheet(sheet, name);
  }
  return sheet;
}

// Tự thêm cột vào cuối header nếu còn thiếu (để không phải sửa sheet tay)
function ensureColumn(sheetName, colName) {
  const sheet = getSheet(sheetName);
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  if (headers.indexOf(colName) === -1) {
    sheet.getRange(1, lastCol + 1).setValue(colName);
  }
}

function initSheet(sheet, name) {
  const headers = {
    [SHEETS.EMPLOYEES]:  ['id','name','phone','salary','color','created','passHash','eveningOnly','empType'],
    [SHEETS.CHECKIN]:    ['empId','date','shift','checkinTime','checkoutTime','lat','lng','late','lateMin','approved'],
    [SHEETS.CHECKLIST]:  ['empId','date','taskId','done','doneTime'],
    [SHEETS.SUPPLY]:     ['empId','date','time','carton_nap_gap_35x25x7','carton_nap_gap_20x15x6','carton_doi_khau_40x30x20','carton_doi_khau_35x25x15','carton_doi_khau_12x12x12','hop_dong_ho','hop_vong_tay','bang_dinh','xop_60cm','xop_40cm','giay_in_don','decan_noi','decan_vanh','decan_vua','giay_nen_vua','hasAlert','reportedBy','onBehalfOf'],
    [SHEETS.SCHEDULE]:   ['empId','weekStart','day','date','shift','eveningStart','eveningEnd','plannedHours','actualHours','status'],
    [SHEETS.OVERTIME]:   ['id','empId','date','start','end','hours','plan','status','approvedBy','approvedAt','resultDesc'],
    [SHEETS.RETURNS]:    ['empId','date','time','orderId','product','qty','condition','photo'],
    [SHEETS.PHOTOS]:     ['empId','date','time','type','label','url','driveId','expires'],
    [SHEETS.DEDUCTIONS]: ['empId','month','date','reason','amount'],
    [SHEETS.SALARY]:     ['empId','month','salesBonus','confirmed','confirmedAt'],
    [SHEETS.PINGS]:       ['empId','date','time','responded'],
    [SHEETS.LOGS]:        ['ts','action','detail'],
    [SHEETS.SUBMISSIONS]:  ['id','empId','date','shift','time','totalTasks','doneTasks','status','reviewedAt'],
    [SHEETS.RETURN_SUBS]: ['id','empId','date','time','type','orderId','amount','bankInfo','condition','photoShipper','photoActual','photoQR','count','orderIds','photoOrders','photoPancake','status','proofUrl','confirmedAt'],
    [SHEETS.ASSIGNED_TASKS]: ['id','empId','bossDate','desc','status','doneTime','doneNote'],
    [SHEETS.LEAVE_REQUESTS]: ['id','empId','date','shift','reason','photoUrl','status','approvedAt','approvedBy'],
  };
  if (headers[name]) sheet.getRange(1, 1, 1, headers[name].length).setValues([headers[name]]);
}

function sheetData(name) {
  const sheet = getSheet(name);
  const vals = sheet.getDataRange().getValues();
  if (vals.length < 2) return [];
  const headers = vals[0];
  const tz = Session.getScriptTimeZone();
  return vals.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, i) => {
      let v = row[i];
      if (v instanceof Date) {
        const timeFields = ['eveningStart','eveningEnd','checkinTime','checkoutTime'];
        v = timeFields.includes(h)
          ? Utilities.formatDate(v, tz, 'HH:mm')
          : Utilities.formatDate(v, tz, 'yyyy-MM-dd');
      }
      obj[h] = v;
    });
    return obj;
  });
}

function appendRow(name, obj) {
  const sheet = getSheet(name);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  sheet.appendRow(headers.map(h => obj[h] !== undefined ? obj[h] : ''));
}

function updateRow(name, matchField, matchVal, updates) {
  const sheet = getSheet(name);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const col = headers.indexOf(matchField);
  if (col < 0) return false;
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][col]) === String(matchVal)) {
      Object.entries(updates).forEach(([k, v]) => {
        const c = headers.indexOf(k);
        if (c >= 0) sheet.getRange(i+1, c+1).setValue(v);
      });
      return true;
    }
  }
  return false;
}

// ─── MIGRATION: thêm cột còn thiếu vào sheet CHECKIN ────
// Chạy 1 lần trong Apps Script Editor: migrateCheckinSheet()
// Chạy 1 lần: xóa toàn bộ dữ liệu ngày hôm nay khỏi Checkin, Checklist, Submissions
function resetTodayData() {
  var tz = Session.getScriptTimeZone();
  var date = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var deleted = {};

  ['Checkin','Checklist','Submissions'].forEach(function(name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet) { deleted[name] = 'không tìm thấy sheet'; return; }
    var vals = sheet.getDataRange().getValues();
    var headers = vals[0];
    var dateIdx = headers.indexOf('date');
    if (dateIdx < 0) { deleted[name] = 'không có cột date'; return; }
    // Xóa từ dưới lên để không lệch index
    var count = 0;
    for (var i = vals.length - 1; i >= 1; i--) {
      var rowDate = vals[i][dateIdx];
      if (rowDate instanceof Date) rowDate = Utilities.formatDate(rowDate, tz, 'yyyy-MM-dd');
      if (String(rowDate) === date) {
        sheet.deleteRow(i + 1);
        count++;
      }
    }
    deleted[name] = 'đã xóa ' + count + ' dòng';
  });

  Logger.log('✅ Reset ngày ' + date + ':');
  Object.keys(deleted).forEach(function(k) { Logger.log('  ' + k + ': ' + deleted[k]); });
}

// Chạy thủ công từ Apps Script editor để reset data ngày 2026-06-24
function resetDate_20260624() {
  resetSpecificDate('2026-06-24');
}

// Chạy thủ công từ Apps Script editor để reset data ngày 2026-06-25
function resetDate_20260625() {
  resetSpecificDate('2026-06-25');
}

function resetSpecificDate(targetDate) {
  var tz = Session.getScriptTimeZone();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var deleted = {};

  // Xóa Checkin, Checklist, Submissions, Deductions cho ngày đó
  ['Checkin', 'Checklist', 'Submissions', 'Deductions'].forEach(function(name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet) { deleted[name] = 'không tìm thấy'; return; }
    var vals = sheet.getDataRange().getValues();
    var headers = vals[0];
    var dateIdx = headers.indexOf('date');
    if (dateIdx < 0) { deleted[name] = 'không có cột date'; return; }
    var count = 0;
    for (var i = vals.length - 1; i >= 1; i--) {
      var rowDate = vals[i][dateIdx];
      if (rowDate instanceof Date) rowDate = Utilities.formatDate(rowDate, tz, 'yyyy-MM-dd');
      if (String(rowDate) === targetDate) {
        sheet.deleteRow(i + 1);
        count++;
      }
    }
    deleted[name] = 'đã xóa ' + count + ' dòng';
  });

  Logger.log('✅ Reset ngày ' + targetDate + ' hoàn tất:');
  Object.keys(deleted).forEach(function(k) { Logger.log('  ' + k + ': ' + deleted[k]); });
}

function migrateCheckinSheet() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Checkin');
  if (!sheet) { Logger.log('Không tìm thấy sheet Checkin'); return; }
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  Logger.log('Headers hiện tại: ' + headers.join(', '));

  // Danh sách cột cần có (theo thứ tự chuẩn)
  var required = ['empId','date','shift','checkinTime','checkoutTime','lat','lng','late','lateMin','early','earlyMin','approved'];
  var added = [];

  required.forEach(function(col) {
    if (headers.indexOf(col) < 0) {
      var newCol = sheet.getLastColumn() + 1;
      sheet.getRange(1, newCol).setValue(col);
      headers.push(col);
      added.push(col);
      Logger.log('Đã thêm cột: ' + col);
    }
  });

  if (added.length === 0) {
    Logger.log('✅ Sheet Checkin đã có đủ cột, không cần migration');
  } else {
    Logger.log('✅ Migration xong — đã thêm: ' + added.join(', '));
  }
}

function hashPass(pass) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pass)
    .map(b => ('0' + (b & 0xFF).toString(16)).slice(-2)).join('');
}

function uid() { return Utilities.getUuid().slice(0, 8); }
function log(action, detail) {
  try { appendRow(SHEETS.LOGS, { ts: new Date().toISOString(), action, detail: String(detail).slice(0, 500) }); } catch(e) {}
}

// ─── AUTH ─────────────────────────────────────────────────────────
function handleLogin(data) {
  const { code, passHash, pass } = data;
  const employees = sheetData(SHEETS.EMPLOYEES);
  const emp = employees.find(e => e.id === code);
  if (!emp) return { ok: false, error: 'Không tìm thấy nhân viên' };
  // Nhận passHash từ client (đã hash SHA-256), hoặc hash pass cũ để tương thích
  const clientHash = passHash || hashPass(pass || '');
  if (emp.passHash !== clientHash) return { ok: false, error: 'Sai mật khẩu' };
  return { ok: true, user: { id: emp.id, name: emp.name, phone: emp.phone, color: emp.color, empType: empTypeOf(emp) } };
}

// ─── EMPLOYEES ────────────────────────────────────────────────────
function getEmployees() {
  const data = sheetData(SHEETS.EMPLOYEES).map(e => ({
    id: e.id, name: e.name, phone: e.phone, salary: Number(e.salary)||0, color: e.color, created: e.created,
    empType: empTypeOf(e)
  }));
  return { ok: true, data };
}

// Cập nhật thông tin 1 nhân viên (loại FT/PT, lương, phone, màu, tên)
function updateEmployee(data) {
  const { empId, updates } = data;
  if (updates && 'empType' in updates) ensureColumn(SHEETS.EMPLOYEES, 'empType');
  const sheet = getSheet(SHEETS.EMPLOYEES);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === String(empId)) {
      Object.keys(updates || {}).forEach(k => {
        const c = headers.indexOf(k);
        if (c >= 0) sheet.getRange(i + 1, c + 1).setValue(updates[k]);
      });
      return { ok: true };
    }
  }
  return { ok: false, error: 'Không tìm thấy nhân viên' };
}

function deleteEmployee(data) {
  const { empId } = data;
  const sheet = getSheet(SHEETS.EMPLOYEES);
  const vals = sheet.getDataRange().getValues();
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === String(empId)) {
      sheet.deleteRow(i + 1);
      return { ok: true };
    }
  }
  return { ok: false, error: 'Không tìm thấy nhân viên' };
}

function addEmployee(data) {
  const { emp, passHash, pass } = data;
  ensureColumn(SHEETS.EMPLOYEES, 'empType'); // tự tạo cột nếu sheet chưa có
  const existing = sheetData(SHEETS.EMPLOYEES);
  if (existing.find(e => e.id === emp.id)) return { ok: false, error: 'Mã NV đã tồn tại' };
  // Nhận passHash từ client, hoặc hash pass cũ để tương thích
  const storedHash = passHash || hashPass(pass || '');
  appendRow(SHEETS.EMPLOYEES, { ...emp, passHash: storedHash });
  return { ok: true };
}

// ─── CHECKIN ──────────────────────────────────────────────────────
function handleCheckin(data) {
  const { empId, date, time, shift, late, lateMin } = data;
  const shiftKey = shift || 'morning';
  // Mỗi ca lưu 1 dòng riêng — key: empId + date + shift
  const rows = sheetData(SHEETS.CHECKIN);
  const exists = rows.find(r => r.empId === empId && r.date === date && (r.shift || 'morning') === shiftKey);
  if (exists) return { ok: false, error: 'Đã check-in ca này rồi' };
  appendRow(SHEETS.CHECKIN, { empId, date, shift: shiftKey, checkinTime: time, late: late?'TRUE':'FALSE', lateMin: lateMin||0 });
  log('checkin', `${empId} - ${date} ${shiftKey} ${time}${late?' TRỄ '+lateMin+'p':''}`);
  if (late) addAutoPenalty(empId, date, `Đi muộn ca ${shiftKey === 'morning' ? 'sáng' : 'chiều'}`, `Đi muộn ${lateMin} phút`);
  // Thông báo Telegram cho boss
  const emp = sheetData(SHEETS.EMPLOYEES).find(e => String(e.id) === String(empId));
  const empName = emp ? emp.name : empId;
  const shiftLabel = shiftKey === 'morning' ? '☀️ Ca sáng' : shiftKey === 'afternoon' ? '🌆 Ca chiều' : '🌙 Tăng ca';
  const lateNote = late ? ` ⚠️ Trễ ${lateMin} phút` : ' ✅';
  const msg = `📍 <b>Check-in</b>\n👤 ${empName}\n${shiftLabel} · ${time}${lateNote}\n📅 ${date}`;
  sendTelegram(msg);
  // Thông báo trong app boss
  const ss2 = SpreadsheetApp.getActiveSpreadsheet();
  let nSheet = ss2.getSheetByName('BossNotifications');
  if (!nSheet) { nSheet = ss2.insertSheet('BossNotifications'); nSheet.appendRow(['date','type','message','read']); }
  nSheet.appendRow([date, 'checkin', `📍 ${empName} check-in ${shiftLabel} lúc ${time}${lateNote}`, 'false']);
  return { ok: true };
}

function handleCheckout(data) {
  const { empId, date, time, shift, early, earlyMin } = data;
  const shiftKey = shift || 'morning';
  const tz = Session.getScriptTimeZone();
  // Cập nhật đúng dòng theo ca
  const sheet = getSheet(SHEETS.CHECKIN);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const shiftIdx = headers.indexOf('shift');
  const empIdx = headers.indexOf('empId');
  const dateIdx = headers.indexOf('date');
  let found = false;
  for (let i = 1; i < vals.length; i++) {
    // Xử lý date: Sheets có thể tự convert string → Date object
    let rowDate = vals[i][dateIdx];
    if (rowDate instanceof Date) rowDate = Utilities.formatDate(rowDate, tz, 'yyyy-MM-dd');
    const rowShift = shiftIdx >= 0 ? (String(vals[i][shiftIdx] || '') || 'morning') : 'morning';
    if (String(vals[i][empIdx]) === String(empId) && String(rowDate) === String(date) && rowShift === shiftKey) {
      const coIdx = headers.indexOf('checkoutTime');
      const earlyIdx = headers.indexOf('early');
      const earlyMinIdx = headers.indexOf('earlyMin');
      if (coIdx >= 0) sheet.getRange(i+1, coIdx+1).setValue(time);
      if (earlyIdx >= 0) sheet.getRange(i+1, earlyIdx+1).setValue(early?'TRUE':'FALSE');
      if (earlyMinIdx >= 0) sheet.getRange(i+1, earlyMinIdx+1).setValue(earlyMin||0);
      found = true;
      break;
    }
  }
  if (!found) {
    log('checkout_warn', `Không tìm thấy dòng checkin để cập nhật checkout: empId=${empId} date=${date} shift=${shiftKey}`);
  }
  log('checkout', `${empId} - ${date} ${shiftKey} ${time}${early?' VỀ SỚM '+earlyMin+'p':''}`);
  // Ca tối: cập nhật actualHours và eveningEnd trong SCHEDULE sheet để tính lương tăng ca
  if (shiftKey === 'evening') {
    var schedSheet = getSheet(SHEETS.SCHEDULE);
    var schedVals = schedSheet.getDataRange().getValues();
    var schedHeaders = schedVals[0];
    var sEmpIdx = schedHeaders.indexOf('empId');
    var sDateIdx = schedHeaders.indexOf('date');
    var sEvEndIdx = schedHeaders.indexOf('eveningEnd');
    var sActIdx = schedHeaders.indexOf('actualHours');
    var sEvStartIdx = schedHeaders.indexOf('eveningStart');
    for (var si = 1; si < schedVals.length; si++) {
      var sRowDate = schedVals[si][sDateIdx];
      if (sRowDate instanceof Date) sRowDate = Utilities.formatDate(sRowDate, tz, 'yyyy-MM-dd');
      if (String(schedVals[si][sEmpIdx]) === String(empId) && String(sRowDate) === String(date) && schedVals[si][sEvStartIdx]) {
        var evStart = fmtTime(schedVals[si][sEvStartIdx]);
        if (!evStart) break;
        var [esh, esm] = evStart.split(':').map(Number);
        var [ech, ecm] = time.split(':').map(Number);
        var actualH = Math.round(((ech * 60 + ecm) - (esh * 60 + esm)) / 60 * 10) / 10;
        if (actualH > 0) {
          if (sEvEndIdx >= 0) schedSheet.getRange(si + 1, sEvEndIdx + 1).setValue(time);
          if (sActIdx >= 0) schedSheet.getRange(si + 1, sActIdx + 1).setValue(actualH);
        }
        break;
      }
    }
  }
  // Về sớm → KHÔNG auto phạt, gửi boss duyệt qua BossNotifications
  if (early) {
    var ss2 = SpreadsheetApp.getActiveSpreadsheet();
    var bn = ss2.getSheetByName('BossNotifications');
    if (!bn) { bn = ss2.insertSheet('BossNotifications'); bn.appendRow(['date','type','message','read']); }
    var shiftVN2 = shiftKey === 'morning' ? 'ca sáng' : shiftKey === 'afternoon' ? 'ca chiều' : 'ca tối';
    bn.appendRow([date, 'early_checkout', JSON.stringify({ empId: String(empId), empName: empNameCo, shift: shiftKey, earlyMin: earlyMin, time: time }), 'false']);
  }
  // Thông báo boss
  const empsCo = sheetData(SHEETS.EMPLOYEES);
  const empCo = empsCo.find(function(e){ return String(e.id) === String(empId); });
  const empNameCo = empCo ? empCo.name : empId;
  const shiftLabelCo = shiftKey === 'morning' ? '☀️ Ca sáng' : shiftKey === 'afternoon' ? '🌆 Ca chiều' : '🌙 Ca tối';
  const earlyNote = early ? ` ⚠️ Về sớm ${earlyMin} phút` : ' ✅';
  sendTelegram('🏁 <b>Check-out</b>\n👤 ' + empNameCo + '\n' + shiftLabelCo + ' · ' + time + earlyNote + '\n📅 ' + date);
  const ss3 = SpreadsheetApp.getActiveSpreadsheet();
  var nSheet3 = ss3.getSheetByName('BossNotifications');
  if (!nSheet3) { nSheet3 = ss3.insertSheet('BossNotifications'); nSheet3.appendRow(['date','type','message','read']); }
  nSheet3.appendRow([date, 'checkout', '🏁 ' + empNameCo + ' check-out ' + shiftLabelCo + ' lúc ' + time + earlyNote, 'false']);
  return { ok: true, found: found };
}

function addAutoPenalty(empId, date, reason, note) {
  const month = date.slice(0, 7);
  // Kiểm tra trùng trước khi ghi
  const existing = sheetData(SHEETS.DEDUCTIONS).filter(r =>
    String(r.empId) === String(empId) && String(r.date) === String(date) && String(r.reason) === String(reason)
  );
  if (existing.length > 0) return;
  appendRow(SHEETS.DEDUCTIONS, { empId, month, date, reason, amount: 50000, note: note || '' });
}

// ─── CHECKLIST ────────────────────────────────────────────────────
function updateChecklist(data) {
  const { empId, date, taskId, done, doneTime } = data;
  const sheet = getSheet(SHEETS.CHECKLIST);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const empCol = headers.indexOf('empId');
  const dateCol = headers.indexOf('date');
  const taskCol = headers.indexOf('taskId');
  const doneCol = headers.indexOf('done');
  const timeCol = headers.indexOf('doneTime');

  for (let i = 1; i < vals.length; i++) {
    if (vals[i][empCol]===empId && vals[i][dateCol]===date && vals[i][taskCol]===taskId) {
      sheet.getRange(i+1, doneCol+1).setValue(done?'TRUE':'FALSE');
      if (doneTime) sheet.getRange(i+1, timeCol+1).setValue(doneTime);
      return { ok: true };
    }
  }
  appendRow(SHEETS.CHECKLIST, { empId, date, taskId, done: done?'TRUE':'FALSE', doneTime: doneTime||'' });
  return { ok: true };
}

// ─── TODAY DATA ───────────────────────────────────────────────────
function getTodayData(data) {
  const { empId, date } = data;
  const checkins = sheetData(SHEETS.CHECKIN).filter(r => String(r.empId)===String(empId) && String(r.date)===String(date));
  const checklists = sheetData(SHEETS.CHECKLIST).filter(r => String(r.empId)===String(empId) && String(r.date)===String(date));
  const supplies = sheetData(SHEETS.SUPPLY).filter(r => String(r.empId)===String(empId) && String(r.date)===String(date));

  // Lịch đã đăng ký hôm nay
  // Lấy lần đăng ký cuối cùng của nhân viên trong ngày
  const _allSched = sheetData(SHEETS.SCHEDULE).filter(r => String(r.empId)===String(empId) && String(r.date)===String(date));
  const todaySchedule = _allSched.length ? _allSched[_allSched.length - 1] : null;
  const scheduledShift = todaySchedule ? (todaySchedule.shift || 'fullday') : 'fullday';
  const eveningStart = todaySchedule ? fmtTime(todaySchedule.eveningStart) : '';
  const eveningEnd   = todaySchedule ? fmtTime(todaySchedule.eveningEnd)   : '';
  const hasOT        = !!(eveningStart && eveningStart !== '');

  const checklist = {};
  checklists.forEach(r => { checklist[r.taskId] = r.done === 'TRUE'; });

  const morning   = checkins.find(r => (r.shift||'morning') === 'morning') || {};
  const afternoon = checkins.find(r => r.shift === 'afternoon') || {};
  const evening   = checkins.find(r => r.shift === 'evening') || {};
  const sup = supplies[0] || null;

  // Trạng thái ĐÃ GỬI checklist theo ca — lấy từ server (SUBMISSIONS) để không phụ thuộc localStorage
  const subs = sheetData(SHEETS.SUBMISSIONS).filter(r => String(r.empId)===String(empId) && String(r.date)===String(date));
  const morningSubmitted   = subs.some(r => r.shift === 'morning');
  const afternoonSubmitted = subs.some(r => r.shift === 'afternoon');

  return {
    ok: true,
    data: {
      scheduledShift,
      morningSubmitted, afternoonSubmitted,
      hasOT, eveningStart, eveningEnd,
      eveningCheckin:  evening.checkinTime  || null,
      eveningCheckout: evening.checkoutTime || null,
      morningCheckin:    morning.checkinTime   || null,
      morningCheckout:   morning.checkoutTime  || null,
      morningLate:       morning.late === 'TRUE',
      afternoonCheckin:  afternoon.checkinTime  || null,
      afternoonCheckout: afternoon.checkoutTime || null,
      afternoonLate:     afternoon.late === 'TRUE',
      checkin:  morning.checkinTime  || afternoon.checkinTime  || null,
      checkout: morning.checkoutTime || afternoon.checkoutTime || null,
      checklist,
      supply: sup ? {
        data: {
          carton_nap_gap_35x25x7:  sup.carton_nap_gap_35x25x7,
          carton_nap_gap_20x15x6:  sup.carton_nap_gap_20x15x6,
          carton_doi_khau_40x30x20: sup.carton_doi_khau_40x30x20,
          carton_doi_khau_35x25x15: sup.carton_doi_khau_35x25x15,
          carton_doi_khau_12x12x12: sup.carton_doi_khau_12x12x12,
          hop_dong_ho:    sup.hop_dong_ho,
          hop_vong_tay:   sup.hop_vong_tay,
          bang_dinh:      sup.bang_dinh,
          xop_60cm:       sup.xop_60cm,
          xop_40cm:       sup.xop_40cm,
          giay_in_don:    sup.giay_in_don,
          decan_noi:      sup.decan_noi,
          decan_vanh:     sup.decan_vanh,
          decan_vua:      sup.decan_vua,
          giay_nen_vua:   sup.giay_nen_vua
        },
        hasAlert: sup.hasAlert === 'TRUE'
      } : null
    }
  };
}

function getTodayReports(data) {
  const { date } = data;
  const employees = sheetData(SHEETS.EMPLOYEES);
  const checkins = sheetData(SHEETS.CHECKIN).filter(r => r.date === date);
  const checklists = sheetData(SHEETS.CHECKLIST).filter(r => r.date === date);
  const supplies = sheetData(SHEETS.SUPPLY).filter(r => r.date === date);
  const pings = sheetData(SHEETS.PINGS).filter(r => r.date === date && r.responded === 'FALSE');
  const overtime = sheetData(SHEETS.OVERTIME).filter(r => r.date === date && r.status === 'active');

  const reports = {};
  employees.forEach(function(emp) {
    const empCheckins = checkins.filter(function(r) { return String(r.empId) === String(emp.id); });
    const morning   = empCheckins.find(function(r) { return (r.shift || 'morning') === 'morning'; }) || {};
    const afternoon = empCheckins.find(function(r) { return r.shift === 'afternoon'; }) || {};
    const evening   = empCheckins.find(function(r) { return r.shift === 'evening'; }) || {};
    const cl = {};
    checklists.filter(function(r) { return String(r.empId) === String(emp.id); }).forEach(function(r) { cl[r.taskId] = r.done === 'TRUE'; });
    const sup = supplies.find(function(r) { return String(r.empId) === String(emp.id); });
    const missedPing = pings.some(function(r) { return String(r.empId) === String(emp.id); });
    const activeShift = overtime.some(function(r) { return String(r.empId) === String(emp.id); });

    reports[emp.id] = {
      checkin:           morning.checkinTime   || afternoon.checkinTime  || null,
      checkout:          morning.checkoutTime  || afternoon.checkoutTime || null,
      morningCheckin:    morning.checkinTime   || null,
      morningCheckout:   morning.checkoutTime  || null,
      morningLate:       morning.late === 'TRUE',
      morningLateMin:    Number(morning.lateMin) || 0,
      afternoonCheckin:  afternoon.checkinTime  || null,
      afternoonCheckout: afternoon.checkoutTime || null,
      afternoonLate:     afternoon.late === 'TRUE',
      afternoonLateMin:  Number(afternoon.lateMin) || 0,
      eveningCheckin:    evening.checkinTime   || null,
      eveningCheckout:   evening.checkoutTime  || null,
      eveningLate:       evening.late === 'TRUE',
      late:    morning.late === 'TRUE' || afternoon.late === 'TRUE',
      lateMin: Number(morning.lateMin || afternoon.lateMin) || 0,
      checklist: cl,
      supply: sup ? { data: sup, hasAlert: sup.hasAlert === 'TRUE' } : null,
      pingMiss: missedPing,
      activeShift,
    };
  });
  return { ok: true, data: reports };
}

// ─── SUPPLY ───────────────────────────────────────────────────────
function submitSupply(data) {
  const { empId, date, data: supplyData, hasAlert, reportedBy, onBehalfOf } = data;
  appendRow(SHEETS.SUPPLY, {
    empId, date, time: new Date().toTimeString().slice(0,5),
    carton_nap_gap_35x25x7: supplyData.carton_nap_gap_35x25x7 ?? '',
    carton_nap_gap_20x15x6: supplyData.carton_nap_gap_20x15x6 ?? '',
    carton_doi_khau_40x30x20: supplyData.carton_doi_khau_40x30x20 ?? '',
    carton_doi_khau_35x25x15: supplyData.carton_doi_khau_35x25x15 ?? '',
    carton_doi_khau_12x12x12: supplyData.carton_doi_khau_12x12x12 ?? '',
    hop_dong_ho: supplyData.hop_dong_ho ?? '',
    hop_vong_tay: supplyData.hop_vong_tay ?? '',
    bang_dinh: supplyData.bang_dinh ?? '',
    xop_60cm: supplyData.xop_60cm ?? '',
    xop_40cm: supplyData.xop_40cm ?? '',
    giay_in_don: supplyData.giay_in_don ?? '',
    decan_noi: supplyData.decan_noi ?? '',
    decan_vanh: supplyData.decan_vanh ?? '',
    decan_vua: supplyData.decan_vua ?? '',
    giay_nen_vua: supplyData.giay_nen_vua ?? '',
    hasAlert: hasAlert ? 'TRUE' : 'FALSE',
    reportedBy: reportedBy || empId,
    onBehalfOf: onBehalfOf || '',
  });
  // Lấy tên nhân viên
  const emps = sheetData(SHEETS.EMPLOYEES);
  const emp = emps.find(e => e.id === empId);
  const empName = emp ? emp.name : empId;
  const reporterEmp = reportedBy && reportedBy !== empId ? emps.find(e => e.id === reportedBy) : null;
  const reporterName = reporterEmp ? reporterEmp.name : null;

  // Gửi Telegram
  const onBehalfNote = reporterName ? `\n👥 Đại diện bởi: <b>${reporterName}</b>` : '';
  if (hasAlert) {
    const alertCfg = { carton_nap_gap_35x25x7:20, carton_nap_gap_20x15x6:20, carton_doi_khau_40x30x20:20, carton_doi_khau_35x25x15:20, carton_doi_khau_12x12x12:20, hop_dong_ho:20, hop_vong_tay:20, bang_dinh:2, xop_60cm:1, xop_40cm:1, giay_in_don:2, decan_noi:5, decan_vanh:5, decan_vua:5, giay_nen_vua:20 };
    const alertItems = Object.entries(supplyData)
      .filter(([k,v]) => v !== null && v !== '' && alertCfg[k] && Number(v) < alertCfg[k])
      .map(([k,v]) => `  • ${k}: còn <b>${v}</b>`).join('\n');
    sendTelegram(`⚠️ <b>CẢNH BÁO KHO THẤP</b>\n👤 ${empName}${onBehalfNote}\n📅 ${date}\n\nMặt hàng cần bổ sung:\n${alertItems}`);
    log('SUPPLY_ALERT', `${empId} báo kho thấp - ${date}${onBehalfOf ? ' (đại diện bởi ' + reportedBy + ')' : ''}`);
  } else {
    sendTelegram(`✅ <b>Báo cáo kho</b>\n👤 ${empName}${onBehalfNote}\n📅 ${date} · ${new Date().toTimeString().slice(0,5)}\nTất cả dụng cụ đủ mức ✔️`);
  }
  return { ok: true };
}

function submitReturn(data) {
  const { empId, date, type } = data;
  const id = `RET-${empId}-${Date.now()}`;
  const time = new Date().toTimeString().slice(0,5);
  const emps = sheetData(SHEETS.EMPLOYEES);
  const emp = emps.find(e => e.id === empId);
  const empName = emp ? emp.name : empId;

  if (type === 'customer') {
    const { orderId, amount, bankInfo, condition, photoShipper, photoActual, photoQR } = data;
    appendRow(SHEETS.RETURN_SUBS, { id, empId, date, time, type, orderId, amount, bankInfo, condition, photoShipper: photoShipper||'', photoActual: photoActual||'', photoQR: photoQR||'', status: 'pending', proofUrl: '', confirmedAt: '' });
    const condLabel = { ok: 'Nguyên vẹn', damaged: 'Hỏng', repack: 'Cần đóng gói lại' }[condition] || condition;
    sendTelegram(`🔄 <b>Hàng hoàn — Khách trả</b>\n👤 ${empName} · 📅 ${date}\n📦 Đơn: <b>${orderId}</b>\n💰 Hoàn: <b>${Number(amount).toLocaleString('vi-VN')}đ</b>\n🏦 ${bankInfo}\n📋 Tình trạng: ${condLabel}\n\n👉 Boss Dashboard → 🔔 Thông Báo để xác nhận`);
    // Gửi từng ảnh riêng qua Drive blob để Boss quét QR
    [
      { url: photoQR,      cap: `🔳 Mã QR khách hoàn — ĐH ${orderId}` },
      { url: photoShipper, cap: `📋 Ảnh shipper giao — ĐH ${orderId}` },
      { url: photoActual,  cap: `📷 Ảnh hàng thực tế — ĐH ${orderId}` },
    ].forEach(p => sendTelegramPhoto(p.url, p.cap));
  } else {
    const { count, orderIds, photoOrders, photoPancake } = data;
    appendRow(SHEETS.RETURN_SUBS, { id, empId, date, time, type, count, orderIds, photoOrders: photoOrders||'', photoPancake: photoPancake||'', status: 'pending', proofUrl: '', confirmedAt: '' });
    sendTelegram(`🚚 <b>Hàng hoàn — Vận chuyển</b>\n👤 ${empName} · 📅 ${date}\n📦 Số đơn: <b>${count}</b>\nMã đơn:\n${orderIds}\n\n👉 Boss Dashboard → 🔔 Thông Báo để xác nhận`);
  }
  log('return', `${empId} - ${type} - ${date}`);
  return { ok: true };
}

function getPendingReturns(data) {
  const rows = sheetData(SHEETS.RETURN_SUBS).filter(r => r.status === 'pending');
  const emps = sheetData(SHEETS.EMPLOYEES);
  return { ok: true, data: rows.map(r => ({ ...r, empName: (emps.find(e => e.id === r.empId)||{}).name || r.empId })) };
}

function confirmReturn(data) {
  const { id, empId, approved, proofUrl, type } = data;
  const sheet = getSheet(SHEETS.RETURN_SUBS);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const idIdx = headers.indexOf('id');
  const statusIdx = headers.indexOf('status');
  const proofIdx = headers.indexOf('proofUrl');
  const confirmedAtIdx = headers.indexOf('confirmedAt');
  for (let i = 1; i < vals.length; i++) {
    if (vals[i][idIdx] === id) {
      sheet.getRange(i+1, statusIdx+1).setValue(approved ? 'confirmed' : 'rejected');
      sheet.getRange(i+1, proofIdx+1).setValue(proofUrl || '');
      sheet.getRange(i+1, confirmedAtIdx+1).setValue(new Date().toTimeString().slice(0,5));
      break;
    }
  }
  const emps = sheetData(SHEETS.EMPLOYEES);
  const emp = emps.find(e => e.id === empId);
  const empName = emp ? emp.name : empId;
  if (approved) {
    const label = type === 'carrier' ? 'hoàn hàng' : 'hoàn tiền';
    sendTelegram(`✅ <b>Boss đã xác nhận ${label}</b>\n👤 ${empName}\nVào tab 🔔 Thông Báo để tải ảnh xác nhận gửi khách.`);
  }
  return { ok: true };
}

function getMyReturns(data) {
  const { empId } = data;
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 30);
  const rows = sheetData(SHEETS.RETURN_SUBS)
    .filter(r => r.empId === empId && r.status !== 'pending' && new Date(r.date) >= cutoff);
  return { ok: true, data: rows };
}

// ─── OVERTIME / SHIFTS ────────────────────────────────────────────
function registerOvertime(data) {
  const { empId, date, start, end, plan } = data;
  const id = uid();
  appendRow(SHEETS.OVERTIME, { id, empId, date, start, end, plan, status: 'pending' });
  return { ok: true, id };
}

function startShift(data) {
  const { empId, date, startTime } = data;
  // Cập nhật hoặc tạo record
  const found = updateRow(SHEETS.OVERTIME, 'empId', empId, { status: 'active', start: startTime });
  if (!found) {
    appendRow(SHEETS.OVERTIME, { id: uid(), empId, date, start: startTime, status: 'active' });
  }
  // Thông báo Telegram + app cho boss
  const emp = sheetData(SHEETS.EMPLOYEES).find(e => String(e.id) === String(empId));
  const empName = emp ? emp.name : empId;
  sendTelegram(`📍 <b>Check-in</b>\n👤 ${empName}\n🌙 Ca tối · ${startTime} ✅\n📅 ${date}`);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let nSheet = ss.getSheetByName('BossNotifications');
  if (!nSheet) { nSheet = ss.insertSheet('BossNotifications'); nSheet.appendRow(['date','type','message','read']); }
  nSheet.appendRow([date, 'checkin', `📍 ${empName} check-in 🌙 Ca tối lúc ${startTime} ✅`, 'false']);
  return { ok: true };
}

function endShift(data) {
  const { empId, date, endTime, hours } = data;
  updateRow(SHEETS.OVERTIME, 'empId', empId, { status: 'done', end: endTime, hours });
  // Thông báo Telegram cho boss
  const emp = sheetData(SHEETS.EMPLOYEES).find(e => String(e.id) === String(empId));
  const empName = emp ? emp.name : empId;
  const hNum = Number(hours) || 0;
  sendTelegram(`🏁 <b>Check-out</b>\n👤 ${empName}\n🌙 Ca tối · ${endTime}\n⏱ ${hNum.toFixed(1)}h × 26.000đ = ${Math.round(hNum*26000).toLocaleString('vi-VN')}đ\n📅 ${date}`);
  return { ok: true };
}

function approveOT(data) {
  updateRow(SHEETS.OVERTIME, 'id', data.id, { status: 'approved', approvedAt: new Date().toISOString() });
  return { ok: true };
}

function rejectOT(data) {
  updateRow(SHEETS.OVERTIME, 'id', data.id, { status: 'rejected' });
  return { ok: true };
}

function getOvertimeList(data) {
  const { empId, month } = data;
  const rows = sheetData(SHEETS.OVERTIME).filter(r =>
    r.empId === empId && r.date && r.date.startsWith(month)
  ).map(r => ({
    id: r.id, date: r.date, start: r.start, end: r.end,
    hours: r.hours, plan: r.plan,
    approved: r.status === 'approved' || r.status === 'done',
    rejected: r.status === 'rejected',
  }));
  return { ok: true, data: rows };
}

function getOvertimeRequests(data) {
  const { month } = data;
  const rows = sheetData(SHEETS.OVERTIME).filter(r =>
    r.date && r.date.startsWith(month)
  ).map(r => ({
    id: r.id, empId: r.empId, date: r.date, start: r.start, end: r.end,
    hours: r.hours, plan: r.plan, status: r.status,
    approved: r.status === 'approved' || r.status === 'done',
    rejected: r.status === 'rejected',
  }));
  return { ok: true, data: rows };
}

function getOTSummary(data) {
  const { empId, month } = data;
  const rows = sheetData(SHEETS.OVERTIME).filter(r =>
    r.empId === empId && r.date && r.date.startsWith(month) &&
    (r.status === 'done' || r.status === 'approved')
  );
  const hours = rows.reduce((s, r) => s + (Number(r.hours) || 0), 0);
  return { ok: true, data: { hours: Math.round(hours * 10) / 10 } };
}

function submitShiftResult(data) {
  const { empId, date, desc } = data;
  updateRow(SHEETS.OVERTIME, 'empId', empId, { resultDesc: desc });
  return { ok: true };
}

// ─── PINGS ────────────────────────────────────────────────────────
function handlePing(data, responded) {
  const { empId, date, time } = data;
  appendRow(SHEETS.PINGS, { empId, date, time, responded: responded ? 'TRUE' : 'FALSE' });
  if (!responded) log('PING_MISS', `${empId} không phản hồi ping lúc ${time}`);
  return { ok: true };
}

// ─── DEDUCTIONS ───────────────────────────────────────────────────
function addDeduction(data) {
  const { empId, date, reason, amount } = data;
  const month = (date || '').slice(0, 7) || data.month;
  // Chống ghi trùng: cùng nhân viên, cùng ngày, cùng loại lý do (muộn ca sáng / muộn ca chiều)
  const existing = sheetData(SHEETS.DEDUCTIONS).filter(r =>
    String(r.empId) === String(empId) && String(r.date) === String(date) &&
    String(r.reason).toLowerCase().includes(String(reason).toLowerCase().slice(0, 15))
  );
  if (existing.length > 0) return { ok: true, skipped: true };
  appendRow(SHEETS.DEDUCTIONS, { empId, month, date, reason, amount: amount || 50000 });
  return { ok: true };
}

// ─── SALARY HELPERS ───────────────────────────────────────────────
// Lễ âm lịch / nghỉ liền kề — ngày cụ thể từng năm (cập nhật khi nhà nước công bố)
const HOLIDAY_DATES = [
  // 2026
  '2026-02-15','2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-04-27',
  // 2027 (Đinh Mùi): Tết 04–10/02, Giỗ Tổ 16/04, Quốc khánh nghỉ liền kề 03/09
  '2027-02-04','2027-02-05','2027-02-06','2027-02-07','2027-02-08','2027-02-09','2027-02-10',
  '2027-04-16','2027-09-03',
];
// Lễ dương lịch cố định — tự nhận mọi năm (gồm 2 ngày lễ mới: 27/7 Tổ quốc tri ân, 24/11 Văn hóa VN)
const HOLIDAY_MMDD  = ['01-01','04-30','05-01','07-27','09-02','11-24'];
function isHolidayDate(dateStr) {
  return HOLIDAY_MMDD.includes(String(dateStr).slice(5)) || HOLIDAY_DATES.includes(dateStr);
}

// Tính OT hours cho 1 nhân viên: chỉ tính actualHours đã checkout, có nhân đôi ngày lễ
function calcOTHours(empId, month) {
  const schedOT = sheetData(SHEETS.SCHEDULE).filter(r =>
    String(r.empId) === String(empId) && r.date && r.date.startsWith(month) &&
    r.eveningStart && Number(r.actualHours) > 0
  );
  const otFromSched = schedOT.reduce((s, r) => {
    const h = Number(r.actualHours);
    return s + (isHolidayDate(r.date) ? h * 2 : h);
  }, 0);
  // Cộng thêm OT cũ từ sheet Overtime (nếu có)
  const otOld = sheetData(SHEETS.OVERTIME).filter(o =>
    String(o.empId) === String(empId) && o.date && o.date.startsWith(month) &&
    (o.status === 'done' || o.status === 'approved')
  ).reduce((s, o) => s + (Number(o.hours) || 0), 0);
  return Math.round((otFromSched + otOld) * 10) / 10;
}

// ═══ CƠ CHẾ LƯƠNG 2 LOẠI FT/PT (áp dụng 01/01/2027) ══════════════════
const PAY = {
  FT_BASE: 6500000, CC_FT: 500000, CC_PT: 300000, RATE: 26000,
  SHIFT_HOURS: { morning: 4, afternoon: 4.5, evening: 3 },
  FT_PAID_LEAVE: 4,
  CC_FT_LEAVE_PERM: 50000, CC_FT_ABSENT_UNPERM: 200000,
  CC_PT_ABSENT_PERM: 30000, CC_PT_ABSENT_UNPERM: 100000,
  PT_FULL_HOURS: 180,
  SALES_POOL_BASE: 1500000, SALES_THRESHOLD: 700000000,
  SALES_RATE_OVER: 0.008, SALES_SPLIT_FT: 0.70, SALES_SPLIT_PT: 0.30,
};

// Loại nhân viên: 'fulltime' | 'parttime' (suy ngược từ eveningOnly cũ nếu chưa set)
function empTypeOf(emp) {
  const t = String((emp && emp.empType) || '').toLowerCase().trim();
  if (t === 'parttime' || t === 'pt' || t === 'part-time') return 'parttime';
  if (t === 'fulltime' || t === 'ft' || t === 'full-time') return 'fulltime';
  const ev = emp && (emp.eveningOnly === true || String(emp.eveningOnly).toUpperCase() === 'TRUE' || String(emp.eveningOnly) === '1');
  return ev ? 'parttime' : 'fulltime';
}

function _dow(dateStr) { // 0=CN..6=T7, ổn định theo UTC
  const p = String(dateStr).slice(0, 10).split('-');
  return new Date(Date.UTC(+p[0], (+p[1]) - 1, +p[2])).getUTCDay();
}
function _shiftH(shift) { return PAY.SHIFT_HOURS[shift || 'morning'] || 0; }

function _monthCheckins(empId, month) {
  return sheetData(SHEETS.CHECKIN).filter(r =>
    String(r.empId) === String(empId) && monthEq(r.date, month) && r.checkinTime);
}
function _monthSchedule(empId, month) {
  const all = sheetData(SHEETS.SCHEDULE).filter(r =>
    String(r.empId) === String(empId) && monthEq(r.date, month));
  const map = {};
  all.forEach(r => { map[String(r.date).slice(0, 10)] = r; });
  return map;
}
function _approvedLeaveDays(empId, month) {
  const set = {};
  sheetData(SHEETS.LEAVE_REQUESTS).filter(r =>
    String(r.empId) === String(empId) && monthEq(r.date, month) && r.status === 'approved'
  ).forEach(r => { set[String(r.date).slice(0, 10)] = r.shift || 'fullday'; });
  return set;
}

// PT: tổng giờ công × 26k (lễ ×2) từ các ca ĐÃ check-in
function calcPTPay(empId, month) {
  let hours = 0, pay = 0;
  _monthCheckins(empId, month).forEach(r => {
    const h = _shiftH(r.shift);
    hours += h;
    pay += h * PAY.RATE * (isHolidayDate(r.date) ? 2 : 1);
  });
  return { hours: Math.round(hours * 10) / 10, pay: Math.round(pay) };
}

// Ngày (yyyy-MM-dd) có phải Chủ nhật không — tính theo UTC để không lệch múi giờ
function _isSundayStr(d) {
  const p = String(d).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() === 0;
}
// FT: tuần của ngày Chủ nhật này đã LÀM ĐỦ T2–T7 chưa (không nghỉ ngày nào trong 6 ngày thường)?
function _ftWeekFullWork(sched, sundayStr) {
  const p = String(sundayStr).slice(0, 10).split('-').map(Number);
  const baseMs = Date.UTC(p[0], p[1] - 1, p[2]);
  for (let k = 6; k >= 1; k--) { // T2 (CN-6) → T7 (CN-1)
    const t = new Date(baseMs - k * 86400000);
    const ds = t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0');
    if (isHolidayDate(ds)) continue;                      // ngày lễ (nghỉ hưởng lương) không tính vào yêu cầu "phải làm"
    const row = sched[ds];
    if (!row) return false;                               // thiếu dữ liệu ngày thường → không coi là full
    if ((row.shift || 'fullday') === 'off') return false; // có ngày nghỉ trong tuần → chưa full
  }
  return true;
}

// FT: lương làm thêm = GIỜ ĐĂNG KÝ (plannedHours) của các khối làm thêm (ca tối / CN / lễ)
// — điều kiện: có CHECK-IN ca làm thêm (shift evening) ngày đó để xác nhận có làm. Lễ ×2.
// — Chủ nhật THƯỜNG (không lễ): CHỈ tính ngoài giờ khi tuần đó đã làm đủ T2–T7 (không nghỉ ngày nào).
//   Nếu Chủ nhật là ngày đổi nghỉ (chọn "Làm cả ngày", không đăng ký làm thêm) → không vào đây (plannedHours = 0).
function calcFTOvertime(empId, month) {
  const sched = _monthSchedule(empId, month);
  const evCheckin = {};
  _monthCheckins(empId, month).forEach(r => { if ((r.shift || '') === 'evening') evCheckin[String(r.date).slice(0, 10)] = true; });
  let hours = 0, pay = 0;
  Object.keys(sched).forEach(d => {
    const row = sched[d];
    // Giờ đăng ký làm thêm: ưu tiên plannedHours; nếu thiếu thì tính từ eveningStart–eveningEnd
    let h = Number(row.plannedHours) || 0;
    if (!h && row.eveningStart && row.eveningEnd) {
      const toMin = v => { const t = fmtTime(v); const p = String(t).split(':'); return (+p[0]) * 60 + (+p[1] || 0); };
      const diff = toMin(row.eveningEnd) - toMin(row.eveningStart);
      if (diff > 0) h = Math.round(diff / 30) / 2; // làm tròn 0,5h
    }
    if (h <= 0 || !evCheckin[d]) return;
    // Chủ nhật thường: chỉ tính ngoài giờ khi đã làm đủ T2–T7 trong tuần
    if (_isSundayStr(d) && !isHolidayDate(d) && !_ftWeekFullWork(sched, d)) return;
    hours += h;
    pay += h * PAY.RATE * (isHolidayDate(d) ? 2 : 1);
  });
  return { hours: Math.round(hours * 10) / 10, pay: Math.round(pay) };
}

// Chuyên cần theo loại — trừ theo nghỉ/vắng
function calcAttendanceCC(emp, month) {
  const type = empTypeOf(emp);
  const sched = _monthSchedule(emp.id, month);
  const leave = _approvedLeaveDays(emp.id, month);
  const didCheckin = {};
  _monthCheckins(emp.id, month).forEach(r => { didCheckin[String(r.date).slice(0, 10)] = true; });

  if (type === 'fulltime') {
    const offList = [];
    Object.keys(sched).forEach(d => {
      if (isHolidayDate(d)) return;                  // lễ nghỉ có lương, không tính
      const sh = sched[d].shift || 'fullday';
      if (sh === 'off') offList.push({ date: d, permitted: true });      // chủ động đăng ký nghỉ
      else if (!didCheckin[d]) offList.push({ date: d, permitted: !!leave[d] }); // đăng ký làm mà vắng
    });
    offList.sort((a, b) => (a.permitted === b.permitted) ? 0 : (a.permitted ? -1 : 1));
    let freed = 0, deduct = 0;
    const overDays = [];
    offList.forEach(o => {
      if (freed < PAY.FT_PAID_LEAVE) { freed++; return; }
      deduct += o.permitted ? PAY.CC_FT_LEAVE_PERM : PAY.CC_FT_ABSENT_UNPERM;
      overDays.push(o);
    });
    return { type, cc: Math.max(0, PAY.CC_FT - deduct), deduct, offDays: offList.length, paidLeave: PAY.FT_PAID_LEAVE, overDays };
  }
  // PT
  let deduct = 0; const absent = [];
  Object.keys(sched).forEach(d => {
    const row = sched[d], sh = row.shift || 'off';
    const registeredWork = (sh !== 'off') || row.eveningStart;
    if (!registeredWork || didCheckin[d]) return;
    const permitted = !!leave[d];
    deduct += permitted ? PAY.CC_PT_ABSENT_PERM : PAY.CC_PT_ABSENT_UNPERM;
    absent.push({ date: d, permitted });
  });
  return { type, cc: Math.max(0, PAY.CC_PT - deduct), deduct, absentShifts: absent.length, absent };
}

// Lương đầy đủ 1 nhân viên theo loại
function computeSalary(emp, month) {
  const type = empTypeOf(emp);
  const empSalary = sheetData(SHEETS.SALARY).find(s => String(s.empId) === String(emp.id) && monthEq(s.month, month));
  const salesBonus = Number(empSalary && empSalary.salesBonus) || 0;
  const cc = calcAttendanceCC(emp, month);
  if (type === 'parttime') {
    const pt = calcPTPay(emp.id, month);
    return {
      type, baseSalary: 0, workHours: pt.hours, hourPay: pt.pay,
      attendanceBonus: cc.cc, ccDeduct: cc.deduct, absentShifts: cc.absentShifts || 0,
      otHours: 0, otPay: 0, salesBonus, total: pt.pay + cc.cc + salesBonus,
      confirmed: !!(empSalary && empSalary.confirmed === 'TRUE'),
    };
  }
  const base = Number(emp.salary) || PAY.FT_BASE;
  const ot = calcFTOvertime(emp.id, month);
  return {
    type, baseSalary: base, workHours: 0, hourPay: 0,
    attendanceBonus: cc.cc, ccDeduct: cc.deduct, offDays: cc.offDays || 0, paidLeave: cc.paidLeave || PAY.FT_PAID_LEAVE,
    otHours: ot.hours, otPay: ot.pay, salesBonus, total: base + cc.cc + ot.pay + salesBonus,
    confirmed: !!(empSalary && empSalary.confirmed === 'TRUE'),
  };
}

// Tính & chia quỹ thưởng doanh số theo tổng doanh thu công ty trong tháng
function computeSalesPool(totalRevenue, month) {
  const rev = Number(totalRevenue) || 0;
  const pool = PAY.SALES_POOL_BASE + Math.max(0, rev - PAY.SALES_THRESHOLD) * PAY.SALES_RATE_OVER;
  const emps = sheetData(SHEETS.EMPLOYEES).filter(e => e.role !== 'boss' && e.id);
  const fts = emps.filter(e => empTypeOf(e) === 'fulltime');
  const pts = emps.filter(e => empTypeOf(e) === 'parttime');
  const ftPool = pool * PAY.SALES_SPLIT_FT, ptPool = pool * PAY.SALES_SPLIT_PT;
  const bonuses = {};
  // FT chia đều
  if (fts.length) { const per = Math.round(ftPool / fts.length); fts.forEach(e => bonuses[e.id] = per); }
  // PT chia theo giờ (quy đổi, tối đa 180h — làm ≥180h hưởng trọn phần)
  const ptHours = pts.map(e => ({ id: e.id, h: Math.min(PAY.PT_FULL_HOURS, calcPTPay(e.id, month).hours) }));
  const totalPtH = ptHours.reduce((s, x) => s + x.h, 0);
  ptHours.forEach(x => { bonuses[x.id] = totalPtH > 0 ? Math.round(ptPool * x.h / totalPtH) : 0; });
  return { ok: true, pool: Math.round(pool), ftPool: Math.round(ftPool), ptPool: Math.round(ptPool), bonuses };
}

// Tính bonus/deduction cho 1 nhân viên
// emp (tùy chọn): nếu emp.eveningOnly là TRUE → NV chỉ làm ca tối, không có thưởng
// chuyên cần & thưởng nhiệm vụ (vì không check-in ca ngày, không làm checklist)
function calcEmpBonus(empDeductions, emp) {
  const eveningOnly = emp && (emp.eveningOnly === true ||
    String(emp.eveningOnly).toUpperCase() === 'TRUE' || String(emp.eveningOnly) === '1');
  if (eveningOnly) {
    return { attendanceBonus: 0, tasksBonus: 0 };
  }
  const attDeduct = empDeductions.filter(d => d.reason && (
    d.reason.includes('late') || d.reason.includes('early') ||
    d.reason.includes('absent') || d.reason.includes('Đi muộn') ||
    d.reason.includes('Về sớm') || d.reason.includes('Không check')
  )).reduce((s,d) => s + Number(d.amount||50000), 0);
  const taskDeduct = empDeductions.filter(d => d.reason && (
    d.reason.includes('Checklist') || d.reason.includes('checklist') || d.reason.includes('nhiệm vụ')
  )).reduce((s,d) => s + Number(d.amount||50000), 0);
  return {
    attendanceBonus: Math.max(0, 300000 - attDeduct),
    tasksBonus:      Math.max(0, 500000 - taskDeduct),
  };
}

// ─── SALARY ───────────────────────────────────────────────────────
// So khớp tháng chịu được ô Date: Google Sheets có thể lưu '2026-07' thành ngày
// 2026-07-01 → sheetData trả '2026-07-01' → so === '2026-07' bị trượt. Cắt 7 ký tự đầu.
function monthEq(v, month) { return String(v).slice(0, 7) === String(month); }

// ⚙️ CHẠY TỪ EDITOR: bỏ phạt cho 1 nhân viên. Sửa các biến ở đầu hàm rồi Run.
//   - dates: các NGÀY cần bỏ (để [] nếu muốn lọc theo lý do trong cả tháng)
//   - month: dùng khi dates=[] (bỏ theo lý do toàn tháng)
//   - reasonContains: chỉ bỏ khoản có lý do CHỨA chuỗi này (để '' = bỏ mọi lý do)
// VD nghỉ phép quên đơn: dates=['2026-08-14','2026-08-15'], reasonContains=''
// VD phạt oan do khoá giờ: dates=[], month='2026-08', reasonContains='Không check-out ca chiều'
function waiveDeductionsForDays() {
  const empId = 'ANCHA-HANG';
  const dates = [];
  const month = '2026-08';
  const reasonContains = 'Không check-out ca chiều';
  const tz = Session.getScriptTimeZone();
  const normD = v => (v instanceof Date) ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v).slice(0, 10);
  const sheet = getSheet(SHEETS.DEDUCTIONS);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const empIdx = headers.indexOf('empId');
  const dateIdx = headers.indexOf('date');
  const reasonIdx = headers.indexOf('reason');
  let deleted = 0;
  for (let i = vals.length - 1; i >= 1; i--) {
    if (String(vals[i][empIdx]) !== String(empId)) continue;
    const dv = normD(vals[i][dateIdx]);
    const okDate = dates.length ? (dates.indexOf(dv) >= 0) : (dv.slice(0, 7) === month);
    const okReason = !reasonContains || String(vals[i][reasonIdx]).indexOf(reasonContains) >= 0;
    if (okDate && okReason) { sheet.deleteRow(i + 1); deleted++; }
  }
  Logger.log('✅ Đã bỏ ' + deleted + ' khoản phạt của ' + empId +
    (dates.length ? ' ngày ' + dates.join(', ') : ' tháng ' + month) +
    (reasonContains ? ' | lý do chứa: "' + reasonContains + '"' : ''));
  return deleted;
}

// ⚙️ CHẠY 1 LẦN TỪ EDITOR: miễn toàn bộ khoản trừ TỰ ĐỘNG của 1 tháng.
// Lý do: tháng 7/2026 hệ thống còn lỗi (checklist thiếu cột shift, tháng-dạng-ngày)
// → phạt oan hàng loạt. Xoá sạch cho công bằng, từ tháng 8 chạy đúng.
// Chọn hàm này trong editor → Run. Đổi biến 'month' nếu cần tháng khác.
function clearMonthPenalties() {
  const month = '2026-07'; // ← đổi tháng ở đây nếu cần
  const tz = Session.getScriptTimeZone();
  const norm = v => (v instanceof Date) ? Utilities.formatDate(v, tz, 'yyyy-MM') : String(v).slice(0, 7);
  const sheet = getSheet(SHEETS.DEDUCTIONS);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const monthIdx = headers.indexOf('month');
  const dateIdx = headers.indexOf('date');
  let deleted = 0;
  // Xoá từ dưới lên để không lệch chỉ số dòng
  for (let i = vals.length - 1; i >= 1; i--) {
    const mMatch = monthIdx >= 0 && norm(vals[i][monthIdx]) === month;
    const dMatch = dateIdx >= 0 && norm(vals[i][dateIdx]) === month;
    if (mMatch || dMatch) { sheet.deleteRow(i + 1); deleted++; }
  }
  Logger.log('✅ Đã xoá ' + deleted + ' khoản trừ của tháng ' + month);
  return deleted;
}

function getSalaryData(data) {
  const { month } = data;
  const employees = sheetData(SHEETS.EMPLOYEES).filter(e => e.role !== 'boss' && e.id);
  const deductions = sheetData(SHEETS.DEDUCTIONS).filter(r => monthEq(r.month, month));

  const result = {};
  employees.forEach(emp => {
    const s = computeSalary(emp, month);
    result[emp.id] = Object.assign({}, s, {
      name: emp.name,
      deductions: deductions.filter(d => String(d.empId) === String(emp.id)),
    });
  });
  return { ok: true, data: result };
}

// Trả về chi tiết lương + deductions của 1 nhân viên cụ thể (dùng cho employee app)
function getEmpSalaryDetail(data) {
  const { empId, month } = data;
  const emp = sheetData(SHEETS.EMPLOYEES).find(e => String(e.id) === String(empId));
  if (!emp) return { ok: true, data: { type: 'fulltime', baseSalary: 0, attendanceBonus: 0, otHours: 0, otPay: 0, salesBonus: 0, workHours: 0, hourPay: 0, total: 0, deductions: [] } };
  const s = computeSalary(emp, month);
  // chỉ trả các khoản trừ CC/thưởng (checklist không còn trừ tiền)
  const deductions = sheetData(SHEETS.DEDUCTIONS).filter(r =>
    monthEq(r.month, month) && String(r.empId) === String(empId));
  return { ok: true, data: Object.assign({}, s, { deductions }) };
}

function saveSalesBonus(data) {
  const { month, bonuses } = data;
  const tz = Session.getScriptTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const sheet = getSheet(SHEETS.SALARY);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const empIdx = headers.indexOf('empId');
  const monthIdx = headers.indexOf('month');
  const sbIdx = headers.indexOf('salesBonus');
  // Chuẩn hoá tháng để so khớp (ô tháng có thể là chuỗi '2026-07', '2026-07-01', hoặc Date)
  const norm = v => (v instanceof Date) ? Utilities.formatDate(v, tz, 'yyyy-MM') : String(v).slice(0, 7);
  Object.entries(bonuses).forEach(([empId, amount]) => {
    const amt = Number(amount) || 0;
    // Khớp theo CẢ empId VÀ tháng (trước đây chỉ khớp empId → ghi đè lộn dòng tháng khác)
    let found = false;
    for (let i = 1; i < vals.length; i++) {
      if (String(vals[i][empIdx]) === String(empId) && norm(vals[i][monthIdx]) === String(month)) {
        sheet.getRange(i + 1, sbIdx + 1).setValue(amt);
        found = true;
        break;
      }
    }
    if (!found) appendRow(SHEETS.SALARY, { empId, month, salesBonus: amt, confirmed: 'FALSE' });
    // Gửi thông báo cho nhân viên
    if (amt > 0) {
      pushEmpNotification(empId, today, 'sales_bonus',
        `🏆 Boss đã ghi nhận thưởng doanh số tháng ${month} cho bạn: ${amt.toLocaleString('vi-VN')}đ`);
    }
  });
  return { ok: true };
}

function pushEmpNotification(empId, date, type, message) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('EmpNotifications');
  if (!sheet) {
    sheet = ss.insertSheet('EmpNotifications');
    sheet.appendRow(['empId','date','type','message','read']);
  }
  sheet.appendRow([empId, date, type, message, 'false']);
}

// ─── NHIỆM VỤ PHÁT SINH ───��──────────────────────────────────────
function assignTask(data) {
  const { empId, desc, date } = data;
  const id = uid();
  appendRow(SHEETS.ASSIGNED_TASKS, { id, empId, bossDate: date, desc, status: 'pending', doneTime: '', doneNote: '' });
  pushEmpNotification(empId, date, 'assigned_task', `📌 Boss giao việc: ${desc}`);
  return { ok: true, id };
}

function completeAssignedTask(data) {
  const { id, empId, doneNote } = data;
  const tz = Session.getScriptTimeZone();
  const doneTime = Utilities.formatDate(new Date(), tz, 'HH:mm');
  const date = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const sheet = getSheet(SHEETS.ASSIGNED_TASKS);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const idIdx = headers.indexOf('id');
  const statusIdx = headers.indexOf('status');
  const doneTimeIdx = headers.indexOf('doneTime');
  const doneNoteIdx = headers.indexOf('doneNote');
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][idIdx]) === String(id)) {
      sheet.getRange(i+1, statusIdx+1).setValue('done');
      sheet.getRange(i+1, doneTimeIdx+1).setValue(doneTime);
      sheet.getRange(i+1, doneNoteIdx+1).setValue(doneNote || '');
      break;
    }
  }
  // Thông báo Boss
  const emps = sheetData(SHEETS.EMPLOYEES);
  const emp = emps.find(e => String(e.id) === String(empId));
  const empName = emp ? emp.name : empId;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let nSheet = ss.getSheetByName('BossNotifications');
  if (!nSheet) { nSheet = ss.insertSheet('BossNotifications'); nSheet.appendRow(['date','type','message','read']); }
  nSheet.appendRow([date, 'task_done', `✅ ${empName} hoàn thành việc phát sinh: ${doneNote || 'xong'}`, 'false']);
  return { ok: true };
}

function getAssignedTasks(data) {
  const { empId } = data;
  const rows = sheetData(SHEETS.ASSIGNED_TASKS).filter(r =>
    String(r.empId) === String(empId) && r.status === 'pending'
  );
  return { ok: true, data: rows };
}

function getEmpNotifications(data) {
  const { empId } = data;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('EmpNotifications');
  if (!sheet) return { ok: true, data: [] };
  const vals = sheet.getDataRange().getValues();
  if (vals.length <= 1) return { ok: true, data: [] };
  const headers = vals[0];
  const rows = vals.slice(1).map((r, i) => {
    const obj = {};
    headers.forEach((h, j) => obj[h] = r[j]);
    obj._row = i + 2;
    return obj;
  }).filter(r => String(r.empId) === String(empId));
  return { ok: true, data: rows.reverse().slice(0, 50) };
}

function markEmpNotifRead(data) {
  const { row } = data;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('EmpNotifications');
  if (!sheet || !row) return { ok: true };
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const readCol = headers.indexOf('read') + 1;
  if (readCol > 0) sheet.getRange(row, readCol).setValue('true');
  return { ok: true };
}

function getSalesBonus(data) {
  const { empId, month } = data;
  const row = sheetData(SHEETS.SALARY).find(r => r.empId === empId && monthEq(r.month, month));
  return { ok: true, data: { amount: Number(row?.salesBonus) || 0 } };
}

// ─── GỬI BẢNG LƯƠNG CUỐI THÁNG ───────────────────────────────────
function sendMonthlySalary() {
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const month = Utilities.formatDate(now, tz, 'yyyy-MM');
  const date  = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const otRate = 26000;

  const employees = sheetData(SHEETS.EMPLOYEES).filter(e => e.role !== 'boss' && e.id);
  let bossSummary = `📊 <b>TỔNG KẾT LƯƠNG THÁNG ${month}</b>\n${'─'.repeat(28)}\n`;

  employees.forEach(emp => {
    const s = computeSalary(emp, month);
    const fmt = n => Number(n).toLocaleString('vi-VN');
    const typeLabel = s.type === 'parttime' ? 'Part-time' : 'Full-time';

    let empMsg =
      `📊 <b>BẢNG LƯƠNG THÁNG ${month}</b>\n` +
      `👤 <b>${emp.name}</b> (${typeLabel})\n` +
      `${'─'.repeat(28)}\n`;
    if (s.type === 'parttime') {
      empMsg +=
        `⏱ Giờ công: ${s.workHours}h × 26.000đ = ${fmt(s.hourPay)}đ\n` +
        `⭐ Thưởng chuyên cần: ${fmt(s.attendanceBonus)}đ\n`;
    } else {
      empMsg +=
        `💼 Lương cơ bản: ${fmt(s.baseSalary)}đ\n` +
        `🌙 Làm thêm (CN/tối/lễ ${s.otHours}h): ${fmt(s.otPay)}đ\n` +
        `⭐ Thưởng chuyên cần: ${fmt(s.attendanceBonus)}đ\n`;
    }
    empMsg +=
      `🏆 Thưởng doanh số: ${fmt(s.salesBonus)}đ\n` +
      `${'─'.repeat(28)}\n` +
      `💰 <b>TỔNG NHẬN: ${fmt(s.total)}đ</b>\n` +
      `📅 Chốt lương: ${date}`;

    pushEmpNotification(emp.id, date, 'monthly_salary', empMsg);
    bossSummary += `👤 ${emp.name} (${typeLabel}): <b>${fmt(s.total)}đ</b>\n`;
  });

  // Gửi tổng kết cho Boss qua Telegram
  sendTelegram(bossSummary);

  // Nhắn nhóm Hỗ trợ khách hàng
  const monthLabel = month.replace('-', '/');
  const groupMsg = `Các em ơi, có bảng lương rồi.\nVào App check lương tháng ${monthLabel} nhé 🎉`;
  try {
    UrlFetchApp.fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ chat_id: TG_GROUP_HTKHACH, text: groupMsg })
    });
  } catch(e) { Logger.log('Telegram nhóm lỗi: ' + e.message); }

  Logger.log('✅ Đã gửi bảng lương tháng ' + month);
}

// Chạy cuối tháng: kiểm tra nếu hôm nay là ngày cuối tháng thì gửi lương
function checkEndOfMonth() {
  const tz  = Session.getScriptTimeZone();
  const now  = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  // Nếu tomorrow sang tháng mới → hôm nay là ngày cuối tháng
  if (tomorrow.getMonth() !== today.getMonth()) {
    sendMonthlySalary();
  }
}

function confirmSalary(data) {
  const { month } = data;
  const employees = sheetData(SHEETS.EMPLOYEES);
  const sheet = getSheet(SHEETS.SALARY);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const empIdx = headers.indexOf('empId');
  const monthIdx = headers.indexOf('month');
  const confIdx = headers.indexOf('confirmed');
  const confAtIdx = headers.indexOf('confirmedAt');
  const at = new Date().toISOString();
  employees.forEach(emp => {
    // Khớp CẢ empId + tháng (trước đây chỉ khớp empId → chốt nhầm dòng tháng khác)
    let found = false;
    for (let i = 1; i < vals.length; i++) {
      if (String(vals[i][empIdx]) === String(emp.id) && monthEq(vals[i][monthIdx], month)) {
        if (confIdx >= 0)   sheet.getRange(i + 1, confIdx + 1).setValue('TRUE');
        if (confAtIdx >= 0) sheet.getRange(i + 1, confAtIdx + 1).setValue(at);
        found = true;
        break;
      }
    }
    if (!found) appendRow(SHEETS.SALARY, {
      empId: emp.id, month, salesBonus: 0, confirmed: 'TRUE', confirmedAt: at
    });
  });
  log('SALARY_CONFIRMED', `Tháng ${month} đã chốt lương`);
  return { ok: true };
}

function approveDay(data) {
  const { empId, date } = data;
  updateRow(SHEETS.CHECKIN, 'empId', empId, { approved: 'TRUE' });
  log('APPROVE_DAY', `Boss xác nhận ngày làm ${empId} - ${date}`);
  return { ok: true };
}

// ─── LEAVE REQUESTS ───────────────────────────────────────────────
function submitLeaveRequest(data) {
  const { empId, date, shift, reason, photoUrl } = data;
  if (!empId || !date || !shift || !reason) return { ok: false, error: 'Thiếu thông tin' };
  const tz = Session.getScriptTimeZone();
  const id = 'LR-' + Utilities.formatDate(new Date(), tz, 'yyyyMMddHHmmss') + '-' + String(empId);
  appendRow(SHEETS.LEAVE_REQUESTS, { id, empId, date, shift, reason, photoUrl: photoUrl || '', status: 'pending', approvedAt: '', approvedBy: '' });

  // Thông báo cho boss
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let nSheet = ss.getSheetByName('BossNotifications');
  if (!nSheet) { nSheet = ss.insertSheet('BossNotifications'); nSheet.appendRow(['date','type','message','read']); }
  const emp = sheetData(SHEETS.EMPLOYEES).find(e => String(e.id) === String(empId));
  const shiftLabel = shift === 'morning' ? 'ca sáng' : shift === 'afternoon' ? 'ca chiều' : 'cả ngày';
  nSheet.appendRow([date, 'leave_request', `🏥 ${emp?.name || empId} xin nghỉ ${shiftLabel} ngày ${date}. Lý do: ${reason}. ID: ${id}`, 'false']);

  log('LEAVE_REQUEST', `${empId} xin nghỉ ${shift} ${date}: ${reason}`);
  return { ok: true, id };
}

function getLeaveRequests(data) {
  const { month } = data;
  const rows = sheetData(SHEETS.LEAVE_REQUESTS).filter(r =>
    !month || (r.date && r.date.startsWith(month))
  );
  const employees = sheetData(SHEETS.EMPLOYEES);
  const enriched = rows.map(r => {
    const emp = employees.find(e => String(e.id) === String(r.empId));
    return { ...r, empName: emp?.name || r.empId };
  });
  return { ok: true, data: enriched };
}

function reviewLeaveRequest(data) {
  const { id, status } = data; // status: 'approved' | 'rejected'
  if (!id || !['approved','rejected'].includes(status)) return { ok: false, error: 'Dữ liệu không hợp lệ' };
  const tz = Session.getScriptTimeZone();
  const approvedAt = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
  const sheet = getSheet(SHEETS.LEAVE_REQUESTS);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const rows = sheet.getDataRange().getValues();
  const idIdx = headers.indexOf('id');
  const statusIdx = headers.indexOf('status');
  const approvedAtIdx = headers.indexOf('approvedAt');
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idIdx]) === String(id)) {
      sheet.getRange(i+1, statusIdx+1).setValue(status);
      sheet.getRange(i+1, approvedAtIdx+1).setValue(approvedAt);
      // Thông báo lại cho nhân viên
      const empId = rows[i][headers.indexOf('empId')];
      const date  = rows[i][headers.indexOf('date')];
      const shift = rows[i][headers.indexOf('shift')];
      const shiftLabel = shift === 'morning' ? 'ca sáng' : shift === 'afternoon' ? 'ca chiều' : 'cả ngày';
      const msg = status === 'approved'
        ? `✅ Nghỉ phép ${shiftLabel} ngày ${date} đã được chị DUYỆT — bạn sẽ không bị trừ thưởng chuyên cần.`
        : `❌ Nghỉ phép ${shiftLabel} ngày ${date} đã bị TỪ CHỐI. Liên hệ chị để biết thêm.`;
      pushEmpNotification(empId, date, 'leave_result', msg);
      log('LEAVE_REVIEW', `${id} → ${status}`);
      return { ok: true };
    }
  }
  return { ok: false, error: 'Không tìm thấy đơn xin nghỉ' };
}

function getMyLeaveRequests(data) {
  const { empId } = data;
  const rows = sheetData(SHEETS.LEAVE_REQUESTS)
    .filter(r => String(r.empId) === String(empId))
    .sort((a, b) => b.date > a.date ? 1 : -1);
  return { ok: true, data: rows };
}

// ─── SCHEDULE ─────────────────────────────────────────────────────
function registerSchedule(data) {
  const { empId, weekStart, schedule } = data;
  const dayKeys = ['mon','tue','wed','thu','fri','sat','sun'];
  // Xoá lịch cũ của tuần này nếu có
  const sheet = getSheet(SHEETS.SCHEDULE);
  const vals = sheet.getDataRange().getValues();
  for (let i = vals.length - 1; i >= 1; i--) {
    if (String(vals[i][0]) === String(empId) && String(vals[i][1]) === String(weekStart)) {
      sheet.deleteRow(i + 1);
    }
  }
  // Ghi lịch mới
  dayKeys.forEach(day => {
    const s = schedule[day];
    if (!s) return;
    appendRow(SHEETS.SCHEDULE, {
      empId, weekStart, day, date: s.date, shift: s.shift,
      eveningStart: s.eveningStart || '', eveningEnd: s.eveningEnd || '',
      plannedHours: s.plannedHours || 0, actualHours: '', status: 'pending'
    });
  });
  // Thông báo Boss trong app
  const emps = sheetData(SHEETS.EMPLOYEES);
  const emp = emps.find(e => String(e.id) === String(empId));
  const empName = emp ? emp.name : empId;
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let nSheet = ss.getSheetByName('BossNotifications');
  if (!nSheet) {
    nSheet = ss.insertSheet('BossNotifications');
    nSheet.appendRow(['date','type','message','read']);
  }
  nSheet.appendRow([today, 'schedule', `📅 ${empName} vừa hoàn thành đăng ký lịch làm tuần ${weekStart}`, 'false']);
  log('SCHEDULE', `${empId} đăng ký lịch tuần ${weekStart}`);
  return { ok: true };
}

// Trả về lịch đăng ký của tất cả nhân viên, dedup lấy lần cuối mỗi ngày
function reviewEarlyCheckout(data) {
  var { rowIndex, empId, date, shift, earlyMin, approved } = data;
  // Đánh dấu đã đọc notification
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var bn = ss.getSheetByName('BossNotifications');
  if (bn && rowIndex) {
    var readCol = bn.getRange(1,1,1,bn.getLastColumn()).getValues()[0].indexOf('read');
    if (readCol >= 0) bn.getRange(rowIndex, readCol+1).setValue('true');
  }
  // Nếu boss phạt → thêm deduction
  if (!approved) {
    var shiftVN = shift === 'morning' ? 'ca sáng' : shift === 'afternoon' ? 'ca chiều' : 'ca tối';
    addAutoPenalty(empId, date, 'Về sớm ' + shiftVN, 'Về sớm ' + earlyMin + ' phút — Boss không duyệt');
  }
  return { ok: true };
}

function getAllSchedule(data) {
  const { from, to } = data || {};
  var all = sheetData(SHEETS.SCHEDULE);
  if (from) all = all.filter(function(r) { return String(r.date) >= String(from); });
  if (to)   all = all.filter(function(r) { return String(r.date) <= String(to); });
  // Dedup: mỗi empId+date lấy dòng cuối
  var map = {};
  all.forEach(function(r) { map[String(r.empId) + '_' + String(r.date)] = r; });
  return { ok: true, data: Object.values(map) };
}

function getSchedule(data) {
  const { empId, weekStart } = data;
  const rows = sheetData(SHEETS.SCHEDULE).filter(r =>
    String(r.empId) === String(empId) && String(r.weekStart) === String(weekStart)
  );
  const result = {};
  rows.forEach(r => {
    result[r.day] = {
      ...r,
      eveningStart: fmtTime(r.eveningStart),
      eveningEnd:   fmtTime(r.eveningEnd),
      hasOT: !!(r.eveningStart && String(r.eveningStart) !== ''),
    };
  });
  return { ok: true, data: result };
}

function fmtTime(val) {
  if (!val || val === '') return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'HH:mm');
  }
  return String(val).slice(0, 5);
}

function getWeeklySchedule(data) {
  const { weekStart } = data;
  const rows = sheetData(SHEETS.SCHEDULE).filter(r => String(r.weekStart) === String(weekStart));
  const result = {};
  rows.forEach(r => {
    if (!result[r.empId]) result[r.empId] = {};
    result[r.empId][r.day] = {
      ...r,
      eveningStart: fmtTime(r.eveningStart),
      eveningEnd:   fmtTime(r.eveningEnd),
    };
  });
  return { ok: true, data: result };
}

function startOTShift(data) {
  const { empId, date, startTime } = data;
  const sheet = getSheet(SHEETS.SCHEDULE);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const d = new Date(date);
  const day = d.getDay();
  const dayKey = ['sun','mon','tue','wed','thu','fri','sat'][day];
  // Tính weekStart (thứ 2 của tuần đó)
  const mon = new Date(d);
  mon.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
  const weekStart = Utilities.formatDate(mon, Session.getScriptTimeZone(), 'yyyy-MM-dd');

  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === String(empId) &&
        String(vals[i][1]) === String(weekStart) &&
        String(vals[i][2]) === String(dayKey)) {
      const sIdx = headers.indexOf('status');
      const stIdx = headers.indexOf('eveningStart');
      if (sIdx >= 0) sheet.getRange(i+1, sIdx+1).setValue('started');
      if (stIdx >= 0) sheet.getRange(i+1, stIdx+1).setValue(startTime);
      break;
    }
  }
  log('OT_START', `${empId} bắt đầu ca ngoài giờ ${date} lúc ${startTime}`);
  return { ok: true };
}

function endOTShift(data) {
  const { empId, date, endTime, hours } = data;
  const sheet = getSheet(SHEETS.SCHEDULE);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const d = new Date(date);
  const day = d.getDay();
  const dayKey = ['sun','mon','tue','wed','thu','fri','sat'][day];
  const mon = new Date(d);
  mon.setDate(d.getDate() - (day === 0 ? 6 : day - 1));
  const weekStart = Utilities.formatDate(mon, Session.getScriptTimeZone(), 'yyyy-MM-dd');

  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === String(empId) &&
        String(vals[i][1]) === String(weekStart) &&
        String(vals[i][2]) === String(dayKey)) {
      const sIdx = headers.indexOf('status');
      const eIdx = headers.indexOf('eveningEnd');
      const hIdx = headers.indexOf('actualHours');
      if (sIdx >= 0) sheet.getRange(i+1, sIdx+1).setValue('done');
      if (eIdx >= 0) sheet.getRange(i+1, eIdx+1).setValue(endTime);
      if (hIdx >= 0) sheet.getRange(i+1, hIdx+1).setValue(hours);
      break;
    }
  }
  log('OT_END', `${empId} kết thúc ca ngoài giờ ${date} lúc ${endTime} — ${hours}h`);
  return { ok: true };
}

function editSchedule(data) {
  const { empId, weekStart, dayKey, date, shift, hasOT, eveningStart, eveningEnd, plannedHours } = data;
  const sheet = getSheet(SHEETS.SCHEDULE);
  const vals = sheet.getDataRange().getValues();
  let found = false;
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === String(empId) &&
        String(vals[i][1]) === String(weekStart) &&
        String(vals[i][2]) === String(dayKey)) {
      sheet.getRange(i+1, 1, 1, 10).setValues([[
        empId, weekStart, dayKey, date, shift,
        hasOT ? (eveningStart||'') : '',
        hasOT ? (eveningEnd||'') : '',
        hasOT ? (plannedHours||0) : 0,
        '', 'boss_edited'
      ]]);
      found = true;
      break;
    }
  }
  if (!found) {
    sheet.appendRow([empId, weekStart, dayKey, date, shift,
      hasOT ? (eveningStart||'') : '',
      hasOT ? (eveningEnd||'') : '',
      hasOT ? (plannedHours||0) : 0,
      '', 'boss_edited']);
  }
  log('EDIT_SCHEDULE', `Boss sửa lịch ${empId} ${dayKey} ${weekStart}: ${shift}`);
  return { ok: true };
}

function changePassword(data) {
  const { empId, passHash } = data;
  const sheet = getSheet(SHEETS.EMPLOYEES);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const idCol = headers.indexOf('id');
  const hashCol = headers.indexOf('passHash');
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][idCol]) === String(empId)) {
      sheet.getRange(i + 1, hashCol + 1).setValue(passHash);
      log('CHANGE_PASSWORD', `${empId} đổi mật khẩu`);
      return { ok: true };
    }
  }
  return { ok: false, error: 'Không tìm thấy nhân viên' };
}

function getPenalties(data) {
  const { month } = data;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Penalties');
  if (!sheet) return { ok: true, data: [] };
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const result = [];
  for (let i = 1; i < vals.length; i++) {
    const row = {};
    headers.forEach((h, j) => row[h] = vals[i][j]);
    if (String(row.month) === String(month)) result.push({
      empId: row.empId, empName: row.empName, reason: row.reason,
      date: row.date, amount: Number(row.amount)||50000,
      note: row.note||'', auto: row.auto==='auto', month: row.month
    });
  }
  return { ok: true, data: result };
}

function savePenalties(data) {
  const { month, penalties } = data;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('Penalties');
  if (!sheet) {
    sheet = ss.insertSheet('Penalties');
    sheet.appendRow(['month','empId','empName','reason','date','amount']);
  }
  // Xoá dữ liệu tháng này rồi ghi lại
  const vals = sheet.getDataRange().getValues();
  for (let i = vals.length - 1; i >= 1; i--) {
    if (String(vals[i][0]) === String(month)) sheet.deleteRow(i + 1);
  }
  penalties.forEach(p => {
    sheet.appendRow([p.month, p.empId, p.empName, p.reason, p.date||'', p.amount||50000]);
  });
  return { ok: true };
}

function approveShiftHours(data) {
  const { empId, weekStart, day, actualHours } = data;
  const sheet = getSheet(SHEETS.SCHEDULE);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][0]) === String(empId) &&
        String(vals[i][1]) === String(weekStart) &&
        String(vals[i][2]) === String(day)) {
      const hIdx = headers.indexOf('actualHours');
      const sIdx = headers.indexOf('status');
      if (hIdx >= 0) sheet.getRange(i+1, hIdx+1).setValue(actualHours);
      if (sIdx >= 0) sheet.getRange(i+1, sIdx+1).setValue('approved');
      break;
    }
  }
  log('APPROVE_HOURS', `Boss xác nhận ${empId} ${day} ${weekStart}: ${actualHours}h`);
  return { ok: true };
}

// ─── PHOTO STORAGE (Google Drive) ────────────────────────────────
function getOrCreateFolder() {
  const folderName = 'HR-Ancha-Photos';
  const folders = DriveApp.getFoldersByName(folderName);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
}

function uploadPhoto(data) {
  const { empId, date, type, label, base64, mimeType } = data;
  if (!base64) return { ok: false, error: 'Không có dữ liệu ảnh' };
  try {
    const folder = getOrCreateFolder();
    const blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType || 'image/jpeg', `${empId}_${type}_${Date.now()}.jpg`);
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    const url = `https://drive.google.com/uc?export=view&id=${file.getId()}`;
    appendRow(SHEETS.PHOTOS, {
      empId, date, time: new Date().toTimeString().slice(0,5),
      type, label: label || type,
      url, driveId: file.getId(),
      expires: Utilities.formatDate(new Date(Date.now() + 7*86400000), Session.getScriptTimeZone(), 'yyyy-MM-dd')
    });
    return { ok: true, url };
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

// ─── CHUNKED UPLOAD (ảnh lớn chia thành nhiều phần nhỏ) ─────────────
function uploadChunk(data) {
  const { uuid, chunk, index } = data;
  if (!uuid || chunk === undefined || index === undefined) return { ok: false, error: 'Thiếu tham số' };
  try {
    CacheService.getScriptCache().put(`chunk_${uuid}_${index}`, chunk, 21600);
    return { ok: true };
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

function finalizeUpload(data) {
  const { uuid, totalChunks, empId, date, type, label } = data;
  try {
    const cache = CacheService.getScriptCache();
    let base64 = '';
    for (let i = 0; i < totalChunks; i++) {
      const chunk = cache.get(`chunk_${uuid}_${i}`);
      if (!chunk) return { ok: false, error: `Mất chunk ${i}` };
      base64 += chunk;
    }
    const folder = getOrCreateFolder();
    const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', `${empId}_${type}_${Date.now()}.jpg`);
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    const url = `https://drive.google.com/uc?export=view&id=${file.getId()}`;
    appendRow(SHEETS.PHOTOS, {
      empId, date, time: new Date().toTimeString().slice(0,5),
      type, label: label || type,
      url, driveId: file.getId(),
      expires: Utilities.formatDate(new Date(Date.now() + 7*86400000), Session.getScriptTimeZone(), 'yyyy-MM-dd')
    });
    return { ok: true, url };
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

function getPhotos(data) {
  const { date, days } = data;
  const rows = sheetData(SHEETS.PHOTOS);
  if (!date) return { ok: true, data: rows };
  // Lấy ảnh trong khoảng `days` ngày gần nhất
  const from = new Date(date);
  from.setDate(from.getDate() - (days || 6));
  const fromStr = Utilities.formatDate(from, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return { ok: true, data: rows.filter(r => r.date >= fromStr && r.date <= date) };
}

function cleanOldPhotos() {
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const sheet = getSheet(SHEETS.PHOTOS);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const expiresIdx = headers.indexOf('expires');
  const driveIdIdx = headers.indexOf('driveId');
  let deleted = 0;
  for (let i = vals.length - 1; i >= 1; i--) {
    const expires = String(vals[i][expiresIdx]);
    if (expires && expires < today) {
      try { DriveApp.getFileById(vals[i][driveIdIdx]).setTrashed(true); } catch(e) {}
      sheet.deleteRow(i + 1);
      deleted++;
    }
  }
  return { ok: true, deleted };
}

// ─── SETUP TẤT CẢ TRIGGERS — chạy 1 lần duy nhất ────────────────
// Chị vào Apps Script → chọn function setupAllTriggers → bấm Run
function setupAllTriggers() {
  const MANAGED = [
    'notifyBossShiftSummary',
    'checkDailyAttendance',
    'remindScheduleRegistration',
    'dailyCleanup',
    'checkEndOfMonth',
  ];
  // Xóa tất cả trigger cũ của các function này để tránh trùng
  ScriptApp.getProjectTriggers().forEach(t => {
    if (MANAGED.includes(t.getHandlerFunction())) ScriptApp.deleteTrigger(t);
  });

  // 🌅 Ca sáng: 6h30–7h30 → atHour(6) = 6:00–7:00, nearestHour gần nhất là 7
  ScriptApp.newTrigger('notifyBossShiftSummary').timeBased().everyDays(1).atHour(7).create();

  // 🌆 Ca trưa: 12h–13h
  ScriptApp.newTrigger('notifyBossShiftSummary').timeBased().everyDays(1).atHour(12).create();

  // 🌙 Ca tối: 18h30–19h30 → atHour(19)
  ScriptApp.newTrigger('notifyBossShiftSummary').timeBased().everyDays(1).atHour(19).create();

  // ⏰ Chấm công tự động: 23h30
  ScriptApp.newTrigger('checkDailyAttendance').timeBased().everyDays(1).atHour(23).create();

  // 📅 Nhắc đăng ký lịch: Chủ Nhật 15h, 19h, 22h
  ScriptApp.newTrigger('remindScheduleRegistration').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(15).create();
  ScriptApp.newTrigger('remindScheduleRegistration').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(19).create();
  ScriptApp.newTrigger('remindScheduleRegistration').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(22).create();

  // 🧹 Dọn ảnh cũ: 2h sáng
  ScriptApp.newTrigger('dailyCleanup').timeBased().everyDays(1).atHour(2).create();

  // 💰 Kiểm tra cuối tháng — gửi bảng lương: 23h (sau khi nhân viên đã checkout ca tối)
  ScriptApp.newTrigger('checkEndOfMonth').timeBased().everyDays(1).atHour(23).create();

  Logger.log('✅ Đã tạo xong ' + ScriptApp.getProjectTriggers().length + ' triggers.');
}

function setupDailyCleanup() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'dailyCleanup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyCleanup').timeBased().everyDays(1).atHour(2).create();
}

function dailyCleanup() {
  cleanOldPhotos();
}

function getMySubmissions(data) {
  const { empId } = data;
  const rows = sheetData(SHEETS.SUBMISSIONS).filter(r => r.empId === empId);
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 30);
  return { ok: true, data: rows.filter(r => new Date(r.date) >= cutoff) };
}

function getMyCheckin(data) {
  const { empId } = data;
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 30);
  const rows = sheetData(SHEETS.CHECKIN).filter(r => String(r.empId) === String(empId) && new Date(r.date) >= cutoff);
  return { ok: true, data: rows };
}

function getMySupply(data) {
  const { empId } = data;
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 30);
  const rows = sheetData(SHEETS.SUPPLY).filter(r => r.empId === empId && new Date(r.date) >= cutoff);
  return { ok: true, data: rows };
}

// ─── SUBMISSIONS (Checklist confirmation) ─────────────────────────
function createSubmission(data) {
  const { empId, date, shift, totalTasks, doneTasks } = data;
  const id = `SUB-${empId}-${date}-${Date.now()}`;
  appendRow(SHEETS.SUBMISSIONS, { id, empId, date, shift: shift || '', time: new Date().toTimeString().slice(0,5), totalTasks, doneTasks, status: 'pending', reviewedAt: '' });
  const emps = sheetData(SHEETS.EMPLOYEES);
  const emp = emps.find(e => e.id === empId);
  const empName = emp ? emp.name : empId;
  sendTelegram(`📋 <b>Checklist cần xác nhận</b>\n👤 ${empName}\n📅 ${date}\n✅ Hoàn thành: <b>${doneTasks}/${totalTasks}</b> việc\n\n👉 Vào Boss Dashboard → 🔔 Thông Báo để xác nhận`);
  return { ok: true };
}

function getPendingSubmissions(data) {
  const rows = sheetData(SHEETS.SUBMISSIONS).filter(r => r.status === 'pending');
  const emps = sheetData(SHEETS.EMPLOYEES);
  const result = rows.map(r => {
    const emp = emps.find(e => e.id === r.empId);
    return { ...r, empName: emp ? emp.name : r.empId };
  });
  return { ok: true, data: result };
}

function reviewSubmission(data) {
  const { id, approved, empId, date } = data;
  const sheet = getSheet(SHEETS.SUBMISSIONS);
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0];
  const idIdx = headers.indexOf('id');
  const statusIdx = headers.indexOf('status');
  const reviewedAtIdx = headers.indexOf('reviewedAt');
  for (let i = 1; i < vals.length; i++) {
    if (vals[i][idIdx] === id) {
      sheet.getRange(i+1, statusIdx+1).setValue(approved ? 'approved' : 'rejected');
      sheet.getRange(i+1, reviewedAtIdx+1).setValue(new Date().toTimeString().slice(0,5));
      break;
    }
  }
  if (!approved) {
    // CHỈ CẢNH BÁO — không tự trừ tiền (checklist không gắn tiền trong cơ chế mới)
    const emps = sheetData(SHEETS.EMPLOYEES);
    const emp = emps.find(e => e.id === empId);
    const empName = emp ? emp.name : empId;
    sendTelegram(`📋 <b>Checklist chưa đạt</b>\n👤 ${empName}\n📅 ${date}\n(Chỉ nhắc nhở — không trừ tiền tự động)`);
  }
  return { ok: true };
}

function getBossNotifications() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('BossNotifications');
  if (!sheet) return { ok: true, data: [] };
  const vals = sheet.getDataRange().getValues();
  if (vals.length <= 1) return { ok: true, data: [] };
  const headers = vals[0];
  const rows = vals.slice(1).map((r, i) => {
    const obj = {};
    headers.forEach((h, j) => obj[h] = r[j]);
    obj._row = i + 2;
    return obj;
  });
  // Trả 30 ngày gần nhất, mới nhất lên đầu
  return { ok: true, data: rows.reverse().slice(0, 30) };
}

function markBossNotifRead(data) {
  const { row } = data;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('BossNotifications');
  if (!sheet || !row) return { ok: true };
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const readCol = headers.indexOf('read') + 1;
  if (readCol > 0) sheet.getRange(row, readCol).setValue('true');
  return { ok: true };
}

// ─── TỌA ĐỘ VĂN PHÒNG — lưu trên server để mọi thiết bị đọc được ──
function saveOfficeLocation(data) {
  const { lat, lng, ip, savedBy } = data;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEETS.CONFIG);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.CONFIG);
    sheet.getRange(1, 1, 1, 3).setValues([['key', 'value', 'updatedAt']]);
  }
  const rows = sheet.getDataRange().getValues();
  const headers = rows[0];
  const keyCol = headers.indexOf('key');
  const valCol = headers.indexOf('value');
  const tsCol  = headers.indexOf('updatedAt');
  const now = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  const pairs = [];
  if (lat) pairs.push(['officeLat', String(lat)]);
  if (lng) pairs.push(['officeLng', String(lng)]);
  if (ip)  pairs.push(['officeIP',  String(ip)]);
  pairs.forEach(([k, v]) => {
    let found = false;
    for (let r = 1; r < rows.length; r++) {
      if (String(rows[r][keyCol]) === k) {
        sheet.getRange(r + 1, valCol + 1).setValue(v);
        sheet.getRange(r + 1, tsCol  + 1).setValue(now);
        found = true; break;
      }
    }
    if (!found) sheet.appendRow([k, v, now]);
  });
  return { ok: true, lat, lng, ip };
}

function getOfficeLocation() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.CONFIG);
  if (!sheet) return { ok: true, lat: 21.020672, lng: 105.8177024, ip: '' };
  const rows = sheet.getDataRange().getValues();
  const headers = rows[0];
  const keyCol = headers.indexOf('key');
  const valCol = headers.indexOf('value');
  let lat = 21.020672, lng = 105.8177024, ip = '';
  const parseCoord = function(v) {
    var n = parseFloat(String(v).replace(',', '.'));
    if (!n) return 0;
    // Nếu bị lưu nhân 10^7 (ví dụ 210589846 thay vì 21.0589846)
    if (Math.abs(n) > 1000) n = n / 10000000;
    return n;
  };
  for (let r = 1; r < rows.length; r++) {
    const k = String(rows[r][keyCol]);
    if (k === 'officeLat') { const v = parseCoord(rows[r][valCol]); if (v) lat = v; }
    if (k === 'officeLng') { const v = parseCoord(rows[r][valCol]); if (v) lng = v; }
    if (k === 'officeIP')  ip = String(rows[r][valCol]) || ip;
  }
  return { ok: true, lat, lng, ip };
}
