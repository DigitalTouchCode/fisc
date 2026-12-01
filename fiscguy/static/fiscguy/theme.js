(function () {
  try {
    var theme = window.localStorage.getItem("fiscguy-theme");
    if (theme === "light" || theme === "dark") {
      document.documentElement.setAttribute("data-theme", theme);
    }
  } catch (e) {}
})();
