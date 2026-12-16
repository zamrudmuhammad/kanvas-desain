import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { LangProvider } from "./i18n";
import { installMotionFocus } from "./preview/motion";
import { applyChatType, applyUiType } from "./settings/chatType";
import "./ui/tokens.css";
import "./ui/button.css";
import "./styles.css";

installMotionFocus();
applyUiType();
applyChatType();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LangProvider>
      <App />
    </LangProvider>
  </StrictMode>,
);
