// İlk boyamadan önce kayıtlı / sistem temasını uygula (titreme olmasın).
(function () {
  var theme;
  try { theme = window.localStorage.getItem('tmt-theme'); } catch (e) { /* gizli mod */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.dataset.theme = theme;
})();
