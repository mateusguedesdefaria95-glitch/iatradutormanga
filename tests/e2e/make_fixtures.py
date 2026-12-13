"""Gera as imagens de teste (página de mangá e tira de webtoon sintéticas)."""
import os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "backend", "tests"))
import test_regions as t

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
t.synthetic_page().save(os.path.join(out, "p1.png"))
t.synthetic_strip().save(os.path.join(out, "strip.png"))
