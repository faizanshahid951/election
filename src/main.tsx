import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./app/providers/AuthContext";
import { LanguageProvider } from "./app/providers/LanguageContext";
import { SessionNotice } from "./app/providers/SessionNotice";
import { AppErrorBoundary } from "./app/routing/RouteError";
import "./index.css";
import "./theme-dark.css";
import { bootLanguage } from "./shared/language/language";
import { bootTheme } from "./shared/theme/theme";

bootTheme();
bootLanguage();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <LanguageProvider>
        <AuthProvider>
          <SessionNotice />
          <AppErrorBoundary>
            <App />
          </AppErrorBoundary>
        </AuthProvider>
      </LanguageProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
