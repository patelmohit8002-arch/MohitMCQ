// Step 1: Dashboard Shell, Navigation & Theme Switching (Zero localStorage)
(() => {
  const state = {
    theme: "light",
    currentView: "home"
  };

  const drawer = document.getElementById("navDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  const openDrawerBtn = document.getElementById("openDrawerBtn");
  const closeDrawerBtn = document.getElementById("closeDrawerBtn");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const statusToast = document.getElementById("statusToast");

  let toastTimer = null;

  function showToast(message) {
    statusToast.textContent = message;
    statusToast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      statusToast.classList.remove("show");
    }, 2400);
  }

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

  function toggleTheme() {
    state.theme = state.theme === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    themeToggleBtn.textContent = state.theme === "light" ? "🌙" : "☀️";
    showToast(state.theme === "dark" ? "Dark mode enabled" : "Light mode enabled");
  }

  function setActiveNav(viewName) {
    state.currentView = viewName;

    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    closeDrawer();

    if (viewName !== "home") {
      showToast(`"${viewName.replace("subject-", "").toUpperCase()}" view will be activated in Step 2.`);
    }
  }

  // Event Listeners
  openDrawerBtn.addEventListener("click", openDrawer);
  closeDrawerBtn.addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);
  themeToggleBtn.addEventListener("click", toggleTheme);

  document.querySelectorAll("[data-view]").forEach((el) => {
    el.addEventListener("click", () => {
      setActiveNav(el.dataset.view);
    });
  });
})();
