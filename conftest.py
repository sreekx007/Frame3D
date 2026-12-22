"""Put the repo root on sys.path so `import frame3d` works under pytest
without an install step."""

import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))
