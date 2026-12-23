from __future__ import annotations

import os
import re
import shutil
import socket
import subprocess
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

from flask import Flask, jsonify, render_template, request, send_from_directory
from yt_dlp import YoutubeDL

BASE_DIR = Path(__file__).resolve().parent
DOWNLOAD_DIR = BASE_DIR / "downloads"
DOWNLOAD_DIR.mkdir(exist_ok=True)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024
jobs: dict[str, dict] = {}
jobs_lock = threading.Lock()
ALLOWED_ENGINES = {"ytdlp", "gallerydl", "spotdl"}
ALLOWED_FORMATS = {"best", "mp4", "mp3", "m4a", "wav"}
ALLOWED_QUALITIES = {"best", "2160", "1440", "1080", "720", "480", "360"}


def valid_public_url(value: str) -> bool:
    try:
        parsed = urlparse(value.strip())
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            return False
        host = parsed.hostname.lower()
        if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
            return False
        try:
            addresses = socket.getaddrinfo(host, None)
            for item in addresses:
                ip = item[4][0]
                if not __import__("ipaddress").ip_address(ip).is_global:
                    return False
        except socket.gaierror:
            return False
        return True
    except (ValueError, TypeError):
        return False


def update_job(job_id: str, **values):
    with jobs_lock:
        if job_id in jobs:
            jobs[job_id].update(values)
            jobs[job_id]["updated_at"] = time.time()


def progress_hook(job_id: str):
    def hook(data):
        status = data.get("status")
        if status == "downloading":
            total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
            done = data.get("downloaded_bytes") or 0
            percent = round(done * 100 / total, 1) if total else 0
            update_job(
                job_id,
                status="downloading",
                progress=percent,
                speed=data.get("_speed_str", ""),
                eta=data.get("_eta_str", ""),
                filename=data.get("filename", ""),
            )
        elif status == "finished":
            update_job(job_id, status="processing", progress=100, message="Finalisation…")
    return hook


def run_ytdlp(job_id: str, url: str, output_format: str, quality: str):
    height = "" if quality == "best" else quality
    selector = "bestvideo+bestaudio/best" if not height else f"bestvideo[height<={height}]+bestaudio/best[height<={height}]"
    opts = {
        "outtmpl": str(DOWNLOAD_DIR / "%(title).180B [%(id)s].%(ext)s"),
        "noplaylist": True,
        "progress_hooks": [progress_hook(job_id)],
        "quiet": True,
        "no_warnings": True,
        "restrictfilenames": True,
        "format": selector,
        "merge_output_format": "mp4",
        "overwrites": False,
    }
    if output_format in {"mp3", "m4a", "wav"}:
        opts["format"] = "bestaudio/best"
        opts["postprocessors"] = [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": output_format,
            "preferredquality": "192" if output_format == "mp3" else "0",
        }]
    elif output_format == "mp4":
        opts["merge_output_format"] = "mp4"
    with YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
        filename = ydl.prepare_filename(info)
        if output_format in {"mp3", "m4a", "wav"}:
            filename = str(Path(filename).with_suffix("." + output_format))
        elif output_format == "mp4":
            filename = str(Path(filename).with_suffix(".mp4"))
        return Path(filename).name


def run_external(job_id: str, engine: str, url: str):
    if engine == "gallerydl":
        command = ["gallery-dl", "--dest", str(DOWNLOAD_DIR), url]
    else:
        command = ["spotdl", "download", url, "--output", str(DOWNLOAD_DIR / "{title}.{output-ext}")]
    update_job(job_id, status="downloading", message="Téléchargement en cours…")
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    output = []
    if process.stdout:
        for line in process.stdout:
            output.append(line.rstrip()[-400:])
            update_job(job_id, log="\n".join(output[-12:]))
    code = process.wait()
    if code:
        raise RuntimeError(f"{engine} a terminé avec le code {code}. Vérifie que le lien est pris en charge.")


def worker(job_id: str, url: str, engine: str, output_format: str, quality: str):
    try:
        update_job(job_id, status="starting", message="Préparation…")
        if engine == "ytdlp":
            filename = run_ytdlp(job_id, url, output_format, quality)
            update_job(job_id, status="completed", progress=100, filename=filename, message="Terminé")
        else:
            run_external(job_id, engine, url)
            update_job(job_id, status="completed", progress=100, message="Terminé — vérifie le dossier Téléchargements")
    except Exception as exc:
        update_job(job_id, status="error", error=str(exc), message="Le téléchargement a échoué")


@app.get("/")
def index():
    return render_template("index.html")


@app.post("/api/download")
def create_download():
    data = request.get_json(silent=True) or {}
    url = str(data.get("url", "")).strip()
    engine = str(data.get("engine", "ytdlp"))
    output_format = str(data.get("format", "best"))
    quality = str(data.get("quality", "best"))
    if not valid_public_url(url):
        return jsonify(error="Ajoute une URL publique valide en http:// ou https://."), 400
    if engine not in ALLOWED_ENGINES or output_format not in ALLOWED_FORMATS or quality not in ALLOWED_QUALITIES:
        return jsonify(error="Options non reconnues."), 400
    if engine != "ytdlp" and output_format != "best":
        return jsonify(error="Le choix du format est géré directement par cet outil pour ce moteur."), 400
    job_id = uuid.uuid4().hex[:12]
    with jobs_lock:
        jobs[job_id] = {
            "id": job_id, "url": url, "engine": engine, "format": output_format,
            "quality": quality, "status": "queued", "progress": 0,
            "message": "Dans la file d’attente", "created_at": time.time(),
        }
    threading.Thread(target=worker, args=(job_id, url, engine, output_format, quality), daemon=True).start()
    return jsonify(id=job_id), 202


@app.get("/api/jobs")
def list_jobs():
    with jobs_lock:
        result = sorted(jobs.values(), key=lambda item: item["created_at"], reverse=True)
        return jsonify(result[:50])


@app.get("/api/jobs/<job_id>")
def get_job(job_id):
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            return jsonify(error="Tâche introuvable."), 404
        return jsonify(job)


@app.get("/api/files/<path:filename>")
def get_file(filename):
    safe_name = Path(filename).name
    return send_from_directory(DOWNLOAD_DIR, safe_name, as_attachment=True)


@app.get("/api/health")
def health():
    return jsonify(
        status="ok",
        ffmpeg=shutil.which("ffmpeg") is not None,
        ytdlp=shutil.which("yt-dlp") is not None,
        gallerydl=shutil.which("gallery-dl") is not None,
        spotdl=shutil.which("spotdl") is not None,
    )


if __name__ == "__main__":
    print("\n  SIMPLE DOWNLOADER")
    print("  Open http://127.0.0.1:5000")
    print("  Downloads folder:", DOWNLOAD_DIR)
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
