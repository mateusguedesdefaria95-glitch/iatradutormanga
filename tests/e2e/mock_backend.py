"""Backend de teste: usa o código real (decode_image, detecção de balões, run_ocr) com motores de OCR simulados."""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from backend.app import ocr

counter = {"n": 0}

class FakeEngine:
    def __call__(self, image):
        counter["n"] += 1
        return f"texto {counter['n']}"

class FakeReader:
    def readtext(self, image, detail=1, paragraph=False):
        counter["n"] += 1
        return [([[0, 0], [1, 0], [1, 1], [0, 1]], f"line {counter['n']}")]

ocr._manga_ocr = lambda: FakeEngine()
ocr._easy_reader = lambda language: FakeReader()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def _send(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        self._send(200, {"status": "ok", "service": "mock"}) if self.path == "/health" else self._send(404, {})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        try:
            if self.path == "/ocr":
                counter["n"] = 0
                image = ocr.decode_image(body["image_data_url"])
                result = ocr.run_ocr(image, body["language"])
                print(f"OCR {body['language']} {image.size} -> {result['detection']} {len(result['regions'])} regiões", flush=True)
                self._send(200, {"status": "ok", "result": result})
            elif self.path == "/translate":
                self._send(200, {"status": "ok", "result": {"translations": ["TRAD " + t for t in body["texts"]]}})
            else:
                self._send(404, {})
        except Exception as exc:
            print("ERRO", repr(exc), flush=True)
            self._send(400, {"detail": str(exc)})

ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
