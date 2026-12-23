const form = document.querySelector("#download-form");
const urlInput = document.querySelector("#url");
const engine = document.querySelector("#engine");
const format = document.querySelector("#format");
const quality = document.querySelector("#quality");
const submit = document.querySelector("#submit-btn");
const jobsList = document.querySelector("#jobs-list");
const toast = document.querySelector("#toast");
let toastTimer;
const HISTORY_KEY = "simple-studio-history-v1";
let archivedJobs = [];
try { archivedJobs = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); } catch { archivedJobs = []; }

function notify(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}
function syncOptions() {
  const special = engine.value !== "ytdlp";
  format.disabled = special;
  quality.disabled = special || format.value !== "best" && format.value !== "mp4";
  format.title = special ? "Le moteur gère lui-même le format." : "";
}
engine.addEventListener("change", syncOptions);
format.addEventListener("change", syncOptions);
syncOptions();

document.querySelector("#paste-btn").addEventListener("click", async () => {
  try {
    urlInput.value = await navigator.clipboard.readText();
    urlInput.focus();
  } catch {
    notify("Autorise l'accès au presse-papiers ou colle le lien manuellement.");
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  submit.disabled = true;
  submit.innerHTML = "Préparation…";
  try {
    const response = await fetch("/api/download", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({url: urlInput.value, engine: engine.value, format: format.value, quality: quality.value})
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Impossible de lancer la tâche.");
    notify("Téléchargement ajouté à la file !");
    urlInput.value = "";
    await refreshJobs();
  } catch (error) {
    notify(error.message);
  } finally {
    submit.disabled = false;
    submit.innerHTML = "<span>↓</span> Lancer le téléchargement <b>↗</b>";
  }
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[char]));
}
function renderJob(job) {
  const label = ({queued:"En attente",cancelled:"Annulé",starting:"Préparation",downloading:"Téléchargement",processing:"Finalisation",completed:"Terminé",error:"Erreur"})[job.status] || job.status;
  const name = job.filename || job.url || "Téléchargement";
  const detail = [job.engine, job.format === "best" ? "Format source" : job.format.toUpperCase(), job.speed, job.eta ? "ETA " + job.eta : ""].filter(Boolean).join(" · ");
  const active = ["queued","starting","downloading","processing"].includes(job.status);
  const action = job.status === "completed" && job.filename
    ? '<a class="text-btn" href="/api/files/' + encodeURIComponent(job.filename) + '">Enregistrer ↓</a>'
    : active
      ? '<button class="cancel-btn" data-cancel="' + escapeHtml(job.id) + '">Annuler</button>'
      : '<span class="job-state">' + escapeHtml(label) + '</span>';
  return '<article class="job"><div class="job-icon">↓</div><div><div class="job-name" title="' + escapeHtml(name) + '">' + escapeHtml(name) + '</div><div class="job-meta">' + escapeHtml(detail) + (job.error ? " · " + escapeHtml(job.error) : "") + '</div><div class="progress"><i style="width:' + Math.max(0,Math.min(100,Number(job.progress)||0)) + '%"></i></div></div><div>' + action + '</div></article>';
}
jobsList.addEventListener("click", async event => {\n  const button = event.target.closest("[data-cancel]");\n  if (!button) return;\n  button.disabled = true;\n  try {\n    const response = await fetch("/api/jobs/" + encodeURIComponent(button.dataset.cancel) + "/cancel", {method:"POST"});\n    const data = await response.json();\n    if (!response.ok) throw new Error(data.error || "Annulation impossible.");\n    notify("Annulation demandée.");\n    await refreshJobs();\n  } catch (error) { notify(error.message); button.disabled = false; }\n});\n\nasync function refreshJobs() {
  try {
    const response = await fetch("/api/jobs");
    const jobs = await response.json();
    const finished = jobs.filter(job => ["completed", "error", "cancelled"].includes(job.status));
    const known = new Set(archivedJobs.map(job => job.id));
    for (const job of finished) if (!known.has(job.id)) archivedJobs.unshift(job);
    archivedJobs = archivedJobs.slice(0, 30);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(archivedJobs)); } catch { /* storage may be unavailable */ }
    const activeJobs = jobs.filter(job => !["completed", "error", "cancelled"].includes(job.status));
    const currentIds = new Set(jobs.map(job => job.id));
    const history = archivedJobs.filter(job => !currentIds.has(job.id));
    const visibleJobs = [...activeJobs, ...finished, ...history].slice(0, 50);
    document.querySelector("#nav-count").textContent = visibleJobs.length;
    jobsList.innerHTML = visibleJobs.length ? visibleJobs.map(renderJob).join("") : '<div class="empty-state"><span>▤</span><b>Rien pour le moment</b><small>Vos téléchargements apparaîtront ici.</small></div>';
  } catch {
    notify("Impossible de récupérer l'activité.");
  }
}
document.querySelector("#refresh-btn").addEventListener("click", refreshJobs);
refreshJobs();
setInterval(refreshJobs, 1800);
