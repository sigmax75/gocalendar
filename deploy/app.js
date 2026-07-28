(function() {
  'use strict';

  // Constants
  var COLOR_MAP = {
    '1': '#7986cb', '2': '#33b679', '3': '#8e24aa', '4': '#e67c73',
    '5': '#f6bf26', '6': '#f4511e', '7': '#039be5', '8': '#616161',
    '9': '#3f51b5', '10': '#0b8043', '11': '#d50000'
  };
  var DEFAULT_EVENT_COLOR = '#1a73e8';
  var API_BASE = 'https://www.googleapis.com/calendar/v3';
  var WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
  var SCOPES = 'https://www.googleapis.com/auth/calendar openid';
  var MEMO_DEBOUNCE_MS = 500;

  // State
  var currentYear = new Date().getFullYear();
  var currentMonth = new Date().getMonth();
  var editingEventId = null;
  var tokenClient = null;
  var memoTimers = {};
  var currentLayout = { cellHeight: 120 };
  var allEvents = [];
  var dayDetailSelectedDate = null;

  // DOM references
  var settingsScreen = document.getElementById('settings-screen');
  var calendarScreen = document.getElementById('calendar-screen');
  var clientIdInput = document.getElementById('client-id-input');
  var calendarIdInput = document.getElementById('calendar-id-input');
  var settingsSaveBtn = document.getElementById('settings-save-btn');
  var settingsBtn = document.getElementById('settings-btn');
  var logoutBtn = document.getElementById('logout-btn');
  var yearSelect = document.getElementById('year-select');
  var monthNavLabel = document.getElementById('month-nav-label');
  var prevMonthBtn = document.getElementById('prev-month-btn');
  var nextMonthBtn = document.getElementById('next-month-btn');
  var monthButtonsContainer = document.getElementById('month-buttons');
  var calendarsContainer = document.getElementById('calendars-container');
  var loadingOverlay = document.getElementById('loading-overlay');
  var eventModal = document.getElementById('event-modal');
  var modalTitle = document.getElementById('modal-title');
  var eventTitleInput = document.getElementById('event-title-input');
  var eventStartInput = document.getElementById('event-start-input');
  var eventEndInput = document.getElementById('event-end-input');
  var eventDescInput = document.getElementById('event-desc-input');
  var modalSaveBtn = document.getElementById('modal-save-btn');
  var modalDeleteBtn = document.getElementById('modal-delete-btn');
  var modalCancelBtn = document.getElementById('modal-cancel-btn');
  var dayDetailOverlay = document.getElementById('day-detail-overlay');
  var dayDetailTitle = document.getElementById('day-detail-title');
  var dayDetailList = document.getElementById('day-detail-list');
  var dayDetailClose = document.getElementById('day-detail-close');
  var dayDetailAdd = document.getElementById('day-detail-add');
  // Utility functions
  function getCalendarId() {
    return localStorage.getItem('goCalendarId') || '';
  }
  function getClientId() {
    return localStorage.getItem('goClientId') || '';
  }
  function getAccessToken() {
    return sessionStorage.getItem('goAccessToken') || '';
  }
  function setAccessToken(token) {
    sessionStorage.setItem('goAccessToken', token);
  }
  function showLoading() { loadingOverlay.classList.remove('hidden'); }
  function hideLoading() { loadingOverlay.classList.add('hidden'); }
  function padZero(n) {
    return n < 10 ? '0' + n : '' + n;
  }
  function toLocalDatetimeString(date) {
    var y = date.getFullYear();
    var m = padZero(date.getMonth() + 1);
    var d = padZero(date.getDate());
    var h = padZero(date.getHours());
    var min = padZero(date.getMinutes());
    return y + '-' + m + '-' + d + 'T' + h + ':' + min;
  }
  function getEventColor(event) {
    if (event.colorId && COLOR_MAP[event.colorId]) {
      return COLOR_MAP[event.colorId];
    }
    return DEFAULT_EVENT_COLOR;
  }

  // Screen management
  function showSettings() {
    settingsScreen.classList.remove('hidden');
    calendarScreen.classList.add('hidden');
    eventModal.classList.add('hidden');
    clientIdInput.value = getClientId();
    calendarIdInput.value = getCalendarId();
  }
  function showCalendar() {
    settingsScreen.classList.add('hidden');
    calendarScreen.classList.remove('hidden');
  }

  // Auth (Google Identity Services)
  function handleAuthResponse(response) {
    if (response.error) {
      console.error('Auth error:', response);
      alert('認証に失敗しました: ' + (response.error_description || response.error));
      return;
    }
    setAccessToken(response.access_token);
    fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { 'Authorization': 'Bearer ' + response.access_token }
      })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d.sub) localStorage.setItem('goUserId', d.sub);
      })
      .catch(function() {})
      .finally(function() { showCalendar(); renderAll(); });
  }
  function initTokenClient() {
    var clientId = getClientId();
    if (!clientId) return;
    if (typeof google === 'undefined' || !google.accounts || !google.accounts.oauth2) {
      // GIS未読み込み — リトライ
      var retryCount = 0;
      var retryInterval = setInterval(function() {
        retryCount++;
        if (typeof google !== 'undefined' && google.accounts && google.accounts.oauth2) {
          clearInterval(retryInterval);
          tokenClient = google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: SCOPES,
            callback: handleAuthResponse
          });
          tokenClient.requestAccessToken();
        } else if (retryCount > 50) {
          clearInterval(retryInterval);
          alert('Google認証ライブラリの読み込みに失敗しました。ページを再読み込みしてください。');
        }
      }, 100);
      return;
    }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      callback: handleAuthResponse
    });
  }
  function requestToken() {
    if (!tokenClient) { initTokenClient(); }
    if (tokenClient) { tokenClient.requestAccessToken(); }
  }
  function logout() {
    var token = getAccessToken();
    if (token) {
      google.accounts.oauth2.revoke(token, function() {
        console.log('Token revoked');
      });
    }
    sessionStorage.removeItem('goAccessToken');
    showSettings();
  }

  // API helpers
  function apiRequest(method, path, body, callback) {
    var token = getAccessToken();
    if (!token) { requestToken(); return; }
    var xhr = new XMLHttpRequest();
    xhr.open(method, API_BASE + path, true);
    xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== 4) return;
      if (xhr.status === 401) {
        sessionStorage.removeItem('goAccessToken');
        requestToken();
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        var data = null;
        if (xhr.responseText) {
          try { data = JSON.parse(xhr.responseText); } catch(e) { data = null; }
        }
        if (callback) callback(null, data);
      } else {
        var errMsg = 'API Error: ' + xhr.status;
        try {
          var errData = JSON.parse(xhr.responseText);
          if (errData.error && errData.error.message) errMsg = errData.error.message;
        } catch(e) {}
        if (callback) callback(errMsg, null);
      }
    };
    xhr.send(body ? JSON.stringify(body) : null);
  }

  function fetchEvents(startDate, endDate, callback) {
    var calId = encodeURIComponent(getCalendarId());
    var timeMin = startDate.toISOString();
    var timeMax = endDate.toISOString();
    var path = '/calendars/' + calId + '/events?timeMin=' + timeMin +
      '&timeMax=' + timeMax + '&singleEvents=true&orderBy=startTime&maxResults=2500';
    apiRequest('GET', path, null, function(err, data) {
      if (err) {
        console.error('Failed to fetch events:', err);
        callback([]);
        return;
      }
      callback(data && data.items ? data.items : []);
    });
  }
  function createEvent(eventBody, callback) {
    var calId = encodeURIComponent(getCalendarId());
    apiRequest('POST', '/calendars/' + calId + '/events', eventBody, callback);
  }
  function updateEvent(eventId, eventBody, callback) {
    var calId = encodeURIComponent(getCalendarId());
    apiRequest('PATCH', '/calendars/' + calId + '/events/' + encodeURIComponent(eventId), eventBody, callback);
  }
  function deleteEvent(eventId, callback) {
    var calId = encodeURIComponent(getCalendarId());
    apiRequest('DELETE', '/calendars/' + calId + '/events/' + encodeURIComponent(eventId), null, callback);
  }

  // Memo API
  function saveMemo(year, month, memo) {
    var uid = localStorage.getItem('goUserId') || '';
    if (!uid) return;
    fetch('memo_api.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ year: year, month: month, memo: memo, uid: localStorage.getItem('goUserId') || '' })
    }).then(function(res) {
        if (!res.ok) console.error('Memo save failed: HTTP ' + res.status);
    }).catch(function(err) {
        console.error('Memo save error:', err);
    });
  }

  function loadMemo(year, month, textarea) {
    var uid = localStorage.getItem('goUserId') || '';
    if (!uid) return;
    fetch('memo_api.php?year=' + year + '&month=' + month + '&uid=' + encodeURIComponent(uid), {
      headers: {  }
    }).then(function(res) {
      return res.json();
    }).then(function(data) {
      if (data.memo) textarea.value = data.memo;
    }).catch(function(err) {
      console.error('Memo load error:', err);
    });
  }

  // Year dropdown
  function buildYearSelect() {
    yearSelect.innerHTML = '';
    var thisYear = new Date().getFullYear();
    for (var y = thisYear - 2; y <= thisYear + 2; y++) {
      var opt = document.createElement('option');
      opt.value = y;
      opt.textContent = y + '年';
      if (y === currentYear) opt.selected = true;
      yearSelect.appendChild(opt);
    }
  }

  // Month buttons (1-12)
  function buildMonthButtons() {
    monthButtonsContainer.innerHTML = '';
    for (var m = 0; m < 12; m++) {
      var btn = document.createElement('button');
      btn.className = 'month-btn';
      btn.textContent = (m + 1) + '月';
      btn.setAttribute('data-month', m);
      if (m === currentMonth) btn.classList.add('active');
      btn.addEventListener('click', (function(month) {
        return function() { currentMonth = month; renderAll(); };
      })(m));
      monthButtonsContainer.appendChild(btn);
    }
  }
  function updateMonthButtons() {
    var btns = monthButtonsContainer.querySelectorAll('.month-btn');
    for (var i = 0; i < btns.length; i++) {
      var m = parseInt(btns[i].getAttribute('data-month'), 10);
      if (m === currentMonth) { btns[i].classList.add('active'); }
      else { btns[i].classList.remove('active'); }
    }
  }
  function updateMonthNavLabel() {
    monthNavLabel.textContent = (currentMonth + 1) + '月';
  }

  // Calendar grid rendering
  function getDaysInMonth(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }
  function getFirstDayOfWeek(year, month) {
    return new Date(year, month, 1).getDay();
  }
  function isToday(year, month, day) {
    var now = new Date();
    return now.getFullYear() === year && now.getMonth() === month && now.getDate() === day;
  }

  function getEventsForDate(events, year, month, day) {
    var dateStr = year + '-' + padZero(month + 1) + '-' + padZero(day);
    var result = [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      var start = ev.start && (ev.start.dateTime || ev.start.date);
      var end = ev.end && (ev.end.dateTime || ev.end.date);
      if (!start) continue;
      var startDate = start.substring(0, 10);
      var endDate = end ? end.substring(0, 10) : startDate;
      if (ev.start.date && !ev.start.dateTime) {
        var endD = new Date(endDate);
        endD.setDate(endD.getDate() - 1);
        endDate = endD.getFullYear() + '-' + padZero(endD.getMonth() + 1) + '-' + padZero(endD.getDate());
      }
      if (dateStr >= startDate && dateStr <= endDate) {
        result.push(ev);
      }
    }
    return result;
  }

  function createDayCell(year, month, day, isOtherMonth, events) {
    var cell = document.createElement('div');
    cell.className = 'day-cell';
    if (isOtherMonth) cell.classList.add('other-month');
    var dayNum = document.createElement('div');
    dayNum.className = 'day-number';
    dayNum.textContent = day;
    var dow = new Date(year, month, day).getDay();
    if (dow === 0) dayNum.classList.add('sun');
    if (dow === 6) dayNum.classList.add('sat');
    if (!isOtherMonth && isToday(year, month, day)) dayNum.classList.add('today');

    // Past day / today cell styling
    var cellDate = new Date(year, month, day);
    var today = new Date();
    today.setHours(0, 0, 0, 0);

    if (!isOtherMonth) {
        if (cellDate < today) {
            cell.classList.add('past-day');
        }
        if (isToday(year, month, day)) {
            cell.classList.add('today-cell');
        }
    }

    cell.appendChild(dayNum);
    var eventsContainer = document.createElement('div');
    eventsContainer.className = 'day-events';

    for (var i = 0; i < events.length; i++) {
      var bar = document.createElement('div');
      bar.className = 'event-bar';
      bar.style.backgroundColor = getEventColor(events[i]);
      var timeStr = '';
      if (events[i].start && events[i].start.dateTime) {
          timeStr = events[i].start.dateTime.substring(11, 16) + ' ';
      }
      bar.textContent = timeStr + (events[i].summary || '(無題)');
      bar.title = timeStr + (events[i].summary || '(無題)');
      bar.addEventListener('click', (function(ev) {
        return function(e) { e.stopPropagation(); openEditModal(ev); };
      })(events[i]));
      eventsContainer.appendChild(bar);
    }

    cell.appendChild(eventsContainer);
    if (!isOtherMonth) {
      dayNum.addEventListener('click', (function(y, m, d) {
        return function(e) {
          e.stopPropagation();
          openAddModal(y, m, d);
        };
      })(year, month, day));
      cell.addEventListener('click', (function(y, m, d) {
        return function() { showDayDetail(y, m, d, allEvents); };
      })(year, month, day));
    }
    return cell;
  }

  function buildMonthBlock(year, month, events) {
    var block = document.createElement('div');
    block.className = 'month-block';
    var calArea = document.createElement('div');
    calArea.className = 'month-calendar';
    var title = document.createElement('div');
    title.className = 'month-block-title';
    title.textContent = (month + 1) + '月';
    calArea.appendChild(title);
    var grid = document.createElement('div');
    grid.className = 'calendar-grid';
    var weekdayRow = document.createElement('div');
    weekdayRow.className = 'calendar-weekdays';
    for (var w = 0; w < 7; w++) {
      var wd = document.createElement('div');
      wd.className = 'weekday';
      if (w === 0) wd.classList.add('sun');
      if (w === 6) wd.classList.add('sat');
      wd.textContent = WEEKDAYS[w];
      weekdayRow.appendChild(wd);
    }
    grid.appendChild(weekdayRow);
    var daysContainer = document.createElement('div');
    daysContainer.className = 'calendar-days';
    var daysInMonth = getDaysInMonth(year, month);
    var firstDay = getFirstDayOfWeek(year, month);
    var totalCells = firstDay + daysInMonth;
    var rowCount = Math.ceil(totalCells / 7);
    daysContainer.style.setProperty('--row-count', rowCount);
    var prevMonth = month === 0 ? 11 : month - 1;
    var prevYear = month === 0 ? year - 1 : year;
    var prevDays = getDaysInMonth(prevYear, prevMonth);
    for (var p = firstDay - 1; p >= 0; p--) {
      var cell = createDayCell(prevYear, prevMonth, prevDays - p, true, []);
      daysContainer.appendChild(cell);
    }
    for (var d = 1; d <= daysInMonth; d++) {
      var dayEvents = getEventsForDate(events, year, month, d);
      var cell = createDayCell(year, month, d, false, dayEvents);
      daysContainer.appendChild(cell);
    }
    var remaining = rowCount * 7 - (firstDay + daysInMonth);
    var nextMonth = month === 11 ? 0 : month + 1;
    var nextYear = month === 11 ? year + 1 : year;
    for (var n = 1; n <= remaining; n++) {
      var cell = createDayCell(nextYear, nextMonth, n, true, []);
      daysContainer.appendChild(cell);
    }
    grid.appendChild(daysContainer);
    calArea.appendChild(grid);
    block.appendChild(calArea);

    // Memo area
    var memoContainer = document.createElement('div');
    memoContainer.className = 'month-memo-container';
    var memoLabel = document.createElement('div');
    memoLabel.className = 'month-memo-label';
    memoLabel.textContent = (month + 1) + '月 メモ';
    memoContainer.appendChild(memoLabel);
    var memoArea = document.createElement('textarea');
    memoArea.className = 'month-memo';
    memoArea.placeholder = 'メモを入力...';
    var memoKey = 'memo_' + year + '_' + padZero(month + 1);
    loadMemo(year, month + 1, memoArea);
    memoArea.addEventListener('input', (function(y, m, key) {
      return function() {
        var self = this;
        if (memoTimers[key]) clearTimeout(memoTimers[key]);
        memoTimers[key] = setTimeout(function() {
          saveMemo(y, m, self.value);
        }, MEMO_DEBOUNCE_MS);
      };
    })(year, month + 1, memoKey));
    memoContainer.appendChild(memoArea);
    block.appendChild(memoContainer);
    return block;
  }


  // Day Detail
  function getDayOfWeekName(year, month, day) {
    return WEEKDAYS[new Date(year, month, day).getDay()];
  }

  function buildDayDetailItems(events, year, month, day) {
    var dayEvents = getEventsForDate(events, year, month, day);
    dayEvents.sort(function(a, b) {
      var aIsAllDay = a.start.date && !a.start.dateTime;
      var bIsAllDay = b.start.date && !b.start.dateTime;
      if (aIsAllDay && !bIsAllDay) return -1;
      if (!aIsAllDay && bIsAllDay) return 1;
      var aTime = a.start.dateTime || a.start.date || "";
      var bTime = b.start.dateTime || b.start.date || "";
      return aTime < bTime ? -1 : aTime > bTime ? 1 : 0;
    });
    return dayEvents;
  }

  function renderDayDetailList(container, dayEvents) {
    container.innerHTML = "";
    if (dayEvents.length === 0) {
      var empty = document.createElement("div");
      empty.className = "day-detail-empty";
      empty.textContent = "予定はありません";
      container.appendChild(empty);
      return;
    }
    for (var i = 0; i < dayEvents.length; i++) {
      var ev = dayEvents[i];
      var item = document.createElement("div");
      item.className = "day-detail-item";
      var colorBar = document.createElement("div");
      colorBar.className = "day-detail-color";
      colorBar.style.backgroundColor = getEventColor(ev);
      item.appendChild(colorBar);
      var info = document.createElement("div");
      info.className = "day-detail-info";
      var timeEl = document.createElement("div");
      timeEl.className = "day-detail-time";
      if (ev.start.dateTime) {
        var startTime = ev.start.dateTime.substring(11, 16);
        var endTime = ev.end && ev.end.dateTime ? ev.end.dateTime.substring(11, 16) : "";
        timeEl.textContent = startTime + (endTime ? " - " + endTime : "");
      } else {
        timeEl.textContent = "終日";
      }
      info.appendChild(timeEl);
      var summaryEl = document.createElement("div");
      summaryEl.className = "day-detail-summary";
      summaryEl.textContent = ev.summary || "(無題)";
      info.appendChild(summaryEl);
      item.appendChild(info);
      item.addEventListener("click", (function(event) {
        return function(e) {
          e.stopPropagation();
          closeDayDetailOverlay();
          openEditModal(event);
        };
      })(ev));
      container.appendChild(item);
    }
  }

  function isMemoBeside() {
    var block = document.querySelector('.month-block');
    if (!block) return false;
    var style = window.getComputedStyle(block);
    var columns = style.getPropertyValue('grid-template-columns');
    return columns && columns.indexOf(' ') !== -1;
  }

  function showDayDetail(year, month, day, events) {
    dayDetailSelectedDate = { year: year, month: month, day: day };
    var dow = getDayOfWeekName(year, month, day);
    var titleText = (month + 1) + "月" + day + "日（" + dow + "）の予定";
    var dayEvents = buildDayDetailItems(events, year, month, day);
    if (!isMemoBeside()) {
      dayDetailTitle.textContent = titleText;
      renderDayDetailList(dayDetailList, dayEvents);
      dayDetailAdd.onclick = function() {
        closeDayDetailOverlay();
        openAddModal(year, month, day);
      };
      dayDetailOverlay.classList.remove("hidden");
    } else {
      var blocks = calendarsContainer.querySelectorAll(".month-block");
      var oldPanels = document.querySelectorAll(".day-detail-panel");
      for (var p = 0; p < oldPanels.length; p++) {
        oldPanels[p].parentNode.removeChild(oldPanels[p]);
      }
      var targetBlock = null;
      for (var b = 0; b < blocks.length; b++) {
        var blockTitle = blocks[b].querySelector(".month-block-title");
        if (blockTitle && blockTitle.textContent === (month + 1) + "月") {
          targetBlock = blocks[b];
          break;
        }
      }
      if (!targetBlock) return;
      var memoContainer = targetBlock.querySelector(".month-memo-container");
      if (!memoContainer) return;
      var panel = document.createElement("div");
      panel.className = "day-detail-panel";
      var panelTitle = document.createElement("div");
      panelTitle.className = "day-detail-title";
      panelTitle.textContent = titleText;
      panel.appendChild(panelTitle);
      var panelList = document.createElement("div");
      panelList.className = "day-detail-list";
      renderDayDetailList(panelList, dayEvents);
      panel.appendChild(panelList);
      var addBtn = document.createElement("button");
      addBtn.className = "day-detail-add";
      addBtn.textContent = "+ 予定を追加";
      addBtn.addEventListener("click", function() {
        openAddModal(year, month, day);
      });
      panel.appendChild(addBtn);
      memoContainer.appendChild(panel);
    }
  }

  function closeDayDetailOverlay() {
    dayDetailOverlay.classList.add("hidden");
  }

  // Modal
  function openAddModal(year, month, day) {
    editingEventId = null;
    modalTitle.textContent = '予定を追加';
    eventTitleInput.value = '';
    var startDate = new Date(year, month, day, 9, 0);
    var endDate = new Date(year, month, day, 10, 0);
    eventStartInput.value = toLocalDatetimeString(startDate);
    eventEndInput.value = toLocalDatetimeString(endDate);
    eventDescInput.value = '';
    modalDeleteBtn.classList.add('hidden');
    eventModal.classList.remove('hidden');
    eventTitleInput.focus();
  }

  function openEditModal(event) {
    editingEventId = event.id;
    modalTitle.textContent = '予定を編集';
    eventTitleInput.value = event.summary || '';
    eventDescInput.value = event.description || '';
    if (event.start.dateTime) {
      eventStartInput.value = toLocalDatetimeString(new Date(event.start.dateTime));
    } else if (event.start.date) {
      var sd = new Date(event.start.date + 'T09:00:00');
      eventStartInput.value = toLocalDatetimeString(sd);
    }
    if (event.end.dateTime) {
      eventEndInput.value = toLocalDatetimeString(new Date(event.end.dateTime));
    } else if (event.end.date) {
      var ed = new Date(event.end.date + 'T10:00:00');
      eventEndInput.value = toLocalDatetimeString(ed);
    }
    modalDeleteBtn.classList.remove('hidden');
    eventModal.classList.remove('hidden');
    eventTitleInput.focus();
  }

  function closeModal() {
    eventModal.classList.add('hidden');
    editingEventId = null;
  }

  function saveEvent() {
    var title = eventTitleInput.value.trim();
    if (!title) {
      alert('タイトルを入力してください');
      eventTitleInput.focus();
      return;
    }
    var startVal = eventStartInput.value;
    var endVal = eventEndInput.value;
    if (!startVal || !endVal) {
      alert('開始日時と終了日時を入力してください');
      return;
    }
    if (new Date(endVal) <= new Date(startVal)) {
      alert('終了日時は開始日時より後に設定してください。');
      return;
    }
    var body = {
      summary: title,
      description: eventDescInput.value.trim(),
      start: { dateTime: new Date(startVal).toISOString(), timeZone: 'Asia/Tokyo' },
      end: { dateTime: new Date(endVal).toISOString(), timeZone: 'Asia/Tokyo' }
    };
    var idToEdit = editingEventId;
    showLoading();
    closeModal();
    if (idToEdit) {
      updateEvent(idToEdit, body, function(err) {
        hideLoading();
        if (err) { alert('更新に失敗しました: ' + err); return; }
        renderAll();
      });
    } else {
      createEvent(body, function(err) {
        hideLoading();
        if (err) { alert('作成に失敗しました: ' + err); return; }
        renderAll();
      });
    }
  }

  function deleteEventAction() {
    if (!editingEventId) return;
    if (!confirm('この予定を削除しますか？')) return;
    var idToDelete = editingEventId;
    showLoading();
    closeModal();
    deleteEvent(idToDelete, function(err) {
      hideLoading();
      if (err) { alert('削除に失敗しました: ' + err); return; }
      renderAll();
    });
  }

  // Layout calculation
  function calcLayout() {
    var headerEl = document.querySelector('.header');
    var headerHeight = headerEl ? headerEl.offsetHeight : 120;
    var availableHeight = window.innerHeight - headerHeight - 80;
    var cellHeight = Math.max(80, Math.floor(availableHeight / 6));
    var isMobile = window.innerWidth <= 767;
    return { cellHeight: cellHeight, isMobile: isMobile };
  }

  // Column adjustment (staged: 1-col -> 2-col -> "more N")
  function adjustOverflow() {
    var active = document.activeElement;
    if (active && active.classList && active.classList.contains('month-memo')) return;
    
    var cells = document.querySelectorAll('.day-cell:not(.other-month)');
    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var evContainer = cell.querySelector('.day-events');
      if (!evContainer || evContainer.children.length === 0) continue;
      
      // リセット（前回の調整をクリア）
      var oldMore = evContainer.querySelectorAll('.event-more');
      for (var r = 0; r < oldMore.length; r++) {
        evContainer.removeChild(oldMore[r]);
      }
      var allBars = evContainer.querySelectorAll('.event-bar');
      for (var r2 = 0; r2 < allBars.length; r2++) {
        allBars[r2].style.display = '';
      }
      evContainer.style.columnCount = '';
      evContainer.style.columnFill = '';
      evContainer.style.columnGap = '';
      evContainer.style.height = '';
      
      var bars = evContainer.querySelectorAll('.event-bar');
      if (bars.length === 0) continue;
      
      // セルの利用可能高さ（padding-top分の24pxは.day-eventsが持つ）
      var availH = evContainer.clientHeight;
      
      // 1列での合計高さを実測
      evContainer.style.overflow = 'visible';
      var contentH = evContainer.scrollHeight;
      evContainer.style.overflow = 'hidden';
      
      // ステップ1: 1列で収まるならそのまま
      if (contentH <= availH) continue;
      
      // ステップ2: 2列にする（column-fill: autoで1列目を使い切ってから2列目）
      evContainer.style.columnCount = '2';
      evContainer.style.columnFill = 'auto';
      evContainer.style.columnGap = '2px';
      evContainer.style.height = availH + 'px';
      
      // 2列で収まるかチェック
      evContainer.style.overflow = 'visible';
      var contentH2 = evContainer.scrollHeight;
      evContainer.style.overflow = 'hidden';
      
      if (contentH2 <= availH) continue;
      
      // ステップ3: 2列でも入らない → 「他n件」
      // 1つ目のバーの実際の高さを測定
      var barH = bars[0].offsetHeight + 1;
      if (barH < 5) barH = 14;
      
      // 2列での最大表示数 = 1列あたり maxPerCol × 2
      var maxPerCol = Math.floor(availH / barH);
      var maxTotal = maxPerCol * 2;
      var showCount = Math.max(1, maxTotal - 1); // -1は「他n件」分
      var hideCount = bars.length - showCount;
      
      if (hideCount <= 0) continue;
      
      for (var b = showCount; b < bars.length; b++) {
        bars[b].style.display = 'none';
      }
      
      var moreEl = document.createElement('div');
      moreEl.className = 'event-more';
      moreEl.textContent = '他' + hideCount + '件';
      moreEl.addEventListener('click', (function(c) {
        return function(e) { e.stopPropagation(); c.click(); };
      })(cell));
      evContainer.appendChild(moreEl);
    }
  }

  // Main rendering
  function renderAll() {
    currentLayout = calcLayout();
    document.documentElement.style.setProperty('--cell-height', currentLayout.cellHeight + 'px');
    buildYearSelect();
    updateMonthButtons();
    updateMonthNavLabel();
    var startMonth = currentMonth;
    var startYear = currentYear;
    var startDate = new Date(startYear, startMonth, 1);
    var endMonth = startMonth + 3;
    var endYear = startYear;
    while (endMonth > 11) { endMonth -= 12; endYear++; }
    var endDate = new Date(endYear, endMonth, 1);
    showLoading();
    var existingDays = calendarsContainer.querySelectorAll('.calendar-days');
    for (var i = 0; i < existingDays.length; i++) {
      existingDays[i].classList.add('fading');
    }
    fetchEvents(startDate, endDate, function(fetchedEvents) {
      allEvents = fetchedEvents;
      hideLoading();
      var months = [];
      for (var offset = 0; offset < 3; offset++) {
        var m = startMonth + offset;
        var y = startYear;
        while (m > 11) { m -= 12; y++; }
        months.push({ year: y, month: m });
      }
      calendarsContainer.innerHTML = '';
      for (var idx = 0; idx < months.length; idx++) {
        var my = months[idx];
        var block = buildMonthBlock(my.year, my.month, allEvents);
        calendarsContainer.appendChild(block);
      }
      setTimeout(function() { requestAnimationFrame(adjustOverflow); }, 200);
    });
  }

  // Navigation
  function goToPrevMonth() {
    currentMonth--;
    if (currentMonth < 0) { currentMonth = 11; currentYear--; buildYearSelect(); }
    renderAll();
  }
  function goToNextMonth() {
    currentMonth++;
    if (currentMonth > 11) { currentMonth = 0; currentYear++; buildYearSelect(); }
    renderAll();
  }
  function goToToday() {
    var now = new Date();
    currentYear = now.getFullYear();
    currentMonth = now.getMonth();
    buildYearSelect();
    renderAll();
  }

  // Keyboard shortcuts
  function handleKeydown(e) {
    var tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (!eventModal.classList.contains('hidden')) {
      if (e.key === 'Escape') { closeModal(); e.preventDefault(); }
      return;
    }
    if (!dayDetailOverlay.classList.contains('hidden')) {
      if (e.key === 'Escape') { closeDayDetailOverlay(); e.preventDefault(); }
      return;
    }
    switch (e.key) {
      case 'ArrowLeft': goToPrevMonth(); e.preventDefault(); break;
      case 'ArrowRight': goToNextMonth(); e.preventDefault(); break;
      case 'n': case 'N': goToToday(); e.preventDefault(); break;
      case 'Escape': closeModal(); e.preventDefault(); break;
    }
  }

  // Event listeners
  function bindEvents() {
    settingsSaveBtn.addEventListener('click', function() {
      var clientId = clientIdInput.value.trim();
      var calendarId = calendarIdInput.value.trim();
      if (!clientId || !calendarId) {
        alert('クライアントIDとカレンダーIDを入力してください');
        return;
      }
      localStorage.setItem('goClientId', clientId);
      localStorage.setItem('goCalendarId', calendarId);
      initTokenClient();
      requestToken();
    });
    settingsBtn.addEventListener('click', showSettings);
    logoutBtn.addEventListener('click', logout);
    prevMonthBtn.addEventListener('click', goToPrevMonth);
    nextMonthBtn.addEventListener('click', goToNextMonth);
    yearSelect.addEventListener('change', function() {
      currentYear = parseInt(yearSelect.value, 10);
      renderAll();
    });
    modalSaveBtn.addEventListener('click', saveEvent);
    modalDeleteBtn.addEventListener('click', deleteEventAction);
    modalCancelBtn.addEventListener('click', closeModal);
    eventModal.addEventListener('click', function(e) {
      if (e.target === eventModal) closeModal();
    });
    dayDetailClose.addEventListener('click', closeDayDetailOverlay);
    dayDetailOverlay.addEventListener('click', function(e) {
      if (e.target === dayDetailOverlay) closeDayDetailOverlay();
    });
    document.addEventListener('keydown', handleKeydown);
  }


  // Resize handler
  var resizeTimer;
  window.addEventListener('resize', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      var active = document.activeElement;
      if (active && active.classList && active.classList.contains('month-memo')) return;
      renderAll();
    }, 300);
  });
  window.addEventListener('orientationchange', function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      var active = document.activeElement;
      if (active && active.classList && active.classList.contains('month-memo')) return;
      renderAll();
    }, 300);
  });

  // Initialization
  function init() {
    buildYearSelect();
    buildMonthButtons();
    bindEvents();
    var clientId = getClientId();
    var calendarId = getCalendarId();
    var token = getAccessToken();
    if (!clientId || !calendarId) { showSettings(); return; }
    if (token) { showCalendar(); renderAll(); }
    else { initTokenClient(); requestToken(); }
  }

  if (typeof google !== 'undefined' && google.accounts) {
    init();
  } else {
    window.addEventListener('load', function() {
      var attempts = 0;
      var checkGIS = setInterval(function() {
        attempts++;
        if (typeof google !== 'undefined' && google.accounts) {
          clearInterval(checkGIS);
          init();
        } else if (attempts > 50) {
          clearInterval(checkGIS);
          init();
        }
      }, 100);
    });
  }
})();