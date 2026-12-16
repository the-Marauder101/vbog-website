import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import { startPwa } from "./pwa";
import { startOutbox } from "./outbox";

startPwa();
startOutbox();

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
