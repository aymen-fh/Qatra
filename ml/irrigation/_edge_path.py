"""Makes `qatra_edge` importable from ml/ (fao.py / features.py / forecast.py live in the edge package: single source of truth)."""
import sys
from pathlib import Path

EDGE = Path(__file__).resolve().parents[2] / "edge"
if str(EDGE) not in sys.path:
    sys.path.insert(0, str(EDGE))
SEED = Path(__file__).resolve().parents[2] / "data" / "crops_seed.json"
