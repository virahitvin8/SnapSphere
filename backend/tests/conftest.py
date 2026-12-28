"""Keep developer credentials and hosted configuration out of offline test runs."""

import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings

if not os.environ.get("SNAPSPHERE_RUN_LIVE_SUPABASE_TESTS"):
    Settings.model_config["env_file"] = None
