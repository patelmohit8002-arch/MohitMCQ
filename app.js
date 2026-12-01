// Steps 3 & 4: HTML Quiz Importer, Independent Quiz Runner & IndexedDB Storage (Zero localStorage)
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
    quizzes: []
  };

  // DOM Elements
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

  let toastTimer = null;

  // ===== IndexedDB Helpers =====
  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains("quizzes")) {
          const store = db.createObjectStore("quizzes", { keyPath: "id" });
          store.createIndex("subject", "subject", { unique: false });
          store.createIndex("createdAt", "createdAt", { unique: false });
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("attempts")) {
          const att = db.createObjectStore("attempts", { keyPath: "id" });
          att.createIndex("quizId", "quizId", { unique: false });
          att.createIndex("subject", "subject", { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function dbGetAll(storeName) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function dbPut(storeName, item) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(storeName, "readwrite");
      const req = tx.objectStore(storeName).put(item);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function dbDelete(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(storeName, "readwrite");
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function dbGet(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // ===== Utilities =====
  function showToast(message) {
    statusToast.textContent = message;
    statusToast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => statusToast.classList.remove("show"), 2500);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function estimateQuestionCount(htmlText) {
    const patterns = [
      /"question"\s*:/gi,
      /\bq\s*:\s*["'`]/gi,
      /"q"\s*:\s*["'`]/gi,
      /questionText\s*:/gi
    ];
    let best = 0;
    for (const regex of patterns) {
      const matches = htmlText.match(regex);
      if (matches && matches.length > best) best = matches.length;
    }
    return best;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  }

  function getSubjectObj(id) {
    return SUBJECTS.find((s) => s.id === id) || SUBJECTS[0];
  }

  function getSubjectStats(subjectId) {
    const list = state.quizzes.filter((q) => q.subject === subjectId);
    const totalQuestions = list.reduce((sum, q) => sum + (q.questionCount || 0), 0);
    return { count: list.length, totalQuestions };
  }

  // ===== Drawer & Theme =====
  function openDrawer() {
    drawer.classList.add("open");
    backdrop.classList.add("open");
    backdrop.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    drawer.classList.remove("open");
    backdrop.classList.remove("open");
    backdrop.setAttribute("aria-hidden", "true");
  }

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

  // ===== Quiz Actions (Open, Rename, Delete) =====
  function openQuiz(quizId) {
    const quiz = state.quizzes.find((q) => q.id === quizId);
    if (!quiz) return;
    runnerTitle.textContent = quiz.title;
    quizFrame.srcdoc = quiz.htmlContent;
    quizRunnerOverlay.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeQuiz() {
    quizRunnerOverlay.hidden = true;
    quizFrame.srcdoc = "";
    document.body.style.overflow = "";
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

  function renderQuizCardsHtml(list, showSubjectBadge = false) {
    return `
      <div class="quiz-list">
        ${list.map((q) => {
          const sub = getSubjectObj(q.subject);
          const qCountText = q.questionCount > 0 ? `${q.questionCount} Qs • ` : "";
          return `
            <article class="quiz-card">
              <div class="quiz-card-top">
                <div>
                  <h3 class="quiz-title">${escapeHtml(q.title)}</h3>
                  <p class="subject-meta">${qCountText}Added ${formatDate(q.createdAt)}</p>
                </div>
                ${showSubjectBadge ? `<span class="quiz-badge">${sub.icon} ${sub.name}</span>` : ""}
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
    pageTitle.textContent = "My Study Hub";
    pageSubtitle.textContent = "MCQ Practice";

    const cardsHtml = SUBJECTS.map((sub) => {
      const stats = getSubjectStats(sub.id);
      const qText = stats.totalQuestions > 0 ? ` • ${stats.totalQuestions} Questions` : "";
      return `
        <article class="subject-card">
          <div class="subject-icon">${sub.icon}</div>
          <div class="subject-info">
            <h3 class="subject-name">${sub.name}</h3>
            <p class="subject-meta">${stats.count} ${stats.count === 1 ? "Quiz" : "Quizzes"}${qText}</p>
          </div>
          <button class="btn-primary btn-sm" data-view="subject-${sub.id}">Open</button>
        </article>
      `;
    }).join("");

    mainContent.innerHTML = `
      <section class="summary-banner" aria-label="Quick Progress Summary">
        <div class="summary-stat">
          <span class="stat-value">${state.quizzes.length}</span>
          <span class="stat-label">Quizzes</span>
        </div>
        <div class="summary-stat">
          <span class="stat-value">0</span>
          <span class="stat-label">Attempted</span>
        </div>
        <div class="summary-stat">
          <span class="stat-value">0%</span>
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

  function renderSubjectFolder(subjectId) {
    const sub = getSubjectObj(subjectId);
    state.defaultAddSubject = sub.id;

    const list = state.quizzes
      .filter((q) => q.subject === sub.id)
      .sort((a, b) => b.createdAt - a.createdAt);
    const stats = getSubjectStats(sub.id);

    pageTitle.textContent = sub.name;
    pageSubtitle.textContent = `${stats.count} ${stats.count === 1 ? "Quiz" : "Quizzes"}`;

    const bodyHtml = list.length
      ? renderQuizCardsHtml(list, false)
      : `
        <div class="empty-card">
          <div class="empty-icon">📂</div>
          <h3 class="empty-title">No ${sub.name} quizzes yet</h3>
          <p class="empty-desc">Tap below to import an HTML quiz file from your phone into ${sub.name}.</p>
          <button class="btn-primary btn-sm" data-view="add-quiz">+ Add ${sub.name} Quiz</button>
        </div>
      `;

    mainContent.innerHTML = `
      <div class="section-header">
        <button class="btn-secondary btn-sm" data-view="home">← Back</button>
        <button class="btn-primary btn-sm" data-view="add-quiz">+ Add Quiz</button>
      </div>
      <div class="folder-banner">
        <div class="subject-icon">${sub.icon}</div>
        <div class="subject-info">
          <h2 class="subject-name">${sub.name} Folder</h2>
          <p class="subject-meta">${stats.count} Quizzes${stats.totalQuestions > 0 ? ` • ${stats.totalQuestions} Questions` : ""}</p>
        </div>
      </div>
      ${bodyHtml}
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
      ${
        list.length
          ? renderQuizCardsHtml(list, true)
          : `<div class="empty-card">
               <div class="empty-icon">📚</div>
               <h3 class="empty-title">No quizzes imported yet</h3>
               <p class="empty-desc">Tap "+ Add Quiz" to import your first HTML quiz file.</p>
             </div>`
      }
    `;
  }

  function renderRecent() {
    const list = [...state.quizzes]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 10);

    pageTitle.textContent = "Recently Added";
    pageSubtitle.textContent = "Latest Imports";

    mainContent.innerHTML = `
      <div class="section-header">
        <h2 class="section-title">Recently Added Quizzes</h2>
      </div>
      ${
        list.length
          ? renderQuizCardsHtml(list, true)
          : `<div class="empty-card">
               <div class="empty-icon">🕒</div>
               <h3 class="empty-title">No recent quizzes</h3>
               <p class="empty-desc">Your latest imported HTML quizzes will appear here.</p>
             </div>`
      }
    `;
  }

  function renderSearch() {
    pageTitle.textContent = "Search Quizzes";
    pageSubtitle.textContent = "Find by title or subject";

    mainContent.innerHTML = `
      <div class="card">
        <label class="form-label" for="searchInput">Search your quizzes</label>
        <input
          id="searchInput"
          class="search-input"
          type="search"
          placeholder="Type quiz title or subject..."
          value="${escapeHtml(state.searchQuery)}"
        />
      </div>
      <div id="searchResults"></div>
    `;

    const input = document.getElementById("searchInput");
    const resultsBox = document.getElementById("searchResults");

    function updateResults() {
      const q = state.searchQuery.trim().toLowerCase();
      if (!q) {
        resultsBox.innerHTML = `
          <div class="empty-card">
            <div class="empty-icon">🔍</div>
            <h3 class="empty-title">Type to search</h3>
            <p class="empty-desc">Search across all ${state.quizzes.length} saved quizzes.</p>
          </div>`;
        return;
      }
      const matches = state.quizzes.filter((item) => {
        const subName = getSubjectObj(item.subject).name.toLowerCase();
        return item.title.toLowerCase().includes(q) || subName.includes(q);
      });

      resultsBox.innerHTML = matches.length
        ? renderQuizCardsHtml(matches, true)
        : `<div class="empty-card">
             <div class="empty-icon">😕</div>
             <h3 class="empty-title">No matches for "${escapeHtml(state.searchQuery.trim())}"</h3>
           </div>`;
    }

    input.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      updateResults();
    });

    updateResults();
  }

  function renderAddQuiz() {
    pageTitle.textContent = "Add Quiz";
    pageSubtitle.textContent = "Import HTML File";

    const optionsHtml = SUBJECTS.map(
      (s) =>
        `<option value="${s.id}" ${s.id === state.defaultAddSubject ? "selected" : ""}>${s.icon} ${s.name}</option>`
    ).join("");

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
    const importBtn = document.getElementById("importBtn");

    fileInput.addEventListener("change", () => {
      const file = fileInput.files[0];
      if (file && !titleInput.value.trim()) {
        titleInput.value = file.name.replace(/\.(html|htm)$/i, "").replace(/[-_]+/g, " ").trim();
      }
    });

    importBtn.addEventListener("click", () => {
      const file = fileInput.files[0];
      const title = titleInput.value.trim();
      const subject = subjectSelect.value;

      if (!file) {
        showToast("Please choose an HTML quiz file first.");
        return;
      }
      if (!title) {
        showToast("Please enter a quiz title.");
        return;
      }

      const reader = new FileReader();
      reader.onload = async (e) => {
        const htmlContent = e.target.result;
        const quizObj = {
          id: "quiz_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
          title,
          subject,
          htmlContent,
          questionCount: estimateQuestionCount(htmlContent),
          createdAt: Date.now(),
          updatedAt: Date.now()
        };

        await dbPut("quizzes", quizObj);
        state.quizzes.push(quizObj);
        showToast(`Saved "${title}" to ${getSubjectObj(subject).name}!`);
        renderView("subject-" + subject);
      };
      reader.onerror = () => showToast("Failed to read file. Try again.");
      reader.readAsText(file);
    });
  }

  function renderSettings() {
    pageTitle.textContent = "Settings";
    pageSubtitle.textContent = "App Preferences";

    mainContent.innerHTML = `
      <div class="card">
        <div class="setting-row">
          <div>
            <strong>Appearance</strong>
            <p class="subject-meta">Current: ${state.theme === "dark" ? "Dark Mode" : "Light Mode"}</p>
          </div>
          <button id="settingsThemeBtn" class="btn-secondary btn-sm">
            ${state.theme === "dark" ? "☀️ Light" : "🌙 Dark"}
          </button>
        </div>
        <div class="setting-row">
          <div>
            <strong>Saved Quizzes</strong>
            <p class="subject-meta">Stored permanently in IndexedDB</p>
          </div>
          <strong>${state.quizzes.length}</strong>
        </div>
        <div class="setting-row">
          <div>
            <strong>Offline PWA Mode</strong>
            <p class="subject-meta">Service Worker &amp; Install (Step 6)</p>
          </div>
          <span class="subject-meta">v0.4</span>
        </div>
      </div>
    `;

    document.getElementById("settingsThemeBtn").addEventListener("click", toggleTheme);
  }

  function renderView(viewName) {
    state.currentView = viewName;

    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    closeDrawer();

    if (viewName === "home") renderHome();
    else if (viewName.startsWith("subject-")) renderSubjectFolder(viewName.replace("subject-", ""));
    else if (viewName === "all-quizzes") renderAllQuizzes();
    else if (viewName === "recent") renderRecent();
    else if (viewName === "search") renderSearch();
    else if (viewName === "add-quiz") renderAddQuiz();
    else if (viewName === "settings") renderSettings();
    else renderHome();

    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // ===== Global Event Listeners =====
  openDrawerBtn.addEventListener("click", openDrawer);
  closeDrawerBtn.addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);
  themeToggleBtn.addEventListener("click", toggleTheme);
  exitQuizBtn.addEventListener("click", closeQuiz);

  document.addEventListener("click", (e) => {
    const navBtn = e.target.closest("[data-view]");
    if (navBtn) return renderView(navBtn.dataset.view);

    const openBtn = e.target.closest("[data-open-quiz]");
    if (openBtn) return openQuiz(openBtn.dataset.openQuiz);

    const renameBtn = e.target.closest("[data-rename-quiz]");
    if (renameBtn) return renameQuiz(renameBtn.dataset.renameQuiz);

    const deleteBtn = e.target.closest("[data-delete-quiz]");
    if (deleteBtn) return deleteQuiz(deleteBtn.dataset.deleteQuiz);
  });

  // ===== App Initialization =====
  async function init() {
    try {
      state.db = await openDatabase();
      const savedTheme = await dbGet("settings", "theme");
      if (savedTheme && savedTheme.value) applyTheme(savedTheme.value);
      state.quizzes = await dbGetAll("quizzes");
      renderView("home");
    } catch (err) {
      showToast("Storage error: " + err.message);
    }
  }

  init();
})();
