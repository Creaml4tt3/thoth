/**
 * The hidden window of Export as PDF (`export.html`, made by the shell's `export_open`): it shows one page in the
 * export view and prints it (`features/export/print.ts`). The app's own fonts, so Thai prints as it reads in the app.
 */
import "./fonts/fonts.css";
import { runExportWindow } from "./features/export/print.ts";
import { loadExportHooks } from "./platform/load-tauri.ts";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root");
const params = new URLSearchParams(window.location.search);
const injected = window.__THOTH_EXPORT__;
void (injected ? Promise.resolve(injected) : loadExportHooks(params.get("window") ?? "", params.get("opener") ?? "main")).then((hooks) => runExportWindow(hooks, container));
