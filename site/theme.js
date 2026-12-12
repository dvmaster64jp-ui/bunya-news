"use strict";
/* 画面の色。auto は端末の設定に合わせる。表示前に決めたいので head で読み込む */
const themeQuery = matchMedia("(prefers-color-scheme: light)");
function applyTheme() {
  let t = "auto";
  try { t = JSON.parse(localStorage.getItem("bn.theme")) || "auto"; } catch { /* 読めなければ auto */ }
  if (t !== "light" && t !== "dark") t = themeQuery.matches ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", t === "light" ? "#ffffff" : "#14181f");
}
themeQuery.addEventListener("change", applyTheme);
applyTheme();
