import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./app/providers/AuthContext";
import { SessionNotice } from "./app/providers/SessionNotice";
import "./index.css";
import "./theme-dark.css";
import { bootTheme } from "./shared/theme/theme";

bootTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <SessionNotice />
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
