// Buka Side Panel langsung saat ikon extension di toolbar diklik.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error("Gagal mengatur perilaku sidePanel:", err));
