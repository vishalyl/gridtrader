import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/cabin/latin-400.css";
import "@fontsource/cabin/latin-400-italic.css";
import "@fontsource/cabin/latin-600.css";
import "@fontsource/cabin-condensed/latin-400.css";
import "@fontsource/cabin-condensed/latin-600.css";
import "@fontsource/cabin-condensed/latin-700.css";
import "./styles.css";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
