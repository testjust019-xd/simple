const $ = (selector) => document.querySelector(selector);
const form = $("#download-form"), urlInput = $("#url"), engine = $("#engine"), format = $("#format"), quality = $("#quality"), submit = $("#submit-btn"), toast = $("#toast");
let toastTimer;
const HISTORY_KEY = "simple-downloader-history-v2";
let historyCache = [];
try { historyCache = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); } catch { historyCache = []; }
function notify(message) { toast.textContent = message; toast.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove("show"), 3000); }
function syncOptions() {
  const special = engine.value !== "ytdlp";
  if (special) { format.value = "best"; quality.value = "best"; }
  format.disabled = special;
  quality.disabled = special || ["mp3","m4a","wav"].includes(format.value);
  $("#audio-format").disabled = special;
}
engine.addEventListener("change", syncOptions);
format.addEventListener("change", () => {
  if (["mp3","m4a","wav"].includes(format.value)) $("#audio-format").value = format.value;
  syncOptions();
});
$("#audio-format").addEventListener("change", () => { format.value = $("#audio-format").value; syncOptions(); });
syncOptions();
document.querySelectorAll(".source-tab").forEach(tab => tab.addEventListener("click", () => { document.querySelectorAll(".source-tab").forEach(item => item.classList.remove("selected")); tab.classList.add("selected"); engine.value = tab.dataset.engine; syncOptions(); }));
$("#paste-btn").addEventListener("click", async () => { try { urlInput.value = await navigator.clipboard.readText(); } catch { notify("Presse-papiers indisponible : colle le lien dans le champ."); } });
$("#analyze-btn").addEventListener("click", () => { if (!urlInput.value.trim()) { urlInput.focus(); notify("Colle d'abord un lien."); return; } try { const parsed = new URL(urlInput.value.trim()); if (!["http:", "https:"].includes(parsed.protocol)) throw new Error(); notify("Lien au bon format. La prise en charge sera vérifiée au lancement."); } catch { notify("Ce lien ne semble pas être une URL valide."); } });
form.addEventListener("submit", async event => {
  event.preventDefault(); submit.disabled = true; submit.innerHTML = "Préparation…";
  try {
    const response = await fetch("/api/download", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url:urlInput.value,engine:engine.value,format:format.value,quality:quality.value})});
    const data = await response.json(); if (!response.ok) throw new Error(data.error || "Impossible de lancer le téléchargement.");
    notify("Téléchargement ajouté !"); urlInput.value = ""; await refreshJobs();
  } catch (error) { notify(error.message); }
  finally { submit.disabled = false; submit.innerHTML = "<span>⇩</span> Télécharger maintenant <b>✦</b>"; }
});
function esc(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
const activeStates = ["queued","starting","downloading","processing"];
function statusLabel(job) { return ({queued:"En attente",starting:"Préparation",downloading:"En cours",processing:"Finalisation",completed:"Terminé",cancelled:"Annulé",error:"Erreur"})[job.status] || job.status; }
function renderMini(job) {
  const name = job.filename || job.url || "Téléchargement";
  const progress = Math.max(0,Math.min(100,Number(job.progress)||0));
  const action = activeStates.includes(job.status) ? '<button class="text-link" data-cancel="'+esc(job.id)+'">Annuler</button>' : job.status === "completed" && job.filename ? '<a class="text-link" href="/api/files/'+encodeURIComponent(job.filename)+'">↓</a>' : '<span class="mini-state">'+esc(statusLabel(job))+'</span>';
  return '<div class="mini-job"><div class="mini-icon">⇩</div><div><div class="mini-name" title="'+esc(name)+'">'+esc(name)+'</div><div class="mini-detail">'+esc(job.engine || "")+' · '+esc(job.format || "")+'</div><div class="mini-progress"><i style="width:'+progress+'%"></i></div></div>'+action+'</div>';
}
async function refreshJobs() {
  try {
    const response = await fetch("/api/jobs"); if (!response.ok) throw new Error(); const jobs = await response.json();
    const active = jobs.filter(job => activeStates.includes(job.status));
    const finished = jobs.filter(job => !activeStates.includes(job.status));
    const known = new Set(historyCache.map(job => job.id));
    for (const job of finished) if (!known.has(job.id)) historyCache.unshift(job);
    historyCache = historyCache.slice(0,30);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(historyCache)); } catch {}
    $("#active-count").textContent = active.length;
    $("#active-list").innerHTML = active.length ? active.slice(0,4).map(renderMini).join("") : '<div class="mini-empty">Aucun téléchargement en cours.</div>';
    const history = historyCache.slice(0,4);
    $("#history-list").innerHTML = history.length ? history.map(renderMini).join("") : '<div class="mini-empty">Votre historique apparaîtra ici.</div>';
  } catch { $("#active-list").innerHTML = '<div class="mini-empty">Impossible de charger les tâches.</div>'; }
}
document.body.addEventListener("click", async event => {
  const button = event.target.closest("[data-cancel]"); if (!button) return;
  button.disabled = true;
  try { const response = await fetch("/api/jobs/"+encodeURIComponent(button.dataset.cancel)+"/cancel",{method:"POST"}); const data = await response.json(); if (!response.ok) throw new Error(data.error || "Annulation impossible."); notify("Annulation demandée."); await refreshJobs(); }
  catch(error) { notify(error.message); button.disabled = false; }
});
$("#refresh-btn").addEventListener("click", async () => { await refreshJobs(); $("#history").scrollIntoView({behavior:"smooth",block:"center"}); });
$("#health-btn").addEventListener("click", async () => {
  const box = $("#health-list"); box.innerHTML = '<div class="mini-empty">Vérification…</div>';
  try { const response = await fetch("/api/health"); const data = await response.json(); box.innerHTML = [["yt-dlp",data.ytdlp],["gallery-dl",data.gallerydl],["spotDL",data.spotdl],["FFmpeg",data.ffmpeg]].map(([name,ok]) => '<div class="system-line"><span>'+name+'</span><i class="'+(ok?"":"off")+'">'+(ok?"Disponible":"Non installé")+'</i></div>').join(""); }
  catch { box.innerHTML = '<div class="mini-empty">Vérification impossible.</div>'; }
});
$("#theme-toggle").addEventListener("click", () => { document.body.classList.toggle("light"); notify(document.body.classList.contains("light") ? "Thème clair activé." : "Thème sombre activé."); });
$("#fullscreen-btn").addEventListener("click", async () => { try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen(); else await document.exitFullscreen(); } catch { notify("Plein écran non disponible sur ce navigateur."); } });
document.querySelectorAll("[data-tool]").forEach(button => button.addEventListener("click", () => {
  const action = button.dataset.tool;
  if (["video","extract"].includes(action)) { engine.value="ytdlp"; format.value="mp3"; syncOptions(); urlInput.focus(); urlInput.scrollIntoView({behavior:"smooth",block:"center"}); notify("Mode extraction audio sélectionné."); }
  else if (action === "quality") { engine.value="ytdlp"; format.value="mp4"; quality.value="2160"; syncOptions(); urlInput.focus(); notify("Qualité maximale demandée, selon la source."); }
  else if (action === "audio") { notify("La conversion de fichiers locaux sera ajoutée dans la prochaine version."); }
  else if (action === "batch") { notify("Le téléchargement par lot arrive dans une prochaine version."); }
  else notify("De nouveaux outils seront ajoutés prochainement.");
}));
refreshJobs(); setInterval(refreshJobs, 2500);

document.querySelectorAll(".mobile-dock a").forEach(link => link.addEventListener("click", () => {
  document.querySelectorAll(".mobile-dock a").forEach(item => item.classList.remove("dock-active"));
  link.classList.add("dock-active");
}));
