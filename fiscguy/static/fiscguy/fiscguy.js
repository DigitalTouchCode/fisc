(function () {
  "use strict";

  // Confirm dialog for risky actions. Falls back to window.confirm without <dialog>.
  var dialog = document.getElementById("confirm-dialog");
  var supportsDialog = dialog && typeof dialog.showModal === "function";
  var pendingForm = null;

  function askConfirm(form) {
    var text = form.getAttribute("data-confirm");
    if (!supportsDialog) {
      return window.confirm(text) ? submit(form) : null;
    }
    var danger = form.getAttribute("data-confirm-tone") === "danger";
    var ok = dialog.querySelector("[data-confirm-ok]");
    dialog.querySelector("[data-confirm-title]").textContent = form.getAttribute("data-confirm-title") || "Are you sure?";
    dialog.querySelector("[data-confirm-text]").textContent = text;
    ok.textContent = form.getAttribute("data-confirm-label") || "Confirm";
    ok.className = "btn " + (danger ? "btn-solid-danger" : "");
    pendingForm = form;
    dialog.showModal();
  }

  function submit(form) {
    form.setAttribute("data-confirmed", "1");
    form.submit();
  }

  if (supportsDialog) {
    dialog.addEventListener("click", function (event) {
      if (event.target.closest("[data-confirm-ok]") && pendingForm) {
        var form = pendingForm;
        pendingForm = null;
        dialog.close();
        submit(form);
      } else if (event.target.closest("[data-confirm-cancel]") || event.target === dialog) {
        pendingForm = null;
        dialog.close();
      }
    });
    dialog.addEventListener("cancel", function () { pendingForm = null; });
  }

  document.querySelectorAll("form[data-confirm]").forEach(function (form) {
    form.addEventListener("submit", function (event) {
      if (form.getAttribute("data-confirmed")) { return; }
      event.preventDefault();
      askConfirm(form);
    });
  });

  // Stop double submits: grey out the button once a form is on its way.
  document.querySelectorAll("form[method=post]").forEach(function (form) {
    form.addEventListener("submit", function (event) {
      if (event.defaultPrevented) { return; }
      var button = form.querySelector("button:not([type=button])");
      if (!button) { return; }
      window.setTimeout(function () {
        button.classList.add("is-busy");
        button.disabled = true;
      }, 0);
    });
  });
  window.addEventListener("pageshow", function (event) {
    if (!event.persisted) { return; }
    document.querySelectorAll("button.is-busy").forEach(function (button) {
      button.classList.remove("is-busy");
      button.disabled = false;
    });
  });

  // Messages: close button, and success messages tidy themselves away.
  function dismiss(node) {
    node.classList.add("is-leaving");
    window.setTimeout(function () { node.remove(); }, 220);
  }
  document.querySelectorAll(".msg").forEach(function (node) {
    var close = node.querySelector("button");
    if (close) { close.addEventListener("click", function () { dismiss(node); }); }
    if (node.classList.contains("success")) {
      window.setTimeout(function () { dismiss(node); }, 6000);
    }
  });

  // Light / dark switch, remembered per browser.
  document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
    button.addEventListener("click", function () {
      var root = document.documentElement;
      var current = root.getAttribute("data-theme") ||
        (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      var next = current === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { window.localStorage.setItem("fiscguy-theme", next); } catch (e) {}
    });
  });

  // Device search and filters on the dashboard.
  var grid = document.getElementById("device-grid");
  if (grid) {
    var cards = Array.prototype.slice.call(grid.querySelectorAll(".device-card"));
    var search = document.getElementById("device-search");
    var empty = document.getElementById("no-match");
    var filter = "all";
    var apply = function () {
      var query = (search.value || "").trim().toLowerCase();
      var shown = 0;
      cards.forEach(function (card) {
        var matches = card.getAttribute("data-search").indexOf(query) !== -1 &&
          (filter === "all" || card.getAttribute("data-" + filter) === "1");
        card.hidden = !matches;
        if (matches) { shown += 1; }
      });
      empty.hidden = shown !== 0;
    };
    search.addEventListener("input", apply);
    document.querySelectorAll("[data-filter]").forEach(function (button) {
      button.addEventListener("click", function () {
        filter = button.getAttribute("data-filter");
        document.querySelectorAll("[data-filter]").forEach(function (other) {
          other.classList.toggle("is-active", other === button);
        });
        apply();
      });
    });
  }

  // Copy a value (device ID) to the clipboard.
  document.querySelectorAll("[data-copy]").forEach(function (button) {
    button.addEventListener("click", function () {
      if (!navigator.clipboard) { return; }
      navigator.clipboard.writeText(button.getAttribute("data-copy")).then(function () {
        button.classList.add("is-done");
        window.setTimeout(function () { button.classList.remove("is-done"); }, 1500);
      });
    });
  });

  // Connection to FDMS.
  var ping = document.getElementById("ping");
  if (ping) {
    var label = ping.querySelector("[data-ping-label]");
    var show = function (online) {
      label.textContent = online ? "Connected to ZIMRA" : "Can't reach ZIMRA";
      ping.className = "chip " + (online ? "chip-ok" : "chip-bad");
    };
    fetch(ping.getAttribute("data-ping-url"), { credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (data) { show(!!data.online); })
      .catch(function () { show(false); });
  }

  // While a day close is pending, check FDMS every few seconds and reload when it settles.
  var dayState = document.getElementById("day-state");
  var pollUrl = dayState && dayState.getAttribute("data-poll-url");
  if (pollUrl) {
    var attempts = 0;
    var timer = window.setInterval(function () {
      attempts += 1;
      fetch(pollUrl, { credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.close_state && data.close_state !== "close_pending") {
            window.clearInterval(timer);
            window.location.reload();
          }
        })
        .catch(function () {});
      if (attempts >= 60) {
        window.clearInterval(timer);
      }
    }, 5000);
  }
})();
