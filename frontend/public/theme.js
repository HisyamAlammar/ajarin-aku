// Applies the saved light/dark choice before the first paint. A file, not an inline script, so the CSP needs no 'unsafe-inline'.
try { var s = localStorage.getItem("ajarin-theme"); if (s === "dark" || s === "light") document.documentElement.dataset.theme = s; } catch (e) {}
