import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/figtree";
import App from "./App";
import { startPwa } from "./pwa";
import "./styles.css";

startPwa();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
