const STORAGE_KEY = "learningTrackerEntries";
const SETTINGS_KEY = "learningTrackerSettings";
const THEME_KEY = "learningTrackerTheme";
const SUPABASE_URL = "https://tqyevyajwhwdmtqqqdgi.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_KKdQeRV-ZJrSZF0D7G4jpQ_jIlEOMj0";

const supabaseClient = window.supabase?.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const form = document.getElementById("learning-form");
const historyList = document.getElementById("history-list");
const searchInput = document.getElementById("search-input");
const filterStatus = document.getElementById("filter-status");
const submitButton = document.getElementById("submit-btn");
const cancelEditButton = document.getElementById("cancel-edit-btn");
const formHeading = document.getElementById("form-heading");
const clearButton = document.getElementById("clear-btn");
let editingId = null;
let calendarDate = new Date();
calendarDate.setDate(1);

function loadEntries() {
    try {
        const entries = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
        if (!Array.isArray(entries)) return [];
        let changed = false;
        const normalized = entries.map((entry) => {
            if (entry.id) return entry;
            changed = true;
            return { id: `${Date.now()}-${Math.random()}`, ...entry };
        });
        if (changed) localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        return normalized;
    } catch (error) {
        console.error("Could not load learning entries:", error);
        alert("Saved learning data could not be read. Export or restore a backup if you have one.");
        return [];
    }
}

function saveEntries(entries) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
        syncEntriesToCloud(entries);
        return true;
    } catch (error) {
        console.error("Could not save learning entries:", error);
        alert("Your browser could not save this change. Export a backup and free up browser storage.");
        return false;
    }
}

async function syncEntriesToCloud(entries) {
    if (!supabaseClient) return;
    const { data: sessionData } = await supabaseClient.auth.getSession();
    const session = sessionData?.session;
    if (!session) return;

    const rows = entries.map((entry) => ({
        user_id: session.user.id,
        entry_id: entry.id,
        payload: entry,
        updated_at: new Date().toISOString()
    }));

    if (rows.length > 0) {
        const { error } = await supabaseClient.from("learning_entries").upsert(rows, {
            onConflict: "user_id,entry_id"
        });
        if (error) console.error("Could not sync learning entries:", error);
    }
    updateCloudStatus("Synced");
}

async function deleteCloudEntry(entryId) {
    if (!supabaseClient) return;
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (!sessionData?.session) return;
    const { error } = await supabaseClient
        .from("learning_entries")
        .delete()
        .eq("entry_id", entryId);
    if (error) console.error("Could not delete cloud entry:", error);
}

async function clearCloudEntries() {
    if (!supabaseClient) return;
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (!sessionData?.session) return;
    const { error } = await supabaseClient
        .from("learning_entries")
        .delete()
        .neq("entry_id", "");
    if (error) console.error("Could not clear cloud entries:", error);
}

async function loadCloudEntries() {
    if (!supabaseClient) return;
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (!sessionData?.session) return;

    const { data, error } = await supabaseClient
        .from("learning_entries")
        .select("entry_id,payload,updated_at")
        .order("updated_at", { ascending: false });
    if (error) {
        console.error("Could not load cloud entries:", error);
        updateCloudStatus("Local only");
        return;
    }

    const localEntries = loadEntries();
    const merged = new Map(localEntries.map((entry) => [entry.id, entry]));
    (data || []).forEach((row) => {
        if (!row.payload) return;
        const localEntry = merged.get(row.entry_id);
        if (!localEntry) {
            merged.set(row.entry_id, row.payload);
            return;
        }
        const cloudTime = new Date(row.updated_at).getTime();
        const localTime = new Date(localEntry.updatedAt || 0).getTime();
        if (cloudTime > localTime) merged.set(row.entry_id, row.payload);
    });
    saveEntries([...merged.values()]);
    displayHistory();
    updateCloudStatus("Synced");
}

function loadSettings() {
    try {
        return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    } catch {
        return {};
    }
}

function saveSettings(settings) {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function escapeText(value) {
    const element = document.createElement("span");
    element.textContent = value == null ? "" : String(value);
    return element.innerHTML;
}

function formatDate(dateString) {
    const date = new Date(`${dateString}T00:00:00`);
    return Number.isNaN(date.getTime())
        ? dateString
        : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function statusClass(status) {
    if (status === "🟢 Completed") return "status-completed";
    if (status === "🟡 In Progress") return "status-progress";
    if (status === "🛑 Blocked") return "status-blocked";
    return "status-todo";
}

function getWeekStart(date = new Date()) {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - start.getDay());
    return start;
}

function localDateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function calculateStreak(entries) {
    const studiedDates = new Set(entries.filter((entry) => Number(entry.actualTime) > 0).map((entry) => entry.date));
    let cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    if (!studiedDates.has(localDateString(cursor))) cursor.setDate(cursor.getDate() - 1);

    let streak = 0;
    while (studiedDates.has(localDateString(cursor))) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
}

function updateDashboard(entries) {
    const completed = entries.filter((entry) => entry.status === "🟢 Completed").length;
    const totalHours = entries.reduce((sum, entry) => sum + (Number(entry.actualTime) || 0), 0);
    const percentage = entries.length ? Math.round((completed / entries.length) * 100) : 0;
    const settings = loadSettings();
    const goal = Number(settings.weeklyGoal) || 7;
    const weekStart = getWeekStart();
    const weekHours = entries.reduce((sum, entry) => {
        const date = new Date(`${entry.date}T00:00:00`);
        if (date >= weekStart) return sum + (Number(entry.actualTime) || 0);
        return sum;
    }, 0);

    document.getElementById("total-modules").textContent = entries.length;
    document.getElementById("completed-modules").textContent = completed;
    document.getElementById("total-hours").textContent = `${Number(totalHours.toFixed(2))}h`;
    document.getElementById("progress-percentage").textContent = `${percentage}%`;
    document.getElementById("progress-bar").style.width = `${percentage}%`;
    document.getElementById("streak-count").textContent = `${calculateStreak(entries)} days`;
    document.getElementById("weekly-goal-progress").textContent =
        `${Number(weekHours.toFixed(1))} / ${goal}h`;
}

function createEntryElement(entry) {
    const article = document.createElement("article");
    article.className = "log-entry";
    article.dataset.id = entry.id;

    const resourceUrl = String(entry.resource || "").trim();
    const resource = /^https?:\/\//i.test(resourceUrl)
        ? `<a class="resource-link" href="${escapeText(resourceUrl)}" target="_blank" rel="noopener noreferrer">Open resource</a>`
        : "No resource";

    article.innerHTML = `
        <div class="entry-header">
            <div>
                <h3 class="entry-title">${escapeText(entry.topic)}</h3>
                <p class="entry-date">${formatDate(entry.date)} · ${escapeText(entry.category || "General")}</p>
                <span class="status-badge ${statusClass(entry.status)}">${escapeText(entry.status)}</span>
            </div>
            <div class="entry-actions">
                <button type="button" class="icon-btn edit-entry" title="Edit entry" aria-label="Edit ${escapeText(entry.topic)}">✏️</button>
                <button type="button" class="icon-btn delete-entry" title="Delete entry" aria-label="Delete ${escapeText(entry.topic)}">🗑️</button>
            </div>
        </div>
        <div class="entry-meta">
            <div>Confidence <span>${entry.confidence}/5</span></div>
            <div>Actual <span>${entry.actualTime}h</span></div>
            <div>Estimated <span>${entry.hours}h</span></div>
            <div>${resource}</div>
        </div>
        <div class="entry-details">
            <p><strong>Key takeaway</strong>${escapeText(entry.notes || "Nothing added.")}</p>
            <p><strong>Next action</strong>${escapeText(entry.nextAction || "Nothing added.")}</p>
        </div>
    `;
    return article;
}

function displayHistory() {
    const entries = loadEntries();
    const search = searchInput.value.trim().toLowerCase();
    const status = filterStatus.value;
    const filtered = entries
        .filter((entry) => status === "all" || entry.status === status)
        .filter((entry) => {
            if (!search) return true;
            return [entry.topic, entry.notes, entry.nextAction, entry.resource, entry.category]
                .some((value) => String(value || "").toLowerCase().includes(search));
        })
        .sort((a, b) => b.date.localeCompare(a.date));

    historyList.replaceChildren();
    if (filtered.length === 0) {
        const message = document.createElement("p");
        message.className = "empty-message";
        message.textContent = entries.length
            ? "No learning sessions match your filters."
            : "No sessions logged yet. Start your learning journal!";
        historyList.appendChild(message);
    } else {
        filtered.forEach((entry) => historyList.appendChild(createEntryElement(entry)));
    }

    updateDashboard(entries);
    renderAnalytics(entries);
    renderCalendar(entries);
    clearButton.hidden = entries.length === 0;
}

function resetForm() {
    editingId = null;
    form.reset();
    document.getElementById("date").value = localDateString(new Date());
    document.getElementById("status").value = "🟡 In Progress";
    document.getElementById("category").value = "General";
    document.getElementById("hours").value = "1";
    document.getElementById("actual-time").value = "1";
    document.getElementById("confidence").value = "3";
    submitButton.textContent = "Add session";
    formHeading.textContent = "Add learning session";
    cancelEditButton.hidden = true;
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const entries = loadEntries();
    const data = {
        updatedAt: new Date().toISOString(),
        date: document.getElementById("date").value,
        topic: document.getElementById("topic").value.trim(),
        resource: document.getElementById("resource").value.trim(),
        hours: Number(document.getElementById("hours").value),
        actualTime: Number(document.getElementById("actual-time").value),
        status: document.getElementById("status").value,
        confidence: Number(document.getElementById("confidence").value),
        category: document.getElementById("category").value,
        notes: document.getElementById("notes").value.trim(),
        nextAction: document.getElementById("next-action").value.trim()
    };
    if (!data.topic || !data.date) return;

    if (editingId) {
        const index = entries.findIndex((entry) => entry.id === editingId);
        if (index !== -1) entries[index] = { ...entries[index], ...data };
    } else {
        entries.push({
            id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            ...data
        });
    }
    if (saveEntries(entries)) {
        resetForm();
        displayHistory();
    }
});

historyList.addEventListener("click", (event) => {
    const article = event.target.closest(".log-entry");
    if (!article) return;
    const entries = loadEntries();
    const entry = entries.find((item) => item.id === article.dataset.id);
    if (!entry) return;

    if (event.target.closest(".edit-entry")) {
        editingId = entry.id;
        document.getElementById("date").value = entry.date;
        document.getElementById("topic").value = entry.topic;
        document.getElementById("resource").value = entry.resource || "";
        document.getElementById("hours").value = entry.hours;
        document.getElementById("actual-time").value = entry.actualTime;
        document.getElementById("status").value = entry.status;
        document.getElementById("confidence").value = entry.confidence;
        document.getElementById("category").value = entry.category || "General";
        document.getElementById("notes").value = entry.notes || "";
        document.getElementById("next-action").value = entry.nextAction || "";
        submitButton.textContent = "Save changes";
        formHeading.textContent = "Edit learning session";
        cancelEditButton.hidden = false;
        document.getElementById("tracker-form-section").scrollIntoView({ behavior: "smooth", block: "start" });
        document.getElementById("topic").focus();
    }
    if (event.target.closest(".delete-entry")) {
        if (!confirm(`Delete "${entry.topic}"?`)) return;
        if (saveEntries(entries.filter((item) => item.id !== entry.id))) {
            deleteCloudEntry(entry.id);
            displayHistory();
        }
    }
});

cancelEditButton.addEventListener("click", resetForm);
clearButton.addEventListener("click", () => {
    if (!confirm("Delete every learning session? Export a backup first if you may need it later.")) return;
    if (saveEntries([])) {
        clearCloudEntries();
        displayHistory();
    }
});
searchInput.addEventListener("input", displayHistory);
filterStatus.addEventListener("change", displayHistory);

function drawHoursChart(entries) {
    const canvas = document.getElementById("hours-chart");
    const context = canvas.getContext("2d");
    const width = canvas.clientWidth || 360;
    const height = canvas.height;
    canvas.width = width * window.devicePixelRatio;
    canvas.height = height * window.devicePixelRatio;
    context.scale(window.devicePixelRatio, window.devicePixelRatio);
    context.clearRect(0, 0, width, height);

    const weekStart = getWeekStart();
    const totals = Array(7).fill(0);
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    entries.forEach((entry) => {
        const date = new Date(`${entry.date}T00:00:00`);
        if (date >= weekStart) totals[date.getDay()] += Number(entry.actualTime) || 0;
    });
    const max = Math.max(2, ...totals);
    const padding = 24;
    const chartWidth = width - padding * 2;
    const barWidth = chartWidth / 7 * 0.58;
    context.font = "11px Segoe UI";
    context.textAlign = "center";

    totals.forEach((value, index) => {
        const x = padding + chartWidth / 7 * index + chartWidth / 14;
        const barHeight = (value / max) * (height - 42);
        const y = height - 24 - barHeight;
        context.fillStyle = "#5b5bd6";
        context.beginPath();
        context.roundRect(x - barWidth / 2, y, barWidth, barHeight, 5);
        context.fill();
        context.fillStyle = getComputedStyle(document.body).getPropertyValue("--muted");
        context.fillText(names[index], x, height - 7);
        if (value > 0) context.fillText(`${value}h`, x, Math.max(y - 6, 10));
    });
}

function drawConfidenceChart(entries) {
    const canvas = document.getElementById("confidence-chart");
    const context = canvas.getContext("2d");
    const width = canvas.clientWidth || 360;
    const height = canvas.height;
    canvas.width = width * window.devicePixelRatio;
    canvas.height = height * window.devicePixelRatio;
    context.scale(window.devicePixelRatio, window.devicePixelRatio);
    context.clearRect(0, 0, width, height);

    const recent = [...entries].sort((a, b) => a.date.localeCompare(b.date)).slice(-10);
    if (!recent.length) {
        context.font = "13px Segoe UI";
        context.fillStyle = getComputedStyle(document.body).getPropertyValue("--muted");
        context.textAlign = "center";
        context.fillText("No confidence data yet", width / 2, height / 2);
        return;
    }
    const padding = 24;
    const chartWidth = width - padding * 2;
    const chartHeight = height - 45;
    context.strokeStyle = getComputedStyle(document.body).getPropertyValue("--primary");
    context.lineWidth = 3;
    context.beginPath();
    recent.forEach((entry, index) => {
        const x = padding + (recent.length === 1 ? chartWidth / 2 : chartWidth * index / (recent.length - 1));
        const y = 20 + chartHeight * (1 - (Number(entry.confidence) || 1) / 5);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
    });
    context.stroke();
    recent.forEach((entry, index) => {
        const x = padding + (recent.length === 1 ? chartWidth / 2 : chartWidth * index / (recent.length - 1));
        const y = 20 + chartHeight * (1 - (Number(entry.confidence) || 1) / 5);
        context.fillStyle = "#5b5bd6";
        context.beginPath();
        context.arc(x, y, 4, 0, Math.PI * 2);
        context.fill();
    });
}

function renderAnalytics(entries) {
    drawHoursChart(entries);
    drawConfidenceChart(entries);

    const statuses = [
        ["🟢 Completed", "#1b9c69", "Completed"],
        ["🟡 In Progress", "#b7791f", "In Progress"],
        ["⚪ To Do", "#68748a", "To Do"],
        ["🛑 Blocked", "#d24d5c", "Blocked"]
    ];
    const counts = statuses.map(([status]) => entries.filter((entry) => entry.status === status).length);
    const total = counts.reduce((sum, count) => sum + count, 0);
    let progress = 0;
    const segments = statuses.map(([, color], index) => {
        const from = progress;
        progress += total ? counts[index] / total * 100 : 0;
        return `${color} ${from}% ${progress}%`;
    });
    document.getElementById("status-chart").style.background =
        total ? `conic-gradient(${segments.join(",")})` : "conic-gradient(var(--border) 0 100%)";
    document.getElementById("status-chart-center").textContent =
        `${total ? Math.round(counts[0] / total * 100) : 0}%`;
    document.getElementById("status-legend").innerHTML = statuses.map(([, color, label], index) =>
        `<span><i style="background:${color}"></i>${label}: ${counts[index]}</span>`
    ).join("");
}

function renderCalendar(entries) {
    const grid = document.getElementById("calendar-grid");
    document.getElementById("calendar-title").textContent =
        calendarDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    grid.replaceChildren();

    const firstDay = new Date(calendarDate);
    const start = new Date(firstDay);
    start.setDate(1 - firstDay.getDay());
    for (let index = 0; index < 42; index += 1) {
        const day = new Date(start);
        day.setDate(start.getDate() + index);
        const dateString = localDateString(day);
        const dayEntries = entries.filter((entry) => entry.date === dateString);
        const cell = document.createElement("div");
        cell.className = "calendar-day";
        if (day.getMonth() !== calendarDate.getMonth()) cell.classList.add("muted");
        if (dateString === localDateString(new Date())) cell.classList.add("today");
        cell.innerHTML = `<strong>${day.getDate()}</strong>`;
        dayEntries.slice(0, 3).forEach((entry) => {
            const session = document.createElement("div");
            session.className = "calendar-session";
            session.textContent = entry.topic;
            session.title = `${entry.topic} — ${entry.actualTime}h`;
            cell.appendChild(session);
        });
        grid.appendChild(cell);
    }
}

document.getElementById("calendar-prev").addEventListener("click", () => {
    calendarDate.setMonth(calendarDate.getMonth() - 1);
    renderCalendar(loadEntries());
});
document.getElementById("calendar-next").addEventListener("click", () => {
    calendarDate.setMonth(calendarDate.getMonth() + 1);
    renderCalendar(loadEntries());
});
document.getElementById("calendar-today").addEventListener("click", () => {
    calendarDate = new Date();
    calendarDate.setDate(1);
    renderCalendar(loadEntries());
});

document.getElementById("weekly-goal").addEventListener("change", (event) => {
    const settings = loadSettings();
    settings.weeklyGoal = Math.max(1, Number(event.target.value) || 7);
    saveSettings(settings);
    event.target.value = settings.weeklyGoal;
    displayHistory();
});

document.getElementById("export-btn").addEventListener("click", () => {
    const backup = {
        app: "Learning Tracker",
        exportedAt: new Date().toISOString(),
        entries: loadEntries(),
        settings: loadSettings()
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `learning-tracker-backup-${localDateString(new Date())}.json`;
    link.click();
    URL.revokeObjectURL(url);
});

document.getElementById("import-file").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
        const backup = JSON.parse(await file.text());
        const sourceEntries = Array.isArray(backup) ? backup : backup.entries;
        if (!Array.isArray(sourceEntries)) throw new Error("Invalid backup format");
        const validEntries = sourceEntries
            .filter((entry) => entry && typeof entry.topic === "string" && typeof entry.date === "string")
            .map((entry) => ({
                id: entry.id || `${Date.now()}-${Math.random()}`,
                updatedAt: entry.updatedAt || new Date().toISOString(),
                date: entry.date,
                topic: entry.topic,
                resource: entry.resource || "",
                hours: Number(entry.hours) || 0,
                actualTime: Number(entry.actualTime) || 0,
                status: entry.status || "⚪ To Do",
                confidence: Number(entry.confidence) || 1,
                category: entry.category || "General",
                notes: entry.notes || "",
                nextAction: entry.nextAction || ""
            }));
        if (!confirm(`Replace current data with ${validEntries.length} imported sessions?`)) return;
        if (saveEntries(validEntries)) {
            if (backup.settings) saveSettings({ ...loadSettings(), ...backup.settings });
            document.getElementById("weekly-goal").value = loadSettings().weeklyGoal || 7;
            resetForm();
            displayHistory();
            alert("Backup imported successfully.");
        }
    } catch (error) {
        console.error("Could not import backup:", error);
        alert("This file is not a valid Learning Tracker backup.");
    } finally {
        event.target.value = "";
    }
});

const themeButton = document.getElementById("theme-btn");
function applyTheme(theme) {
    const isDark = theme === "dark";
    document.body.classList.toggle("dark", isDark);
    themeButton.textContent = isDark ? "☀️" : "🌙";
}
themeButton.addEventListener("click", () => {
    const theme = document.body.classList.contains("dark") ? "light" : "dark";
    localStorage.setItem(THEME_KEY, theme);
    applyTheme(theme);
});

const accountDialog = document.getElementById("account-dialog");
const accountForm = document.getElementById("account-form");
const accountButton = document.getElementById("account-btn");
const accountHeading = document.getElementById("account-heading");
const accountSession = document.getElementById("account-session");
const accountAuthFields = document.getElementById("account-auth-fields");
const accountSubmit = document.getElementById("account-submit");
const accountSignout = document.getElementById("account-signout");
let accountMode = "signin";

const accountCardButton = document.getElementById("account-card-btn");
const accountCardTitle = document.getElementById("account-card-title");
const accountCardStatus = document.getElementById("account-card-status");
const accountAvatar = document.getElementById("account-avatar");
const syncNowButton = document.getElementById("sync-now-btn");

function updateCloudStatus(status) {
    if (accountSession) {
        accountSession.textContent = accountButton.dataset.email
            ? `${accountButton.dataset.email} · ${status}`
            : `No signed-in account · ${status}`;
    }
    if (accountCardStatus && accountButton.dataset.email) {
        accountCardStatus.textContent = status === "Synced"
            ? "Cloud sync connected. Your learning data is backed up."
            : "Cloud sync is updating...";
    }
}

async function refreshAccount() {
    if (!supabaseClient) {
        accountButton.textContent = "Cloud unavailable";
        accountCardButton.textContent = "Unavailable";
        accountCardTitle.textContent = "Cloud sync unavailable";
        accountCardStatus.textContent = "Check your internet connection or Supabase configuration.";
        accountSession.textContent = "Supabase client failed to load.";
        return;
    }
    const { data } = await supabaseClient.auth.getSession();
    const session = data?.session;
    if (session?.user) {
        const email = session.user.email || "Signed in";
        accountButton.textContent = "Account";
        accountButton.dataset.email = email;
        accountCardButton.textContent = "Manage";
        accountCardTitle.textContent = email;
        accountCardStatus.textContent = "Cloud sync connected. Your learning data is backed up.";
        accountAvatar.textContent = email.slice(0, 2).toUpperCase();
        syncNowButton.hidden = false;
        accountHeading.textContent = "Cloud account";
        accountAuthFields.hidden = true;
        accountSignout.hidden = false;
        updateCloudStatus("Synced");
        await loadCloudEntries();
    } else {
        accountButton.textContent = "Sign in";
        delete accountButton.dataset.email;
        accountCardButton.textContent = "Sign in";
        accountCardTitle.textContent = "Sign in to sync your progress";
        accountCardStatus.textContent = "Your learning data is saved locally on this device.";
        accountAvatar.textContent = "LT";
        syncNowButton.hidden = true;
        accountHeading.textContent = "Sign in";
        accountAuthFields.hidden = false;
        accountSignout.hidden = true;
        updateCloudStatus("Local only");
    }
}

accountButton.addEventListener("click", () => {
    accountDialog.showModal();
    refreshAccount();
});
accountCardButton.addEventListener("click", () => {
    accountDialog.showModal();
    refreshAccount();
});
syncNowButton.addEventListener("click", async () => {
    syncNowButton.disabled = true;
    syncNowButton.textContent = "Syncing...";
    await syncEntriesToCloud(loadEntries());
    syncNowButton.disabled = false;
    syncNowButton.textContent = "Sync now";
});
document.getElementById("close-account").addEventListener("click", () => accountDialog.close());

document.getElementById("account-signup").addEventListener("click", () => {
    accountMode = accountMode === "signup" ? "signin" : "signup";
    accountHeading.textContent = accountMode === "signup" ? "Create account" : "Sign in";
    accountSubmit.textContent = accountMode === "signup" ? "Create account" : "Sign in";
    document.getElementById("account-signup").textContent =
        accountMode === "signup" ? "Use sign in instead" : "Create account instead";
});

accountForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!supabaseClient) return;
    const email = document.getElementById("account-email").value.trim();
    const password = document.getElementById("account-password").value;
    accountSubmit.disabled = true;

    if (accountMode === "signup") {
        const { error } = await supabaseClient.auth.signUp({ email, password });
        if (error) alert(error.message);
        else alert("Account created. Check your email if confirmation is enabled.");
    } else {
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) alert(error.message);
        else await refreshAccount();
    }
    accountSubmit.disabled = false;
});

accountSignout.addEventListener("click", async () => {
    if (!supabaseClient) return;
    await supabaseClient.auth.signOut();
    await refreshAccount();
    accountDialog.close();
});

document.getElementById("reset-password").addEventListener("click", async () => {
    if (!supabaseClient) return;
    const email = document.getElementById("account-email").value.trim();
    if (!email) {
        document.getElementById("account-email").focus();
        alert("Enter your account email first.");
        return;
    }
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.href
    });
    if (error) alert(error.message);
    else alert("Password reset instructions have been sent to your email.");
});

if (supabaseClient) {
    supabaseClient.auth.onAuthStateChange(async (event, session) => {
        if (event === "SIGNED_IN" && session) {
            await refreshAccount();
        } else if (event === "SIGNED_OUT") {
            await refreshAccount();
        }
    });
}

const reminderDialog = document.getElementById("reminder-dialog");
document.getElementById("reminder-btn").addEventListener("click", () => reminderDialog.showModal());
document.getElementById("close-reminder").addEventListener("click", () => reminderDialog.close());
document.getElementById("reminder-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const time = document.getElementById("reminder-time").value;
    if ("Notification" in window) {
        if (Notification.permission === "default") await Notification.requestPermission();
    }
    const settings = loadSettings();
    settings.reminderTime = time;
    settings.reminderEnabled = true;
    saveSettings(settings);
    reminderDialog.close();
    alert(`Daily reminder set for ${time}. Keep this website open to receive it.`);
});

function checkReminder() {
    const settings = loadSettings();
    if (!settings.reminderEnabled || !settings.reminderTime) return;
    const now = new Date();
    const [hours, minutes] = settings.reminderTime.split(":").map(Number);
    const reminderKey = `reminder-${localDateString(now)}-${settings.reminderTime}`;
    if (now.getHours() === hours && now.getMinutes() === minutes &&
        sessionStorage.getItem(reminderKey) !== "sent") {
        sessionStorage.setItem(reminderKey, "sent");
        if ("Notification" in window && Notification.permission === "granted") {
            new Notification("Learning Tracker", { body: "Time for a focused learning session!" });
        } else {
            alert("Learning Tracker reminder: time for a focused learning session!");
        }
    }
}

const initialSettings = loadSettings();
document.getElementById("weekly-goal").value = initialSettings.weeklyGoal || 7;
if (initialSettings.reminderTime) document.getElementById("reminder-time").value = initialSettings.reminderTime;
applyTheme(localStorage.getItem(THEME_KEY) || "light");
resetForm();
displayHistory();
refreshAccount();
setInterval(checkReminder, 30000);
window.addEventListener("resize", () => displayHistory());
