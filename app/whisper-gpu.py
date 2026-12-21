# Runs faster-whisper on an NVIDIA card, for people who already have both.
# Speaks the same small HTTP interface as the packaged whisper.cpp server.
import glob, io, json, os, re, site, sys, threading
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, path, model_dir = int(sys.argv[1]), sys.argv[2], sys.argv[3]
for base in site.getsitepackages() + [site.getusersitepackages()]:
    for folder in glob.glob(base + "/nvidia/*/bin") + glob.glob(base + "/ctranslate2"):
        os.add_dll_directory(folder)
        os.environ["PATH"] = folder + os.pathsep + os.environ["PATH"]
from faster_whisper import WhisperModel

model = WhisperModel(model_dir, device="cuda", compute_type="int8_float16", local_files_only=True)
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {"status": "ok"}) if self.path == path + "/health" else self.reply(404, {})

    def do_POST(self):
        size = int(self.headers.get("Content-Length") or 0)
        if self.path != path + "/inference" or not 0 < size < 20_000_000:
            return self.reply(404, {})
        head = b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n"
        form = {}
        for part in BytesParser().parsebytes(head + self.rfile.read(size)).get_payload():
            name = re.search(r'name="?([^";]+)', part["Content-Disposition"])[1]
            form[name] = part.get_payload(decode=True)
        language = form.get("language", b"auto").decode()
        with lock:
            segments, _ = model.transcribe(
                io.BytesIO(form["file"]),
                language=None if language == "auto" else language,
                beam_size=1,
                condition_on_previous_text=False,
                initial_prompt=form.get("prompt", b"").decode() or None,
            )
            text = "".join(s.text for s in segments if s.no_speech_prob < 0.7)
        self.reply(200, {"text": text.strip()})

    def log_message(self, *_):
        pass


# Geeksky holds the other end of this pipe. It closes when Geeksky does.
threading.Thread(target=lambda: (sys.stdin.buffer.read(), os._exit(0)), daemon=True).start()
ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
