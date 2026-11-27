/**
 * app.js — main application: state, views, and wiring.
 */
(() => {
  const LS_LOCAL_ONLY = "dp_local_only";

  let state = null;
  let selectedDate = null; // the date currently shown on the Today/Day view — set in init()

  // ---------- helpers ----------
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function dayOfWeek(dateStr) { return new Date(dateStr + "T00:00:00").getDay(); }
  function addDays(dateStr, delta) {
    const d = new Date(dateStr + "T00:00:00");
    d.setDate(d.getDate() + delta);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function formatDayHeader(dateStr) {
    const d = new Date(dateStr + "T00:00:00");
    const nice = d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    return dateStr === todayStr() ? `Today — ${nice}` : nice;
  }

  function emptyState() {
    return {
      version: 1,
      goals: { financial: [], health: [], schedule: [] },
      recurringTasks: [],
      days: {},
      settings: { wakeTime: "07:00", sleepTime: "23:00", workStart: "09:00", workEnd: "17:00" }
    };
  }

  function cloneChecklist(templateArr) {
    return (templateArr || []).map(text => ({ id: uid(), text, done: false }));
  }

  function ensureDay(dateStr) {
    if (!state.days[dateStr]) {
      state.days[dateStr] = { tasks: [], log: { financial: {}, health: {} }, dismissedRecurringIds: [] };
    }
    const day = state.days[dateStr];
    if (!day.log) day.log = { financial: {}, health: {} };
    if (!day.log.financial) day.log.financial = {};
    if (!day.log.health) day.log.health = {};
    if (!day.dismissedRecurringIds) day.dismissedRecurringIds = [];

    // Seed any active recurring task scheduled for this day-of-week that isn't
    // already represented. This runs every time (not just on first creation of
    // the day) so a recurring task added, edited, or reactivated AFTER a day
    // was already touched still shows up — that was the bug where recurring
    // tasks never appeared on the schedule.
    const dow = dayOfWeek(dateStr);
    const present = new Set(day.tasks.filter(t => t.sourceRecurringId).map(t => t.sourceRecurringId));
    const dismissed = new Set(day.dismissedRecurringIds);
    state.recurringTasks
      .filter(r => r.active && r.daysOfWeek.includes(dow) && !present.has(r.id) && !dismissed.has(r.id))
      .forEach(r => {
        // If the recurring task has a fixed clock time set, seed it straight
        // onto the visual timeline every day it recurs. Otherwise fall back to
        // "unscheduled" — it'll show in the list below and needs auto-schedule
        // or a manual 🕐 time each day, same as before.
        const hasTime = !!r.startTime;
        const start = hasTime ? r.startTime : null;
        const end = hasTime ? Scheduler.minToTime(Scheduler.timeToMin(r.startTime) + r.duration_min) : null;
        day.tasks.push({
          id: uid(), title: r.title, category: r.category, duration_min: r.duration_min,
          priority: r.priority, energy: r.energy, preferredWindow: r.preferredWindow,
          start, end, done: false, fixed: hasTime, unscheduled: !hasTime, sourceRecurringId: r.id,
          checklist: cloneChecklist(r.checklistTemplate)
        });
      });

    return day;
  }

  let saveTimer = null;
  function persist() {
    const statusEl = document.getElementById("sync-status");
    statusEl.textContent = "● saving…";
    statusEl.className = "sync-status";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const result = await GistSync.push(state);
      if (!GistSync.isConfigured()) {
        statusEl.textContent = "● local only";
        statusEl.className = "sync-status";
      } else if (result.remote) {
        statusEl.textContent = "● synced";
        statusEl.className = "sync-status ok";
      } else {
        statusEl.textContent = "● local (sync failed)";
        statusEl.className = "sync-status err";
      }
    }, 400);
  }

  // ---------- generic modal ----------
  function openModal(title, fields, onSave) {
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:50;padding:1rem;";
    const card = document.createElement("div");
    card.style.cssText = "background:var(--surface-1);border-radius:12px;padding:1.5rem;max-width:420px;width:100%;max-height:85vh;overflow:auto;";
    card.innerHTML = `<h3 style="margin-top:0">${title}</h3>`;
    const inputs = {};
    fields.forEach(f => {
      const label = document.createElement("label");
      label.style.cssText = "display:block;margin:0.7rem 0 0.25rem;font-size:0.85rem;color:var(--text-secondary)";
      label.textContent = f.label;
      card.appendChild(label);
      let input;
      if (f.type === "select") {
        input = document.createElement("select");
        f.options.forEach(o => {
          const opt = document.createElement("option");
          opt.value = o.value; opt.textContent = o.label;
          input.appendChild(opt);
        });
        if (f.value !== undefined) input.value = f.value;
      } else if (f.type === "checkboxgroup") {
        input = document.createElement("div");
        input.style.cssText = "display:flex;gap:0.4rem;flex-wrap:wrap;";
        input._checks = [];
        f.options.forEach(o => {
          const wrap = document.createElement("label");
          wrap.style.cssText = "display:flex;align-items:center;gap:0.25rem;font-size:0.8rem;background:var(--page-plane);padding:0.3rem 0.5rem;border-radius:6px;";
          const cb = document.createElement("input");
          cb.type = "checkbox"; cb.value = o.value;
          cb.checked = (f.value || []).includes(o.value);
          wrap.appendChild(cb);
          wrap.appendChild(document.createTextNode(o.label));
          input.appendChild(wrap);
          input._checks.push(cb);
        });
      } else if (f.type === "checkbox") {
        input = document.createElement("input");
        input.type = "checkbox";
        input.checked = !!f.value;
      } else if (f.type === "textarea") {
        input = document.createElement("textarea");
        input.rows = 3;
        input.style.width = "100%";
        input.value = f.value || "";
      } else {
        input = document.createElement("input");
        input.type = f.type || "text";
        input.style.width = "100%";
        if (f.step) input.step = f.step;
        input.value = f.value !== undefined ? f.value : "";
      }
      card.appendChild(input);
      inputs[f.key] = input;
    });
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:0.5rem;margin-top:1.2rem;justify-content:flex-end;";
    const cancelBtn = document.createElement("button");
    cancelBtn.className = "btn-ghost"; cancelBtn.textContent = "Cancel";
    const saveBtn = document.createElement("button");
    saveBtn.className = "btn-primary"; saveBtn.textContent = "Save";
    actions.appendChild(cancelBtn); actions.appendChild(saveBtn);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    cancelBtn.onclick = () => overlay.remove();
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    saveBtn.onclick = () => {
      const values = {};
      fields.forEach(f => {
        const input = inputs[f.key];
        if (f.type === "checkboxgroup") values[f.key] = input._checks.filter(c => c.checked).map(c => c.value);
        else if (f.type === "checkbox") values[f.key] = input.checked;
        else if (f.type === "number") values[f.key] = input.value === "" ? null : parseFloat(input.value);
        else values[f.key] = input.value;
      });
      onSave(values);
      overlay.remove();
    };
  }

  // Read-only-ish checklist viewer opened by clicking a task on the visual timeline.
  // Lets you tick items off right there; "Edit list" hands off to the existing
  // one-item-per-line editor used elsewhere in the app.
  function openChecklistPopup(day, t) {
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:50;padding:1rem;";
    const card = document.createElement("div");
    card.style.cssText = "background:var(--surface-1);border-radius:12px;padding:1.5rem;max-width:420px;width:100%;max-height:85vh;overflow:auto;";
    const timeLabel = t.unscheduled ? "unscheduled" : `${t.start || ""}–${t.end || ""}`;
    card.innerHTML = `<h3 style="margin-top:0">${escapeHTML(t.title)}</h3><p class="muted" style="margin:-0.5rem 0 0.8rem;font-size:0.85rem">${timeLabel}</p>`;

    if (!t.checklist || !t.checklist.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "No checklist on this task yet.";
      card.appendChild(p);
    } else {
      const listEl = document.createElement("div");
      listEl.style.cssText = "display:flex;flex-direction:column;gap:0.45rem;";
      t.checklist.forEach(item => {
        const line = document.createElement("label");
        line.className = "checklist-line" + (item.done ? " done" : "");
        line.innerHTML = `<input type="checkbox" ${item.done ? "checked" : ""} /><span>${escapeHTML(item.text)}</span>`;
        line.querySelector("input").onchange = (e) => {
          item.done = e.target.checked;
          // Same rule as the main list: finishing every item marks the task done;
          // unchecking never un-marks it.
          if (t.checklist.length && t.checklist.every(c => c.done)) t.done = true;
          line.className = "checklist-line" + (item.done ? " done" : "");
          persist(); renderToday();
        };
        listEl.appendChild(line);
      });
      card.appendChild(listEl);
    }

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:0.5rem;margin-top:1.2rem;justify-content:flex-end;";
    const editBtn = document.createElement("button");
    editBtn.className = "btn-ghost";
    editBtn.textContent = (t.checklist && t.checklist.length) ? "Edit list" : "Add checklist";
    const closeBtn = document.createElement("button");
    closeBtn.className = "btn-primary";
    closeBtn.textContent = "Close";
    actions.appendChild(editBtn); actions.appendChild(closeBtn);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    closeBtn.onclick = () => overlay.remove();
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    editBtn.onclick = () => {
      overlay.remove();
      openModal(`Checklist — ${t.title}`, [
        { key: "items", label: "One item per line", type: "textarea", value: (t.checklist || []).map(c => c.text).join("\n") }
      ], (values) => {
        const lines = (values.items || "").split("\n").map(s => s.trim()).filter(Boolean);
        const prevByText = new Map((t.checklist || []).map(c => [c.text, c]));
        t.checklist = lines.map(text => prevByText.get(text) || { id: uid(), text, done: false });
        persist(); renderToday();
      });
    };
  }

  // ---------- Today / Day view ----------
  function renderDayStrip() {
    const strip = document.getElementById("day-strip");
    strip.innerHTML = "";
    const start = addDays(selectedDate, -3);
    for (let i = 0; i < 12; i++) {
      const d = addDays(start, i);
      const existing = state.days[d];
      const hasTasks = existing && existing.tasks && existing.tasks.length > 0;
      const dt = new Date(d + "T00:00:00");
      const chip = document.createElement("button");
      chip.className = "day-chip" + (d === selectedDate ? " selected" : "") + (d === todayStr() ? " is-today" : "");
      chip.innerHTML = `<span class="chip-dow">${dt.toLocaleDateString(undefined, { weekday: "short" })}</span><span class="chip-num">${dt.getDate()}</span>${hasTasks ? '<span class="chip-dot"></span>' : ""}`;
      chip.onclick = () => { selectedDate = d; renderToday(); };
      strip.appendChild(chip);
    }
  }

  function renderTimeline(day) {
    const wrap = document.getElementById("timeline-wrap");
    const el = document.getElementById("timeline");
    el.innerHTML = "";
    const windows = Scheduler.buildWindows(state.settings);
    const pxPerMin = 1;
    const totalMin = Math.max(60, windows.sleep - windows.wake);
    el.style.height = (totalMin * pxPerMin) + "px";

    for (let m = 0; m <= totalMin; m += 30) {
      const absMin = windows.wake + m;
      const hour = Math.floor(absMin / 60) % 24;
      const isHour = absMin % 60 === 0;
      const line = document.createElement("div");
      line.className = "timeline-hour" + (isHour ? "" : " hour-half");
      line.style.top = (m * pxPerMin) + "px";
      if (isHour) {
        const label = document.createElement("span");
        label.className = "hour-label";
        label.textContent = hour === 0 ? "12 AM" : hour < 12 ? `${hour} AM` : hour === 12 ? "12 PM" : `${hour - 12} PM`;
        line.appendChild(label);
      }
      el.appendChild(line);
    }

    const clickTarget = document.createElement("div");
    clickTarget.className = "timeline-click-target";
    clickTarget.style.top = "0px";
    clickTarget.style.height = (totalMin * pxPerMin) + "px";
    clickTarget.onclick = (e) => {
      const rect = clickTarget.getBoundingClientRect();
      const offsetY = e.clientY - rect.top;
      let minuteFromWake = Math.round((offsetY / pxPerMin) / 15) * 15;
      minuteFromWake = Math.max(0, Math.min(totalMin - 15, minuteFromWake));
      const startStr = Scheduler.minToTime(windows.wake + minuteFromWake);
      openModal(`Add task at ${startStr}`, [
        { key: "title", label: "Title", type: "text" },
        { key: "category", label: "Category", type: "select", options: [
          { value: "schedule", label: "Schedule" }, { value: "financial", label: "Financial" },
          { value: "health", label: "Health" }, { value: "personal", label: "Personal" }
        ] },
        { key: "duration_min", label: "Duration (minutes)", type: "number", value: 30 }
      ], (values) => {
        if (!values.title || !values.title.trim()) return;
        const duration_min = parseInt(values.duration_min, 10) || 30;
        day.tasks.push({
          id: uid(), title: values.title.trim(), category: values.category,
          duration_min, priority: 2, energy: "medium", preferredWindow: "any",
          start: startStr, end: Scheduler.minToTime(Scheduler.timeToMin(startStr) + duration_min),
          done: false, fixed: true, unscheduled: false, checklist: []
        });
        persist(); renderToday();
      });
    };
    el.appendChild(clickTarget);

    if (selectedDate === todayStr()) {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      if (nowMin >= windows.wake && nowMin <= windows.sleep) {
        const nowLine = document.createElement("div");
        nowLine.className = "timeline-now-line";
        nowLine.style.top = ((nowMin - windows.wake) * pxPerMin) + "px";
        el.appendChild(nowLine);
      }
    }

    const timed = day.tasks.filter(t => t.start && !t.unscheduled).map(t => ({
      ...t, startMin: Scheduler.timeToMin(t.start), endMin: Scheduler.timeToMin(t.end || t.start)
    })).sort((a, b) => a.startMin - b.startMin);

    const columnsEnd = [];
    timed.forEach(t => {
      let col = columnsEnd.findIndex(endMin => endMin <= t.startMin);
      if (col === -1) { col = columnsEnd.length; columnsEnd.push(t.endMin); }
      else columnsEnd[col] = t.endMin;
      t._col = col;
    });
    timed.forEach(t => {
      const overlapping = timed.filter(o => o.startMin < t.endMin && o.endMin > t.startMin);
      t._totalCols = Math.max(...overlapping.map(o => o._col)) + 1;
    });

    timed.forEach(t => {
      const top = Math.max(0, (t.startMin - windows.wake) * pxPerMin);
      const height = Math.max(18, (t.endMin - t.startMin) * pxPerMin - 2);
      const widthPct = 100 / t._totalCols;
      const leftPct = widthPct * t._col;
      const block = document.createElement("div");
      block.className = `timeline-task ${t.category}` + (t.done ? " done" : "");
      block.style.top = top + "px";
      block.style.height = height + "px";
      block.style.left = `calc(${leftPct}% + 2px)`;
      block.style.width = `calc(${widthPct}% - 6px)`;
      const clTotal = (t.checklist || []).length;
      const clDone = (t.checklist || []).filter(c => c.done).length;
      block.title = `${t.title} (${t.start}–${t.end})${clTotal ? ` — checklist ${clDone}/${clTotal}, click to view` : ""}`;
      block.innerHTML = `<span class="tt-title">${escapeHTML(t.title)}</span><span class="tt-time">${t.start}–${t.end}</span>${clTotal ? `<span class="tt-checklist">📋 ${clDone}/${clTotal}</span>` : ""}`;
      block.onclick = (e) => {
        e.stopPropagation();
        const real = day.tasks.find(x => x.id === t.id);
        if (real) openChecklistPopup(day, real);
      };
      el.appendChild(block);
    });

    if (selectedDate === todayStr()) {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      wrap.scrollTop = Math.max(0, (nowMin - windows.wake - 60) * pxPerMin);
    } else {
      wrap.scrollTop = 0;
    }
  }

  function renderToday() {
    document.getElementById("today-date").textContent = formatDayHeader(selectedDate);
    document.getElementById("day-picker").value = selectedDate;
    renderDayStrip();
    const day = ensureDay(selectedDate);
    renderTimeline(day);
    const list = document.getElementById("task-list");
    list.innerHTML = "";
    if (!day.tasks.length) {
      list.innerHTML = `<p class="muted">No tasks yet for this day — add one above, or set up a recurring routine on the Goals tab.</p>`;
    }
    day.tasks.forEach(t => {
      if (!t.checklist) t.checklist = [];
      const clTotal = t.checklist.length;
      const clDone = t.checklist.filter(c => c.done).length;
      const row = document.createElement("div");
      row.className = "task-item" + (t.done ? " done" : "");
      row.innerHTML = `
        <input type="checkbox" ${t.done ? "checked" : ""} data-action="toggle" data-id="${t.id}" />
        <span class="task-time">${t.unscheduled ? "unscheduled" : (t.start || "") + "–" + (t.end || "")}</span>
        <span class="task-title">${escapeHTML(t.title)}</span>
        <span class="task-cat ${t.category}">${t.category}</span>
        <span class="task-actions">
          <button data-action="checklist" data-id="${t.id}" title="Add or edit checklist">📋${clTotal ? ` ${clDone}/${clTotal}` : ""}</button>
          <button data-action="settime" data-id="${t.id}" title="Set exact time">🕐</button>
          <button data-action="ics" data-id="${t.id}" title="Add to calendar">📅</button>
          <button data-action="delete" data-id="${t.id}" title="Delete">✕</button>
        </span>`;
      list.appendChild(row);
      if (clTotal) {
        const sub = document.createElement("div");
        sub.className = "checklist-sub";
        t.checklist.forEach(item => {
          const line = document.createElement("label");
          line.className = "checklist-line" + (item.done ? " done" : "");
          line.innerHTML = `<input type="checkbox" ${item.done ? "checked" : ""} data-action="checkitem" data-id="${t.id}" data-item="${item.id}" /><span>${escapeHTML(item.text)}</span>`;
          sub.appendChild(line);
        });
        list.appendChild(sub);
      }
    });

    list.querySelectorAll('[data-action="toggle"]').forEach(el => el.onchange = () => {
      const t = day.tasks.find(t => t.id === el.dataset.id);
      t.done = el.checked;
      persist(); renderToday();
    });
    list.querySelectorAll('[data-action="delete"]').forEach(el => el.onclick = () => {
      const t = day.tasks.find(t => t.id === el.dataset.id);
      if (t && t.sourceRecurringId) {
        if (!day.dismissedRecurringIds) day.dismissedRecurringIds = [];
        if (!day.dismissedRecurringIds.includes(t.sourceRecurringId)) day.dismissedRecurringIds.push(t.sourceRecurringId);
      }
      day.tasks = day.tasks.filter(t => t.id !== el.dataset.id);
      persist(); renderToday();
    });
    list.querySelectorAll('[data-action="ics"]').forEach(el => el.onclick = () => {
      const t = day.tasks.find(t => t.id === el.dataset.id);
      if (!t.start) { alert("Set an exact time (🕐) or auto-schedule this day first, before adding it to your calendar."); return; }
      window.open(Reminders.googleCalendarLink(t, selectedDate), "_blank");
    });
    list.querySelectorAll('[data-action="settime"]').forEach(el => el.onclick = () => {
      const t = day.tasks.find(t => t.id === el.dataset.id);
      openModal("Set exact time", [
        { key: "start", label: "Start time", type: "time", value: t.start || "09:00" },
        { key: "duration_min", label: "Duration (minutes)", type: "number", value: t.duration_min || 30 }
      ], (values) => {
        const durationMin = parseInt(values.duration_min, 10) || 30;
        t.start = values.start;
        t.duration_min = durationMin;
        t.end = Scheduler.minToTime(Scheduler.timeToMin(values.start) + durationMin);
        t.fixed = true;
        t.unscheduled = false;
        persist(); renderToday();
      });
    });
    list.querySelectorAll('[data-action="checkitem"]').forEach(el => el.onchange = () => {
      const t = day.tasks.find(t => t.id === el.dataset.id);
      const item = t.checklist.find(c => c.id === el.dataset.item);
      item.done = el.checked;
      // Finishing every item on the checklist marks the task itself done too
      // (unchecking an item never un-marks it — that stays a manual choice).
      if (t.checklist.length && t.checklist.every(c => c.done)) t.done = true;
      persist(); renderToday();
    });
    list.querySelectorAll('[data-action="checklist"]').forEach(el => el.onclick = () => {
      const t = day.tasks.find(t => t.id === el.dataset.id);
      openModal(`Checklist — ${t.title}`, [
        { key: "items", label: "One item per line", type: "textarea", value: (t.checklist || []).map(c => c.text).join("\n") }
      ], (values) => {
        const lines = (values.items || "").split("\n").map(s => s.trim()).filter(Boolean);
        const prevByText = new Map((t.checklist || []).map(c => [c.text, c]));
        t.checklist = lines.map(text => prevByText.get(text) || { id: uid(), text, done: false });
        persist(); renderToday();
      });
    });

    const scheduledMin = day.tasks.filter(t => t.start).reduce((s, t) => s + (t.duration_min || 0), 0);
    const windows = Scheduler.buildWindows(state.settings);
    const totalMin = windows.sleep - windows.wake;
    const doneCount = day.tasks.filter(t => t.done).length;
    const streakEl = document.getElementById("stat-streak");
    if (streakEl) { const n = planningStreak(); streakEl.textContent = `${n} day${n === 1 ? "" : "s"}${n >= 3 ? " 🔥" : ""}`; }
    document.getElementById("stat-completion").textContent = day.tasks.length ? Math.round((doneCount / day.tasks.length) * 100) + "%" : "—";
    document.getElementById("stat-scheduled-time").textContent = (scheduledMin / 60).toFixed(1) + "h";
    document.getElementById("stat-free-time").textContent = Math.max(0, (totalMin - scheduledMin) / 60).toFixed(1) + "h";

    day.log.scheduleAdherencePct = day.tasks.length ? Math.round((doneCount / day.tasks.length) * 100) : null;
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---------- Goals view ----------
  const GOAL_FIELD_SPECS = {
    financial: [
      { key: "title", label: "Goal title", type: "text" },
      { key: "type", label: "Type", type: "select", options: [
        { value: "savings", label: "Savings target" }, { value: "debt", label: "Debt payoff" },
        { value: "income", label: "Income target" }, { value: "budget", label: "Monthly budget" }
      ] },
      { key: "target", label: "Target amount ($)", type: "number" },
      { key: "current", label: "Current amount ($)", type: "number" },
      { key: "deadline", label: "Deadline (optional)", type: "date" },
      { key: "notes", label: "Notes", type: "textarea" }
    ],
    health: [
      { key: "title", label: "Goal title", type: "text" },
      { key: "type", label: "Type", type: "select", options: [
        { value: "workout", label: "Workout frequency/minutes" }, { value: "sleep", label: "Sleep" },
        { value: "weight", label: "Weight" }, { value: "nutrition", label: "Nutrition" }, { value: "habit", label: "Habit" }
      ] },
      { key: "target", label: "Target value", type: "number" },
      { key: "unit", label: "Unit (e.g. min/day, hrs, lbs)", type: "text" },
      { key: "current", label: "Current value", type: "number" },
      { key: "notes", label: "Notes", type: "textarea" }
    ],
    schedule: [
      { key: "title", label: "Goal title", type: "text" },
      { key: "target", label: "Target (e.g. 80 for 80% adherence)", type: "number" },
      { key: "current", label: "Current", type: "number" },
      { key: "notes", label: "Notes", type: "textarea" }
    ]
  };

  function renderGoals() {
    ["financial", "health", "schedule"].forEach(cat => {
      const el = document.getElementById(`goals-${cat}`);
      el.innerHTML = "";
      state.goals[cat].forEach(g => {
        const pct = g.target ? Math.min(100, Math.round(((g.current || 0) / g.target) * 100)) : null;
        const div = document.createElement("div");
        div.className = "goal-item";
        div.innerHTML = `
          <div style="display:flex;justify-content:space-between;">
            <span class="goal-title">${escapeHTML(g.title)}</span>
            <button class="item-remove" data-id="${g.id}" data-cat="${cat}">remove</button>
          </div>
          <div class="muted" style="font-size:0.8rem">${g.type ? g.type + " · " : ""}${g.current ?? "—"}${g.unit ? " " + g.unit : ""} of ${g.target ?? "—"}${g.unit ? " " + g.unit : ""}${g.deadline ? " · by " + g.deadline : ""}</div>
          ${pct !== null ? `<div class="goal-progress-bar"><div class="goal-progress-fill" style="width:${pct}%"></div></div>` : ""}
          ${g.notes ? `<div class="muted" style="font-size:0.8rem;margin-top:0.3rem">${escapeHTML(g.notes)}</div>` : ""}
        `;
        el.appendChild(div);
      });
      el.querySelectorAll(".item-remove").forEach(btn => btn.onclick = () => {
        state.goals[cat] = state.goals[cat].filter(g => g.id !== btn.dataset.id);
        persist(); renderGoals();
      });
    });

    const recList = document.getElementById("recurring-list");
    recList.innerHTML = "";
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    state.recurringTasks.forEach(r => {
      const div = document.createElement("div");
      div.className = "recurring-item";
      const clCount = r.checklistTemplate ? r.checklistTemplate.length : 0;
      div.innerHTML = `
        <span class="rec-title">${escapeHTML(r.title)}</span>
        <span class="task-cat ${r.category}">${r.category}</span>
        <span class="muted" style="font-size:0.8rem">${r.startTime ? `at ${r.startTime} · ` : ""}${r.duration_min}min · ${r.daysOfWeek.map(d => dayNames[d]).join(",")}${clCount ? ` · ${clCount}-item checklist` : ""}</span>
        <label style="font-size:0.8rem;display:flex;gap:0.3rem;align-items:center"><input type="checkbox" data-action="active" data-id="${r.id}" ${r.active ? "checked" : ""}/> active</label>
        <button class="item-edit" data-id="${r.id}">edit</button>
        <button class="item-remove" data-id="${r.id}">remove</button>
      `;
      recList.appendChild(div);
    });
    recList.querySelectorAll('[data-action="active"]').forEach(cb => cb.onchange = () => {
      const r = state.recurringTasks.find(r => r.id === cb.dataset.id);
      r.active = cb.checked;
      persist();
    });
    recList.querySelectorAll(".item-edit").forEach(btn => btn.onclick = () => {
      const r = state.recurringTasks.find(r => r.id === btn.dataset.id);
      openModal("Edit recurring task", recurringFields(r), (values) => {
        if (!values.title || !values.title.trim()) return;
        r.title = values.title.trim();
        r.category = values.category;
        r.duration_min = parseInt(values.duration_min, 10) || 30;
        r.startTime = values.startTime || null;
        r.priority = parseInt(values.priority, 10) || 2;
        r.energy = values.energy;
        r.preferredWindow = values.preferredWindow;
        r.daysOfWeek = values.daysOfWeek.map(Number);
        r.checklistTemplate = (values.checklist || "").split("\n").map(s => s.trim()).filter(Boolean);
        persist(); renderGoals();
      });
    });
    recList.querySelectorAll(".item-remove").forEach(btn => btn.onclick = () => {
      state.recurringTasks = state.recurringTasks.filter(r => r.id !== btn.dataset.id);
      persist(); renderGoals();
    });
  }

  // Shared field spec for both "add recurring task" and "edit recurring task"
  // modals. Pass an existing recurring-task object to prefill for editing, or
  // null/undefined to get defaults for a brand-new one.
  function recurringFields(r) {
    return [
      { key: "title", label: "Title", type: "text", value: r ? r.title : "" },
      { key: "category", label: "Category", type: "select", value: r ? r.category : "schedule", options: [
        { value: "schedule", label: "Schedule" }, { value: "financial", label: "Financial" },
        { value: "health", label: "Health" }, { value: "personal", label: "Personal" }
      ] },
      { key: "duration_min", label: "Duration (minutes)", type: "number", value: r ? r.duration_min : 30 },
      { key: "startTime", label: "Exact time (optional — leave blank to auto-schedule/place it yourself each day)", type: "time", value: r && r.startTime ? r.startTime : "" },
      { key: "priority", label: "Priority", type: "select", value: r ? String(r.priority) : "2", options: [
        { value: "1", label: "Low" }, { value: "2", label: "Medium" }, { value: "3", label: "High" }
      ] },
      { key: "energy", label: "Energy needed", type: "select", value: r ? r.energy : "medium", options: [
        { value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }
      ] },
      { key: "preferredWindow", label: "Preferred time of day (used by auto-schedule when no exact time is set)", type: "select", value: r ? r.preferredWindow : "any", options: [
        { value: "any", label: "Any" }, { value: "morning", label: "Morning" }, { value: "afternoon", label: "Afternoon" }, { value: "evening", label: "Evening" }
      ] },
      { key: "daysOfWeek", label: "Days", type: "checkboxgroup", value: r ? r.daysOfWeek.map(String) : ["1", "2", "3", "4", "5"], options: [
        { value: "1", label: "Mon" }, { value: "2", label: "Tue" }, { value: "3", label: "Wed" }, { value: "4", label: "Thu" },
        { value: "5", label: "Fri" }, { value: "6", label: "Sat" }, { value: "0", label: "Sun" }
      ] },
      { key: "checklist", label: "Checklist items (optional — one per line, e.g. a morning routine)", type: "textarea", value: r && r.checklistTemplate ? r.checklistTemplate.join("\n") : "" }
    ];
  }

  function wireGoalButtons() {
    document.querySelectorAll(".add-goal-btn").forEach(btn => {
      btn.onclick = () => {
        const cat = btn.dataset.cat;
        openModal(`Add ${cat} goal`, GOAL_FIELD_SPECS[cat], (values) => {
          state.goals[cat].push({ id: uid(), ...values });
          persist(); renderGoals();
        });
      };
    });
    document.getElementById("add-recurring-btn").onclick = () => {
      openModal("Add recurring task", recurringFields(null), (values) => {
        if (!values.title || !values.title.trim()) return;
        state.recurringTasks.push({
          id: uid(), title: values.title.trim(), category: values.category,
          duration_min: parseInt(values.duration_min, 10) || 30,
          startTime: values.startTime || null,
          priority: parseInt(values.priority, 10) || 2,
          energy: values.energy, preferredWindow: values.preferredWindow,
          daysOfWeek: values.daysOfWeek.map(Number), active: true,
          checklistTemplate: (values.checklist || "").split("\n").map(s => s.trim()).filter(Boolean)
        });
        persist(); renderGoals();
      });
    };
  }

  // ---------- Voice add ----------
  function wireVoiceAdd() {
    const btn = document.getElementById("voice-add-btn");
    const status = document.getElementById("voice-status");
    if (!Voice.supported()) {
      btn.disabled = true;
      btn.title = "Voice input isn't supported in this browser — try Chrome.";
      status.textContent = "Voice input needs Chrome (or another browser with speech recognition).";
      return;
    }
    let listening = false;
    btn.onclick = async () => {
      if (listening) return;
      listening = true;
      btn.classList.add("listening");
      status.textContent = "Listening… say something like \"create a task named do the dishes and set it for 8 pm.\"";
      try {
        const transcript = await Voice.listen();
        status.textContent = `Heard: "${transcript}" — thinking…`;
        const parsed = Voice.parse(transcript, selectedDate);
        const isToday = parsed.dateStr === todayStr();
        Voice.speak(Voice.describeForSpeech(parsed, isToday)).catch(() => {});
        status.textContent = "";
        openModal("Confirm voice task", [
          { key: "title", label: "Title", type: "text", value: parsed.title },
          { key: "category", label: "Category", type: "select", value: parsed.category, options: [
            { value: "schedule", label: "Schedule" }, { value: "financial", label: "Financial" },
            { value: "health", label: "Health" }, { value: "personal", label: "Personal" }
          ] },
          { key: "dateStr", label: "Date", type: "date", value: parsed.dateStr },
          { key: "start", label: "Exact time (leave blank to auto-schedule)", type: "time", value: parsed.start || "" },
          { key: "duration_min", label: "Duration (minutes)", type: "number", value: parsed.duration_min }
        ], (values) => {
          if (!values.title || !values.title.trim()) return;
          const duration_min = parseInt(values.duration_min, 10) || 30;
          const targetDay = ensureDay(values.dateStr);
          targetDay.tasks.push({
            id: uid(), title: values.title.trim(), category: values.category,
            duration_min, priority: 2, energy: "medium", preferredWindow: "any",
            start: values.start || null,
            end: values.start ? Scheduler.minToTime(Scheduler.timeToMin(values.start) + duration_min) : null,
            done: false, fixed: !!values.start, unscheduled: !values.start, checklist: []
          });
          selectedDate = values.dateStr;
          persist(); renderToday();
        });
      } catch (err) {
        status.textContent = err.message || "Voice input failed — try again.";
      } finally {
        listening = false;
        btn.classList.remove("listening");
      }
    };
  }

  // ---------- Log view ----------
  function renderLog(dateStr) {
    const day = ensureDay(dateStr);
    document.getElementById("log-spend").value = day.log.financial.spend ?? "";
    document.getElementById("log-income").value = day.log.financial.income ?? "";
    document.getElementById("log-networth").value = day.log.financial.networth ?? "";
    document.getElementById("log-workout").value = day.log.health.workoutMin ?? "";
    document.getElementById("log-sleep").value = day.log.health.sleepHours ?? "";
    document.getElementById("log-weight").value = day.log.health.weight ?? "";
    document.getElementById("log-mood").value = day.log.health.mood ?? 3;
    document.getElementById("log-notes").value = day.log.notes ?? "";
    document.getElementById("log-saved-msg").classList.add("hidden");
  }

  // ---------- Dashboard ----------
  function renderDashboard() {
    const range = parseInt(document.getElementById("dashboard-range").value, 10);
    const stats = DashboardCharts.render(state, range);
    const statRow = document.getElementById("dashboard-stats");
    statRow.innerHTML = `
      <div class="stat-tile"><div class="stat-label">Net worth (est.)</div><div class="stat-value">$${(stats.currentNetworth || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}</div></div>
      <div class="stat-tile"><div class="stat-label">Avg. schedule adherence</div><div class="stat-value">${stats.avgAdherence !== null ? stats.avgAdherence + "%" : "—"}</div></div>
      <div class="stat-tile"><div class="stat-label">Workout streak</div><div class="stat-value">${stats.workoutStreak} day${stats.workoutStreak === 1 ? "" : "s"}</div></div>
    `;
  }

  // ---------- Settings ----------
  function renderSettings() {
    document.getElementById("setting-wake").value = state.settings.wakeTime;
    document.getElementById("setting-sleep").value = state.settings.sleepTime;
    document.getElementById("setting-work-start").value = state.settings.workStart;
    document.getElementById("setting-work-end").value = state.settings.workEnd;
    document.getElementById("setting-carry").checked = state.settings.carryOver !== false;
    document.getElementById("setting-inbox-repo").value = inboxRepo();
    document.getElementById("setting-inbox-token").value = localStorage.getItem(LS_INBOX_TOKEN) || "";
    document.getElementById("sync-detail").textContent = GistSync.isConfigured()
      ? "Syncing to a private GitHub Gist — open this same URL on any device and connect with the same token + Gist ID to see your data everywhere."
      : "Not connected to a Gist — data is only stored in this browser. Use Reconfigure below to add sync.";
  }

  // ---------- View switching ----------
  function showView(name) {
    document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
    document.getElementById(`view-${name}`).classList.add("active");
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === name));
    if (name === "today") renderToday();
    if (name === "goals") renderGoals();
    if (name === "log") renderLog(document.getElementById("log-date").value || todayStr());
    if (name === "dashboard") renderDashboard();
    if (name === "settings") renderSettings();
  }

  // ---------- Carry over unfinished tasks ----------
  // Once per day: unfinished, non-recurring tasks from the last 7 days move to
  // today (unscheduled, so Auto-schedule or Claude can place them).
  function carryOverUnfinished() {
    const today = todayStr();
    if (state.settings.carryOver === false || state.lastCarryDate === today) return 0;
    const moved = [];
    for (let i = 1; i <= 7; i++) {
      const d = state.days[addDays(today, -i)];
      if (!d || !d.tasks) continue;
      d.tasks.forEach(t => {
        if (!t.done && !t.sourceRecurringId && !t.carriedOver) {
          t.carriedOver = true;
          moved.push({ ...t, id: uid(), start: null, end: null, fixed: false, unscheduled: true,
            carriedOver: false, carriedFrom: addDays(today, -i), source: "carried",
            checklist: (t.checklist || []).map(c => ({ ...c })) });
        }
      });
    }
    state.lastCarryDate = today;
    if (moved.length) { ensureDay(today).tasks.push(...moved); persist(); }
    return moved.length;
  }

  // ---------- Planning streak ----------
  // A day counts as "planned" if it has at least one task that isn't from the
  // recurring routine. Today counts once planned; if not yet, streak runs to yesterday.
  function isPlanned(dateStr) {
    const d = state.days[dateStr];
    return !!(d && d.tasks && d.tasks.some(t => !t.sourceRecurringId && t.source !== "carried"));
  }
  function planningStreak() {
    let date = todayStr();
    if (!isPlanned(date)) date = addDays(date, -1);
    let n = 0;
    while (isPlanned(date) && n < 3650) { n++; date = addDays(date, -1); }
    return n;
  }

  // ---------- End-of-day review ----------
  // review: { date?, done?: [task titles], mood?: 1-5, spent?, income?, workoutMin?, sleepHours?, weight?, notes? }
  function applyReview(review) {
    if (!state) throw new Error("Planner hasn't finished loading yet.");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(review.date || "") ? review.date : selectedDate;
    const day = ensureDay(date);
    const norm = x => String(x).trim().toLowerCase();
    let marked = 0;
    if (Array.isArray(review.done)) {
      const want = new Set(review.done.map(norm));
      day.tasks.forEach(t => { if (want.has(norm(t.title)) && !t.done) { t.done = true; marked++; } });
    }
    const num = v => (v === undefined || v === null || v === "" || isNaN(parseFloat(v))) ? undefined : parseFloat(v);
    const setIf = (obj, k, v) => { if (v !== undefined) obj[k] = v; };
    setIf(day.log.financial, "spend", num(review.spent));
    setIf(day.log.financial, "income", num(review.income));
    setIf(day.log.health, "workoutMin", num(review.workoutMin));
    setIf(day.log.health, "sleepHours", num(review.sleepHours));
    setIf(day.log.health, "weight", num(review.weight));
    const mood = num(review.mood);
    if (mood !== undefined) day.log.health.mood = Math.min(5, Math.max(1, Math.round(mood)));
    if (review.notes) day.log.notes = day.log.notes ? day.log.notes + "\n" + review.notes : String(review.notes);
    day.reviewed = true;
    persist();
    if (currentView() === "today") renderToday();
    return { date, marked };
  }

  function openReviewModal() {
    const day = ensureDay(selectedDate);
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:50;padding:1rem;";
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const rows = day.tasks.map(t => `<label style="display:flex;gap:0.5rem;align-items:center;margin:0.25rem 0"><input type="checkbox" data-id="${t.id}" ${t.done ? "checked" : ""}/> ${esc(t.title)}</label>`).join("") || `<p class="muted">No tasks on this day.</p>`;
    const L = day.log;
    overlay.innerHTML = `
      <div style="background:var(--surface-1);border-radius:12px;padding:1.5rem;max-width:460px;width:100%;max-height:85vh;overflow:auto;">
        <h3 style="margin-top:0">🌙 End-of-day review</h3>
        <p class="muted" style="font-size:0.85rem;margin-top:0">Tick what got done. Anything left will carry over to tomorrow.</p>
        <div>${rows}</div>
        <div class="settings-grid" style="margin-top:1rem">
          <label>Mood (1–5) <input type="number" id="rv-mood" min="1" max="5" value="${L.health.mood ?? ""}"/></label>
          <label>Spent today ($) <input type="number" id="rv-spent" step="0.01" value="${L.financial.spend ?? ""}"/></label>
          <label>Income today ($) <input type="number" id="rv-income" step="0.01" value="${L.financial.income ?? ""}"/></label>
          <label>Workout (min) <input type="number" id="rv-workout" value="${L.health.workoutMin ?? ""}"/></label>
        </div>
        <label style="display:block;margin-top:0.7rem">Notes / wins <textarea id="rv-notes" rows="3" style="width:100%"></textarea></label>
        <div style="display:flex;gap:0.5rem;justify-content:flex-end;margin-top:1rem">
          <button id="rv-cancel" class="btn-ghost">Cancel</button>
          <button id="rv-save" class="btn-primary">Save review</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.querySelector("#rv-cancel").onclick = close;
    overlay.querySelector("#rv-save").onclick = () => {
      overlay.querySelectorAll("input[data-id]").forEach(cb => {
        const t = day.tasks.find(x => x.id === cb.dataset.id); if (t) t.done = cb.checked;
      });
      const v = id => overlay.querySelector(id).value;
      applyReview({ date: selectedDate, mood: v("#rv-mood"), spent: v("#rv-spent"), income: v("#rv-income"),
        workoutMin: v("#rv-workout"), notes: v("#rv-notes").trim() || undefined });
      close();
    };
  }

  // ---------- Claude inbox (voice-friendly sync from any device) ----------
  // Claude pushes plans/reviews as inbox/YYYY-MM-DD.json to a private GitHub
  // repo. The app checks it on open, when you come back to the tab, and every
  // 5 min, and applies anything new. File: { "date", "tasks"?: [...], "review"?: {...} }
  const LS_INBOX_REPO = "dp_inbox_repo", LS_INBOX_TOKEN = "dp_inbox_token";
  function inboxRepo() { return (localStorage.getItem(LS_INBOX_REPO) || "").trim(); }
  function inboxToken() { return (localStorage.getItem(LS_INBOX_TOKEN) || localStorage.getItem("dp_gh_token") || "").trim(); }
  let inboxBusy = false;
  async function checkInbox() {
    const repo = inboxRepo();
    if (!state || !repo || inboxBusy) return;
    inboxBusy = true;
    try {
      state.inboxApplied = state.inboxApplied || {};
      const headers = { Accept: "application/vnd.github+json" };
      const tok = inboxToken(); if (tok) headers.Authorization = `Bearer ${tok}`;
      const dates = [addDays(todayStr(), -1), todayStr(), addDays(todayStr(), 1)];
      for (const key of dates.flatMap(d => [d, d + "-review"])) {
        const date = key.slice(0, 10);
        const res = await fetch(`https://api.github.com/repos/${repo}/contents/inbox/${key}.json`, { headers, cache: "no-store" });
        if (res.status === 404) continue;
        if (!res.ok) throw new Error(`inbox HTTP ${res.status}`);
        const meta = await res.json();
        if (state.inboxApplied[key] === meta.sha) continue;
        const bytes = Uint8Array.from(atob(meta.content.replace(/\n/g, "")), c => c.charCodeAt(0));
        const data = JSON.parse(new TextDecoder().decode(bytes));
        const keepView = selectedDate;
        if (Array.isArray(data.tasks) && data.tasks.length) importPlan({ date, replace: data.replace !== false, tasks: data.tasks });
        if (data.review) applyReview({ ...data.review, date });
        selectedDate = keepView;
        state.inboxApplied[key] = meta.sha;
        persist();
      }
      if (currentView() === "today") renderToday();
      const el = document.getElementById("inbox-status"); if (el) el.textContent = "Claude inbox: checked " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    } catch (e) {
      console.warn("Inbox check failed:", e);
      const el = document.getElementById("inbox-status"); if (el) el.textContent = "Claude inbox: " + e.message;
    } finally { inboxBusy = false; }
  }


  // ---------- Import a plan from Claude ----------
  // Accepts JSON like:
  // { "date": "2026-11-28", "replace": true,
  //   "tasks": [ { "title": "Gym", "start": "07:30", "duration_min": 60,
  //               "category": "health", "priority": "high", "energy": "high",
  //               "checklist": ["Legs", "Stretch"] } ] }
  // Tasks without "start" go to the unscheduled list for auto-schedule.
  // "replace": true (default) swaps out tasks from an earlier Claude import for
  // that day, so re-planning never duplicates. Manual & recurring tasks are kept.
  const CATEGORIES = ["schedule", "financial", "health", "personal"];
  function parsePlanInput(input) {
    if (typeof input !== "string") return input;
    let txt = input.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
    const first = Math.min(...["{", "["].map(c => txt.indexOf(c)).filter(i => i >= 0));
    if (isFinite(first) && first > 0) txt = txt.slice(first);
    return JSON.parse(txt);
  }
  function normPriority(p) {
    if (typeof p === "number") return Math.min(3, Math.max(1, Math.round(p)));
    const m = { low: 1, medium: 2, med: 2, high: 3 };
    return m[String(p || "").toLowerCase()] || 2;
  }
  function normTime(t) {
    if (!t) return null;
    const m = String(t).trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
    if (!m) return null;
    let h = parseInt(m[1], 10); const min = m[2]; const ap = (m[3] || "").toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${min}`;
  }
  function importPlan(input) {
    if (!state) throw new Error("Planner hasn't finished loading yet.");
    const plan = parsePlanInput(input);
    const tasksIn = Array.isArray(plan) ? plan : (plan.tasks || []);
    const date = (!Array.isArray(plan) && /^\d{4}-\d{2}-\d{2}$/.test(plan.date || "")) ? plan.date : selectedDate;
    const replace = Array.isArray(plan) ? true : plan.replace !== false;
    if (!tasksIn.length) throw new Error("No tasks found in that plan.");
    const day = ensureDay(date);
    let removed = 0;
    const prevDone = new Set(day.tasks.filter(t => t.source === "claude" && t.done).map(t => t.title.trim().toLowerCase()));
    if (replace) {
      const before = day.tasks.length;
      day.tasks = day.tasks.filter(t => t.source !== "claude");
      removed = before - day.tasks.length;
    }
    let added = 0;
    tasksIn.forEach(raw => {
      const title = String(raw.title || "").trim();
      if (!title) return;
      const duration_min = Math.max(5, parseInt(raw.duration_min || raw.duration, 10) || 30);
      const start = normTime(raw.start || raw.time);
      const category = CATEGORIES.includes(String(raw.category).toLowerCase()) ? String(raw.category).toLowerCase() : "personal";
      const energy = ["low", "medium", "high"].includes(String(raw.energy).toLowerCase()) ? String(raw.energy).toLowerCase() : "medium";
      day.tasks.push({
        id: uid(), title, category, duration_min,
        priority: normPriority(raw.priority), energy,
        preferredWindow: ["morning", "afternoon", "evening"].includes(raw.window) ? raw.window : "any",
        start, end: start ? Scheduler.minToTime(Scheduler.timeToMin(start) + duration_min) : null,
        done: replace && prevDone.has(title.toLowerCase()), fixed: !!start, unscheduled: !start,
        checklist: cloneChecklist(Array.isArray(raw.checklist) ? raw.checklist.map(String) : []),
        source: "claude"
      });
      added++;
    });
    selectedDate = date;
    persist();
    if (currentView() === "today") renderToday(); else showView("today");
    return { date, added, replaced: removed };
  }

  function openImportModal() {
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;z-index:50;padding:1rem;";
    overlay.innerHTML = `
      <div style="background:var(--surface-1);border-radius:12px;padding:1.5rem;max-width:520px;width:100%;max-height:85vh;overflow:auto;">
        <h3 style="margin-top:0">Paste plan from Claude</h3>
        <p class="muted" style="font-size:0.85rem;margin-top:0">Paste the plan block Claude gave you. Re-importing replaces Claude's earlier tasks for that day — your own and recurring tasks stay.</p>
        <textarea id="import-plan-text" rows="10" style="width:100%;font-family:monospace;font-size:0.8rem" placeholder='{ "date": "...", "tasks": [ ... ] }'></textarea>
        <p id="import-plan-error" class="muted" style="color:var(--danger,#c0392b);font-size:0.85rem"></p>
        <div style="display:flex;gap:0.5rem;justify-content:flex-end;flex-wrap:wrap">
          <button id="import-plan-clip" class="btn-ghost">Paste from clipboard</button>
          <button id="import-plan-cancel" class="btn-ghost">Cancel</button>
          <button id="import-plan-go" class="btn-primary">Import</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const ta = overlay.querySelector("#import-plan-text");
    const err = overlay.querySelector("#import-plan-error");
    const close = () => overlay.remove();
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.querySelector("#import-plan-cancel").onclick = close;
    overlay.querySelector("#import-plan-clip").onclick = async () => {
      try { ta.value = await navigator.clipboard.readText(); } catch { err.textContent = "Couldn't read the clipboard — paste into the box instead."; }
    };
    overlay.querySelector("#import-plan-go").onclick = () => {
      try {
        const r = importPlan(ta.value);
        close();
        const status = document.getElementById("sync-status");
        if (status) status.title = `Imported ${r.added} tasks for ${r.date}`;
      } catch (e) {
        err.textContent = "Couldn't read that plan: " + e.message;
      }
    };
    setTimeout(() => ta.focus(), 50);
  }

  // Hook so Claude can add the plan directly when it has the page open.
  window.DayPlanner = {
    importPlan,
    applyReview,
    checkInbox,
    streak: () => state ? planningStreak() : 0,
    getDay: (date) => {
      if (!state) throw new Error("Planner hasn't finished loading yet.");
      const d = ensureDay(date || todayStr());
      return { date: date || todayStr(), settings: state.settings,
        tasks: d.tasks.map(t => ({ title: t.title, start: t.start, end: t.end, duration_min: t.duration_min,
          category: t.category, priority: t.priority, energy: t.energy, done: t.done,
          source: t.source || (t.sourceRecurringId ? "recurring" : "manual") })),
        log: d.log, reviewed: !!d.reviewed, streak: planningStreak() };
    },
    getGoals: () => state ? { goals: state.goals, recurring: state.recurringTasks.map(r => ({ title: r.title, daysOfWeek: r.daysOfWeek, startTime: r.startTime, duration_min: r.duration_min, active: r.active })) } : null,
    isReady: () => !!state
  };

  // ---------- Init ----------
  async function init() {
    document.getElementById("tabs").querySelectorAll(".tab").forEach(tab => {
      tab.onclick = () => showView(tab.dataset.view);
    });

    document.getElementById("add-task-btn").onclick = () => {
      const title = document.getElementById("new-task-title").value.trim();
      if (!title) return;
      const duration_min = parseInt(document.getElementById("new-task-duration").value, 10) || 30;
      const exactTime = document.getElementById("new-task-time").value; // "" if not set
      const day = ensureDay(selectedDate);
      day.tasks.push({
        id: uid(), title,
        category: document.getElementById("new-task-category").value,
        duration_min,
        priority: parseInt(document.getElementById("new-task-priority").value, 10),
        energy: document.getElementById("new-task-energy").value,
        preferredWindow: "any",
        start: exactTime || null,
        end: exactTime ? Scheduler.minToTime(Scheduler.timeToMin(exactTime) + duration_min) : null,
        done: false,
        fixed: !!exactTime,
        unscheduled: !exactTime,
        checklist: []
      });
      document.getElementById("new-task-title").value = "";
      document.getElementById("new-task-time").value = "";
      persist(); renderToday();
    };

    document.getElementById("auto-schedule-btn").onclick = () => {
      const day = ensureDay(selectedDate);
      day.tasks = Scheduler.schedule(day.tasks, state.settings);
      persist(); renderToday();
      Reminders.requestNotificationPermission().then(() => {
        Reminders.scheduleInAppNotifications(day.tasks, selectedDate);
      });
    };

    wireVoiceAdd();
    document.getElementById("import-plan-btn").onclick = openImportModal;
    document.getElementById("review-btn").onclick = openReviewModal;

    document.getElementById("day-prev").onclick = () => { selectedDate = addDays(selectedDate, -1); renderToday(); };
    document.getElementById("day-next").onclick = () => { selectedDate = addDays(selectedDate, 1); renderToday(); };
    document.getElementById("day-today-btn").onclick = () => { selectedDate = todayStr(); renderToday(); };
    document.getElementById("day-picker").onchange = (e) => { if (e.target.value) { selectedDate = e.target.value; renderToday(); } };
    document.getElementById("export-ics-btn").onclick = () => {
      const day = ensureDay(selectedDate);
      const scheduledCount = day.tasks.filter(t => t.start && !t.unscheduled).length;
      if (!scheduledCount) { alert("No tasks with a set time yet on this day — set exact times or auto-schedule first."); return; }
      Reminders.downloadICS(day.tasks, selectedDate);
    };

    document.getElementById("log-date").value = todayStr();
    document.getElementById("log-date").onchange = (e) => renderLog(e.target.value);
    document.getElementById("save-log-btn").onclick = () => {
      const dateStr = document.getElementById("log-date").value || todayStr();
      const day = ensureDay(dateStr);
      day.log.financial = {
        spend: numOrUndef("log-spend"), income: numOrUndef("log-income"), networth: numOrUndef("log-networth")
      };
      day.log.health = {
        workoutMin: numOrUndef("log-workout"), sleepHours: numOrUndef("log-sleep"),
        weight: numOrUndef("log-weight"), mood: parseInt(document.getElementById("log-mood").value, 10)
      };
      day.log.notes = document.getElementById("log-notes").value;
      persist();
      document.getElementById("log-saved-msg").classList.remove("hidden");
    };

    document.getElementById("dashboard-range").onchange = renderDashboard;

    document.getElementById("save-settings-btn").onclick = () => {
      state.settings.wakeTime = document.getElementById("setting-wake").value;
      state.settings.sleepTime = document.getElementById("setting-sleep").value;
      state.settings.workStart = document.getElementById("setting-work-start").value;
      state.settings.workEnd = document.getElementById("setting-work-end").value;
      state.settings.carryOver = document.getElementById("setting-carry").checked;
      localStorage.setItem(LS_INBOX_REPO, document.getElementById("setting-inbox-repo").value.trim());
      const itok = document.getElementById("setting-inbox-token").value.trim();
      if (itok) localStorage.setItem(LS_INBOX_TOKEN, itok); else localStorage.removeItem(LS_INBOX_TOKEN);
      checkInbox();
      persist();
    };
    document.getElementById("sync-now-btn").onclick = async () => {
      const pulled = await GistSync.pull();
      if (pulled) { state = pulled; showView(currentView()); }
      persist();
    };
    document.getElementById("reconfigure-sync-btn").onclick = () => {
      localStorage.removeItem(LS_LOCAL_ONLY);
      document.getElementById("app").classList.add("hidden");
      document.getElementById("setup-screen").classList.remove("hidden");
    };
    document.getElementById("export-json-btn").onclick = () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `day-planner-backup-${todayStr()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    };

    wireGoalButtons();
    wireSetupScreen();

    // PWA install
    let deferredPrompt = null;
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPrompt = e;
      document.getElementById("install-pwa-btn").classList.remove("hidden");
    });
    document.getElementById("install-pwa-btn").onclick = async () => {
      if (deferredPrompt) { deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; }
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("service-worker.js").catch(() => {});
    }

    // Decide: setup screen vs app
    if (GistSync.isConfigured() || localStorage.getItem(LS_LOCAL_ONLY)) {
      await boot();
    } else {
      document.getElementById("setup-screen").classList.remove("hidden");
    }
  }

  function numOrUndef(id) {
    const v = document.getElementById(id).value;
    return v === "" ? undefined : parseFloat(v);
  }

  function currentView() {
    const active = document.querySelector(".tab.active");
    return active ? active.dataset.view : "today";
  }

  async function boot() {
    document.getElementById("setup-screen").classList.add("hidden");
    document.getElementById("app").classList.remove("hidden");
    const pulled = await GistSync.pull();
    state = pulled || emptyState();
    if (!state.settings) state.settings = emptyState().settings;
    if (!state.goals) state.goals = emptyState().goals;
    if (!state.recurringTasks) state.recurringTasks = [];
    if (!state.days) state.days = {};
    selectedDate = todayStr();
    const carried = carryOverUnfinished();
    showView("today");
    if (carried) {
      const el = document.getElementById("sync-status");
      if (el) el.title = `Carried over ${carried} unfinished task${carried === 1 ? "" : "s"}`;
    }
    checkInbox();
    setInterval(checkInbox, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        if (selectedDate < todayStr()) selectedDate = todayStr();
        if (carryOverUnfinished() && currentView() === "today") renderToday();
        checkInbox();
      }
    });
  }

  function wireSetupScreen() {
    document.getElementById("setup-connect").onclick = async () => {
      const token = document.getElementById("setup-token").value.trim();
      const gistId = document.getElementById("setup-gist").value.trim();
      const errEl = document.getElementById("setup-error");
      errEl.classList.add("hidden");
      if (!token || !gistId) { errEl.textContent = "Enter both a token and a Gist ID."; errEl.classList.remove("hidden"); return; }
      try {
        await GistSync.testConnection(token, gistId);
        GistSync.setCredentials(token, gistId);
        await boot();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
      }
    };
    document.getElementById("setup-local").onclick = async () => {
      localStorage.setItem(LS_LOCAL_ONLY, "1");
      await boot();
    };
  }

  init();
})();
