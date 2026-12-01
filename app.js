// Complete PWA: HTML Importer, Independent Runner, IndexedDB, Progress Dashboard & Service Worker
(() => {
  const DB_NAME = "MyStudyHubDB";
  const DB_VERSION = 1;

  const SUBJECTS = [
    { id: "history", name: "History", icon: "🏛️" },
    { id: "polity", name: "Polity", icon: "⚖️" },
    { id: "geography", name: "Geography", icon: "🌍" },
    { id: "economics", name: "Economics", icon: "📈" },
    { id: "science", name: "Science", icon: "🔬" }
  ];

  const state = {
    db: null,
    theme: "light",
    currentView: "home",
    defaultAddSubject: "history",
    searchQuery: "",
    quizzes: [],
    attempts: [],
    activeQuiz: null
  };

  const mainContent = document.getElementById("mainContent");
  const pageTitle = document.getElementById("pageTitle");
  const pageSubtitle = document.getElementById("pageSubtitle");
  const drawer = document.getElementById("navDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  const openDrawerBtn = document.getElementById("openDrawerBtn");
  const closeDrawerBtn = document.getElementById("closeDrawerBtn");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const statusToast = document.getElementById("statusToast");
  const quizRunnerOverlay = document.getElementById("quizRunnerOverlay");
  const runnerTitle = document.getElementById("runnerTitle");
  const quizFrame = document.getElementById("quizFrame");
  const exitQuizBtn = document.getElementById("exitQuizBtn");
  const scoreModal = document.getElementById("scoreModal");
  const scoreModalQuizName = document.getElementById("scoreModalQuizName");
  const attemptedInput = document.getElementById("attemptedInput");
  const correctInput = document.getElementById("correctInput");
  const skipScoreBtn = document.getElementById("skipScoreBtn");
  const saveScoreBtn = document.getElementById("saveScoreBtn");

  let toastTimer = null;

  // ===== IndexedDB =====
  function openDatabase() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("quizzes")) {
          const s = db.createObjectStore("quizzes", { keyPath: "id" });
          s.createIndex("subject", "subject", { unique: false });
          s.createIndex("createdAt", "createdAt", { unique: false });
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("attempts")) {
          const a = db.createObjectStore("attempts", { keyPath: "id" });
          a.createIndex("quizId", "quizId", { unique: false });
          a.createIndex("subject", "subject", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function dbGetAll(store) {
    return new Promise((res, rej) => {
      const r = state.db.transaction(store, "readonly").objectStore(store).getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    });
  }

  function dbPut(store, item) {
    return new Promise((res, rej) => {
      const r = state.db.transaction(store, "readwrite").objectStore(store).put(item);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  function dbDelete(store, key) {
    return new Promise((res, rej) => {
      const r = state.db.transaction(store, "readwrite").objectStore(store).delete(key);
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }

  function dbGet(store, key) {
    return new Promise((res, rej) => {
      const r = state.db.transaction(store, "readonly").objectStore(store).get(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }

  // ===== Utilities =====
  function showToast(msg) {
    statusToast.textContent = msg;
    statusToast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => statusToast.classList.remove("show"), 2500);
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function estimateQuestionCount(html) {
    const patterns = [/"question"\s*:/gi, /\bq\s*:\s*["'`]/gi, /"q"\s*:\s*["'`]/gi, /questionText\s*:/gi];
    let best = 0;
    for (const rx of patterns) {
      const m = html.match(rx);
      if (m && m.length > best) best = m.length;
    }
    return best;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  function getSubjectObj(id) {
    return SUBJECTS.find((s) => s.id === id) || SUBJECTS[0];
  }

  function getSubjectStats(subjectId) {
    const list = state.quizzes.filter((q) => q.subject === subjectId);
    const totalQuestions = list.reduce((sum, q) => sum + (q.questionCount || 0), 0);
    return { count: list.length, totalQuestions };
  }

  function getOverallStats() {
    const uniqueAttempted = new Set(state.attempts.map((a) => a.quizId)).size;
    const totalAttemptedQ = state.attempts.reduce((s, a) => s + a.attempted, 0);
    const totalCorrectQ = state.attempts.reduce((s, a) => s + a.correct, 0);
    const accuracy = totalAttemptedQ > 0 ? Math.round((totalCorrectQ / totalAttemptedQ) * 100) : 0;
    return { uniqueAttempted, totalAttemptedQ, totalCorrectQ, accuracy };
  }

  // ===== Drawer & Theme =====
  function openDrawer() { drawer.classList.add("open"); backdrop.classList.add("open"); }
  function closeDrawer() { drawer.classList.remove("open"); backdrop.classList.remove("open"); }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    themeToggleBtn.textContent = theme === "light" ? "🌙" : "☀️";
  }

  async function toggleTheme() {
    const next = state.theme === "light" ? "dark" : "light";
    applyTheme(next);
    await dbPut("settings", { key: "theme", value: next });
    showToast(next === "dark" ? "Dark mode saved" : "Light mode saved");
    if (state.currentView === "settings") renderView("settings");
  }

  // ===== Quiz Runner & Score Logging =====
  function openQuiz(quizId) {
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) return;
    state.activeQuiz = quiz;
    runnerTitle.textContent = quiz.title;
    quizFrame.srcdoc = quiz.htmlContent;
    quizRunnerOverlay.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeQuiz() {
    quizRunnerOverlay.hidden = true;
    quizFrame.srcdoc = "";
    document.body.style.overflow = "";

    if (state.activeQuiz) {
      scoreModalQuizName.textContent = state.activeQuiz.title;
      attemptedInput.value = state.activeQuiz.questionCount > 0 ? state.activeQuiz.questionCount : "";
      correctInput.value = "";
      scoreModal.hidden = false;
    }
  }

  async function saveScore() {
    const attempted = parseInt(attemptedInput.value, 10);
    const correct = parseInt(correctInput.value, 10);
    if (!attempted || attempted < 1 || isNaN(correct) || correct < 0 || correct > attempted) {
      showToast("Enter valid attempted & correct numbers.");
      return;
    }
    const record = {
      id: "att_" + Date.now(),
      quizId: state.activeQuiz.id,
      quizTitle: state.activeQuiz.title,
      subject: state.activeQuiz.subject,
      attempted,
      correct,
      accuracy: Math.round((correct / attempted) * 100),
      createdAt: Date.now()
    };
    await dbPut("attempts", record);
    state.attempts.push(record);
    scoreModal.hidden = true;
    state.activeQuiz = null;
    showToast(`Progress saved (${record.accuracy}% accuracy)!`);
    renderView(state.currentView);
  }

  async function renameQuiz(quizId) {
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) return;
    const newTitle = prompt("Enter new quiz title:", quiz.title);
    if (!newTitle || !newTitle.trim()) return;
    quiz.title = newTitle.trim();
    quiz.updatedAt = Date.now();
    await dbPut("quizzes", quiz);
    showToast("Quiz renamed");
    renderView(state.currentView);
  }

  async function deleteQuiz(quizId) {
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) return;
    if (!confirm(`Delete "${quiz.title}" permanently?`)) return;
    await dbDelete("quizzes", quizId);
    state.quizzes = state.quizzes.filter((q) => q.id !== quizId);
    showToast("Quiz deleted");
    renderView(state.currentView);
  }

  function renderQuizCardsHtml(list, showBadge = false) {
    return `
      <div class="quiz-list">
        ${list.map((q) => {
          const sub = getSubjectObj(q.subject);
          const qAttempts = state.attempts.filter((a) => a.quizId === q.id);
          const bestAcc = qAttempts.length ? Math.max(...qAttempts.map((a) => a.accuracy)) : null;
          const qCountText = q.questionCount > 0 ? `${q.questionCount} Qs • ` : "";
          const perfText = bestAcc !== null ? ` • Best: ${bestAcc}%` : "";
          return `
            <article class="quiz-card">
              <div class="quiz-card-top">
                <div>
                  <h3 class="quiz-title">${escapeHtml(q.title)}</h3>
                  <p class="subject-meta">${qCountText}Added ${formatDate(q.createdAt)}${perfText}</p>
                </div>
                ${showBadge ? `<span class="quiz-badge">${sub.icon} ${sub.name}</span>` : ""}
              </div>
              <div class="quiz-actions">
                <button class="btn-primary btn-sm" data-open-quiz="${q.id}">▶ Start Quiz</button>
                <button class="btn-secondary btn-sm" data-rename-quiz="${q.id}" aria-label="Rename">✏️</button>
                <button class="btn-danger-soft" data-delete-quiz="${q.id}" aria-label="Delete">🗑️</button>
              </div>
            </article>
          `;
        }).join("")}
      </div>
    `;
  }

  // ===== Views =====
  function renderHome() {
    const stats = getOverallStats();
    pageTitle.textContent = "My Study Hub";
    pageSubtitle.textContent = "MCQ Practice";

    const cardsHtml = SUBJECTS.map((sub) => {
      const s = getSubjectStats(sub.id);
      const qText = s.totalQuestions > 0 ? ` • ${s.totalQuestions} Questions` : "";
      return `
        <article class="subject-card">
          <div class="subject-icon">${sub.icon}</div>
          <div class="subject-info">
            <h3 class="subject-name">${sub.name}</h3>
            <p class="subject-meta">${s.count} ${s.count === 1 ? "Quiz" : "Quizzes"}${qText}</p>
          </div>
          <button class="btn-primary btn-sm" data-view="subject-${sub.id}">Open</button>
        </article>
      `;
    }).join("");

    mainContent.innerHTML = `
      <section class="summary-banner" data-view="progress">
        <div class="summary-stat">
          <span class="stat-value">${state.quizzes.length}</span>
          <span class="stat-label">Quizzes</span>
        </div>
        <div class="summary-stat">
          <span class="stat-value">${stats.uniqueAttempted}</span>
          <span class="stat-label">Attempted</span>
        </div>
        <div class="summary-stat">
          <span class="stat-value">${stats.accuracy}%</span>
          <span class="stat-label">Accuracy</span>
        </div>
      </section>
      <div class="section-header">
        <h2 class="section-title">Subject Folders</h2>
        <button class="btn-primary btn-sm" data-view="add-quiz">+ Add Quiz</button>
      </div>
      <section class="subject-grid">${cardsHtml}</section>
    `;
  }

  function renderProgress() {
    const stats = getOverallStats();
    pageTitle.textContent = "Progress Dashboard";
    pageSubtitle.textContent = "Local Performance";

    const subjectRows = SUBJECTS.map((sub) => {
      const att = state.attempts.filter((a) => a.subject === sub.id);
      const qAtt = att.reduce((s, a) => s + a.attempted, 0);
      const qCor = att.reduce((s, a) => s + a.correct, 0);
      const acc = qAtt > 0 ? Math.round((qCor / qAtt) * 100) : 0;
      return `
        <div class="progress-row">
          <div class="progress-row-top">
            <span>${sub.icon} ${sub.name}</span>
            <span>${acc}% (${qCor}/${qAtt})</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${acc}%"></div></div>
        </div>
      `;
    }).join("");

    const recentAttempts = [...state.attempts].sort((a, b) => b.createdAt - a.createdAt).slice(0, 15);
    const historyHtml = recentAttempts.length
      ? recentAttempts.map((a) => `
          <div class="setting-row">
            <div>
              <strong>${escapeHtml(a.quizTitle)}</strong>
              <p class="subject-meta">${getSubjectObj(a.subject).name} • ${formatDate(a.createdAt)}</p>
            </div>
            <strong>${a.correct}/${a.attempted} (${a.accuracy}%)</strong>
          </div>
        `).join("")
      : `<p class="subject-meta">Complete a quiz and save your score to see individual performance here.</p>`;

    mainContent.innerHTML = `
      <div class="stats-grid">
        <div class="stat-box"><div class="stat-value">${state.quizzes.length}</div><div class="stat-label">Total Quizzes</div></div>
        <div class="stat-box"><div class="stat-value">${stats.uniqueAttempted}</div><div class="stat-label">Attempted Quizzes</div></div>
        <div class="stat-box"><div class="stat-value">${stats.totalAttemptedQ}</div><div class="stat-label">Questions Attempted</div></div>
        <div class="stat-box"><div class="stat-value">${stats.accuracy}%</div><div class="stat-label">Overall Accuracy</div></div>
      </div>
      <div class="card">
        <h2 class="section-title" style="margin-bottom: 12px;">Subject-wise Accuracy</h2>
        ${subjectRows}
      </div>
      <div class="card">
        <h2 class="section-title" style="margin-bottom: 8px;">Individual Quiz Performance</h2>
        ${historyHtml}
      </div>
    `;
  }

  function renderSubjectFolder(subjectId) {
    const sub = getSubjectObj(subjectId);
    state.defaultAddSubject = sub.id;
    const list = state.quizzes.filter((q) => q.subject === sub.id).sort((a, b) => b.createdAt - a.createdAt);
    const s = getSubjectStats(sub.id);
    pageTitle.textContent = sub.name;
    pageSubtitle.textContent = `${s.count} ${s.count === 1 ? "Quiz" : "Quizzes"}`;

    mainContent.innerHTML = `
      <div class="section-header">
        <button class="btn-secondary btn-sm" data-view="home">← Back</button>
        <button class="btn-primary btn-sm" data-view="add-quiz">+ Add Quiz</button>
      </div>
      <div class="folder-banner">
        <div class="subject-icon">${sub.icon}</div>
        <div class="subject-info">
          <h2 class="subject-name">${sub.name} Folder</h2>
          <p class="subject-meta">${s.count} Quizzes${s.totalQuestions > 0 ? ` • ${s.totalQuestions} Questions` : ""}</p>
        </div>
      </div>
      ${list.length ? renderQuizCardsHtml(list, false) : `
        <div class="empty-card">
          <div class="empty-icon">📂</div>
          <h3 class="empty-title">No ${sub.name} quizzes yet</h3>
          <button class="btn-primary btn-sm" data-view="add-quiz">+ Add ${sub.name} Quiz</button>
        </div>`}
    `;
  }

  function renderAllQuizzes() {
    const list = [...state.quizzes].sort((a, b) => b.createdAt - a.createdAt);
    pageTitle.textContent = "All Quizzes";
    pageSubtitle.textContent = `${list.length} Total`;
    mainContent.innerHTML = `
      <div class="section-header">
        <h2 class="section-title">All Saved Quizzes (${list.length})</h2>
        <button class="btn-primary btn-sm" data-view="add-quiz">+ Add Quiz</button>
      </div>
      ${list.length ? renderQuizCardsHtml(list, true) : `<div class="empty-card"><div class="empty-icon">📚</div><h3 class="empty-title">No quizzes imported yet</h3></div>`}
    `;
  }

  function renderRecent() {
    const list = [...state.quizzes].sort((a, b) => b.createdAt - a.createdAt).slice(0, 10);
    pageTitle.textContent = "Recently Added";
    pageSubtitle.textContent = "Latest Imports";
    mainContent.innerHTML = `
      <div class="section-header"><h2 class="section-title">Recently Added</h2></div>
      ${list.length ? renderQuizCardsHtml(list, true) : `<div class="empty-card"><div class="empty-icon">🕒</div><h3 class="empty-title">No recent quizzes</h3></div>`}
    `;
  }

  function renderSearch() {
    pageTitle.textContent = "Search Quizzes";
    pageSubtitle.textContent = "Find by title or subject";
    mainContent.innerHTML = `
      <div class="card">
        <label class="form-label" for="searchInput">Search your quizzes</label>
        <input id="searchInput" class="search-input" type="search" placeholder="Type quiz title or subject..." value="${escapeHtml(state.searchQuery)}" />
      </div>
      <div id="searchResults"></div>
    `;
    const input = document.getElementById("searchInput");
    const box = document.getElementById("searchResults");
    function update() {
      const q = state.searchQuery.trim().toLowerCase();
      if (!q) {
        box.innerHTML = `<div class="empty-card"><div class="empty-icon">🔍</div><h3 class="empty-title">Type to search</h3></div>`;
        return;
      }
      const matches = state.quizzes.filter((i) => i.title.toLowerCase().includes(q) || getSubjectObj(i.subject).name.toLowerCase().includes(q));
      box.innerHTML = matches.length ? renderQuizCardsHtml(matches, true) : `<div class="empty-card"><div class="empty-icon">😕</div><h3 class="empty-title">No matches</h3></div>`;
    }
    input.addEventListener("input", (e) => { state.searchQuery = e.target.value; update(); });
    update();
  }

  function renderAddQuiz() {
    pageTitle.textContent = "Add Quiz";
    pageSubtitle.textContent = "Import HTML File";
    const optionsHtml = SUBJECTS.map((s) => `<option value="${s.id}" ${s.id === state.defaultAddSubject ? "selected" : ""}>${s.icon} ${s.name}</option>`).join("");
    mainContent.innerHTML = `
      <div class="card">
        <h2 class="section-title" style="margin-bottom: 12px;">Import Independent HTML Quiz</h2>
        <div class="form-group">
          <label class="form-label" for="subjectSelect">1. Select Subject Folder</label>
          <select id="subjectSelect" class="form-control">${optionsHtml}</select>
        </div>
        <div class="form-group">
          <label class="form-label" for="quizFileInput">2. Choose HTML Quiz File (.html)</label>
          <input id="quizFileInput" class="form-control" type="file" accept=".html,.htm,text/html" />
        </div>
        <div class="form-group">
          <label class="form-label" for="quizTitleInput">3. Quiz Title</label>
          <input id="quizTitleInput" class="form-control" type="text" placeholder="e.g., Ancient History Set 1" />
        </div>
        <button id="importBtn" class="btn-primary" style="width: 100%;">Import &amp; Save Quiz</button>
      </div>
    `;
    const fileInput = document.getElementById("quizFileInput");
    const titleInput = document.getElementById("quizTitleInput");
    const subjectSelect = document.getElementById("subjectSelect");
    fileInput.addEventListener("change", () => {
      const f = fileInput.files[0];
      if (f && !titleInput.value.trim()) titleInput.value = f.name.replace(/\.(html|htm)$/i, "").replace(/[-_]+/g, " ").trim();
    });
    document.getElementById("importBtn").addEventListener("click", () => {
      const file = fileInput.files[0];
      const title = titleInput.value.trim();
      const subject = subjectSelect.value;
      if (!file) return showToast("Please choose an HTML quiz file.");
      if (!title) return showToast("Please enter a quiz title.");
      const reader = new FileReader();
      reader.onload = async (e) => {
        const htmlContent = e.target.result;
        const quizObj = {
          id: "quiz_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
          title, subject, htmlContent,
          questionCount: estimateQuestionCount(htmlContent),
          createdAt: Date.now(), updatedAt: Date.now()
        };
        await dbPut("quizzes", quizObj);
        state.quizzes.push(quizObj);
        showToast(`Saved "${title}"!`);
        renderView("subject-" + subject);
      };
      reader.readAsText(file);
    });
  }

  function renderSettings() {
    pageTitle.textContent = "Settings";
    pageSubtitle.textContent = "App Preferences";
    mainContent.innerHTML = `
      <div class="card">
        <div class="setting-row">
          <div><strong>Appearance</strong><p class="subject-meta">${state.theme === "dark" ? "Dark Mode" : "Light Mode"}</p></div>
          <button id="settingsThemeBtn" class="btn-secondary btn-sm">${state.theme === "dark" ? "☀️ Light" : "🌙 Dark"}</button>
        </div>
        <div class="setting-row">
          <div><strong>Saved Quizzes</strong><p class="subject-meta">Stored in IndexedDB (Offline)</p></div>
          <strong>${state.quizzes.length}</strong>
        </div>
        <div class="setting-row">
          <div><strong>PWA Status</strong><p class="subject-meta">Offline Service Worker Active</p></div>
          <strong>v1.0</strong>
        </div>
      </div>
    `;
    document.getElementById("settingsThemeBtn").addEventListener("click", toggleTheme);
  }

  function renderView(viewName) {
    state.currentView = viewName;
    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    closeDrawer();
    if (viewName === "home") renderHome();
    else if (viewName === "progress") renderProgress();
    else if (viewName.startsWith("subject-")) renderSubjectFolder(viewName.replace("subject-", ""));
    else if (viewName === "all-quizzes") renderAllQuizzes();
    else if (viewName === "recent") renderRecent();
    else if (viewName === "search") renderSearch();
    else if (viewName === "add-quiz") renderAddQuiz();
    else if (viewName === "settings") renderSettings();
    else renderHome();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // ===== Events =====
  openDrawerBtn.addEventListener("click", openDrawer);
  closeDrawerBtn.addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);
  themeToggleBtn.addEventListener("click", toggleTheme);
  exitQuizBtn.addEventListener("click", closeQuiz);
  skipScoreBtn.addEventListener("click", () => { scoreModal.hidden = true; state.activeQuiz = null; });
  saveScoreBtn.addEventListener("click", saveScore);

  document.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-view]");
    if (nav) return renderView(nav.dataset.view);
    const open = e.target.closest("[data-open-quiz]");
    if (open) return openQuiz(open.dataset.openQuiz);
    const ren = e.target.closest("[data-rename-quiz]");
    if (ren) return renameQuiz(ren.dataset.renameQuiz);
    const del = e.target.closest("[data-delete-quiz]");
    if (del) return deleteQuiz(del.dataset.deleteQuiz);
  });

  // ===== Register Service Worker & Boot =====
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js").catch(() => {});
    });
  }

  async function init() {
    try {
      state.db = await openDatabase();
      const savedTheme = await dbGet("settings", "theme");
      if (savedTheme && savedTheme.value) applyTheme(savedTheme.value);
      state.quizzes = await dbGetAll("quizzes");
      state.attempts = await dbGetAll("attempts");
      renderView("home");
    } catch (err) {
      showToast("Storage error: " + err.message);
    }
  }

  init();
})();
