// Applies the saved theme before first paint (kept as a file because the CSP forbids inline scripts).
(function () {
  var theme = 'auto';
  try { theme = JSON.parse(localStorage.getItem('borderline:theme')) || 'auto'; } catch (e) { /* storage unavailable */ }
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
})();
