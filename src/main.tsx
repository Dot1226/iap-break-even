import { language } from "./locale/text";
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

if (!document.documentElement.classList.contains("is-home")) {
  document.documentElement.lang = language() === "en" ? "en" : "zh-CN";
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
// A second shared link can navigate within the same browser document.
window.addEventListener('hashchange',e=>{
  if([e.oldURL,e.newURL].some(url=>new URL(url).hash.startsWith('#plan=')))location.reload();
});
