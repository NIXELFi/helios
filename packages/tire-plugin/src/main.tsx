import { createRoot } from "react-dom/client";
import { App } from "./App";
// The new Helios look (copied tokens + kit + shell), then Tire Lab's layout.
import "./nx/tokens.css";
import "./nx/kit.css";
import "./nx/shell.css";
import "./nx/tl.css";
import "./charts/trace.css";

const el = document.getElementById("root");
if (el) createRoot(el).render(<App />);
