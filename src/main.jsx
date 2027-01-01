import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";
import { getTheme, setTheme } from "./theme";

setTheme(getTheme()); // before the first paint, so the colors do not flash

// This is the entry point of our React app
// It finds the <div id="root"> in index.html and renders our App inside it
createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
