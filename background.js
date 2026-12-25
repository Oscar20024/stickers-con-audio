// Service worker: el icono de la extensión abre el editor en el panel lateral de Chrome.

function enablePanelOnClick() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => { /* versiones antiguas: se usa onClicked como respaldo */ });
}

chrome.runtime.onInstalled.addListener(enablePanelOnClick);
chrome.runtime.onStartup.addListener(enablePanelOnClick);
enablePanelOnClick();

// Respaldo: si setPanelBehavior no está disponible, abrir el panel con el clic.
chrome.action.onClicked.addListener((tab) => {
  if (tab && typeof tab.windowId === 'number') {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
});
