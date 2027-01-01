// theme.js - light or dark colours, remembered on this device.
// index.css holds both colour sets; data-theme on <html> picks one.
const KEY = "tw_theme";

export const getTheme = () => (localStorage.getItem(KEY) === "light" ? "light" : "dark");

export function setTheme(theme) {
  localStorage.setItem(KEY, theme);
  document.documentElement.dataset.theme = theme;
}
